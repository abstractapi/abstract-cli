import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { configFolder, requestsMade, runCli, stdoutSoFar } from "./harness.js";
import { ALL_KEYS, ANSWERS, apiError, bulkUrl, KEY_ENV, serve, serveBulk, URLS, type ProductKey } from "./fixtures.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
const env = ALL_KEYS;
const lines = (text: string) => text.trimEnd().split("\n").map((line) => JSON.parse(line));
const ITEMS: Record<ProductKey, string> = { email: "john@example.com", phone: "+14159929960", ip: "8.8.8.8" };

describe.each(["email", "phone", "ip"] as const)("abstractapi %s with one item", (product) => {
  it("prints the API's JSON as-is when stdout is not a terminal, and calls the API as the CLI", async () => {
    const seen = serve(product);

    const result = await runCli([product, ITEMS[product]], { env });

    expect(result).toEqual({ exitCode: 0, stdout: `${JSON.stringify(ANSWERS[product](ITEMS[product]))}\n`, stderr: "" });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.item).toBe(ITEMS[product]);
    expect(seen[0]!.headers.get("authorization")).toBe(`Bearer ${env[KEY_ENV[product]]}`);
    expect(seen[0]!.headers.get("x-abstract-source")).toBe("cli");
    expect(seen[0]!.headers.get("user-agent")).toMatch(new RegExp(`^abstractapi-cli/${version.replace(/\./g, "\\.")} \\(node v`));
  });

  it("exits 2 with not_signed_in and makes no request when the product has no key", async () => {
    const result = await runCli([product, ITEMS[product]], { env: {} });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr).error).toEqual({
      code: "not_signed_in",
      message: expect.stringContaining(KEY_ENV[product]),
      retryable: false,
      retry_after: null,
    });
    expect(requestsMade()).toEqual([]);
  });
});

describe("the Readable view, in a terminal", () => {
  it("shows the main fields in the API's own words, and the docs", async () => {
    serve("email");

    const result = await runCli(["email", "john@example.com"], { env: { ...env, NO_COLOR: "1" }, terminal: true });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Email Intelligence: john@example.com\n");
    expect(result.stdout).toMatch(/ {2}Deliverability +deliverable\n/);
    expect(result.stdout).toMatch(/ {2}Deliverability detail +valid_email\n/);
    expect(result.stdout).toMatch(/ {2}Suggested correction +—\n/);
    expect(result.stdout).toContain("Docs: https://docs.abstractapi.com/api/email-reputation");
    // A field the plan left out is not shown.
    expect(result.stdout).not.toContain("Sender");
  });

  it("shows — for a field the API answered with null or an empty string, and --json keeps them", async () => {
    const answer = { ...ANSWERS.phone("+14155552671"), phone_carrier: { name: "", line_type: "unknown" }, phone_breaches: { total_breaches: null } };
    serve("phone", () => HttpResponse.json(answer));

    const result = await runCli(["phone", "+14155552671"], { env: { ...env, NO_COLOR: "1" }, terminal: true });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/ {2}Carrier +—\n/);
    expect(result.stdout).toMatch(/ {2}Line type +unknown\n/);
    expect(result.stdout).toMatch(/ {2}Breaches +—\n/);
    expect(result.stdout).not.toMatch(/\bnull\b/);

    serve("phone", () => HttpResponse.json(answer));
    const json = await runCli(["phone", "+14155552671", "--json"], { env, terminal: true });
    expect(JSON.parse(json.stdout)).toEqual(answer);
  });

  it("makes each label a link to its field's docs", async () => {
    serve("ip");

    const result = await runCli(["ip", "8.8.8.8"], { env, terminal: true });

    expect(result.stdout).toContain(
      "\u001b]8;;https://docs.abstractapi.com/api/ip-intelligence#param-security-is-vpn\u001b\\VPN",
    );
  });

  it("prints indented JSON with --json", async () => {
    serve("ip");

    const result = await runCli(["ip", "8.8.8.8", "--json"], { env, terminal: true });

    expect(result.stdout).toBe(`${JSON.stringify(ANSWERS.ip("8.8.8.8"), null, 2)}\n`);
  });

  it("writes an error as a readable line on stderr", async () => {
    serve("email", () => apiError(422, "quota_reached"));

    const result = await runCli(["email", "john@example.com"], { env, terminal: true });

    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      "Error: Your Email Intelligence plan has no requests left. See your plan in the dashboard at https://app.abstractapi.com.\n",
    );
  });
});

describe("a refused lookup", () => {
  it.each([
    ["quota_reached", apiError(422, "quota_reached"), "quota_reached", 3, false],
    ["PLAN_LIMIT_REACHED", apiError(403, "PLAN_LIMIT_REACHED"), "plan_limit_reached", 3, false],
    ["a quota code on a 429", apiError(429, "quota_reached"), "quota_reached", 3, false],
    ["payment_required", apiError(402, "payment_required"), "payment_required", 3, false],
    ["unauthorized", apiError(401, "unauthorized"), "unauthorized", 2, false],
    [
      "a whitelist",
      apiError(400, "validation_error", { origin: ["Not allowed by domain whitelisting."] }),
      "key_whitelist",
      2,
      false,
    ],
    ["validation_error", apiError(422, "validation_error", { ip_address: ["Invalid IP Address."] }), "validation_error", 1, false],
    ["a 502 with no error code", new HttpResponse("Bad Gateway", { status: 502 }), "http_502", 5, true],
    ["a network failure", HttpResponse.error(), "network_error", 5, true],
  ])("%s gives its code and exit code", async (_name, response, code, exitCode, retryable) => {
    serve("ip", () => response.clone());

    const result = await runCli(["ip", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(exitCode);
    expect(result.stdout).toBe("");
    const error = JSON.parse(result.stderr).error;
    expect(error).toMatchObject({ code, retryable, retry_after: null });
    expect(error.message).not.toContain("upstream text");
    expect(error.message).not.toContain(env[KEY_ENV.ip]);
  });

  it("refuses an item longer than any valid one before it costs a credit", async () => {
    const result = await runCli(["ip", "1".repeat(46)], { env });

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error.code).toBe("invalid_input");
    expect(requestsMade()).toEqual([]);
  });
});

describe("a 429", () => {
  it("is tried again after Retry-After, up to 3 tries", async () => {
    const seen = serve("ip", (item, attempt) =>
      attempt < 3 ? new HttpResponse(null, { status: 429, headers: { "Retry-After": "0" } }) : HttpResponse.json(ANSWERS.ip(item)),
    );

    const result = await runCli(["ip", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(0);
    expect(seen).toHaveLength(3);
  });

  it("gives too_many_requests and exit 4 after 3 tries", async () => {
    const seen = serve("ip", () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "0" } }));

    const result = await runCli(["ip", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(4);
    expect(JSON.parse(result.stderr).error).toMatchObject({ code: "too_many_requests", retryable: true, retry_after: 0 });
    expect(seen).toHaveLength(3);
  });

  it("stops at once when Retry-After asks for more than a minute", async () => {
    const seen = serve("ip", () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "120" } }));

    const result = await runCli(["ip", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(4);
    expect(JSON.parse(result.stderr).error).toMatchObject({ code: "too_many_requests", retry_after: 120 });
    expect(seen).toHaveLength(1);
  });
});

describe("a list", () => {
  it("prints one JSON line per item, in input order, and a failed item does not stop the others", async () => {
    serve("email", (item) => (item === "bad" ? apiError(422, "validation_error") : HttpResponse.json(ANSWERS.email(item))));

    const result = await runCli(["email", "a@example.com", "bad", "c@example.com"], { env });

    expect(result.exitCode).toBe(6);
    expect(lines(result.stdout)).toEqual([
      { input: "a@example.com", status: "ok", data: ANSWERS.email("a@example.com") },
      {
        input: "bad",
        status: "error",
        error: { code: "validation_error", message: expect.any(String), retryable: false, retry_after: null },
      },
      { input: "c@example.com", status: "ok", data: ANSWERS.email("c@example.com") },
    ]);
    expect(result.stderr).toBe("");
  });

  it("exits 0 when every item answered", async () => {
    serve("ip");

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(0);
    expect(lines(result.stdout).map((line) => line.input)).toEqual(["1.1.1.1", "8.8.8.8"]);
  });

  it("reads one item per line from stdin, and one line is still a list", async () => {
    serve("ip");

    const many = await runCli(["ip"], { env, stdin: "1.1.1.1\n\n 8.8.8.8 \r\n" });
    const one = await runCli(["ip"], { env, stdin: "1.1.1.1\n" });

    expect(lines(many.stdout).map((line) => line.input)).toEqual(["1.1.1.1", "8.8.8.8"]);
    expect(lines(one.stdout)).toEqual([{ input: "1.1.1.1", status: "ok", data: ANSWERS.ip("1.1.1.1") }]);
  });

  it("prints each line as soon as its item is done", async () => {
    let printedBeforeSecond = "";
    serve("ip", (item) => {
      if (item === "8.8.8.8") printedBeforeSecond = stdoutSoFar();
      return HttpResponse.json(ANSWERS.ip(item));
    });

    await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(lines(printedBeforeSecond)).toEqual([{ input: "1.1.1.1", status: "ok", data: ANSWERS.ip("1.1.1.1") }]);
  });

  it("shows each item's Readable view in a terminal, and failed items on stderr", async () => {
    serve("ip", (item) => (item === "bad" ? apiError(422, "validation_error") : HttpResponse.json(ANSWERS.ip(item))));

    const result = await runCli(["ip", "1.1.1.1", "bad"], { env: { ...env, NO_COLOR: "1" }, terminal: true });

    expect(result.exitCode).toBe(6);
    expect(result.stdout).toContain("(1/2) IP Intelligence: 1.1.1.1\n");
    expect(result.stderr).toBe("(2/2) bad: Error: IP Intelligence refused this IP address as not valid input.\n");
  });

  it("gives a usage error for no items in a terminal, or empty stdin", async () => {
    const terminal = await runCli(["ip"], { env, terminal: true });
    const empty = await runCli(["ip"], { env, stdin: "\n\n" });

    expect(terminal.exitCode).toBe(1);
    expect(empty.exitCode).toBe(1);
    expect(JSON.parse(empty.stderr).error.code).toBe("invalid_usage");
    expect(requestsMade()).toEqual([]);
  });
});

describe("a list of more than 10 items", () => {
  const eleven = Array.from({ length: 11 }, (_, i) => `user${i}@example.com`);
  const elevenIps = Array.from({ length: 11 }, (_, i) => `10.0.0.${i}`);

  it("needs --yes when it cannot ask, and points Email and Phone to Batch upload", async () => {
    const result = await runCli(["email", ...eleven], { env });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    const error = JSON.parse(result.stderr).error;
    expect(error.code).toBe("invalid_usage");
    expect(error.message).toContain("uses up to 11 requests (credits) on your Email Intelligence plan");
    expect(error.message).toContain("Batch upload in the dashboard (https://app.abstractapi.com)");
    expect(error.message).toContain("--yes");
    expect(requestsMade()).toEqual([]);
  });

  it("gives IP no Batch upload pointer", async () => {
    const result = await runCli(["ip", ...elevenIps], { env });

    expect(JSON.parse(result.stderr).error.message).not.toContain("Batch upload");
  });

  it.each([
    ["email", eleven, "This list has 11 email addresses"],
    ["phone", Array.from({ length: 11 }, (_, i) => `+1415555${String(i).padStart(4, "0")}`), "This list has 11 phone numbers"],
    ["ip", elevenIps, "This list has 11 IP addresses"],
  ])("names the %s items in the plural", async (product, items, text) => {
    const result = await runCli([product, ...items], { env });

    expect(JSON.parse(result.stderr).error.message).toContain(text);
  });

  it("runs with --yes", async () => {
    const seen = serve("email");

    const result = await runCli(["email", "--yes", ...eleven], { env });

    expect(result.exitCode).toBe(0);
    expect(seen.map((request) => request.item)).toEqual(eleven);
  });

  it("asks in a terminal, and runs on a yes", async () => {
    const seen = serve("email");

    const result = await runCli(["email", ...eleven], { env: { ...env, NO_COLOR: "1" }, terminal: true, stdin: "y\n" });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain("uses up to 11 requests (credits) on your Email Intelligence plan");
    expect(result.stderr).toContain("Continue? [y/N] ");
    expect(seen).toHaveLength(11);
  });

  it("asks in a terminal, and looks up nothing on a no", async () => {
    const result = await runCli(["email", ...eleven], { env, terminal: true, stdin: "n\n" });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Cancelled. Nothing was looked up.");
    expect(requestsMade()).toEqual([]);
  });

  it.each([
    ["--no-input", ["--no-input"], {}],
    ["ABSTRACT_NO_INPUT=1", [], { ABSTRACT_NO_INPUT: "1" }],
  ])("never asks with %s, even in a terminal", async (_name, flags, extraEnv) => {
    const result = await runCli(["email", ...flags, ...eleven], { env: { ...env, ...extraEnv }, terminal: true, stdin: "y\n" });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--yes");
    expect(result.stderr).not.toContain("[y/N]");
    expect(requestsMade()).toEqual([]);
  });
});

describe("--fields", () => {
  it("keeps only the fields asked for, with their nesting, for one item", async () => {
    serve("ip");

    const result = await runCli(["ip", "8.8.8.8", "--fields", "security.is_vpn, location.country_code,missing.field"], { env });

    expect(JSON.parse(result.stdout)).toEqual({ security: { is_vpn: false }, location: { country_code: "US" } });
  });

  it("works on a list, and in a terminal it prints JSON", async () => {
    serve("ip");

    const list = await runCli(["ip", "1.1.1.1", "8.8.8.8", "--fields", "ip_address"], { env });
    const terminal = await runCli(["ip", "8.8.8.8", "--fields", "ip_address"], { env, terminal: true });

    expect(lines(list.stdout).map((line) => line.data)).toEqual([{ ip_address: "1.1.1.1" }, { ip_address: "8.8.8.8" }]);
    expect(JSON.parse(terminal.stdout)).toEqual({ ip_address: "8.8.8.8" });
  });

  it("needs at least one field", async () => {
    const result = await runCli(["ip", "8.8.8.8", "--fields", " , "], { env });

    expect(result.exitCode).toBe(1);
    expect(requestsMade()).toEqual([]);
  });
});

describe("--output and --summary", () => {
  it("writes every item's line to the file and prints only the summary", async () => {
    serve("email", (item) =>
      item === "bad"
        ? apiError(422, "validation_error")
        : HttpResponse.json({
            ...ANSWERS.email(item),
            email_deliverability: { status: item.startsWith("u") ? "undeliverable" : "deliverable" },
          }),
    );
    const output = join(configFolder(), "results.ndjson");

    const result = await runCli(["email", "a@example.com", "u@example.com", "b@example.com", "bad", "--output", output, "--summary"], {
      env,
    });

    expect(result.exitCode).toBe(6);
    expect(lines(readFileSync(output, "utf8")).map((line) => [line.input, line.status])).toEqual([
      ["a@example.com", "ok"],
      ["u@example.com", "ok"],
      ["b@example.com", "ok"],
      ["bad", "error"],
    ]);
    expect(lines(result.stdout)).toEqual([
      {
        summary: {
          items: 4,
          ok: 3,
          failed: 1,
          credits_used: 3,
          counts: { email: { deliverable: 2, undeliverable: 1 } },
          failed_items: [{ input: "bad", code: "validation_error" }],
          output,
        },
      },
    ]);
  });

  it("counts Phone by validity, and IP by security flags and its top countries", async () => {
    serve("phone", (item) =>
      HttpResponse.json({ ...ANSWERS.phone(item), phone_validation: { is_valid: item !== "+1000" } }),
    );
    serve("ip", (item) =>
      HttpResponse.json({
        ...ANSWERS.ip(item),
        security: { is_vpn: item === "1.1.1.1", is_proxy: false, is_tor: false, is_hosting: true },
        location: { country_code: item === "9.9.9.9" ? "CH" : "US" },
      }),
    );

    const phone = await runCli(["phone", "+14155552671", "+1000", "--summary"], { env });
    const ip = await runCli(["ip", "1.1.1.1", "8.8.8.8", "9.9.9.9", "--summary"], { env });

    expect(lines(phone.stdout).at(-1).summary.counts).toEqual({ phone: { valid: 1, invalid: 1 } });
    expect(lines(ip.stdout).at(-1).summary.counts).toEqual({
      ip: {
        is_vpn: 1,
        is_hosting: 3,
        top_country_codes: [
          { country_code: "US", count: 2 },
          { country_code: "CH", count: 1 },
        ],
      },
    });
  });
});

describe("a list in bulk calls", () => {
  const ips = (n: number) => Array.from({ length: n }, (_, i) => `10.0.${Math.floor(i / 250)}.${i % 250}`);
  const emails = (n: number) => Array.from({ length: n }, (_, i) => `user${i}@example.com`);
  const ok = (product: ProductKey, item: string) => ({ input: item, status: "ok", data: ANSWERS[product](item) });
  const entryError = (item: string, code: string, details: Record<string, unknown> = {}) => ({
    input: item,
    status: "error",
    error: { code, message: "upstream text the CLI never shows", details },
  });
  const answer = (results: unknown[]) => HttpResponse.json({ results, summary: {} });

  it("sends a list that spans two batches as two bulk calls, and prints every item in input order", async () => {
    const calls = serveBulk("ip");
    const items = ips(150);

    const result = await runCli(["ip", ...items, "--yes"], { env });

    expect(result.exitCode).toBe(0);
    expect(calls.map((call) => call.items.length)).toEqual([100, 50]);
    expect(calls.flatMap((call) => call.items)).toEqual(items);
    expect(lines(result.stdout)).toEqual(items.map((item) => ok("ip", item)));
    expect(requestsMade().every((request) => request.startsWith("POST "))).toBe(true);
  });

  it("uses Email's smaller batch", async () => {
    const calls = serveBulk("email");

    await runCli(["email", ...emails(30), "--yes"], { env });

    expect(calls.map((call) => call.items.length)).toEqual([25, 5]);
  });

  it("sends the key, the CLI's source and its User-Agent, as a single request does", async () => {
    const calls = serveBulk("ip");

    await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    const { headers } = calls[0]!;
    expect(headers.get("authorization")).toBe(`Bearer ${ALL_KEYS[KEY_ENV.ip]}`);
    expect(headers.get("x-abstract-source")).toBe("cli");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("user-agent")).toMatch(/^abstractapi-cli\//);
  });

  it("looks up one item with a single request, not a bulk call", async () => {
    serveBulk("ip");
    serve("ip");

    await runCli(["ip", "8.8.8.8"], { env });

    expect(requestsMade()).toEqual([`GET ${URLS.ip}?ip_address=8.8.8.8`]);
  });

  it("keeps an item refused locally out of the call", async () => {
    const calls = serveBulk("ip");

    const result = await runCli(["ip", "1.1.1.1", "x".repeat(60), "8.8.8.8"], { env });

    expect(calls[0]!.items).toEqual(["1.1.1.1", "8.8.8.8"]);
    expect(lines(result.stdout).map((line) => [line.status, line.error?.code])).toEqual([
      ["ok", undefined],
      ["error", "invalid_input"],
      ["ok", undefined],
    ]);
  });

  it("gives an item's error the code its own request would get", async () => {
    serveBulk("ip", () =>
      answer([
        entryError("1.2.3", "validation_error", { ip_address: ["Invalid IP Address."] }),
        entryError("1.1.1.1", "quota_reached"),
        entryError("8.8.8.8", "item_timeout"),
        entryError("9.9.9.9", "internal_error"),
      ]),
    );

    const result = await runCli(["ip", "1.2.3", "1.1.1.1", "8.8.8.8", "9.9.9.9"], { env });

    expect(lines(result.stdout).map((line) => line.error.code)).toEqual(["validation_error", "quota_reached", "http_504", "http_500"]);
    expect(result.stdout).not.toContain("upstream text");
  });

  it("gives every item the refusal of the whole call", async () => {
    serveBulk("ip", () => apiError(422, "quota_reached"));

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(lines(result.stdout).map((line) => line.error.code)).toEqual(["quota_reached", "quota_reached"]);
  });

  it("tries the whole call again after a 429", async () => {
    const calls = serveBulk("ip", (items, call) =>
      call === 1
        ? HttpResponse.json({ error: { code: "too_many_requests" } }, { status: 429, headers: { "Retry-After": "0" } })
        : answer(items.map((item) => ok("ip", item))),
    );

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(calls).toHaveLength(2);
    expect(result.exitCode).toBe(0);
  });

  it("gives every item too_many_requests after 3 refused tries", async () => {
    const calls = serveBulk("ip", () =>
      HttpResponse.json({ error: { code: "too_many_requests" } }, { status: 429, headers: { "Retry-After": "0" } }),
    );

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(calls).toHaveLength(3);
    expect(lines(result.stdout).map((line) => line.error.code)).toEqual(["too_many_requests", "too_many_requests"]);
  });

  it("falls back to one request per item when the product has no bulk endpoint, and asks once", async () => {
    const seen = serve("ip");
    const items = ips(150);

    const result = await runCli(["ip", ...items, "--yes"], { env });

    expect(result.exitCode).toBe(0);
    expect(seen.map((request) => request.item)).toEqual(items);
    expect(requestsMade().filter((request) => request === `POST ${bulkUrl("ip")}`)).toHaveLength(1);
    expect(lines(result.stdout).map((line) => line.input)).toEqual(items);
  });

  it("sends smaller batches when the plan takes fewer items in one call", async () => {
    const tooLong = (max: number) => apiError(400, "validation_error", { items: [`Send at most ${max} items in one call.`] });
    const calls = serveBulk("ip", (items) => (items.length > 60 ? tooLong(60) : answer(items.map((item) => ok("ip", item)))));
    const items = ips(150);

    const result = await runCli(["ip", ...items, "--yes"], { env });

    expect(result.exitCode).toBe(0);
    expect(calls.map((call) => call.items.length)).toEqual([100, 60, 60, 30]);
    expect(lines(result.stdout)).toEqual(items.map((item) => ok("ip", item)));
  });

  it("gives each item its own request when the list is refused and no size is named", async () => {
    const seen = serve("ip");
    // After `serve`, so this bulk endpoint answers in place of its 404.
    const calls = serveBulk("ip", () => apiError(400, "validation_error", { items: ["Send items as a list of strings."] }));

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(seen.map((request) => request.item)).toEqual(["1.1.1.1", "8.8.8.8"]);
  });

  it("sends each batch its own Idempotency-Key, and the same one on every try of a batch", async () => {
    const calls = serveBulk("ip", (items, call) =>
      call === 1
        ? HttpResponse.json({ error: { code: "too_many_requests" } }, { status: 429, headers: { "Retry-After": "0" } })
        : answer(items.map((item) => ok("ip", item))),
    );

    await runCli(["ip", ...ips(150), "--yes"], { env });

    const keys = calls.map((call) => call.headers.get("idempotency-key"));
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("asks once more with the same key when the answer of a call is lost", async () => {
    const calls = serveBulk("ip", (items, call) => (call === 1 ? HttpResponse.error() : answer(items.map((item) => ok("ip", item)))));

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.headers.get("idempotency-key")).toBe(calls[0]!.headers.get("idempotency-key"));
    expect(lines(result.stdout).map((line) => line.status)).toEqual(["ok", "ok"]);
  });

  it("gives every item a network error when the call is lost twice", async () => {
    const calls = serveBulk("ip", () => HttpResponse.error());

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(calls).toHaveLength(2);
    expect(lines(result.stdout).map((line) => line.error.code)).toEqual(["network_error", "network_error"]);
  });

  it("waits and asks again while the API says the first call is still running", async () => {
    const running = () => HttpResponse.json({ error: { code: "idempotency_in_progress" } }, { status: 409, headers: { "Retry-After": "0" } });
    const calls = serveBulk("ip", (items, call) =>
      call === 1 ? HttpResponse.error() : call === 2 ? running() : answer(items.map((item) => ok("ip", item))),
    );

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(result.exitCode).toBe(0);
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((call) => call.headers.get("idempotency-key"))).size).toBe(1);
  });

  it("says one try when a long Retry-After ends the tries at once", async () => {
    const calls = serveBulk("ip", () =>
      HttpResponse.json({ error: { code: "too_many_requests" } }, { status: 429, headers: { "Retry-After": "61" } }),
    );

    const result = await runCli(["ip", "1.1.1.1", "8.8.8.8"], { env });

    expect(calls).toHaveLength(1);
    expect(lines(result.stdout)[0].error.message).toContain("after 1 try,");
  });
});
