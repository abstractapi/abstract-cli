import { lookupError, type CliError } from "./errors.js";
import { DASHBOARD, type Product } from "./products.js";

/**
 * Key mode's transport: one request per item to the product's REST API, one at a time, in input
 * order. Account mode gives the same `LookupResult`s through the MCP, so the commands and the
 * output never know which mode ran.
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
/** The tries one item gets when the product answers 429. */
const MAX_TRIES = 3;
/** The wait after a 429 that names none: a free plan allows 1 request per second. */
const DEFAULT_RETRY_AFTER_S = 1;
/** The longest `Retry-After` the CLI waits for. A longer one ends the item's tries at once. */
const MAX_RETRY_AFTER_S = 60;

/** Look up `items` one at a time, and give each result as soon as it is done. */
export async function* keyLookup(product: Product, items: readonly string[], caller: KeyCaller): AsyncGenerator<LookupResult> {
  for (const item of items) yield await lookupOne(product, item, caller);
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
  return failed(
    item,
    lookupError(
      "too_many_requests",
      `${product.displayName} refused this ${product.noun} after ${MAX_TRIES} tries, to keep your plan's rate limit. ` +
        "It does not use a credit. Try it again in a moment.",
      retryAfter,
    ),
  );
}

/** One product call's answer: a result, or a 429 with the wait in seconds. */
type Answer = LookupResult | { throttled: true; retryAfter: number };

async function call(product: Product, item: string, caller: KeyCaller): Promise<Answer> {
  const url = new URL(caller.url);
  url.searchParams.set(product.param, item);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        // In a header, not the query string: the key stays out of URLs and their logs.
        Authorization: `Bearer ${caller.key}`,
        Accept: "application/json",
        "User-Agent": caller.userAgent,
        "X-Abstract-Source": "cli",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return failed(
      item,
      lookupError(
        "network_error",
        timedOut
          ? `${product.displayName} did not answer in ${TIMEOUT_MS / 1000} seconds. Try it again in a minute.`
          : `Could not reach ${product.displayName}. Check your network connection, then try again.`,
      ),
    );
  }

  if (!response.ok) {
    const error = await apiError(response);
    // The code decides, not the status: only a 429 with no other code is the rate limit.
    if (response.status === 429 && (error?.code === undefined || error.code === "too_many_requests")) {
      const seconds = Number(response.headers.get("Retry-After") ?? Number.NaN);
      return { throttled: true, retryAfter: Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_RETRY_AFTER_S };
    }
    return failed(item, refusal(product, response.status, error, caller));
  }

  const data: unknown = await response.json().catch(() => undefined);
  if (!data || typeof data !== "object" || Array.isArray(data))
    return failed(item, refusal(product, response.status, undefined, caller));
  return { input: item, status: "ok", data: data as Record<string, unknown> };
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
  const body = (await response.json().catch(() => undefined)) as
    | { error?: { code?: unknown; details?: Record<string, unknown> } }
    | undefined;
  const code = body?.error?.code;
  if (typeof code !== "string") return undefined;
  const details = body?.error?.details;
  const whitelist = [details?.origin, details?.ip_address].some(
    (messages) => Array.isArray(messages) && messages.some((m) => typeof m === "string" && /whitelisting/i.test(m)),
  );
  return { code, whitelist };
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}
