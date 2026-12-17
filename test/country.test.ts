import { describe, expect, it } from "vitest";
import { browser, lookupAnswer, serveAccount, type FakeAccount } from "./account-fixtures.js";
import { ANSWERS, KEY_ENV, serve, serveBulk } from "./fixtures.js";
import { requestsMade, runCli } from "./harness.js";

const env = { [KEY_ENV.phone]: "test-phone-key" };

async function signIn(account: FakeAccount) {
  const result = await runCli(["login"], { browser: browser() });
  expect(result.exitCode, result.stderr).toBe(0);
  return account;
}

const phoneTool = () => (args: Record<string, unknown>) =>
  lookupAnswer("t", (args.items as string[]).map((item) => ({ input: item, status: "ok", data: ANSWERS.phone(item) })));

describe("abstractapi phone --country", () => {
  it("sends the country, in upper case, with one number", async () => {
    const seen = serve("phone");

    const result = await runCli(["phone", "--country", "us", "4155552671"], { env });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(seen.map((call) => [call.item, call.query.get("country")])).toEqual([["4155552671", "US"]]);
  });

  it("sends one country for a whole list in its bulk call", async () => {
    const calls = serveBulk("phone");

    const result = await runCli(["phone", "4155552671", "4155552672", "--country", "US"], { env });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(calls.map((call) => [call.items, call.body.country])).toEqual([[["4155552671", "4155552672"], "US"]]);
  });

  it.each(["XX", "USA", "u", ""])("exits 1 with no request for '%s'", async (country) => {
    const result = await runCli(["phone", "--country", country, "4155552671"], { env });

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error).toMatchObject({ code: "invalid_usage", message: expect.stringContaining("ISO 3166-1 alpha-2") });
    expect(requestsMade()).toEqual([]);
  });

  it("is an option of phone only", async () => {
    const result = await runCli(["email", "--country", "US", "john@example.com"], { env: { [KEY_ENV.email]: "k" } });

    expect(result.exitCode).toBe(1);
    expect(requestsMade()).toEqual([]);
  });

  it("signed in, exits 1 before any lookup when the MCP does not take a country", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_phone: phoneTool() } }));

    const result = await runCli(["phone", "--country", "US", "4155552671"]);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error).toMatchObject({
      code: "invalid_usage",
      message: expect.stringContaining("--country needs a product key for now"),
    });
    expect(account.toolLists).toBe(1);
    expect(account.toolCalls).toEqual([]);
  });

  it("signed in, passes the country to the MCP when it takes one", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_phone: phoneTool() }, toolInputs: { lookup_phone: ["country"] } }));

    const result = await runCli(["phone", "--country", "gb", "02079460000"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(account.toolCalls.map((call) => call.args)).toEqual([{ items: ["02079460000"], country: "GB" }]);
  });
});
