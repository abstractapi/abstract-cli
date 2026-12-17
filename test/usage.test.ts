import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { serveAccount, signIn, usage } from "./account-fixtures.js";
import { ALL_KEYS, apiError, KEY_ENV, serveUsage, usageAnswer, USAGE_URL } from "./fixtures.js";
import { network, requestsMade, runCli } from "./harness.js";

/** The product each test key is for. */
const PRODUCT_OF_KEY: Record<string, string> = {
  "test-email-key": "Email Intelligence",
  "test-phone-key": "Phone Intelligence",
  "test-ip-key": "IP Intelligence",
};
const answerFor = (key: string) => HttpResponse.json(usageAnswer(PRODUCT_OF_KEY[key] ?? "unknown"));

describe("abstractapi usage in Key mode", () => {
  it("reads the Usage API with the key in the Authorization header, never in the URL, and prints its answer", async () => {
    const calls = serveUsage(answerFor);

    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result).toEqual({ exitCode: 0, stdout: `${JSON.stringify({ products: [usageAnswer("IP Intelligence")] })}\n`, stderr: "" });
    expect(calls).toEqual([{ url: USAGE_URL, authorization: "Bearer test-ip-key" }]);
  });

  it("shows plan, requests, reset date and rate limit in a terminal, one line per product with a key", async () => {
    serveUsage(answerFor);

    const result = await runCli(["usage"], { env: ALL_KEYS, terminal: true });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe(
      ["Email Intelligence", "Phone Intelligence", "IP Intelligence"]
        .map(
          (name) =>
            `${name.padEnd(19)}  Starter: 250 of 10000 requests used, 9750 left, period started 2026-12-03, resets 2027-01-03, 50 requests per second\n`,
        )
        .join(""),
    );
  });

  it("reads every product whose key is set, each with its own key, in product order", async () => {
    const calls = serveUsage(answerFor);

    const result = await runCli(["usage", "--json"], { env: ALL_KEYS });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).products.map((entry: { product: string }) => entry.product)).toEqual([
      "Email Intelligence",
      "Phone Intelligence",
      "IP Intelligence",
    ]);
    expect(calls.map((call) => call.authorization).sort()).toEqual(
      ["Bearer test-email-key", "Bearer test-ip-key", "Bearer test-phone-key"],
    );
  });

  it("exits 2 naming the product and the key when the only key is refused", async () => {
    serveUsage(() => apiError(401, "unauthorized"));

    const result = await runCli(["usage"], { env: { [KEY_ENV.phone]: "test-phone-key" } });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr).error).toEqual({
      code: "unauthorized",
      message: expect.stringMatching(/^Phone Intelligence refused the API key in ABSTRACT_PHONE_INTELLIGENCE_API_KEY\./),
      retryable: false,
      retry_after: null,
    });
  });

  it("with several keys, shows the others and the refused one's error, and exits 6", async () => {
    serveUsage((key) => (key === "test-email-key" ? apiError(401, "unauthorized") : answerFor(key)));

    const json = await runCli(["usage"], { env: ALL_KEYS });
    const readable = await runCli(["usage"], { env: { ...ALL_KEYS }, terminal: true });

    expect(json.exitCode).toBe(6);
    const products = JSON.parse(json.stdout).products;
    expect(products[0]).toEqual({
      product: "Email Intelligence",
      error: { code: "unauthorized", message: expect.stringContaining(KEY_ENV.email), retryable: false, retry_after: null },
    });
    expect(products.slice(1)).toEqual([usageAnswer("Phone Intelligence"), usageAnswer("IP Intelligence")]);
    expect(readable.exitCode).toBe(6);
    expect(readable.stdout).not.toContain("Email Intelligence");
    expect(readable.stderr).toMatch(/^Email Intelligence: Error: Email Intelligence refused the API key in ABSTRACT_EMAIL_INTELLIGENCE_API_KEY/);
  });

  it("waits the Retry-After of a 429, then asks again", async () => {
    const calls = serveUsage((key, call) =>
      call === 1
        ? HttpResponse.json(
            { error: { message: "Too many usage checks.", code: "too_many_requests", details: null } },
            { status: 429, headers: { "Retry-After": "0" } },
          )
        : answerFor(key),
    );

    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(result.stdout).products).toEqual([usageAnswer("IP Intelligence")]);
  });

  it("exits 4 with the wait when the 429s go on", async () => {
    const calls = serveUsage(() =>
      HttpResponse.json(
        { error: { message: "Too many usage checks.", code: "too_many_requests", details: null } },
        { status: 429, headers: { "Retry-After": "0" } },
      ),
    );

    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result.exitCode).toBe(4);
    expect(calls).toHaveLength(3);
    expect(JSON.parse(result.stderr).error).toMatchObject({ code: "too_many_requests", retryable: true, retry_after: 0 });
  });

  it("signed in, reads the products with a key from the Usage API and the others from the sign-in", async () => {
    const account = await signIn(
      serveAccount({
        tools: {
          get_usage: () => ({
            result: {
              products: [
                { product: "Email Intelligence", plan: "Free", requests_included: 100, requests_used: 1, requests_left: 99, reset_date: null, rate_limit: 1 },
                { product: "IP Intelligence", plan: "Free", requests_included: 100, requests_used: 2, requests_left: 98, reset_date: null, rate_limit: 1 },
              ],
            },
          }),
        },
      }),
    );
    serveUsage(answerFor);

    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).products).toEqual([
      { product: "Email Intelligence", plan: "Free", requests_included: 100, requests_used: 1, requests_left: 99, reset_date: null, rate_limit: 1 },
      usageAnswer("IP Intelligence"),
    ]);
    expect(account.toolCalls.map((call) => call.name)).toEqual(["get_usage"]);
  });

  it("says a free plan does not renew, in a terminal", async () => {
    serveUsage(() =>
      HttpResponse.json(usageAnswer("IP Intelligence", { plan: "Free", period_start: null, reset_date: null, renews: false, rate_limit: 1 })),
    );

    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" }, terminal: true });

    expect(result.stdout).toBe("IP Intelligence      Free: 250 of 10000 requests used, 9750 left, does not renew, 1 request per second\n");
  });

  it("exits 5 with upstream_error, not an HTTP status, when the answer cannot be read", async () => {
    serveUsage(() => new HttpResponse("<html>", { status: 200, headers: { "Content-Type": "text/html" } }));

    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result.exitCode).toBe(5);
    expect(JSON.parse(result.stderr).error).toMatchObject({
      code: "upstream_error",
      message: "The usage check of IP Intelligence gave an answer the CLI cannot read. Try it again in a minute.",
    });
  });

  it("never sends the key of a product pointed at another server to the production Usage API", async () => {
    const result = await runCli(["usage"], {
      env: { [KEY_ENV.ip]: "test-ip-key", ABSTRACT_IP_INTELLIGENCE_API_URL: "https://ip.example.test/v1/" },
    });

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error).toMatchObject({
      code: "invalid_usage",
      message: expect.stringContaining("Set ABSTRACT_USAGE_API_URL"),
    });
    expect(requestsMade()).toEqual([]);
  });

  it("sends it to the Usage API that ABSTRACT_USAGE_API_URL names", async () => {
    const calls: string[] = [];
    network.use(
      http.get("https://usage.example.test/v1/usage/", ({ request }) => {
        calls.push(request.headers.get("authorization") ?? "");
        return HttpResponse.json(usageAnswer("IP Intelligence"));
      }),
    );

    const result = await runCli(["usage"], {
      env: {
        [KEY_ENV.ip]: "test-ip-key",
        ABSTRACT_IP_INTELLIGENCE_API_URL: "https://ip.example.test/v1/",
        ABSTRACT_USAGE_API_URL: "https://usage.example.test/v1/usage/",
      },
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(calls).toEqual(["Bearer test-ip-key"]);
  });

  it("signed in, still shows the products with a key when the sign-in's usage fails, and exits 6", async () => {
    await signIn(serveAccount({ tools: { get_usage: () => ({ isError: true, text: "The server failed.", code: "upstream_error" }) } }));
    serveUsage(answerFor);

    const result = await runCli(["usage"], { env: { [KEY_ENV.ip]: "test-ip-key" } });

    expect(result.exitCode).toBe(6);
    expect(JSON.parse(result.stdout).products).toEqual([usageAnswer("IP Intelligence")]);
    expect(JSON.parse(result.stderr).error).toMatchObject({ code: "upstream_error" });
  });

  it("exits 2 with no request when no key is set and nobody is signed in", async () => {
    const result = await runCli(["usage"]);

    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stderr).error).toMatchObject({ code: "not_signed_in", message: expect.stringContaining("abstractapi login") });
    expect(requestsMade()).toEqual([]);
  });
});

describe("abstractapi usage signed in", () => {
  it("prints the rate limit get_usage returns, in a terminal", async () => {
    await signIn(serveAccount({ tools: { get_usage: () => usage("IP Intelligence", { rate_limit: 1 }) } }));

    const result = await runCli(["usage"], { terminal: true });

    expect(result.stdout).toBe("IP Intelligence      Free: 0 of 100 requests used, 100 left, 1 request per second\n");
  });

  it("leaves the rate limit out when get_usage has none", async () => {
    await signIn(serveAccount({ tools: { get_usage: () => usage("IP Intelligence", { rate_limit: null }) } }));

    const result = await runCli(["usage"], { terminal: true });

    expect(result.stdout).toBe("IP Intelligence      Free: 0 of 100 requests used, 100 left\n");
  });
});
