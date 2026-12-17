import { createHash, randomBytes } from "node:crypto";
import { http, HttpResponse, passthrough } from "msw";
import { expect } from "vitest";
import { network, runCli } from "./harness.js";

/** The production MCP and its authorization server, as a user's CLI finds them. */
export const MCP_URL = "https://mcp.abstractapi.com/mcp";
export const ISSUER = "https://api.abstractapi.com";
const RESOURCE_METADATA = "https://mcp.abstractapi.com/.well-known/oauth-protected-resource/mcp";

export type ToolAnswer =
  | { result: unknown; traceId?: string }
  | { isError: true; text: string; code?: string }
  | { rpcError: { code: number; message: string } };

/** A page as the browser got it: status, the headers that matter, and the HTML. */
export type BrowserPage = { status: number; contentType: string | null; csp: string | null; html: string };

export type ToolCall = { name: string; args: Record<string, unknown>; authorization: string | null };

/** A fake Abstract sign-in server and MCP, with what the CLI did to them. */
export type FakeAccount = {
  /** How many times the CLI read `tools/list`. */
  toolLists: number;
  /** Every authorization request the browser opened, as its query parameters. */
  authorizations: Record<string, string>[];
  toolCalls: ToolCall[];
  /** Refresh tokens sent to `/oauth/token`, in order. */
  refreshes: string[];
  revoked: string[];
  /** The pages the CLI's loopback server showed the browser, in order. */
  pages: Promise<BrowserPage>[];
  /** Make every access token issued so far fail with 401, as an expired one does. */
  expireAccessTokens(): void;
  /** Revoke the grant: every refresh token stops working. */
  revokeGrant(): void;
  /** The tokens of the last token response. */
  lastTokens(): { access_token: string; refresh_token: string } | undefined;
};

type Options = {
  tools?: Record<string, (args: Record<string, unknown>) => ToolAnswer>;
  /**
   * The inputs `tools/list` gives each tool besides `items`, such as `["fields", "country"]` once
   * the MCP takes them. Default: none, like the production MCP before it took them.
   */
  toolInputs?: Record<string, string[]>;
  /** Lifetime of an access token in seconds. Default 900. */
  expiresIn?: number;
};

let counter = 0;
const token = (kind: string) => `${kind}-${++counter}-${randomBytes(4).toString("hex")}`;

export function serveAccount(options: Options = {}): FakeAccount {
  const codes = new Map<string, { challenge: string; redirectUri: string; resource: string }>();
  const liveAccess = new Set<string>();
  const liveRefresh = new Set<string>();
  const usedRefresh = new Set<string>();
  let grantRevoked = false;
  let last: { access_token: string; refresh_token: string } | undefined;
  const fake: FakeAccount & { issueCode(params: Record<string, string>): string } = {
    toolLists: 0,
    authorizations: [],
    toolCalls: [],
    refreshes: [],
    revoked: [],
    pages: [],
    expireAccessTokens: () => liveAccess.clear(),
    revokeGrant: () => {
      grantRevoked = true;
      liveRefresh.clear();
    },
    lastTokens: () => last,
    issueCode(params) {
      const code = token("code");
      codes.set(code, { challenge: params.code_challenge!, redirectUri: params.redirect_uri!, resource: params.resource! });
      return code;
    },
  };
  current = fake;

  const issue = () => {
    const pair = { access_token: token("at"), refresh_token: token("rt") };
    liveAccess.add(pair.access_token);
    liveRefresh.add(pair.refresh_token);
    last = pair;
    return HttpResponse.json({
      ...pair,
      token_type: "Bearer",
      expires_in: options.expiresIn ?? 900,
      scope: "lookup:email lookup:phone lookup:ip usage:read",
    });
  };

  network.use(
    http.get(RESOURCE_METADATA, () =>
      HttpResponse.json({ resource: MCP_URL, authorization_servers: [ISSUER], bearer_methods_supported: ["header"] }),
    ),
    http.get(`${ISSUER}/.well-known/oauth-authorization-server`, () =>
      HttpResponse.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/oauth/authorize`,
        token_endpoint: `${ISSUER}/oauth/token`,
        revocation_endpoint: `${ISSUER}/oauth/revoke`,
        code_challenge_methods_supported: ["S256"],
      }),
    ),
    http.post(`${ISSUER}/oauth/token`, async ({ request }) => {
      const form = new URLSearchParams(await request.text());
      const invalid = () => HttpResponse.json({ error: "invalid_grant" }, { status: 400 });
      if (form.get("client_id") !== "abstract-cli") return HttpResponse.json({ error: "invalid_client" }, { status: 401 });
      if (form.get("grant_type") === "authorization_code") {
        const code = codes.get(form.get("code") ?? "");
        if (!code) return invalid();
        codes.delete(form.get("code")!);
        const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
        if (challenge !== code.challenge || form.get("redirect_uri") !== code.redirectUri) return invalid();
        if (form.get("resource") !== code.resource) return HttpResponse.json({ error: "invalid_target" }, { status: 400 });
        return issue();
      }
      if (form.get("grant_type") === "refresh_token") {
        const refresh = form.get("refresh_token") ?? "";
        fake.refreshes.push(refresh);
        // Rotation: a refresh token works once.
        if (grantRevoked || !liveRefresh.has(refresh) || usedRefresh.has(refresh)) return invalid();
        liveRefresh.delete(refresh);
        usedRefresh.add(refresh);
        return issue();
      }
      return HttpResponse.json({ error: "unsupported_grant_type" }, { status: 400 });
    }),
    http.post(`${ISSUER}/oauth/revoke`, async ({ request }) => {
      const form = new URLSearchParams(await request.text());
      const revoked = form.get("token") ?? "";
      fake.revoked.push(revoked);
      liveRefresh.delete(revoked);
      return new HttpResponse(null, { status: 200 });
    }),
    http.get(MCP_URL, () => new HttpResponse(null, { status: 405 })),
    http.delete(MCP_URL, () => new HttpResponse(null, { status: 405 })),
    http.post(MCP_URL, async ({ request }) => {
      const authorization = request.headers.get("authorization");
      if (!authorization?.startsWith("Bearer ") || !liveAccess.has(authorization.slice("Bearer ".length)))
        return new HttpResponse(null, {
          status: 401,
          headers: { "WWW-Authenticate": `Bearer error="invalid_token", resource_metadata="${RESOURCE_METADATA}"` },
        });
      const message = (await request.json()) as { id?: number; method: string; params?: Record<string, unknown> };
      if (message.id === undefined) return new HttpResponse(null, { status: 202 });
      const reply = (body: Record<string, unknown>) => HttpResponse.json({ jsonrpc: "2.0", id: message.id, ...body });
      if (message.method === "initialize")
        return reply({
          result: {
            protocolVersion: message.params?.protocolVersion,
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: "abstract", version: "1.0.0" },
          },
        });
      if (message.method === "tools/list") {
        fake.toolLists += 1;
        return reply({
          result: {
            tools: Object.keys(options.tools ?? {}).map((name) => ({
              name,
              inputSchema: {
                type: "object",
                properties: Object.fromEntries(
                  ["items", ...(options.toolInputs?.[name] ?? [])].map((input) => [input, { type: "string" }]),
                ),
              },
            })),
          },
        });
      }
      if (message.method !== "tools/call") return reply({ error: { code: -32601, message: "Method not found" } });
      const name = String(message.params?.name);
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
      fake.toolCalls.push({ name, args, authorization });
      const tool = options.tools?.[name];
      if (!tool) return reply({ error: { code: -32602, message: `Tool ${name} not found` } });
      const answer = tool(args);
      if ("rpcError" in answer) return reply({ error: answer.rpcError });
      if ("isError" in answer)
        return reply({
          result: {
            isError: true,
            content: [{ type: "text", text: answer.text }],
            ...(answer.code ? { _meta: { "com.abstractapi/error_code": answer.code } } : {}),
          },
        });
      const result = answer.traceId ? { trace_id: answer.traceId, ...(answer.result as object) } : answer.result;
      return reply({ result: { content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result) }] } });
    }),
    // The browser's redirect to the CLI's own loopback server is real.
    http.get(/^http:\/\/(127\.0\.0\.1|localhost):\d+\//, () => passthrough()),
  );
  return fake;
}

/** Sign in to `account` with the browser that clicks Allow, and give it back. */
export async function signIn(account: FakeAccount): Promise<FakeAccount> {
  const result = await runCli(["login"], { browser: browser() });
  expect(result.exitCode, result.stderr).toBe(0);
  return account;
}

let current: (FakeAccount & { issueCode(params: Record<string, string>): string }) | undefined;

/**
 * A browser where the user is signed in and clicks Allow (or `deny`): it reads the authorization
 * request, asks the fake server for a code, and follows the redirect to the CLI's loopback server.
 * Like a real browser it does not wait for the page: the page is in `pages`. `redirect` replaces
 * parameters of the redirect, as a wrong server would.
 */
export function browser(
  choice: "allow" | "deny" = "allow",
  redirect: Record<string, string> = {},
): (url: string) => Promise<boolean> {
  return async (url) => {
    const params = Object.fromEntries(new URL(url).searchParams);
    current!.authorizations.push(params);
    const target = new URL(params.redirect_uri!);
    if (choice === "deny") target.searchParams.set("error", "access_denied");
    else target.searchParams.set("code", current!.issueCode(params));
    target.searchParams.set("state", params.state!);
    target.searchParams.set("iss", ISSUER);
    for (const [name, value] of Object.entries(redirect)) target.searchParams.set(name, value);
    current!.pages.push(open(target));
    return true;
  };
}

/** Load a page as the browser does. */
export async function open(url: URL | string): Promise<BrowserPage> {
  const response = await fetch(url);
  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    csp: response.headers.get("content-security-policy"),
    html: await response.text(),
  };
}

/** A tool answer: a lookup's results, as the MCP gives them. */
export function lookupAnswer(traceId: string, results: unknown[]): ToolAnswer {
  return { traceId, result: { results } };
}

/** The `get_usage` answer for one product. */
export function usage(product: string, fields: Record<string, unknown>): ToolAnswer {
  return {
    result: {
      products: [
        {
          product,
          plan: "Free",
          requests_included: 100,
          requests_used: 0,
          requests_left: 100,
          reset_date: null,
          ...fields,
        },
      ],
    },
  };
}
