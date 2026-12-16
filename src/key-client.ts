import { lookupError, type CliError } from "./errors.js";
import { DASHBOARD, type Product } from "./products.js";

/**
 * Key mode's transport. A list goes to the product's `POST /v1/bulk/` in batches of the product's
 * `bulkMax`, one call per batch; one item, or a product that answers 404 there (no bulk endpoint),
 * gets one request per item, one at a time. Results come in input order. Account mode gives the
 * same `LookupResult`s through the MCP, so the commands and the output never know which mode ran.
 */

export type LookupResult =
  | { input: string; status: "ok"; data: Record<string, unknown> }
  | { input: string; status: "error"; error: CliError };

/** Who calls the product, for this run only. The key is never printed, logged or put in an error. */
export type KeyCaller = {
  /** The product's REST endpoint. */
  url: string;
  key: string;
  /** Where the key came from, for the error text: "the key in ABSTRACT_…_API_KEY". */
  keySource: string;
  userAgent: string;
};

/** A call that takes 20 s will not answer. */
const TIMEOUT_MS = 20_000;
/** A bulk call answers within the API's own limit of 50 s, and reports what it did not finish. */
const BULK_TIMEOUT_MS = 55_000;
/** The tries one item gets when the product answers 429. */
const MAX_TRIES = 3;
/** The wait after a 429 that names none: a free plan allows 1 request per second. */
const DEFAULT_RETRY_AFTER_S = 1;
/** The longest `Retry-After` the CLI waits for. A longer one ends the item's tries at once. */
const MAX_RETRY_AFTER_S = 60;

/** Look up `items` in bulk calls, or one at a time, and give each result as soon as it is done. */
export async function* keyLookup(product: Product, items: readonly string[], caller: KeyCaller): AsyncGenerator<LookupResult> {
  let bulk = items.length > 1;
  for (let start = 0; start < items.length; start += product.bulkMax) {
    const batch = items.slice(start, start + product.bulkMax);
    if (bulk) {
      const results = await lookupBatch(product, batch, caller);
      if (results) {
        yield* results;
        continue;
      }
      // No bulk endpoint on this product: every item from here on gets its own request.
      bulk = false;
    }
    for (const item of batch) yield await lookupOne(product, item, caller);
  }
}

/** An item refused before it costs a credit, in both modes: empty, or longer than any valid item. */
export function refusedLocally(product: Product, item: string): LookupResult | undefined {
  if (item.length > 0 && item.length <= product.maxItemLength) return undefined;
  return failed(
    item,
    lookupError("invalid_input", `This is not ${product.aNoun}. Nothing was looked up and it does not use a credit.`),
  );
}

async function lookupOne(product: Product, item: string, caller: KeyCaller): Promise<LookupResult> {
  const refused = refusedLocally(product, item);
  if (refused) return refused;

  let retryAfter: number | null = null;
  for (let tries = 1; ; tries++) {
    const answer = await call(product, item, caller);
    if (!("throttled" in answer)) return answer;
    retryAfter = answer.retryAfter;
    if (tries >= MAX_TRIES || retryAfter > MAX_RETRY_AFTER_S) break;
    await sleep(retryAfter * 1000);
  }
  return failed(item, tooManyRequests(product, retryAfter));
}

/**
 * One batch in one bulk call: one result per item, in input order. An item refused locally is
 * not sent. A 429 tries the whole call again, as one item's call is tried. Undefined when the
 * product has no bulk endpoint (404).
 */
async function lookupBatch(product: Product, batch: readonly string[], caller: KeyCaller): Promise<LookupResult[] | undefined> {
  const results = batch.map((item) => refusedLocally(product, item));
  const sent = batch.filter((_, index) => results[index] === undefined);
  if (sent.length === 0) return results as LookupResult[];

  let answers: LookupResult[] | undefined;
  let retryAfter: number | null = null;
  for (let tries = 1; ; tries++) {
    const answer = await callBulk(product, sent, caller);
    if (answer === "no_bulk_endpoint") return undefined;
    if (!("throttled" in answer)) {
      answers = answer;
      break;
    }
    retryAfter = answer.retryAfter;
    if (tries >= MAX_TRIES || retryAfter > MAX_RETRY_AFTER_S) break;
    await sleep(retryAfter * 1000);
  }
  const each = answers ?? sent.map((item) => failed(item, tooManyRequests(product, retryAfter)));
  let next = 0;
  return results.map((result) => result ?? each[next++]!);
}

function tooManyRequests(product: Product, retryAfter: number | null): CliError {
  return lookupError(
    "too_many_requests",
    `${product.displayName} refused this ${product.noun} after ${MAX_TRIES} tries, to keep your plan's rate limit. ` +
      "It does not use a credit. Try it again in a moment.",
    retryAfter,
  );
}

/** A 429, with the wait in seconds. */
type Throttled = { throttled: true; retryAfter: number };

/** One product call's answer: a result, or a 429. */
type Answer = LookupResult | Throttled;

/** One bulk call's answer: a result per item, a 429, or no bulk endpoint on this product. */
type BulkAnswer = LookupResult[] | Throttled | "no_bulk_endpoint";

/** The API error codes of an item that a single call answers with a non-200 status. */
const ITEM_ERROR_STATUS: Record<string, number> = { internal_error: 500, item_timeout: 504 };

async function callBulk(product: Product, items: readonly string[], caller: KeyCaller): Promise<BulkAnswer> {
  const everyItem = (error: CliError) => items.map((item) => failed(item, error));
  let response: Response;
  try {
    response = await fetch(bulkUrl(caller.url), {
      method: "POST",
      headers: { ...headers(caller), "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
      signal: AbortSignal.timeout(BULK_TIMEOUT_MS),
    });
  } catch (error) {
    return everyItem(networkError(product, error, BULK_TIMEOUT_MS));
  }

  if (response.status === 404) {
    await response.body?.cancel();
    return "no_bulk_endpoint";
  }
  if (!response.ok) {
    const error = await apiError(response);
    if (isRateLimit(response, error)) return throttled(response);
    // A refusal of the whole call (key, whitelist, no requests left) is every item's.
    return everyItem(refusal(product, response.status, error, caller));
  }

  const body = (await response.json().catch(() => undefined)) as { results?: unknown } | undefined;
  const entries = body?.results;
  if (!Array.isArray(entries) || entries.length !== items.length) return everyItem(refusal(product, 502, undefined, caller));
  return entries.map((entry, index) => bulkItem(product, items[index]!, entry, caller));
}

/** One entry of a bulk answer, as the item's own call would give it: the API's answer, or our error. */
function bulkItem(product: Product, item: string, entry: unknown, caller: KeyCaller): LookupResult {
  const { status, data, error } = (entry ?? {}) as { status?: unknown; data?: unknown; error?: unknown };
  if (status === "ok" && data && typeof data === "object" && !Array.isArray(data))
    return { input: item, status: "ok", data: data as Record<string, unknown> };
  const parsed = errorOf(error);
  return failed(item, refusal(product, (parsed?.code && ITEM_ERROR_STATUS[parsed.code]) || 502, parsed, caller));
}

/** The product's bulk endpoint, beside its single one (`.../v1/` → `.../v1/bulk/`). */
function bulkUrl(url: string): URL {
  return new URL("bulk/", url.endsWith("/") ? url : `${url}/`);
}

async function call(product: Product, item: string, caller: KeyCaller): Promise<Answer> {
  const url = new URL(caller.url);
  url.searchParams.set(product.param, item);
  let response: Response;
  try {
    response = await fetch(url, { headers: headers(caller), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    return failed(item, networkError(product, error, TIMEOUT_MS));
  }

  if (!response.ok) {
    const error = await apiError(response);
    if (isRateLimit(response, error)) return throttled(response);
    return failed(item, refusal(product, response.status, error, caller));
  }

  const data: unknown = await response.json().catch(() => undefined);
  if (!data || typeof data !== "object" || Array.isArray(data))
    return failed(item, refusal(product, response.status, undefined, caller));
  return { input: item, status: "ok", data: data as Record<string, unknown> };
}

function headers(caller: KeyCaller): Record<string, string> {
  return {
    // In a header, not the query string: the key stays out of URLs and their logs.
    Authorization: `Bearer ${caller.key}`,
    Accept: "application/json",
    "User-Agent": caller.userAgent,
    "X-Abstract-Source": "cli",
  };
}

function networkError(product: Product, error: unknown, timeoutMs: number): CliError {
  const timedOut = error instanceof DOMException && error.name === "TimeoutError";
  return lookupError(
    "network_error",
    timedOut
      ? `${product.displayName} did not answer in ${timeoutMs / 1000} seconds. Try it again in a minute.`
      : `Could not reach ${product.displayName}. Check your network connection, then try again.`,
  );
}

/** The code decides, not the status: only a 429 with no other code is the rate limit. */
function isRateLimit(response: Response, error: ApiError | undefined): boolean {
  return response.status === 429 && (error?.code === undefined || error.code === "too_many_requests");
}

function throttled(response: Response): Throttled {
  const seconds = Number(response.headers.get("Retry-After") ?? Number.NaN);
  return { throttled: true, retryAfter: Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_RETRY_AFTER_S };
}

function failed(input: string, error: CliError): LookupResult {
  return { input, status: "error", error };
}

/** The parts of an API error body the refusal reads: its code, and which whitelist refused the key. */
type ApiError = { code?: string; whitelist?: boolean };

/**
 * The code and text for a refused item: ours, by the API's error code, never the API's own body.
 * `PLAN_LIMIT_REACHED` / `plan_limit_reached` means the requests are used up (a paid plan
 * at 100% with its hard limit, or an admin limit on the key), and `payment_required` means a free
 * plan asked for a paid feature. Same mapping as the MCP's, so both modes give the same codes.
 */
function refusal(product: Product, status: number, error: ApiError | undefined, caller: KeyCaller): CliError {
  const name = product.displayName;
  switch (error?.code) {
    case "quota_reached":
    case "plan_limit_reached":
    case "PLAN_LIMIT_REACHED":
      return lookupError(
        error.code === "quota_reached" ? "quota_reached" : "plan_limit_reached",
        `Your ${name} plan has no requests left. See your plan in the dashboard at ${DASHBOARD}.`,
      );
    case "payment_required":
      return lookupError("payment_required", `Your ${name} plan does not include this request.`);
    case "unauthorized":
      return lookupError(
        "unauthorized",
        `${name} refused ${caller.keySource}. Check the key in the dashboard at ${DASHBOARD}.`,
      );
    case "validation_error":
      if (error.whitelist)
        return lookupError(
          "key_whitelist",
          `Your ${name} API key has a domain and IP whitelist that refuses requests from this machine. ` +
            `Check the key's whitelist in the dashboard at ${DASHBOARD}.`,
        );
      return lookupError("validation_error", `${name} refused this ${product.noun} as not valid input.`);
    default:
      return lookupError(`http_${status}`, `${name} did not answer (HTTP ${status}). Try it again in a minute.`);
  }
}

/**
 * The APIs refuse a whitelisted key with `validation_error` and
 * `details.origin: ["Not allowed by domain whitelisting."]` or `details.ip_address: ["Not allowed by IP whitelisting."]`.
 * The key alone is not enough: IP Intelligence refuses a bad input as `details.ip_address: ["Invalid IP Address."]`.
 */
async function apiError(response: Response): Promise<ApiError | undefined> {
  const body = (await response.json().catch(() => undefined)) as { error?: unknown } | undefined;
  return errorOf(body?.error);
}

/** The code and whitelist flag of an API error object (`{ code, message, details }`). */
function errorOf(error: unknown): ApiError | undefined {
  const { code, details } = (error ?? {}) as { code?: unknown; details?: Record<string, unknown> };
  if (typeof code !== "string") return undefined;
  const whitelist = [details?.origin, details?.ip_address].some(
    (messages) => Array.isArray(messages) && messages.some((m) => typeof m === "string" && /whitelisting/i.test(m)),
  );
  return { code, whitelist };
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}
