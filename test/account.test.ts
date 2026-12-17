import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ANSWERS, KEY_ENV, serve } from "./fixtures.js";
import { http, HttpResponse } from "msw";
import {
  browser,
  ISSUER,
  lookupAnswer,
  MCP_URL,
  open,
  serveAccount,
  usage,
  type BrowserPage,
  type FakeAccount,
} from "./account-fixtures.js";
import { configFolder, keychainOfTest, network, requestsMade, runCli } from "./harness.js";

const lines = (text: string) => text.trimEnd().split("\n").map((line) => JSON.parse(line));
const credentialsFile = () => join(configFolder(), "abstractapi", "credentials.json");
const savedFile = () => {
  try {
    return readFileSync(credentialsFile(), "utf8");
  } catch {
    return "";
  }
};

/** `lookup_ip` that answers each item with the docs example, as the MCP does. */
const ipTool = (traceId = "trace-1") => (args: Record<string, unknown>) =>
  lookupAnswer(
    traceId,
    (args.items as string[]).map((item) => ({ input: item, status: "ok", data: ANSWERS.ip(item) })),
  );

async function signIn(account: FakeAccount, options: { keychain?: null } = {}) {
  const result = await runCli(["login"], { browser: browser(), ...options });
  expect(result.exitCode, result.stderr).toBe(0);
  return account;
}

describe("abstractapi login", () => {
  it("signs in with the browser: PKCE S256 on a loopback port, as the abstract-cli client, for the MCP", async () => {
    const account = serveAccount();

    const result = await runCli(["login"], { browser: browser() });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ signed_in: true, credentials_store: "keychain" });
    const [request] = account.authorizations;
    expect(request).toMatchObject({
      response_type: "code",
      client_id: "abstract-cli",
      code_challenge_method: "S256",
      resource: MCP_URL,
      scope: "lookup:email lookup:phone lookup:ip usage:read",
    });
    expect(request!.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(request!.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(request!.state!.length).toBeGreaterThanOrEqual(16);
    expect(new URL(request!.redirect_uri!).port).not.toBe("0");
  });

  it("keeps the tokens in the OS keychain, never in the credentials file", async () => {
    const account = await signIn(serveAccount());

    const tokens = account.lastTokens()!;
    expect(await keychainOfTest().get(MCP_URL)).toContain(tokens.refresh_token);
    expect(savedFile()).not.toContain(tokens.refresh_token);
    expect(savedFile()).not.toContain(tokens.access_token);
  });

  it("prints the sign-in URL on stderr when it cannot open a browser, and still signs in", async () => {
    serveAccount();
    const userOpensIt = browser();

    const result = await runCli(["login"], { browser: async (url) => (await userOpensIt(url), false) });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stderr).toContain(`${ISSUER}/oauth/authorize?`);
  });

  it("exits 2 with not_signed_in when the user denies the request in the browser", async () => {
    serveAccount();

    const result = await runCli(["login"], { browser: browser("deny") });

    expect(result.exitCode).toBe(2);
    const [url, error] = lines(result.stderr);
    expect(url).toEqual({ sign_in_url: expect.stringContaining(`${ISSUER}/oauth/authorize?`), browser_opened: true });
    expect(error.error.code).toBe("not_signed_in");
    expect(await keychainOfTest().get(MCP_URL)).toBeUndefined();
  });

  it("falls back to a file only its owner can read when the machine has no keychain", async () => {
    const account = serveAccount({ tools: { lookup_ip: ipTool() } });

    const login = await runCli(["login"], { browser: browser(), keychain: null });
    const lookup = await runCli(["ip", "8.8.8.8"], { keychain: null });

    expect(login.exitCode, login.stderr).toBe(0);
    expect(JSON.parse(login.stdout)).toEqual({ signed_in: true, credentials_store: "file" });
    expect(savedFile()).toContain(account.lastTokens()!.refresh_token);
    if (process.platform !== "win32") expect(statSync(credentialsFile()).mode & 0o777).toBe(0o600);
    expect(lookup.exitCode, lookup.stderr).toBe(0);
  });
});

/** The page's title, heading and message, as text. */
function shown(page: BrowserPage) {
  const text = (pattern: RegExp) =>
    page.html
      .match(pattern)?.[1]
      ?.replace(/<[^>]+>/g, "")
      .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
  return {
    status: page.status,
    title: text(/<title>([^<]*)<\/title>/),
    heading: text(/<h1>([^<]*)<\/h1>/),
    message: text(/<p>(.*?)<\/p>/),
  };
}

describe("abstractapi login: the page in the browser", () => {
  it("says the user is signed in, on a self-contained page that loads nothing", async () => {
    const account = serveAccount();

    const result = await runCli(["login"], { browser: browser() });

    expect(result.exitCode, result.stderr).toBe(0);
    const page = await account.pages[0]!;
    expect(shown(page)).toEqual({
      status: 200,
      title: "You are signed in · Abstract CLI",
      heading: "You are signed in",
      message: "You can close this tab and go back to the terminal.",
    });
    expect(page.contentType).toBe("text/html; charset=utf-8");
    expect(page.csp).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    expect(page.html).not.toMatch(/<script|<link rel="stylesheet"|\b(src|href)="https?:/);
  });

  it("says the sign-in was canceled when the user denies the request", async () => {
    const account = serveAccount();

    const result = await runCli(["login"], { browser: browser("deny") });

    expect(result.exitCode).toBe(2);
    expect(shown(await account.pages[0]!)).toEqual({
      status: 400,
      title: "Sign-in canceled · Abstract CLI",
      heading: "Sign-in canceled",
      message: "You did not allow the Abstract CLI. Nothing was saved. You can close this tab.",
    });
  });

  it("shows the sign-in server's error code, escaped", async () => {
    const account = serveAccount();

    const result = await runCli(["login"], { browser: browser("deny", { error: "<b>invalid_scope</b>" }) });

    expect(result.exitCode).toBe(2);
    const page = await account.pages[0]!;
    expect(shown(page)).toEqual({
      status: 400,
      title: "The sign-in did not finish · Abstract CLI",
      heading: "The sign-in did not finish",
      message: "The sign-in failed (<b>invalid_scope</b>). Run abstractapi login again.",
    });
    expect(page.html).not.toContain("<b>");
  });

  it("refuses an answer from another server, on the page and in the terminal", async () => {
    const account = serveAccount();

    const result = await runCli(["login"], { browser: browser("allow", { iss: "https://evil.example" }) });

    expect(result.exitCode).toBe(2);
    expect(lines(result.stderr)[1].error.code).toBe("not_signed_in");
    expect(shown(await account.pages[0]!)).toMatchObject({
      status: 400,
      heading: "The sign-in did not finish",
      message: "The sign-in answer came from another server. Nothing was saved. Run abstractapi login again.",
    });
  });

  it("waits for the token exchange and shows its failure", async () => {
    const account = serveAccount();
    network.use(http.post(`${ISSUER}/oauth/token`, () => HttpResponse.json({ error: "server_error" }, { status: 500 })));

    const result = await runCli(["login"], { browser: browser() });

    expect(result.exitCode).not.toBe(0);
    expect(shown(await account.pages[0]!)).toEqual({
      status: 502,
      title: "The sign-in did not finish · Abstract CLI",
      heading: "The sign-in did not finish",
      message: "The Abstract API sign-in server refused the request (HTTP 500). Try again in a moment.",
    });
    expect(await keychainOfTest().get(MCP_URL)).toBeUndefined();
  });

  it("refuses a callback with another state and another path, and keeps waiting for the real one", async () => {
    const account = serveAccount();
    const userSignsIn = browser();
    const strays: BrowserPage[] = [];

    const result = await runCli(["login"], {
      browser: async (url) => {
        const loopback = new URL(new URL(url).searchParams.get("redirect_uri")!);
        strays.push(await open(new URL("/callback?state=not-this-one&code=stolen", loopback)));
        strays.push(await open(new URL("/favicon.ico", loopback)));
        return userSignsIn(url);
      },
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(strays.map(shown)).toEqual([
      {
        status: 400,
        title: "This link is not for this sign-in · Abstract CLI",
        heading: "This link is not for this sign-in",
        message: "It does not match the sign-in waiting in your terminal. Go back to the terminal and open the link it shows.",
      },
      {
        status: 404,
        title: "Page not found · Abstract CLI",
        heading: "Page not found",
        message: "This page only finishes a sign-in. Go back to the terminal.",
      },
    ]);
    expect(shown(await account.pages[0]!).status).toBe(200);
  });
});

describe("Account mode lookups", () => {
  it("looks up one item through the MCP: the REST JSON as-is on stdout, the trace id on stderr", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_ip: ipTool("trace-42") } }));

    const result = await runCli(["ip", "8.8.8.8"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe(`${JSON.stringify(ANSWERS.ip("8.8.8.8"))}\n`);
    expect(lines(result.stderr)).toEqual([{ trace_id: "trace-42" }]);
    expect(account.toolCalls).toEqual([
      { name: "lookup_ip", args: { items: ["8.8.8.8"] }, authorization: `Bearer ${account.lastTokens()!.access_token}` },
    ]);
  });

  it("sends a list in groups of 10 and prints one JSON line per item, in input order", async () => {
    const account = await signIn(
      serveAccount({ tools: { lookup_ip: ipTool(), get_usage: () => usage("IP Intelligence", { requests_left: 100 }) } }),
    );
    const ips = Array.from({ length: 12 }, (_, i) => `10.0.0.${i + 1}`);

    const result = await runCli(["ip", "--yes", ...ips]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(lines(result.stdout)).toEqual(ips.map((ip) => ({ input: ip, status: "ok", data: ANSWERS.ip(ip) })));
    expect(account.toolCalls.map((call) => [call.name, (call.args.items as string[] | undefined)?.length])).toEqual([
      ["get_usage", undefined],
      ["lookup_ip", 10],
      ["lookup_ip", 2],
    ]);
  });

  it("gives a refused item its MCP error code, and exits 6 for the list", async () => {
    await signIn(
      serveAccount({
        tools: {
          get_usage: () => usage("IP Intelligence", {}),
          lookup_ip: (args) =>
            lookupAnswer("t", [
              { input: (args.items as string[])[0], status: "ok", data: ANSWERS.ip("8.8.8.8") },
              { input: (args.items as string[])[1], status: "error", error: { code: "invalid_input", message: "This is not an IP address." } },
            ]),
        },
      }),
    );

    const result = await runCli(["ip", "8.8.8.8", "nope"]);

    expect(result.exitCode).toBe(6);
    expect(lines(result.stdout)[1]).toEqual({
      input: "nope",
      status: "error",
      error: { code: "invalid_input", message: "This is not an IP address.", retryable: false, retry_after: null },
    });
  });

  it("keeps not_sent, an item the MCP did not send, as a retryable rate-limit error", async () => {
    await signIn(
      serveAccount({
        tools: {
          get_usage: () => usage("IP Intelligence", {}),
          lookup_ip: (args) =>
            lookupAnswer("t", [
              { input: (args.items as string[])[0], status: "ok", data: ANSWERS.ip("8.8.8.8") },
              { input: (args.items as string[])[1], status: "error", error: { code: "not_sent", message: "This item was not sent." } },
            ]),
        },
      }),
    );

    const result = await runCli(["ip", "8.8.8.8", "1.1.1.1"]);

    expect(lines(result.stdout)[1].error).toEqual({ code: "not_sent", message: "This item was not sent.", retryable: true, retry_after: null });
  });

  it("exits 3 before any lookup when a free plan has fewer requests left than the list", async () => {
    const account = await signIn(
      serveAccount({
        tools: { lookup_ip: ipTool(), get_usage: () => usage("IP Intelligence", { requests_left: 1, reset_date: null }) },
      }),
    );

    const result = await runCli(["ip", "8.8.8.8", "1.1.1.1"]);

    expect(result.exitCode).toBe(3);
    expect(JSON.parse(result.stderr).error.code).toBe("quota_reached");
    expect(account.toolCalls.map((call) => call.name)).toEqual(["get_usage"]);
  });

  it("runs a list on a paid plan with no requests left: overage may still answer, and a hard limit refuses item by item", async () => {
    const account = await signIn(
      serveAccount({
        tools: {
          lookup_ip: ipTool(),
          get_usage: () => usage("IP Intelligence", { plan: "Starter", requests_left: 0, reset_date: "2027-01-01" }),
        },
      }),
    );

    const result = await runCli(["ip", "8.8.8.8", "1.1.1.1"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(account.toolCalls.map((call) => call.name)).toEqual(["get_usage", "lookup_ip"]);
  });

  it("names the MCP's code when the whole call fails, such as no API key for the product (exit 3)", async () => {
    await signIn(
      serveAccount({
        tools: {
          lookup_email: () => ({
            isError: true,
            code: "no_api_key",
            text: "Your Abstract API account has no Email Intelligence API key.",
          }),
        },
      }),
    );

    const result = await runCli(["email", "john@example.com"]);

    expect(result.exitCode).toBe(3);
    expect(JSON.parse(result.stderr).error).toEqual({
      code: "no_api_key",
      message: "Your Abstract API account has no Email Intelligence API key.",
      retryable: false,
      retry_after: null,
    });
  });

  it("shows the message of a failed call that answers JSON, not the JSON", async () => {
    await signIn(
      serveAccount({
        tools: {
          lookup_email: () => ({
            isError: true,
            code: "no_api_key",
            text: JSON.stringify({
              trace_id: "t-1",
              error: { code: "no_api_key", message: "Your Abstract API account has no Email Intelligence API key." },
            }),
          }),
        },
      }),
    );

    const result = await runCli(["email", "john@example.com"]);

    expect(result.exitCode).toBe(3);
    expect(JSON.parse(result.stderr).error.message).toBe("Your Abstract API account has no Email Intelligence API key.");
  });

  it("exits 5 with cli_outdated when the MCP no longer knows the tool", async () => {
    await signIn(serveAccount({ tools: {} }));

    const result = await runCli(["phone", "+14159929960"]);

    expect(result.exitCode).toBe(5);
    expect(JSON.parse(result.stderr).error.code).toBe("cli_outdated");
  });
});

describe("Account mode credentials", () => {
  it("chooses Key mode when the product's key is set, even when signed in", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_ip: ipTool() } }));
    const seen = serve("ip");

    const result = await runCli(["ip", "8.8.8.8"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(seen).toHaveLength(1);
    expect(account.toolCalls).toEqual([]);
  });

  it("exits 2 and says to run `abstractapi login` with neither a key nor a sign-in", async () => {
    const result = await runCli(["ip", "8.8.8.8"]);

    expect(result.exitCode).toBe(2);
    const error = JSON.parse(result.stderr).error;
    expect(error.code).toBe("not_signed_in");
    expect(error.message).toContain("abstractapi login");
    expect(requestsMade()).toEqual([]);
  });

  it("refreshes an expired access token once, and keeps the rotated refresh token", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_ip: ipTool() } }));
    const first = account.lastTokens()!;
    account.expireAccessTokens();

    const one = await runCli(["ip", "8.8.8.8"]);
    const second = account.lastTokens()!;
    const two = await runCli(["ip", "1.1.1.1"]);

    expect(one.exitCode, one.stderr).toBe(0);
    expect(two.exitCode, two.stderr).toBe(0);
    expect(account.refreshes).toEqual([first.refresh_token]);
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(await keychainOfTest().get(MCP_URL)).toContain(second.refresh_token);
  });

  it("refreshes before the call when the access token has expired by its own clock", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_ip: ipTool() }, expiresIn: 0 }));

    const result = await runCli(["ip", "8.8.8.8"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(account.refreshes).toHaveLength(1);
    expect(account.toolCalls[0]!.authorization).toBe(`Bearer ${account.lastTokens()!.access_token}`);
  });

  it("refreshes once for `check`, whose products run at the same time", async () => {
    const account = await signIn(
      serveAccount({
        tools: {
          lookup_ip: ipTool(),
          lookup_email: (args) =>
            lookupAnswer("t", (args.items as string[]).map((item) => ({ input: item, status: "ok", data: ANSWERS.email(item) }))),
        },
        expiresIn: 0,
      }),
    );

    const result = await runCli(["check", "--email", "john@example.com", "--ip", "8.8.8.8"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(account.refreshes).toHaveLength(1);
  });

  it("exits 2 and says to sign in again when the refresh token no longer works", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_ip: ipTool() } }));
    account.expireAccessTokens();
    account.revokeGrant();

    const result = await runCli(["ip", "8.8.8.8"]);

    expect(result.exitCode).toBe(2);
    const error = JSON.parse(result.stderr).error;
    expect(error.code).toBe("not_signed_in");
    expect(error.message).toContain("abstractapi login");
  });

  it("logout revokes the refresh token at the sign-in server and removes the credentials", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_ip: ipTool() } }));
    const tokens = account.lastTokens()!;

    const logout = await runCli(["logout"]);
    const after = await runCli(["ip", "8.8.8.8"]);

    expect(logout.exitCode, logout.stderr).toBe(0);
    expect(JSON.parse(logout.stdout)).toEqual({ removed: true, revoked: true });
    expect(account.revoked).toEqual([tokens.refresh_token]);
    expect(await keychainOfTest().get(MCP_URL)).toBeUndefined();
    expect(after.exitCode).toBe(2);
  });

  it("whoami shows the account and each product's mode, and no token", async () => {
    const account = await signIn(serveAccount());

    const result = await runCli(["whoami"], { env: { [KEY_ENV.email]: "test-email-key" } });

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      account: { signed_in: true, credentials_store: "keychain" },
      email: { mode: "key", key_from: KEY_ENV.email },
      phone: { mode: "account", key_from: null },
      ip: { mode: "account", key_from: null },
    });
    expect(result.stdout).not.toContain(account.lastTokens()!.access_token);
  });
});

describe("abstractapi usage and docs search", () => {
  it("usage prints every field get_usage returns, as-is", async () => {
    const answer = usage("IP Intelligence", { rate_limit: 1 });
    await signIn(serveAccount({ tools: { get_usage: () => answer } }));

    const result = await runCli(["usage"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual((answer as { result: unknown }).result);
  });

  it("usage is one line per product in a terminal, and JSON with --json", async () => {
    const answer = usage("IP Intelligence", { requests_used: 5, requests_left: 95 });
    await signIn(serveAccount({ tools: { get_usage: () => answer } }));

    const readable = await runCli(["usage"], { terminal: true });
    const json = await runCli(["usage", "--json"], { terminal: true });

    expect(readable.stdout).toBe("IP Intelligence      Free: 5 of 100 requests used, 95 left\n");
    expect(JSON.parse(json.stdout)).toEqual((answer as { result: unknown }).result);
  });

  it("usage needs Account mode: with only a key, it says to sign in and exits 2", async () => {
    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stderr).error.message).toContain("abstractapi login");
    expect(requestsMade()).toEqual([]);
  });

  it("docs search calls docs_search with the query and prints its text", async () => {
    const account = await signIn(
      serveAccount({ tools: { docs_search: () => ({ result: "## Email Intelligence\nis_disposable (boolean): …" }) } }),
    );

    const result = await runCli(["docs", "search", "disposable", "email"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ text: "## Email Intelligence\nis_disposable (boolean): …" });
    expect(account.toolCalls.map((call) => [call.name, call.args])).toEqual([["docs_search", { query: "disposable email" }]]);
  });
});
