import { http, HttpResponse } from "msw";
import { network } from "./harness.js";

/** The product endpoints, as a user's CLI calls them. */
export const URLS = {
  email: "https://emailreputation.abstractapi.com/v1/",
  phone: "https://phoneintelligence.abstractapi.com/v1/",
  ip: "https://ip-intelligence.abstractapi.com/v1/",
} as const;

export type ProductKey = keyof typeof URLS;

export const PARAMS: Record<ProductKey, string> = { email: "email", phone: "phone", ip: "ip_address" };

export const KEY_ENV: Record<ProductKey, string> = {
  email: "ABSTRACT_EMAIL_INTELLIGENCE_API_KEY",
  phone: "ABSTRACT_PHONE_INTELLIGENCE_API_KEY",
  ip: "ABSTRACT_IP_INTELLIGENCE_API_KEY",
};

/** A key for every product, as a user's environment would set them. Not real keys. */
export const ALL_KEYS = { [KEY_ENV.email]: "test-email-key", [KEY_ENV.phone]: "test-phone-key", [KEY_ENV.ip]: "test-ip-key" };

/** The docs examples, with the item echoed back. */
export const ANSWERS: Record<ProductKey, (item: string) => Record<string, unknown>> = {
  email: (item) => ({
    email_address: item,
    suggested_correction: null,
    email_deliverability: { status: "deliverable", status_detail: "valid_email", is_format_valid: true },
    email_quality: { score: 0.8, is_free_email: false, is_disposable: false },
    email_risk: { address_risk_status: "low", domain_risk_status: "low" },
    email_breaches: { total_breaches: 2 },
  }),
  phone: (item) => ({
    phone_number: item,
    phone_format: { international: "+14159929960", national: "(415) 992-9960" },
    phone_carrier: { name: "T-Mobile", line_type: "mobile" },
    phone_location: { country_name: "United States", country_code: "US" },
    phone_validation: { is_valid: true, line_status: "active", is_voip: false },
    phone_risk: { risk_level: "low" },
  }),
  ip: (item) => ({
    ip_address: item,
    security: { is_vpn: false, is_proxy: false, is_tor: false, is_hosting: true },
    asn: { asn: 15169, name: "Google LLC" },
    location: { city: "Mountain View", region: "California", country: "United States", country_code: "US" },
    timezone: { name: "America/Los_Angeles" },
  }),
};

/** A single call as the product got it: its item, its whole query string, and its headers. */
export type SeenRequest = { item: string | null; query: URLSearchParams; headers: Headers };

/** The product's bulk endpoint, as a user's CLI calls it. */
export const bulkUrl = (product: ProductKey) => `${URLS[product]}bulk/`;

/**
 * Serve a product. `respond` answers one item (default: its docs example); the returned list
 * fills with each request the product got, in order.
 */
export function serve(
  product: ProductKey,
  respond: (item: string, attempt: number) => Response | Promise<Response> = (item) => HttpResponse.json(ANSWERS[product](item)),
): SeenRequest[] {
  const seen: SeenRequest[] = [];
  const attempts = new Map<string, number>();
  network.use(
    // A product with no bulk endpoint: a list falls back to one request per item. `serveBulk` adds one.
    http.post(bulkUrl(product), () => new HttpResponse(null, { status: 404 })),
    http.get(URLS[product], ({ request }) => {
      const item = new URL(request.url).searchParams.get(PARAMS[product]);
      seen.push({ item, query: new URL(request.url).searchParams, headers: request.headers });
      const attempt = (attempts.get(item ?? "") ?? 0) + 1;
      attempts.set(item ?? "", attempt);
      return respond(item ?? "", attempt);
    }),
  );
  return seen;
}

/** An API error body. */
export function apiError(status: number, code: string, details?: Record<string, unknown>): Response {
  return HttpResponse.json({ error: { message: "upstream text the CLI never shows", code, details } }, { status });
}

/** A bulk call as the product got it: its items, its whole JSON body, and its headers. */
export type SeenBulkCall = { items: string[]; body: Record<string, unknown>; headers: Headers };

/**
 * Serve a product's bulk endpoint. `respond` answers one call (default: an `ok` entry per item,
 * with its docs example); the returned list fills with each call the product got, in order.
 */
export function serveBulk(
  product: ProductKey,
  respond: (items: string[], call: number) => Response | Promise<Response> = (items) =>
    HttpResponse.json({ results: items.map((item) => ({ input: item, status: "ok", data: ANSWERS[product](item) })), summary: {} }),
): SeenBulkCall[] {
  const seen: SeenBulkCall[] = [];
  network.use(
    http.post(bulkUrl(product), async ({ request }) => {
      const body = (await request.json()) as { items: string[] };
      const { items } = body;
      seen.push({ items, body, headers: request.headers });
      return respond(items, seen.length);
    }),
  );
  return seen;
}

/** The Usage API, as a user's CLI calls it. */
export const USAGE_URL = "https://api.abstractapi.com/v1/usage/";

/** The Usage API's answer for one product. */
export function usageAnswer(product: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    product,
    plan: "Starter",
    requests_included: 10000,
    requests_used: 250,
    requests_left: 9750,
    period_start: "2026-12-03",
    reset_date: "2027-01-03",
    renews: true,
    rate_limit: 50,
    ...fields,
  };
}

export type SeenUsageCall = { url: string; authorization: string | null };

/**
 * Serve the Usage API. `respond` answers one call by the key it carries (default: the answer of
 * the product the key's name says); the returned list fills with each call, in order.
 */
export function serveUsage(respond: (key: string, call: number) => Response | Promise<Response>): SeenUsageCall[] {
  const seen: SeenUsageCall[] = [];
  network.use(
    http.get(USAGE_URL, ({ request }) => {
      const authorization = request.headers.get("authorization");
      seen.push({ url: request.url, authorization });
      return respond((authorization ?? "").replace(/^Bearer /, ""), seen.length);
    }),
  );
  return seen;
}
