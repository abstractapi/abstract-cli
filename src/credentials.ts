import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Io } from "./io.js";
import type { ProductId } from "./products.js";

/**
 * The credentials the CLI keeps between runs, in a file only its owner can read (mode 0600, in a
 * 0700 folder): the Product keys saved with `login --with-key`, and one Account per MCP the user
 * signed in to. An Account's tokens live in the OS keychain; in this file only on a machine with none.
 */
export type Credentials = {
  product_keys?: Partial<Record<ProductId, string>>;
  /** By MCP URL, so a test environment never uses the production sign-in. */
  accounts?: Record<string, AccountRecord>;
};

export type AccountRecord = {
  /** Where the tokens are. */
  store: "keychain" | "file";
  token_endpoint: string;
  revocation_endpoint?: string;
  /** Only when `store` is "file". */
  tokens?: Tokens;
};

export type Tokens = {
  access_token: string;
  refresh_token: string;
  /** When the access token expires, in milliseconds since the epoch. */
  expires_at: number;
};

/** `$XDG_CONFIG_HOME/abstractapi`, else `%APPDATA%\abstractapi` on Windows, else `~/.config/abstractapi`. */
export function configDir(env: Io["env"]): string {
  const base =
    env.XDG_CONFIG_HOME ||
    (process.platform === "win32" ? env.APPDATA || join(homedir(), "AppData", "Roaming") : join(homedir(), ".config"));
  return join(base, "abstractapi");
}

export function credentialsPath(env: Io["env"]): string {
  return join(configDir(env), "credentials.json");
}

export async function readCredentials(env: Io["env"]): Promise<Credentials> {
  let text: string;
  try {
    text = await readFile(credentialsPath(env), "utf8");
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Credentials) : {};
  } catch {
    return {};
  }
}

async function writeCredentials(env: Io["env"], credentials: Credentials): Promise<void> {
  const empty = Object.keys(credentials.product_keys ?? {}).length === 0 && Object.keys(credentials.accounts ?? {}).length === 0;
  if (empty) {
    await rm(credentialsPath(env), { force: true });
    return;
  }
  await mkdir(configDir(env), { recursive: true, mode: 0o700 });
  await writeFile(credentialsPath(env), `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
}

export async function saveProductKey(env: Io["env"], product: ProductId, key: string): Promise<void> {
  const credentials = await readCredentials(env);
  credentials.product_keys = { ...credentials.product_keys, [product]: key };
  await writeCredentials(env, credentials);
}

export async function readAccount(env: Io["env"], mcpUrl: string): Promise<AccountRecord | undefined> {
  return (await readCredentials(env)).accounts?.[mcpUrl];
}

export async function saveAccount(env: Io["env"], mcpUrl: string, account: AccountRecord): Promise<void> {
  const credentials = await readCredentials(env);
  credentials.accounts = { ...credentials.accounts, [mcpUrl]: account };
  await writeCredentials(env, credentials);
}

/** Remove the saved Product keys and the Account of `mcpUrl`. True when there was something to remove. */
export async function removeCredentials(env: Io["env"], mcpUrl: string): Promise<boolean> {
  const credentials = await readCredentials(env);
  const had = Object.keys(credentials.product_keys ?? {}).length > 0 || credentials.accounts?.[mcpUrl] !== undefined;
  delete credentials.product_keys;
  if (credentials.accounts) delete credentials.accounts[mcpUrl];
  await writeCredentials(env, credentials);
  return had;
}
