import { readCredentials } from "./credentials.js";
import { lookupError } from "./errors.js";
import type { Io } from "./io.js";
import { keyLookup, type LookupResult } from "./key-client.js";
import { DASHBOARD, type Product } from "./products.js";
import { VERSION } from "./version.js";

export type { LookupResult } from "./key-client.js";

/** Look up items with one product, and give each result in input order as soon as it is done. */
export type Lookup = (items: readonly string[]) => AsyncIterable<LookupResult>;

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
 * The lookup for `product`, in the mode its credentials choose: a Product key → Key mode. Account
 * mode comes with `abstractapi login`. With neither, a `not_signed_in` error (exit 2).
 */
export async function openLookup(product: Product, io: Io): Promise<Lookup> {
  const found = await findKey(product, io);
  if (!found)
    throw lookupError(
      "not_signed_in",
      `No ${product.displayName} API key. Set ${product.keyEnv}, or save one with ` +
        `\`abstractapi login --with-key --product ${product.id}\`. Your keys are in the dashboard at ${DASHBOARD}.`,
    );
  const caller = {
    url: io.env[product.urlEnv] || product.defaultUrl,
    key: found.key,
    keySource:
      found.source.kind === "env"
        ? `the API key in ${found.source.variable}`
        : "the API key saved with `abstractapi login --with-key`",
    userAgent: `abstractapi-cli/${VERSION} (node ${process.version}; ${process.platform} ${process.arch})`,
  };
  return (items) => keyLookup(product, items, caller);
}
