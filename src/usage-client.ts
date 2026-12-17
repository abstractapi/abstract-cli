import { lookupError, type CliError } from "./errors.js";
import {
  apiError,
  DEFAULT_RETRY_AFTER_S,
  headers,
  isRateLimit,
  MAX_RETRY_AFTER_S,
  MAX_TRIES,
  networkError,
  refusal,
  retryAfterOf,
  sleep,
  TIMEOUT_MS,
  type KeyCaller,
} from "./key-client.js";
import type { Product } from "./products.js";

/** The Usage API: the plan and usage of the key's product. The call never counts as a request. */
export const USAGE_URL = "https://api.abstractapi.com/v1/usage/";

/** One product's usage: the Usage API's answer as-is, or why there is none. */
export type UsageResult = { status: "ok"; data: Record<string, unknown> } | { status: "error"; error: CliError };

/**
 * Key mode's `usage` for one product: `GET /v1/usage/` with the product's key in the
 * `Authorization` header, never in the URL. A 429 waits its `Retry-After`, then tries again, like
 * a lookup. Errors name the product, so a user with several keys knows which key failed.
 */
export async function keyUsage(product: Product, caller: KeyCaller): Promise<UsageResult> {
  let retryAfter = DEFAULT_RETRY_AFTER_S;
  for (let tries = 1; ; tries++) {
    let response: Response;
    try {
      response = await fetch(caller.url, { headers: headers(caller), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      return { status: "error", error: networkError(product, error, TIMEOUT_MS) };
    }
    if (response.ok) {
      const data: unknown = await response.json().catch(() => undefined);
      if (data && typeof data === "object" && !Array.isArray(data)) return { status: "ok", data: data as Record<string, unknown> };
      return { status: "error", error: refusal(product, 502, undefined, caller) };
    }
    const error = await apiError(response);
    if (!isRateLimit(response, error)) return { status: "error", error: refusal(product, response.status, error, caller) };
    retryAfter = retryAfterOf(response) ?? DEFAULT_RETRY_AFTER_S;
    if (tries >= MAX_TRIES || retryAfter > MAX_RETRY_AFTER_S)
      return {
        status: "error",
        error: lookupError(
          "too_many_requests",
          `The usage check of your ${product.displayName} API key was refused after ${tries} ${tries === 1 ? "try" : "tries"}, ` +
            "to keep its rate limit. Try it again in a moment.",
          retryAfter,
        ),
      };
    await sleep(retryAfter * 1000);
  }
}
