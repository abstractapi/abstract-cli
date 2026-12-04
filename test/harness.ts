import { PassThrough } from "node:stream";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import { run } from "../src/cli.js";

/**
 * The network, mocked at HTTP. Every request a test does not expect fails the test, so a
 * command that should make no request proves it.
 */
export const network = setupServer();
const requests: string[] = [];
network.events.on("request:start", ({ request }) => requests.push(`${request.method} ${request.url}`));

beforeAll(() => network.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  network.resetHandlers();
  requests.length = 0;
});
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
};

export type RunResult = { exitCode: number; stdout: string; stderr: string };

/** Run the CLI as a user does: arguments, environment and stdin in; stdout, stderr and exit code out. */
export async function runCli(argv: string[], options: RunOptions = {}): Promise<RunResult> {
  const terminal = options.terminal ?? false;
  const stdin = Object.assign(new PassThrough(), { isTTY: terminal });
  const stdout = Object.assign(new PassThrough(), { isTTY: terminal });
  const stderr = Object.assign(new PassThrough(), { isTTY: terminal });
  stdin.end(options.stdin ?? "");
  const out = collect(stdout);
  const err = collect(stderr);
  const exitCode = await run({ argv, env: options.env ?? {}, stdin, stdout, stderr });
  stdout.end();
  stderr.end();
  return { exitCode, stdout: await out, stderr: await err };
}

async function collect(stream: PassThrough): Promise<string> {
  let text = "";
  for await (const chunk of stream) text += String(chunk);
  return text;
}
