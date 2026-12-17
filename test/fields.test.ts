import { HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { browser, lookupAnswer, serveAccount, usage, type FakeAccount } from "./account-fixtures.js";
import { KEY_ENV, serve, serveBulk } from "./fixtures.js";
import { runCli } from "./harness.js";

const lines = (text: string) => text.trimEnd().split("\n").map((line) => JSON.parse(line));
const env = { [KEY_ENV.email]: "test-email-key" };

/** A full answer, with a block the API answered with null. */
const ANSWER = {
  email_address: "john@example.com",
  suggested_correction: null,
  email_deliverability: { status: "deliverable", status_detail: "valid_email" },
  email_quality: { score: 0.8, is_disposable: false },
  email_risk: { address_risk_status: "low" },
  email_breaches: null,
};
const IDENTITY = { email_address: "john@example.com", suggested_correction: null };

/** `--fields`, the paths the API is asked for, and the output: in the answer's key order, the identity fields always in. */
const CASES: [string, string, string[], Record<string, unknown>][] = [
  ["a block", "email_quality", ["email_quality"], { ...IDENTITY, email_quality: ANSWER.email_quality }],
  ["a dot path", "email_deliverability.status", ["email_deliverability.status"], { ...IDENTITY, email_deliverability: { status: "deliverable" } }],
  [
    "a mix, in the answer's key order",
    "email_risk, email_quality.score",
    ["email_risk", "email_quality.score"],
    { ...IDENTITY, email_quality: { score: 0.8 }, email_risk: { address_risk_status: "low" } },
  ],
  [
    "unknown paths",
    "email_quality.score,nope,email_risk.nope",
    ["email_quality.score", "nope", "email_risk.nope"],
    { ...IDENTITY, email_quality: { score: 0.8 } },
  ],
  ["another letter case", " Email_Quality.SCORE ", ["email_quality.score"], { ...IDENTITY, email_quality: { score: 0.8 } }],
  ["a path into a null block", "email_breaches.total_breaches", ["email_breaches.total_breaches"], { ...IDENTITY, email_breaches: null }],
  [
    "a block and a path inside it",
    "email_quality.score,email_quality",
    ["email_quality.score", "email_quality"],
    { ...IDENTITY, email_quality: ANSWER.email_quality },
  ],
  ["only an identity field", "email_address", ["email_address"], IDENTITY],
];

async function signIn(account: FakeAccount) {
  const result = await runCli(["login"], { browser: browser() });
  expect(result.exitCode, result.stderr).toBe(0);
  return account;
}

const emailTool = () => (args: Record<string, unknown>) =>
  lookupAnswer("t", (args.items as string[]).map((item) => ({ input: item, status: "ok", data: { ...ANSWER, email_address: item } })));

describe.each(CASES)("--fields with %s", (_name, fields, paths, expected) => {
  it("goes to the API in Key mode, and the output follows the API's rules", async () => {
    const seen = serve("email", () => HttpResponse.json(ANSWER));

    const result = await runCli(["email", "john@example.com", "--fields", fields], { env });

    expect(result.exitCode, result.stderr).toBe(0);
    // Exact text: the key order is the answer's.
    expect(result.stdout).toBe(`${JSON.stringify(expected)}\n`);
    expect(seen[0]!.query.get("fields")).toBe(paths.join(","));
  });

  it("gives the same output signed in, cut by the CLI when the MCP does not take fields", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_email: emailTool() } }));

    const result = await runCli(["email", "john@example.com", "--fields", fields]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe(`${JSON.stringify(expected)}\n`);
    expect(account.toolCalls.map((call) => call.args)).toEqual([{ items: ["john@example.com"] }]);
  });

  it("gives the same output signed in, and passes fields to the MCP when it takes them", async () => {
    const account = await signIn(serveAccount({ tools: { lookup_email: emailTool() }, toolInputs: { lookup_email: ["fields"] } }));

    const result = await runCli(["email", "john@example.com", "--fields", fields]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe(`${JSON.stringify(expected)}\n`);
    expect(account.toolCalls.map((call) => call.args)).toEqual([{ items: ["john@example.com"], fields: paths }]);
  });
});

describe("--fields on a list", () => {
  it("goes in each bulk call's body, with the fields --summary counts, which the output leaves out", async () => {
    const calls = serveBulk("email");

    const result = await runCli(["email", "a@example.com", "b@example.com", "--fields", "email_quality.score", "--summary"], { env });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(calls.map((call) => call.body.fields)).toEqual([["email_quality.score", "email_deliverability.status"]]);
    const output = lines(result.stdout);
    expect(output.slice(0, 2).map((line) => line.data)).toEqual(
      ["a@example.com", "b@example.com"].map((item) => ({ email_address: item, suggested_correction: null, email_quality: { score: 0.8 } })),
    );
    expect(output[2].summary.counts).toEqual({ email: { deliverable: 2 } });
  });

  it("reads tools/list once per run when signed in", async () => {
    const account = await signIn(
      serveAccount({
        tools: { lookup_email: emailTool(), get_usage: () => usage("Email Intelligence", {}) },
        toolInputs: { lookup_email: ["fields"] },
      }),
    );
    const items = Array.from({ length: 12 }, (_, i) => `user${i}@example.com`);

    const result = await runCli(["email", "--yes", ...items, "--fields", "email_quality"]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(account.toolLists).toBe(1);
    expect(account.toolCalls.filter((call) => call.name === "lookup_email").map((call) => call.args.fields)).toEqual([
      ["email_quality"],
      ["email_quality"],
    ]);
    expect(lines(result.stdout).map((line) => Object.keys(line.data))).toEqual(
      items.map(() => ["email_address", "suggested_correction", "email_quality"]),
    );
  });

  it("is the docs answer cut the same way for every product's identity field", async () => {
    serve("phone");
    serve("ip");

    const phone = await runCli(["phone", "+14159929960", "--fields", "phone_validation.is_valid"], { env: { [KEY_ENV.phone]: "k" } });
    const ip = await runCli(["ip", "8.8.8.8", "--fields", "location.city"], { env: { [KEY_ENV.ip]: "k" } });

    expect(JSON.parse(phone.stdout)).toEqual({ phone_number: "+14159929960", phone_validation: { is_valid: true } });
    expect(JSON.parse(ip.stdout)).toEqual({ ip_address: "8.8.8.8", location: { city: "Mountain View" } });
  });
});
