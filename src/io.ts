/** What one CLI run reads and writes. `main.ts` passes the process's own; tests pass their own. */
export type Io = {
  /** The arguments after the command name. */
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  stdin: NodeJS.ReadableStream & { isTTY?: boolean };
  stdout: NodeJS.WritableStream & { isTTY?: boolean };
  stderr: NodeJS.WritableStream & { isTTY?: boolean };
};

/** True when a person reads stdout: the CLI then prints readable text, else JSON. */
export function isTerminal(stream: { isTTY?: boolean }): boolean {
  return stream.isTTY === true;
}
