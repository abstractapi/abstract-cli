/** What one CLI run reads and writes. `main.ts` passes the process's own; tests pass their own. */
export type Io = {
  /** The arguments after the command name. */
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  stdin: NodeJS.ReadableStream & { isTTY?: boolean };
  stdout: NodeJS.WritableStream & { isTTY?: boolean };
  stderr: NodeJS.WritableStream & { isTTY?: boolean };
  /** The OS keychain (macOS Keychain, Windows Credential Manager, libsecret); null or absent where there is none. */
  keychain?: Keychain | null;
  /** Open a URL in the user's browser. False, or absent, when it cannot. */
  openUrl?: (url: string) => Promise<boolean>;
};

/** One secret per account name, in the OS keychain. A call throws when the keychain refuses. */
export type Keychain = {
  get(account: string): Promise<string | undefined>;
  set(account: string, secret: string): Promise<void>;
  delete(account: string): Promise<void>;
};

/** True when a person reads stdout: the CLI then prints readable text, else JSON. */
export function isTerminal(stream: { isTTY?: boolean }): boolean {
  return stream.isTTY === true;
}
