import type { ErrorCode } from "./errors.js";
import type { Io } from "./io.js";
import type { LookupResult } from "./lookup.js";
import { fieldDocsUrl, type Product, type ProductId } from "./products.js";

/** The value at a dot path, and whether the answer has it at all. */
function at(data: unknown, path: string): { found: boolean; value: unknown } {
  let value: unknown = data;
  for (const key of path.split(".")) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !(key in value)) return { found: false, value: undefined };
    value = (value as Record<string, unknown>)[key];
  }
  return { found: true, value };
}

/** Parse `--fields`: a comma list of dot paths. */
export function parseFields(text: string): string[] {
  return text
    .split(",")
    .map((path) => path.trim())
    .filter((path) => path.length > 0);
}

/** Keep only `paths` of `data`, with their nesting. A path the answer does not have is left out. */
export function pickFields(data: Record<string, unknown>, paths: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const path of paths) {
    const { found, value } = at(data, path);
    if (!found) continue;
    const keys = path.split(".");
    let target = picked;
    for (const key of keys.slice(0, -1)) {
      const next = target[key];
      target = (next && typeof next === "object" ? next : (target[key] = {})) as Record<string, unknown>;
    }
    target[keys.at(-1)!] = value;
  }
  return picked;
}

/** True when the Readable view may make each label a terminal link to its docs (OSC 8). */
export function linksAllowed(io: Io): boolean {
  return !io.env.NO_COLOR && io.env.TERM !== "dumb";
}

function link(text: string, url: string): string {
  return `\u001b]8;;${url}\u001b\\${text}\u001b]8;;\u001b\\`;
}

/** What the Readable view shows for a field the API answered with no value (null or ""). */
export const NO_VALUE = "—";

function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return NO_VALUE;
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/**
 * The Readable view of one answer: the product's main fields in the API's own words, each label a
 * link to that field's docs. A field the plan left out is not shown; a field the API answered with
 * null or "" shows "—". Never a verdict.
 */
export function readable(product: Product, data: Record<string, unknown>, links: boolean): string {
  const rows = product.readable.flatMap((field) => {
    const { found, value } = at(data, field.path);
    return found ? [{ ...field, value }] : [];
  });
  const width = Math.max(0, ...rows.map((row) => row.label.length));
  const lines = rows.map((row) => {
    const label = row.label.padEnd(width);
    return `  ${links ? link(label, fieldDocsUrl(product, row.path)) : label}  ${show(row.value)}`;
  });
  return [...lines, `  Docs: ${product.docsUrl}`, ""].join("\n");
}

/** One line of a list: the item, and its answer or its error. */
export function resultLine(result: LookupResult, fields: readonly string[] | undefined): Record<string, unknown> {
  if (result.status === "error")
    return {
      input: result.input,
      status: "error",
      error: {
        code: result.error.code,
        message: result.error.message,
        retryable: result.error.retryable,
        retry_after: result.error.retryAfter,
      },
    };
  return { input: result.input, status: "ok", data: fields ? pickFields(result.data, fields) : result.data };
}

/** What `--summary` prints: counts by each product's classification field, and what failed. */
export type Summary = {
  items: number;
  ok: number;
  failed: number;
  /** Items the API answered: each used one request on the plan. */
  credits_used: number;
  counts: Partial<Record<ProductId, Record<string, unknown>>>;
  failed_items: { input: string; code: ErrorCode }[];
  output: string | null;
};

export class SummaryCounter {
  private readonly summary: Summary;
  private readonly countries = new Map<ProductId, Map<string, number>>();

  constructor(output: string | null) {
    this.summary = { items: 0, ok: 0, failed: 0, credits_used: 0, counts: {}, failed_items: [], output };
  }

  add(product: Product, result: LookupResult): void {
    const summary = this.summary;
    summary.items += 1;
    const counts = (summary.counts[product.id] ??= {});
    if (result.status === "error") {
      summary.failed += 1;
      summary.failed_items.push({ input: result.input, code: result.error.code });
      return;
    }
    summary.ok += 1;
    summary.credits_used += 1;
    const bump = (key: string) => (counts[key] = ((counts[key] as number | undefined) ?? 0) + 1);
    const data = result.data;
    switch (product.id) {
      case "email": {
        const status = at(data, "email_deliverability.status").value;
        if (typeof status === "string") bump(status);
        break;
      }
      case "phone": {
        const valid = at(data, "phone_validation.is_valid").value;
        if (typeof valid === "boolean") bump(valid ? "valid" : "invalid");
        break;
      }
      case "ip": {
        for (const flag of ["is_vpn", "is_proxy", "is_tor", "is_hosting"])
          if (at(data, `security.${flag}`).value === true) bump(flag);
        const country = at(data, "location.country_code").value;
        if (typeof country === "string") {
          const tally = this.countries.get(product.id) ?? new Map<string, number>();
          tally.set(country, (tally.get(country) ?? 0) + 1);
          this.countries.set(product.id, tally);
        }
        break;
      }
    }
  }

  result(): Summary {
    for (const [id, tally] of this.countries) {
      const top = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
      this.summary.counts[id]!.top_country_codes = top.map(([country_code, count]) => ({ country_code, count }));
    }
    return this.summary;
  }
}

/** The summary for a person: one line per count. */
export function readableSummary(summary: Summary): string {
  const lines = [
    `${summary.items} ${summary.items === 1 ? "item" : "items"}: ${summary.ok} answered, ${summary.failed} failed, ` +
      `${summary.credits_used} ${summary.credits_used === 1 ? "credit" : "credits"} used`,
  ];
  for (const [id, counts] of Object.entries(summary.counts))
    for (const [key, value] of Object.entries(counts))
      lines.push(`  ${id} ${key}: ${typeof value === "number" ? value : show(value)}`);
  for (const item of summary.failed_items) lines.push(`  failed: ${item.input} (${item.code})`);
  if (summary.output) lines.push(`  output: ${summary.output}`);
  return `${lines.join("\n")}\n`;
}
