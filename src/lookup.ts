import { accountLookup, checkCredits } from "./account/account-lookup.js";
import { accountClient } from "./account/mcp-client.js";
import { readCredentials } from "./credentials.js";
import { lookupError } from "./errors.js";
import type { Io } from "./io.js";
import { keyLookup, type LookupResult } from "./key-client.js";
import { DASHBOARD, type Product } from "./products.js";
import { VERSION } from "./version.js";

export type { LookupResult } from "./key-client.js";

/**
 * Look up items with one product, and give each result in input order as soon as it is done.
 * `checkCredits` refuses, before any lookup, a list the plan cannot finish (Account mode only).
 */
export type Lookup = ((items: readonly string[]) => AsyncIterable<LookupResult>) & {
  checkCredits?: (count: number) => Promise<void>;
};

/** The User-Agent of every request the CLI makes. */
export function userAgent(): string {
  return `abstractapi-cli/${VERSION} (node ${process.version}; ${process.platform} ${process.arch})`;
}

/** Where a command's Product key comes from. The environment wins: a user who sets a key in CI means it. */
export type KeySource = { kind: "env"; variable: string } | { kind: "saved" };

export async function findKey(product: Product, io: Io): Promise<{ key: string; source: KeySource } | undefined> {
  const fromEnv = io.env[product.keyEnv]?.trim();
  if (fromEnv) return { key: fromEnv, source: { kind: "env", variable: product.keyEnv } };
  const saved = (await readCredentials(io.env)).product_keys?.[product.id]?.trim();
  if (saved) return { key: saved, source: { kind: "saved" } };
  return undefined;
}

/**
 * The lookup for `product`, in the mode its credentials choose: a Product key → Key mode; else a
 * signed-in Account → Account mode. With neither, a `not_signed_in` error (exit 2).
 */
export async function openLookup(product: Product, io: Io): Promise<Lookup> {
  const found = await findKey(product, io);
  if (!found) {
    const client = await accountClient(io, userAgent());
    if (!client)
      throw lookupError(
        "not_signed_in",
        `Not signed in, and no ${product.displayName} API key. Run \`abstractapi login\` to use your Abstract account, ` +
          `or set ${product.keyEnv} (your keys are in the dashboard at ${DASHBOARD}).`,
      );
    const lookup: Lookup = (items) => accountLookup(product, items, client, io);
    lookup.checkCredits = (count) => checkCredits(product, count, client);
    return lookup;
  }
  const caller = {
    url: io.env[product.urlEnv] || product.defaultUrl,
    key: found.key,
    keySource:
      found.source.kind === "env"
        ? `the API key in ${found.source.variable}`
        : "the API key saved with `abstractapi login --with-key`",
    userAgent: userAgent(),
  };
  return (items) => keyLookup(product, items, caller);
}
