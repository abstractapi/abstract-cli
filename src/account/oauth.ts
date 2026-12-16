import { createHash, randomBytes } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { CliError, lookupError } from "../errors.js";
import { failedPage, PAGE_HEADERS, PAGES, renderPage, type CallbackPage } from "./callback-page.js";
import { isTerminal, type Io } from "../io.js";
import type { Tokens } from "../credentials.js";

/**
 * Account mode's OAuth client: the MCP's protected resource metadata names the authorization
 * server (RFC 9728), and the CLI signs in there as the public client `abstract-cli` with PKCE
 * (RFC 7636) and a loopback redirect on any free port (RFC 8252). Tokens are for the MCP only
 * (resource indicator, RFC 8707). Refresh tokens rotate: each works once.
 */

export const CLIENT_ID = "abstract-cli";
export const SCOPES = "lookup:email lookup:phone lookup:ip usage:read";
export const DEFAULT_MCP_URL = "https://mcp.abstractapi.com/mcp";

/** The MCP the CLI uses. `ABSTRACT_MCP_URL` points it at another environment, for tests. */
export function mcpUrl(env: Io["env"]): string {
  return env.ABSTRACT_MCP_URL?.trim() || DEFAULT_MCP_URL;
}

export type AuthServer = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint?: string;
};

const TIMEOUT_MS = 20_000;
/** How long `login` waits for the user to finish in the browser. */
const SIGN_IN_WAIT_MS = 5 * 60_000;

/** Find the MCP's authorization server, and check that its metadata names it and the endpoints. */
export async function discover(resource: string): Promise<AuthServer> {
  const resourceUrl = new URL(resource);
  const metadata = await getJson(wellKnown(resourceUrl, "oauth-protected-resource"));
  const issuer = Array.isArray(metadata.authorization_servers) ? metadata.authorization_servers[0] : undefined;
  if (metadata.resource !== resource || typeof issuer !== "string" || !secure(issuer))
    throw serverError("The Abstract API server's sign-in metadata is not valid.");

  const server = await getJson(wellKnown(new URL(issuer), "oauth-authorization-server"));
  const endpoints = [server.authorization_endpoint, server.token_endpoint];
  if (server.revocation_endpoint !== undefined) endpoints.push(server.revocation_endpoint);
  const methods = server.code_challenge_methods_supported;
  if (
    server.issuer !== issuer ||
    !endpoints.every((endpoint) => typeof endpoint === "string" && secure(endpoint)) ||
    (Array.isArray(methods) && !methods.includes("S256"))
  )
    throw serverError("The Abstract API sign-in server's metadata is not valid.");
  return {
    issuer,
    authorization_endpoint: server.authorization_endpoint as string,
    token_endpoint: server.token_endpoint as string,
    revocation_endpoint: server.revocation_endpoint as string | undefined,
  };
}

/** `https://host/.well-known/<name><path>`: the path of the resource or issuer goes after the name. */
function wellKnown(url: URL, name: string): string {
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
  return `${url.origin}/.well-known/${name}${path}`;
}

/** HTTPS, or HTTP on this machine only. */
function secure(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname));
  } catch {
    return false;
  }
}

/**
 * Sign in with the browser: open the consent page, wait for its redirect to a one-time server on
 * 127.0.0.1, and exchange the code for tokens. The URL goes to stderr too, for a machine with no
 * browser.
 */
export async function signIn(io: Io, resource: string, server: AuthServer): Promise<Tokens> {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const loopback = await listenForCallback(state);
  try {
    const redirectUri = `http://127.0.0.1:${loopback.port}/callback`;
    const url = new URL(server.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: redirectUri,
      scope: SCOPES,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource,
    }).toString();

    const opened = io.openUrl ? await io.openUrl(url.toString()).catch(() => false) : false;
    if (!isTerminal(io.stdout)) io.stderr.write(`${JSON.stringify({ sign_in_url: url.toString(), browser_opened: opened })}\n`);
    else if (opened) io.stderr.write(`Opened your browser to sign in. If it did not open, go to:\n${url}\n`);
    else io.stderr.write(`Go to this URL to sign in to Abstract API:\n${url}\n`);

    const callback = await loopback.callback;
    try {
      const tokens = await finish(callback.params, server, {
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code_verifier: verifier,
        client_id: CLIENT_ID,
        resource,
      });
      await callback.respond(PAGES.signedIn);
      return tokens;
    } catch (error) {
      await callback.respond(
        error instanceof CliError ? pageFor(callback.params, error) : failedPage(500, "Something went wrong. Go back to the terminal."),
      );
      throw error;
    }
  } finally {
    loopback.close();
  }
}

/** Check the browser's answer and exchange its code for tokens. */
async function finish(params: URLSearchParams, server: AuthServer, form: Record<string, string>): Promise<Tokens> {
  const error = params.get("error");
  if (error === "access_denied") throw notSignedIn("You did not allow the Abstract CLI in the browser. Nothing was saved.");
  if (error) throw notSignedIn(`The sign-in failed (${error}). Run \`abstractapi login\` again.`);
  const issuer = params.get("iss");
  if (issuer !== null && issuer !== server.issuer)
    throw notSignedIn("The sign-in answer came from another server. Nothing was saved. Run `abstractapi login` again.");
  const code = params.get("code");
  if (!code) throw notSignedIn("The sign-in gave no code. Run `abstractapi login` again.");
  return tokenRequest(server.token_endpoint, { ...form, code });
}

/** The browser's page for a sign-in that failed: the terminal's message, and 502 when the server failed. */
function pageFor(params: URLSearchParams, error: CliError): CallbackPage {
  if (params.get("error") === "access_denied") return PAGES.denied;
  return failedPage(error.code === "not_signed_in" ? 400 : 502, error.message);
}

/** New tokens for a refresh token. The old refresh token stops working. */
export async function refresh(tokenEndpoint: string, refreshToken: string, resource: string): Promise<Tokens> {
  return tokenRequest(tokenEndpoint, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
    resource,
  });
}

/** Revoke a refresh token, which ends the grant. False when the server did not confirm it. */
export async function revoke(revocationEndpoint: string, refreshToken: string): Promise<boolean> {
  try {
    const response = await fetch(revocationEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ token: refreshToken, token_type_hint: "refresh_token", client_id: CLIENT_ID }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function tokenRequest(tokenEndpoint: string, form: Record<string, string>): Promise<Tokens> {
  let response: Response;
  try {
    response = await fetch(tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw lookupError("network_error", "Could not reach the Abstract API sign-in server. Check your network connection, then try again.");
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.status === 400 && (body.error === "invalid_grant" || body.error === "invalid_target"))
    throw notSignedIn("Your sign-in has expired or was revoked. Run `abstractapi login` to sign in again.");
  if (
    !response.ok ||
    typeof body.access_token !== "string" ||
    typeof body.refresh_token !== "string" ||
    typeof body.expires_in !== "number"
  )
    throw serverError(`The Abstract API sign-in server refused the request (HTTP ${response.status}). Try again in a moment.`);
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: Date.now() + body.expires_in * 1000,
  };
}

type Callback = { params: URLSearchParams; respond: (page: CallbackPage) => Promise<void> };
type Loopback = { port: number; callback: Promise<Callback>; close: () => void };

/**
 * A one-time HTTP server on 127.0.0.1 and a free port, for the browser's redirect with the code.
 * The browser waits for its page until the CLI knows how the sign-in ended: `respond` sends it.
 */
function listenForCallback(state: string): Promise<Loopback> {
  return new Promise((resolveListen, rejectListen) => {
    let resolveCallback!: (callback: Callback) => void;
    let rejectCallback!: (error: CliError) => void;
    const callback = new Promise<Callback>((resolve, reject) => {
      resolveCallback = resolve;
      rejectCallback = reject;
    });
    let answered = false;
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") return void send(response, PAGES.notFound);
      // An answer with another state is not this sign-in's: refuse it and keep waiting.
      if (url.searchParams.get("state") !== state || answered) return void send(response, PAGES.wrongState);
      answered = true;
      resolveCallback({ params: url.searchParams, respond: (page) => send(response, page) });
    });
    const timer = setTimeout(
      () => rejectCallback(notSignedIn("The sign-in did not finish in 5 minutes. Run `abstractapi login` again.")),
      SIGN_IN_WAIT_MS,
    );
    timer.unref();
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      resolveListen({
        port: (server.address() as AddressInfo).port,
        callback,
        close: () => {
          clearTimeout(timer);
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

/** Send a page and wait until it is out, so closing the server does not cut it. */
function send(response: ServerResponse, page: CallbackPage): Promise<void> {
  return new Promise((resolve) => {
    response.once("close", resolve);
    response.writeHead(page.status, PAGE_HEADERS).end(renderPage(page), () => resolve());
  });
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw lookupError("network_error", "Could not reach the Abstract API server. Check your network connection, then try again.");
  }
  const body: unknown = response.ok ? await response.json().catch(() => undefined) : undefined;
  if (!body || typeof body !== "object") throw serverError(`The Abstract API server answered HTTP ${response.status} to ${url}.`);
  return body as Record<string, unknown>;
}

export function notSignedIn(message: string): CliError {
  return lookupError("not_signed_in", message);
}

function serverError(message: string): CliError {
  return lookupError("upstream_error", message);
}
