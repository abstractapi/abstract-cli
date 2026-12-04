import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { requestsMade, runCli } from "./harness.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

describe("abstractapi", () => {
  it("prints its version", async () => {
    const result = await runCli(["--version"]);

    expect(result).toEqual({ exitCode: 0, stdout: `${version}\n`, stderr: "" });
  });

  it("prints help with no arguments, and makes no request", async () => {
    const result = await runCli([]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage: abstractapi");
    expect(result.stdout).toContain("Check email addresses, phone numbers and IP addresses");
    expect(result.stderr).toBe("");
    expect(requestsMade()).toEqual([]);
  });

  it("prints help for --help", async () => {
    const result = await runCli(["--help"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("-v, --version");
  });

  describe("an unknown command", () => {
    it("is a usage error, as JSON on stderr when stdout is not a terminal", async () => {
      const result = await runCli(["frobnicate"]);

      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr)).toEqual({
        error: {
          code: "invalid_usage",
          message: expect.stringContaining("abstractapi --help"),
          retryable: false,
          retry_after: null,
        },
      });
    });

    it("is a readable line on stderr in a terminal", async () => {
      const result = await runCli(["frobnicate"], { terminal: true });

      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe(
        "Error: unknown command 'frobnicate'. Run `abstractapi --help` to see the commands and options.\n",
      );
    });
  });

  it("refuses an unknown option as a usage error", async () => {
    const result = await runCli(["--frobnicate"]);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error.code).toBe("invalid_usage");
  });
});
