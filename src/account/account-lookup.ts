import { isErrorCode, lookupError, type CliError } from "../errors.js";
import { isTerminal, type Io } from "../io.js";
import { refusedLocally, type LookupResult } from "../key-client.js";
import { DASHBOARD, type Product } from "../products.js";
import type { McpClient } from "./mcp-client.js";

/** The MCP's limit for one lookup call. */
const GROUP_SIZE = 10;

/** One product of `get_usage`, as the MCP gives it. `reset_date` is null on a free plan. */
type UsageProduct = { product?: unknown; requests_left?: unknown; reset_date?: unknown };

/**
 * Account mode's lookups: groups of 10 items to the product's MCP tool, each result in input
 * order. Each call's trace id goes to stderr, for support. An item the MCP refused keeps its code.
 */
export async function* accountLookup(
  product: Product,
  items: readonly string[],
  client: McpClient,
  io: Io,
  args: Record<string, unknown> = {},
): AsyncGenerator<LookupResult> {
  for (let start = 0; start < items.length; start += GROUP_SIZE) {
    const group = items.slice(start, start + GROUP_SIZE);
    const refused = group.map((item) => refusedLocally(product, item));
    const send = group.filter((_, i) => refused[i] === undefined);
    const answers = send.length > 0 ? await lookupGroup(product, send, client, io, args) : [];
    let next = 0;
    for (let i = 0; i < group.length; i++) yield refused[i] ?? answers[next++]!;
  }
}

async function lookupGroup(product: Product, items: string[], client: McpClient, io: Io, args: Record<string, unknown>): Promise<LookupResult[]> {
  const text = await client.callTool(`lookup_${product.id}`, { items, ...args });
  const answer = parse(text) as { trace_id?: unknown; results?: unknown } | undefined;
  const results = answer?.results;
  if (!Array.isArray(results) || results.length !== items.length)
    throw lookupError("upstream_error", `The Abstract API server gave an answer the CLI cannot read. Try again in a moment.`);
  if (typeof answer!.trace_id === "string" && !isTerminal(io.stdout)) io.stderr.write(`${JSON.stringify({ trace_id: answer!.trace_id })}\n`);
  return results.map((result: Record<string, unknown>, i): LookupResult => {
    const input = items[i]!;
    if (result?.status === "ok" && result.data && typeof result.data === "object")
      return { input, status: "ok", data: result.data as Record<string, unknown> };
    const error = (result?.error ?? {}) as { code?: unknown; message?: unknown };
    return { input, status: "error", error: itemError(product, error.code, error.message) };
  });
}

function itemError(product: Product, code: unknown, message: unknown): CliError {
  const text = typeof message === "string" && message ? message : `${product.displayName} could not check this ${product.noun}.`;
  if (typeof code === "string" && isErrorCode(code)) return lookupError(code, text);
  return lookupError("upstream_error", text);
}

/**
 * Before a list runs: on a free plan (no reset date), refuse it when it has more items than the
 * plan has requests left, so it does not stop half way. A paid plan runs: its overage may still
 * answer, and a hard limit refuses item by item. When the usage is not known, the list runs.
 */
export async function checkCredits(product: Product, count: number, client: McpClient): Promise<void> {
  let usage: UsageProduct | undefined;
  try {
    const answer = parse(await client.callTool("get_usage", {})) as { products?: UsageProduct[] } | undefined;
    usage = answer?.products?.find((entry) => entry.product === product.displayName);
  } catch (error) {
    if ((error as CliError).code === "not_signed_in") throw error;
    return;
  }
  if (!usage || usage.reset_date !== null || typeof usage.requests_left !== "number" || usage.requests_left >= count) return;
  const left = usage.requests_left;
  throw lookupError(
    "quota_reached",
    `Your free ${product.displayName} plan has ${left} ${left === 1 ? "request" : "requests"} left, and this list has ${count} items. ` +
      `Nothing was looked up. Check a shorter list, or upgrade in the dashboard at ${DASHBOARD}.`,
  );
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
