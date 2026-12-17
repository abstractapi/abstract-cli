import { statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { configFolder, requestsMade, runCli } from "./harness.js";
import { ALL_KEYS, ANSWERS, apiError, KEY_ENV, serve } from "./fixtures.js";

describe("abstractapi check", () => {
  it("prints each product's answer as-is, keyed by product", async () => {
    serve("email");
    serve("phone");
    serve("ip");

    const result = await runCli(["check", "--email", "john@example.com", "--phone", "+14159929960", "--ip", "8.8.8.8"], {
      env: ALL_KEYS,
    });

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      email: ANSWERS.email("john@example.com"),
      phone: ANSWERS.phone("+14159929960"),
      ip: ANSWERS.ip("8.8.8.8"),
    });
  });

  it("gives a failed lookup an error object, and exits 6", async () => {
    serve("email", () => apiError(422, "quota_reached"));
    serve("ip");

    const result = await runCli(["check", "--email", "john@example.com", "--ip", "8.8.8.8", "--phone", "+14159929960"], {
      env: { [KEY_ENV.email]: "k1", [KEY_ENV.ip]: "k2" },
    });

    expect(result.exitCode).toBe(6);
    const answers = JSON.parse(result.stdout);
    expect(answers.email.error.code).toBe("quota_reached");
    expect(answers.phone.error.code).toBe("not_signed_in");
    expect(answers.ip).toEqual(ANSWERS.ip("8.8.8.8"));
  });

  it("sends --fields to each API, and keeps only those fields and each item's own in each answer", async () => {
    const email = serve("email");
    const ip = serve("ip");

    const result = await runCli(
      ["check", "--email", "john@example.com", "--ip", "8.8.8.8", "--fields", "email_deliverability.status,security.is_vpn"],
      { env: ALL_KEYS },
    );

    expect(JSON.parse(result.stdout)).toEqual({
      email: { email_address: "john@example.com", suggested_correction: null, email_deliverability: { status: "deliverable" } },
      ip: { ip_address: "8.8.8.8", security: { is_vpn: false } },
    });
    expect(email[0]!.query.get("fields")).toBe("email_deliverability.status,security.is_vpn");
    expect(ip[0]!.query.get("fields")).toBe("email_deliverability.status,security.is_vpn");
  });

  it("shows each Readable view in a terminal", async () => {
    serve("email");
    serve("ip");

    const result = await runCli(["check", "--email", "john@example.com", "--ip", "8.8.8.8"], {
      env: { ...ALL_KEYS, NO_COLOR: "1" },
      terminal: true,
    });

    expect(result.stdout).toContain("Email Intelligence: john@example.com\n");
    expect(result.stdout).toContain("IP Intelligence: 8.8.8.8\n");
  });

  it("needs at least one item", async () => {
    const result = await runCli(["check"], { env: ALL_KEYS });

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error.code).toBe("invalid_usage");
  });
});

describe("abstractapi login --with-key", () => {
  it("saves a key from stdin, and lookups then use it", async () => {
    const seen = serve("ip");

    const login = await runCli(["login", "--with-key", "--product", "ip"], { stdin: "saved-ip-key\n" });
    const lookup = await runCli(["ip", "8.8.8.8"]);

    expect(login.exitCode).toBe(0);
    expect(JSON.parse(login.stdout)).toEqual({ product: "ip", saved_to: expect.stringContaining(configFolder()), env_wins: false });
    expect(login.stdout).not.toContain("saved-ip-key");
    expect(lookup.exitCode).toBe(0);
    expect(seen[0]!.headers.get("authorization")).toBe("Bearer saved-ip-key");
  });

  it.skipIf(process.platform === "win32")("keeps the key in a file only its owner can read", async () => {
    const login = await runCli(["login", "--with-key", "--product", "ip"], { stdin: "saved-ip-key\n" });

    expect(statSync(JSON.parse(login.stdout).saved_to).mode & 0o777).toBe(0o600);
  });

  it("lets the environment's key win over the saved key", async () => {
    const seen = serve("ip");

    await runCli(["login", "--with-key", "--product", "ip"], { stdin: "saved-ip-key\n" });
    await runCli(["ip", "8.8.8.8"], { env: { [KEY_ENV.ip]: "env-ip-key" } });

    expect(seen[0]!.headers.get("authorization")).toBe("Bearer env-ip-key");
  });

  it.each([
    ["without --with-key", ["login", "--product", "ip"], "key\n"],
    ["without --product", ["login", "--with-key"], "key\n"],
    ["with an unknown product", ["login", "--with-key", "--product", "fax"], "key\n"],
    ["with no key on stdin", ["login", "--with-key", "--product", "ip"], ""],
  ])("is a usage error %s", async (_name, argv, stdin) => {
    const result = await runCli(argv, { stdin });

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error.code).toBe("invalid_usage");
  });
});

describe("abstractapi whoami and logout", () => {
  it("shows where each product's key comes from, and never the key", async () => {
    await runCli(["login", "--with-key", "--product", "phone"], { stdin: "saved-phone-key\n" });

    const result = await runCli(["whoami"], { env: { [KEY_ENV.email]: "env-email-key" } });

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      account: { signed_in: false, credentials_store: null },
      email: { mode: "key", key_from: KEY_ENV.email },
      phone: { mode: "key", key_from: "saved" },
      ip: { mode: null, key_from: null },
    });
    expect(result.stdout).not.toContain("-key\"");
    expect(requestsMade()).toEqual([]);
  });

  it("logout removes the saved keys", async () => {
    await runCli(["login", "--with-key", "--product", "ip"], { stdin: "saved-ip-key\n" });

    const logout = await runCli(["logout"]);
    const lookup = await runCli(["ip", "8.8.8.8"]);

    expect(JSON.parse(logout.stdout)).toEqual({ removed: true, revoked: false });
    expect(lookup.exitCode).toBe(2);
    expect(requestsMade()).toEqual([]);
  });
});
