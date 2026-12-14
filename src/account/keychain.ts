import type { Keychain } from "../io.js";

/** The keychain entries' service name. One entry per MCP URL holds that Account's tokens. */
const SERVICE = "abstractapi-cli";

type Entry = { getPassword(): string | null; setPassword(secret: string): void; deletePassword(): boolean };

let module: Promise<{ Entry: new (service: string, account: string) => Entry }> | undefined;

/**
 * The OS keychain (macOS Keychain, Windows Credential Manager, the Secret Service on Linux). Its
 * native module loads on first use, so Key mode never loads it. Each call throws when the module
 * does not load (a standalone binary for another platform) or the keychain refuses (locked, no
 * Secret Service), and the callers fall back to the credentials file.
 */
export const osKeychain: Keychain = {
  get: async (account) => (await entry(account)).getPassword() ?? undefined,
  set: async (account, secret) => (await entry(account)).setPassword(secret),
  delete: async (account) => void (await entry(account)).deletePassword(),
};

async function entry(account: string): Promise<Entry> {
  module ??= import("@napi-rs/keyring");
  const { Entry } = await module;
  return new Entry(SERVICE, account);
}
