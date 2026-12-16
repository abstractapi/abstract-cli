import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { run } from "../src/cli.js";
import type { Keychain } from "../src/io.js";

/**
 * The network, mocked at HTTP. Every request a test does not expect fails the test, so a
 * command that should make no request proves it.
 */
export const network = setupServer();
const requests: string[] = [];
network.events.on("request:start", ({ request }) => requests.push(`${request.method} ${request.url}`));

/** Each test gets its own config folder, so no test reads or writes the real saved keys. */
let configHome = "";
/** Each test gets its own keychain in memory: runs in one test share it, as they share the real one. */
let testKeychain: Keychain;
beforeEach(() => {
  configHome = mkdtempSync(join(tmpdir(), "abstractapi-config-"));
  const entries = new Map<string, string>();
  testKeychain = {
    get: async (account) => entries.get(account),
    set: async (account, value) => void entries.set(account, value),
    delete: async (account) => void entries.delete(account),
  };
});

/** This test's keychain, as the CLI's runs see it. */
export function keychainOfTest(): Keychain {
  return testKeychain;
}

beforeAll(() => network.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  network.resetHandlers();
  requests.length = 0;
  rmSync(configHome, { recursive: true, force: true });
});

/** This test's config folder: `XDG_CONFIG_HOME` of every run. */
export function configFolder(): string {
  return configHome;
}

/** What the running CLI has written to stdout so far: a handler reads it to see what came before its request. */
let liveStdout = "";
export function stdoutSoFar(): string {
  return liveStdout;
}
afterAll(() => network.close());

/** The requests the CLI made in this test, as `METHOD url`. */
export function requestsMade(): readonly string[] {
  return [...requests];
}

export type RunOptions = {
  env?: Record<string, string | undefined>;
  /** Text on stdin. Without it, stdin is empty. */
  stdin?: string;
  /** True when a person reads stdout and stdin (a terminal). Default: false, like a script or an agent. */
  terminal?: boolean;
  /** The user's browser. Without it, the CLI cannot open one and prints the URL. */
  browser?: (url: string) => Promise<boolean>;
  /** The OS keychain; null for a machine without one. Default: an empty one in memory. */
  keychain?: Keychain | null;
};

export type RunResult = { exitCode: number; stdout: string; stderr: string };

/** Run the CLI as a user does: arguments, environment and stdin in; stdout, stderr and exit code out. */
export async function runCli(argv: string[], options: RunOptions = {}): Promise<RunResult> {
  const terminal = options.terminal ?? false;
  const stdin = Object.assign(new PassThrough(), { isTTY: terminal });
  const stdout = Object.assign(new PassThrough(), { isTTY: terminal });
  const stderr = Object.assign(new PassThrough(), { isTTY: terminal });
  stdin.end(options.stdin ?? "");
  liveStdout = "";
  // Recorded at write time: the stream's own data events come a tick later, after a request
  // that the next item starts at once.
  const write = stdout.write.bind(stdout) as (chunk: unknown, ...rest: unknown[]) => boolean;
  stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
    liveStdout += String(chunk);
    return write(chunk, ...rest);
  }) as typeof stdout.write;
  const out = collect(stdout);
  const err = collect(stderr);
  const env = { XDG_CONFIG_HOME: configHome, ...options.env };
  const keychain = options.keychain === undefined ? testKeychain : options.keychain;
  const exitCode = await run({ argv, env, stdin, stdout, stderr, keychain, openUrl: options.browser });
  stdout.end();
  stderr.end();
  return { exitCode, stdout: await out, stderr: await err };
}

async function collect(stream: PassThrough): Promise<string> {
  let text = "";
  for await (const chunk of stream) text += String(chunk);
  return text;
}
