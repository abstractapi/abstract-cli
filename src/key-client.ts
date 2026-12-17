import { randomUUID } from "node:crypto";

import { lookupError, type CliError } from "./errors.js";
import { DASHBOARD, type Product } from "./products.js";

/**
 * Key mode's transport. A list goes to the product's `POST /v1/bulk/` in batches of the product's
 * `bulkMax`, or of the smaller maximum the API names for the key's plan, one call per batch; one
 * item, or a product that answers 404 there (no bulk endpoint), gets one request per item, one at
 * a time. Results come in input order. Account mode gives the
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

/**
 * What every call asks the product for besides the items: the API's `fields` (normalized paths)
 * and Phone Intelligence's `country` (ISO 3166-1 alpha-2, upper case).
 */
export type LookupQuery = { fields?: readonly string[]; country?: string };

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
/** The wait before asking again for a bulk call the API says is still running, and how often. */
const STILL_RUNNING_WAIT_S = 15;
const MAX_STILL_RUNNING_WAITS = 3;

/**
 * Look up `items` in bulk calls, or one at a time. A bulk call's results come when its batch is
 * done, an item's own request's as soon as it is done.
 */
export async function* keyLookup(
  product: Product,
  items: readonly string[],
  caller: KeyCaller,
  query: LookupQuery = {},
): AsyncGenerator<LookupResult> {
  let bulk = items.length > 1;
  let size = product.bulkMax;
  for (let start = 0; start < items.length; ) {
    const batch = items.slice(start, start + size);
    if (bulk) {
      const answer = await lookupBatch(product, batch, caller, query);
      if (Array.isArray(answer)) {
        yield* answer;
        start += batch.length;
        continue;
      }
      if (answer !== "no_bulk_endpoint" && answer.listMax !== undefined && answer.listMax > 1 && answer.listMax < size) {
        // The key's plan takes fewer items in one call: this batch and the next ones get smaller.
        size = answer.listMax;
        continue;
      }
      // No bulk endpoint, or no size the API accepts: every item from here on gets its own request.
      bulk = false;
    }
    for (const item of batch) yield await lookupOne(product, item, caller, query);
    start += batch.length;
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

async function lookupOne(product: Product, item: string, caller: KeyCaller, query: LookupQuery): Promise<LookupResult> {
  const refused = refusedLocally(product, item);
  if (refused) return refused;
  const answer = await retryThrottled(() => call(product, item, caller, query));
  return "gaveUp" in answer ? failed(item, tooManyRequests(product, answer.retryAfter, answer.tries)) : answer;
}

/** The tries ran out on 429s, or a 429 asked for a longer wait than the CLI waits. */
type GaveUp = { gaveUp: true; retryAfter: number; tries: number };

/** Call `attempt` again after each 429, waiting its `Retry-After`, up to `MAX_TRIES` tries in all. */
async function retryThrottled<T extends object>(attempt: () => Promise<T | Throttled>): Promise<T | GaveUp> {
  for (let tries = 1; ; tries++) {
    const answer = await attempt();
    if (!("throttled" in answer)) return answer;
    if (tries >= MAX_TRIES || answer.retryAfter > MAX_RETRY_AFTER_S) return { gaveUp: true, retryAfter: answer.retryAfter, tries };
    await sleep(answer.retryAfter * 1000);
  }
}

/**
 * One batch in one bulk call: one result per item, in input order. An item refused locally is
 * not sent. Not a list of results when the product has no bulk endpoint (404), or when the list
 * is longer than the key's plan takes in one call.
 *
 * Every try of the batch carries the same `Idempotency-Key`, so a try the API already charged is
 * never charged again. A 429 tries the call again, as one item's call is tried. A call whose
 * answer was lost (a timeout, a dropped connection) is asked for once more: the API then gives
 * the answer again, or says the first call is still running, and the CLI waits and asks again.
 */
async function lookupBatch(
  product: Product,
  batch: readonly string[],
  caller: KeyCaller,
  query: LookupQuery,
): Promise<LookupResult[] | "no_bulk_endpoint" | ListTooLong> {
  const results = batch.map((item) => refusedLocally(product, item));
  const sent = batch.filter((_, index) => results[index] === undefined);
  if (sent.length === 0) return results as LookupResult[];

  const idempotencyKey = randomUUID();
  const everyItem = (error: CliError) => sent.map((item) => failed(item, error));
  let answers: LookupResult[];
  for (let tries = 1, lost = 0, waits = 0; ; ) {
    const answer = await callBulk(product, sent, caller, idempotencyKey, query);
    if (answer === "no_bulk_endpoint" || "listMax" in answer) return answer;
    if (Array.isArray(answer)) {
      answers = answer;
      break;
    }
    if ("lost" in answer) {
      if (++lost > 1) {
        answers = everyItem(answer.lost);
        break;
      }
    } else if ("stillRunning" in answer) {
      if (++waits > MAX_STILL_RUNNING_WAITS) {
        answers = everyItem(stillRunning(product));
        break;
      }
      await sleep(answer.stillRunning * 1000);
    } else {
      if (tries >= MAX_TRIES || answer.retryAfter > MAX_RETRY_AFTER_S) {
        answers = everyItem(tooManyRequests(product, answer.retryAfter, tries));
        break;
      }
      tries++;
      await sleep(answer.retryAfter * 1000);
    }
  }
  let next = 0;
  return results.map((result) => result ?? answers[next++]!);
}

function tooManyRequests(product: Product, retryAfter: number | null, tries: number): CliError {
  return lookupError(
    "too_many_requests",
    `${product.displayName} refused this ${product.noun} after ${tries} ${tries === 1 ? "try" : "tries"}, to keep your plan's rate limit. ` +
      "It does not use a credit. Try it again in a moment.",
    retryAfter,
  );
}

function stillRunning(product: Product): CliError {
  return lookupError(
    "network_error",
    `${product.displayName} did not finish this call in time, and its answer was lost. It can have used a credit. Try it again in a minute.`,
  );
}

/** A 429, with the wait in seconds. */
type Throttled = { throttled: true; retryAfter: number };

/** One product call's answer: a result, or a 429. */
type Answer = LookupResult | Throttled;

/** A list longer than the key's plan takes in one call, with the maximum when the API names it. */
type ListTooLong = { listMax: number | undefined };

/** A call with no answer (a timeout, a dropped connection): the API can have run and charged it. */
type Lost = { lost: CliError };

/** The first call with this `Idempotency-Key` is still running: ask again after the wait, in seconds. */
type StillRunning = { stillRunning: number };

/** One bulk call's answer: a result per item, or why there is none yet. */
type BulkAnswer = LookupResult[] | Throttled | Lost | StillRunning | ListTooLong | "no_bulk_endpoint";

/** The API error codes of an item that a single call answers with a non-200 status. */
const ITEM_ERROR_STATUS: Record<string, number> = { internal_error: 500, item_timeout: 504 };

async function callBulk(
  product: Product,
  items: readonly string[],
  caller: KeyCaller,
  idempotencyKey: string,
  query: LookupQuery,
): Promise<BulkAnswer> {
  const everyItem = (error: CliError) => items.map((item) => failed(item, error));
  let response: Response;
  try {
    response = await fetch(bulkUrl(caller.url), {
      method: "POST",
      headers: { ...headers(caller), "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      // `fields` as a list in a body, as the API reads it there.
      body: JSON.stringify({ items, ...(query.fields ? { fields: query.fields } : {}), ...(query.country ? { country: query.country } : {}) }),
      signal: AbortSignal.timeout(BULK_TIMEOUT_MS),
    });
  } catch (error) {
    return { lost: networkError(product, error, BULK_TIMEOUT_MS) };
  }

  if (response.status === 404) {
    await response.body?.cancel();
    return "no_bulk_endpoint";
  }
  if (!response.ok) {
    const error = await apiError(response);
    if (isRateLimit(response, error)) return throttled(response);
    if (error?.code === "idempotency_in_progress") return { stillRunning: retryAfterOf(response) ?? STILL_RUNNING_WAIT_S };
    // The list itself was refused, not an item: it is longer than the key's plan takes in one call.
    if (error?.code === "validation_error" && error.list) return { listMax: error.listMax };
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

async function call(product: Product, item: string, caller: KeyCaller, query: LookupQuery): Promise<Answer> {
  const url = new URL(caller.url);
  url.searchParams.set(product.param, item);
  if (query.fields) url.searchParams.set("fields", query.fields.join(","));
  if (query.country) url.searchParams.set("country", query.country);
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
  return { throttled: true, retryAfter: retryAfterOf(response) ?? DEFAULT_RETRY_AFTER_S };
}

/** The `Retry-After` header in seconds, when the answer has a usable one. */
function retryAfterOf(response: Response): number | undefined {
  const seconds = Number(response.headers.get("Retry-After") ?? Number.NaN);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function failed(input: string, error: CliError): LookupResult {
  return { input, status: "error", error };
}

/**
 * The parts of an API error body the refusal reads: its code, which whitelist refused the key,
 * and whether a bulk call's list was refused (`details.items`), with the maximum the API names.
 */
type ApiError = { code?: string; whitelist?: boolean; list?: boolean; listMax?: number };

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
  const list = Array.isArray(details?.items) ? details.items.filter((m): m is string => typeof m === "string") : [];
  // "Send at most 60 items in one call."
  const max = list.map((message) => /at most (\d+) items/i.exec(message)?.[1]).find((n) => n !== undefined);
  return { code, whitelist, list: list.length > 0, listMax: max === undefined ? undefined : Number(max) };
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/** The Usage API: the plan and usage of the key's product. The call never counts as a request. */
export const USAGE_URL = "https://api.abstractapi.com/v1/usage/";

/** One product's usage: the Usage API's answer as-is, or why there is none. */
export type UsageResult = { status: "ok"; data: Record<string, unknown> } | { status: "error"; error: CliError };

/**
 * Key mode's `usage` for one product: `GET /v1/usage/` with the product's key in the
 * `Authorization` header, never in the URL. A 429 waits its `Retry-After`, then tries again, as a
 * lookup does. Errors name the product, so a user with several keys knows which key failed.
 */
export async function keyUsage(product: Product, caller: KeyCaller): Promise<UsageResult> {
  const answer = await retryThrottled(() => callUsage(product, caller));
  if (!("gaveUp" in answer)) return answer;
  return {
    status: "error",
    error: lookupError(
      "too_many_requests",
      `The usage check of your ${product.displayName} API key was refused after ${answer.tries} ${answer.tries === 1 ? "try" : "tries"}, ` +
        "to keep its rate limit. Try it again in a moment.",
      answer.retryAfter,
    ),
  };
}

async function callUsage(product: Product, caller: KeyCaller): Promise<UsageResult | Throttled> {
  const name = product.displayName;
  let response: Response;
  try {
    response = await fetch(caller.url, { headers: headers(caller), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    return { status: "error", error: networkError(product, error, TIMEOUT_MS) };
  }
  if (response.ok) {
    const data: unknown = await response.json().catch(() => undefined);
    if (data && typeof data === "object" && !Array.isArray(data)) return { status: "ok", data: data as Record<string, unknown> };
    return {
      status: "error",
      error: lookupError("upstream_error", `The usage check of ${name} gave an answer the CLI cannot read. Try it again in a minute.`),
    };
  }
  const error = await apiError(response);
  if (isRateLimit(response, error)) return throttled(response);
  // The key's own refusals read as a lookup's: they name the product and where the key came from.
  if (error?.code === "unauthorized" || error?.whitelist) return { status: "error", error: refusal(product, response.status, error, caller) };
  return {
    status: "error",
    error: lookupError(`http_${response.status}`, `The usage check of ${name} did not answer (HTTP ${response.status}). Try it again in a minute.`),
  };
}
