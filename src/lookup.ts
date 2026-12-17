import { accountLookup, checkCredits } from "./account/account-lookup.js";
import { accountClient, type McpClient } from "./account/mcp-client.js";
import { readCredentials } from "./credentials.js";
import { CliError, lookupError } from "./errors.js";
import { EXIT } from "./exit-codes.js";
import type { Io } from "./io.js";
import { keyLookup, type KeyCaller, type LookupQuery, type LookupResult } from "./key-client.js";
import { DASHBOARD, type Product } from "./products.js";
import { VERSION } from "./version.js";

export type { LookupQuery, LookupResult } from "./key-client.js";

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
 * signed-in Account → Account mode. With neither, a `not_signed_in` error (exit 2). `query` goes
 * to every call: to the API in Key mode, and to the MCP tool when the tool lists it.
 */
export async function openLookup(product: Product, io: Io, query: LookupQuery = {}): Promise<Lookup> {
  const found = await findKey(product, io);
  if (!found) {
    const client = await accountClient(io, userAgent());
    if (!client)
      throw lookupError(
        "not_signed_in",
        `Not signed in, and no ${product.displayName} API key. Run \`abstractapi login\` to use your Abstract account, ` +
          `or set ${product.keyEnv} (your keys are in the dashboard at ${DASHBOARD}).`,
      );
    const args = await toolArgs(product, query, client);
    const lookup: Lookup = (items) => accountLookup(product, items, client, io, args);
    lookup.checkCredits = (count) => checkCredits(product, count, client);
    return lookup;
  }
  const caller = keyCaller(found, io.env[product.urlEnv] || product.defaultUrl);
  return (items) => keyLookup(product, items, caller, query);
}

/** Who calls `url` with a Product key, for this run only. */
export function keyCaller(found: { key: string; source: KeySource }, url: string): KeyCaller {
  return {
    url,
    key: found.key,
    keySource:
      found.source.kind === "env"
        ? `the API key in ${found.source.variable}`
        : "the API key saved with `abstractapi login --with-key`",
    userAgent: userAgent(),
  };
}

/**
 * The tool arguments `query` becomes in Account mode. `fields` goes to a tool that lists it; else
 * the CLI cuts each answer itself, with the same rules. `country` has no such fallback: a tool
 * that does not list it would drop it without an error, and every national number would come
 * back invalid.
 */
async function toolArgs(product: Product, query: LookupQuery, client: McpClient): Promise<Record<string, unknown>> {
  if (!query.fields && !query.country) return {};
  const inputs = await client.toolInputs(`lookup_${product.id}`);
  if (query.country && !inputs.has("country"))
    throw new CliError(
      "invalid_usage",
      `--country needs a product key for now: set ${product.keyEnv}, or save one with ` +
        `\`abstractapi login --with-key --product ${product.id}\` (your keys are in the dashboard at ${DASHBOARD}).`,
      EXIT.usage,
    );
  return {
    ...(query.fields && inputs.has("fields") ? { fields: query.fields } : {}),
    ...(query.country ? { country: query.country } : {}),
  };
}
