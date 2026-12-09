import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Io } from "./io.js";
import type { ProductId } from "./products.js";

/**
 * The credentials the CLI keeps between runs: today the Product keys saved with
 * `login --with-key`. A file only its owner can read (mode 0600, in a 0700 folder).
 */
export type Credentials = { product_keys?: Partial<Record<ProductId, string>> };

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

export async function saveProductKey(env: Io["env"], product: ProductId, key: string): Promise<void> {
  const credentials = await readCredentials(env);
  credentials.product_keys = { ...credentials.product_keys, [product]: key };
  await mkdir(configDir(env), { recursive: true, mode: 0o700 });
  await writeFile(credentialsPath(env), `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
}

/** Remove every saved credential. True when there was something to remove. */
export async function removeCredentials(env: Io["env"]): Promise<boolean> {
  const credentials = await readCredentials(env);
  const had = Object.keys(credentials.product_keys ?? {}).length > 0;
  await rm(credentialsPath(env), { force: true });
  return had;
}
