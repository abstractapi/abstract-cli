/** The products the CLI checks. One entry per product, with everything a command needs to know. */
export type ProductId = "email" | "phone" | "ip";

/** One field of the Readable view: where it is in the answer, and its label. */
export type ReadableField = { path: string; label: string };

export type Product = {
  id: ProductId;
  /** The name users see: the dashboard's and the docs' product name. */
  displayName: string;
  /** The environment variable that holds the Product key. */
  keyEnv: string;
  /** The environment variable that overrides the REST endpoint, to test against another environment. */
  urlEnv: string;
  /** The production REST endpoint. */
  defaultUrl: string;
  /** The query parameter that carries one item. */
  param: string;
  /** What one item is: "email address". */
  noun: string;
  /** The plural noun: "email addresses". */
  nouns: string;
  /** The noun with its article: "an email address". */
  aNoun: string;
  /** Upper bound of one item's length, to refuse junk before it costs a credit. */
  maxItemLength: number;
  /** The most items one `POST /v1/bulk/` call takes: a longer list goes in batches of this size. */
  bulkMax: number;
  /** The dashboard's Batch upload takes this product's files. */
  batchUpload: boolean;
  /** The docs page of the API's response. A field's anchor is `#param-<path>`. */
  docsUrl: string;
  /** The Readable view: the main fields, in the API's own words. */
  readable: readonly ReadableField[];
  /** The names an answer cut by `--fields` always keeps: the API's own identity fields. */
  alwaysReturned: readonly string[];
  /** The paths `--summary` counts: asked for too when `--fields` cuts the answer. */
  summaryFields: readonly string[];
};

export const PRODUCTS: Readonly<Record<ProductId, Product>> = {
  email: {
    id: "email",
    displayName: "Email Intelligence",
    keyEnv: "ABSTRACT_EMAIL_INTELLIGENCE_API_KEY",
    urlEnv: "ABSTRACT_EMAIL_INTELLIGENCE_API_URL",
    defaultUrl: "https://emailreputation.abstractapi.com/v1/",
    param: "email",
    noun: "email address",
    nouns: "email addresses",
    aNoun: "an email address",
    maxItemLength: 320,
    bulkMax: 25,
    batchUpload: true,
    docsUrl: "https://docs.abstractapi.com/api/email-reputation",
    readable: [
      { path: "email_address", label: "Email address" },
      { path: "suggested_correction", label: "Suggested correction" },
      { path: "email_deliverability.status", label: "Deliverability" },
      { path: "email_deliverability.status_detail", label: "Deliverability detail" },
      { path: "email_quality.score", label: "Quality score" },
      { path: "email_quality.is_free_email", label: "Free email" },
      { path: "email_quality.is_disposable", label: "Disposable" },
      { path: "email_risk.address_risk_status", label: "Address risk" },
      { path: "email_risk.domain_risk_status", label: "Domain risk" },
      { path: "email_breaches.total_breaches", label: "Breaches" },
    ],
    alwaysReturned: ["email_address", "suggested_correction"],
    summaryFields: ["email_deliverability.status"],
  },
  phone: {
    id: "phone",
    displayName: "Phone Intelligence",
    keyEnv: "ABSTRACT_PHONE_INTELLIGENCE_API_KEY",
    urlEnv: "ABSTRACT_PHONE_INTELLIGENCE_API_URL",
    defaultUrl: "https://phoneintelligence.abstractapi.com/v1/",
    param: "phone",
    noun: "phone number",
    nouns: "phone numbers",
    aNoun: "a phone number",
    // The API strips spaces, dashes, dots and parentheses and wants 7 to 15 digits.
    maxItemLength: 64,
    bulkMax: 100,
    batchUpload: true,
    docsUrl: "https://docs.abstractapi.com/api/phone-intelligence",
    readable: [
      { path: "phone_format.international", label: "Number" },
      { path: "phone_validation.is_valid", label: "Valid" },
      { path: "phone_validation.line_status", label: "Line status" },
      { path: "phone_validation.is_voip", label: "VoIP" },
      { path: "phone_carrier.name", label: "Carrier" },
      { path: "phone_carrier.line_type", label: "Line type" },
      { path: "phone_location.country_name", label: "Country" },
      { path: "phone_risk.risk_level", label: "Risk level" },
      { path: "phone_breaches.total_breaches", label: "Breaches" },
    ],
    alwaysReturned: ["phone_number"],
    summaryFields: ["phone_validation.is_valid"],
  },
  ip: {
    id: "ip",
    displayName: "IP Intelligence",
    keyEnv: "ABSTRACT_IP_INTELLIGENCE_API_KEY",
    urlEnv: "ABSTRACT_IP_INTELLIGENCE_API_URL",
    defaultUrl: "https://ip-intelligence.abstractapi.com/v1/",
    param: "ip_address",
    noun: "IP address",
    nouns: "IP addresses",
    aNoun: "an IP address",
    // The longest IPv6 text form (IPv4-mapped) is 45 characters.
    maxItemLength: 45,
    bulkMax: 100,
    batchUpload: false,
    docsUrl: "https://docs.abstractapi.com/api/ip-intelligence",
    readable: [
      { path: "ip_address", label: "IP address" },
      { path: "location.city", label: "City" },
      { path: "location.region", label: "Region" },
      { path: "location.country", label: "Country" },
      { path: "timezone.name", label: "Timezone" },
      { path: "asn.name", label: "Network (ASN)" },
      { path: "company.name", label: "Company" },
      { path: "security.is_vpn", label: "VPN" },
      { path: "security.is_proxy", label: "Proxy" },
      { path: "security.is_tor", label: "Tor" },
      { path: "security.is_hosting", label: "Hosting" },
    ],
    alwaysReturned: ["ip_address"],
    summaryFields: ["security.is_vpn", "security.is_proxy", "security.is_tor", "security.is_hosting", "location.country_code"],
  },
};

/** The products in the order commands and `check` list them. */
export const PRODUCT_IDS: readonly ProductId[] = ["email", "phone", "ip"];

/** The customer dashboard, for error text that sends the user there. */
export const DASHBOARD = "https://app.abstractapi.com";

/** The docs link of one field of a product's answer. */
export function fieldDocsUrl(product: Product, path: string): string {
  return `${product.docsUrl}#param-${path.replace(/[._]/g, "-")}`;
}

/** The ISO 3166-1 alpha-2 codes, as the Phone Intelligence API checks `country`. */
const COUNTRY_CODES: ReadonlySet<string> = new Set(
  (
    "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
    "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO " +
    "FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE " +
    "JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO " +
    "MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW " +
    "PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM " +
    "TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
  ).split(" "),
);

/** A `--country` value as the API takes it (upper case), or undefined when it is not an ISO 3166-1 alpha-2 code. */
export function countryCode(value: string): string | undefined {
  const code = value.trim().toUpperCase();
  return COUNTRY_CODES.has(code) ? code : undefined;
}

/** The product an id names, or undefined. */
export function productOf(id: string): Product | undefined {
  return (PRODUCT_IDS as readonly string[]).includes(id) ? PRODUCTS[id as ProductId] : undefined;
}
