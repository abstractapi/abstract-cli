import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Command } from "commander";
import { CliError, errorBody, usageError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { isTerminal, type Io } from "../io.js";
import { parseFields } from "../fields.js";
import { openLookup, type LookupQuery, type LookupResult } from "../lookup.js";
import { cut, linksAllowed, readable, readableSummary, resultLine, SummaryCounter } from "../output.js";
import { countryCode, DASHBOARD, PRODUCT_IDS, PRODUCTS, type Product, type ProductId } from "../products.js";
import { canAsk, confirm, promptsOff, readAll } from "../prompt.js";

/** Above this many items, a list asks before it runs (or needs `--yes`). */
export const CONFIRM_ABOVE = 10;

type LookupOptions = {
  json?: boolean;
  fields?: string;
  output?: string;
  summary?: boolean;
  yes?: boolean;
  input?: boolean;
  country?: string;
};

const EXAMPLES: Record<ProductId, string[]> = {
  email: [
    "abstractapi email john@example.com",
    "abstractapi email john@example.com --json",
    "abstractapi email a@example.com b@example.com --fields email_deliverability.status",
    "cat emails.txt | abstractapi email --yes --output results.ndjson --summary",
  ],
  phone: [
    "abstractapi phone +14155552671",
    "abstractapi phone --country US 4155552671",
    "abstractapi phone +14155552671 --fields phone_validation.is_valid",
  ],
  ip: ["abstractapi ip 8.8.8.8", "abstractapi ip 2001:4860:4860::8888 --json", "cat ips.txt | abstractapi ip --yes"],
};

/** `email`, `phone` and `ip`: one command per product. */
export function addLookupCommand(program: Command, product: Product, io: Io, setExit: (code: ExitCode) => void): void {
  const command = program
    .command(product.id)
    .description(`Check ${product.nouns} with ${product.displayName}. One ${product.noun} uses one request on your plan.`)
    .argument("[items...]", `the ${product.nouns} to check; without them, one per line on stdin`)
    .option("--json", "print the API's JSON answer, even in a terminal")
    .option("--fields <paths>", "only these fields of each answer, as blocks or dot paths: security.is_vpn,location");
  if (product.id === "phone")
    command.option("--country <code>", "the country of numbers written without their country code, as ISO 3166-1 alpha-2: US");
  command
    .option("-o, --output <file>", "write one JSON line per item to this file")
    .option("--summary", "print counts, credits used and failed items at the end")
    .option("-y, --yes", `confirm a list of more than ${CONFIRM_ABOVE} items without a question`)
    .option("--no-input", "never ask a question (also ABSTRACT_NO_INPUT=1)")
    .addHelpText("after", `\nExamples:\n${EXAMPLES[product.id].map((line) => `  ${line}`).join("\n")}\n\nFields: ${product.docsUrl}`)
    .action(async (items: string[], options: LookupOptions) => setExit(await runLookup(product, items, options, io)));
}

async function runLookup(product: Product, args: string[], options: LookupOptions, io: Io): Promise<ExitCode> {
  const fromStdin = args.length === 0;
  if (fromStdin && isTerminal(io.stdin))
    throw usageError(`give ${product.aNoun} to check, or a list on stdin, one per line`);
  const items = (fromStdin ? (await readAll(io.stdin)).split(/\r?\n/) : args).map((item) => item.trim());
  const list = fromStdin ? items.filter((item) => item.length > 0) : items;
  if (list.length === 0) throw usageError(`stdin has no ${product.nouns}`);
  const fields = options.fields === undefined ? undefined : parseFields(options.fields);
  if (fields?.length === 0) throw usageError("--fields needs at least one field");
  const country = options.country === undefined ? undefined : countryCode(options.country);
  if (options.country !== undefined && !country)
    throw usageError(`--country takes an ISO 3166-1 alpha-2 code, such as US, and '${options.country}' is not one`);
  const query: LookupQuery = {
    // The summary counts fields of each answer: with --fields, the API is asked for them too.
    ...(fields ? { fields: options.summary ? [...new Set([...fields, ...product.summaryFields])] : fields } : {}),
    ...(country ? { country } : {}),
  };

  if (list.length > CONFIRM_ABOVE && !options.yes) await confirmList(product, list.length, io, options);
  const lookup = await openLookup(product, io, query);
  if (list.length > 1) await lookup.checkCredits?.(list.length);

  // A list from stdin is always a list, so a script that pipes one line gets the same shape.
  const several = fromStdin || list.length > 1;
  const json = options.json || fields !== undefined || !isTerminal(io.stdout);
  const output = options.output === undefined ? null : resolve(options.output);
  if (output) writeFileSync(output, "");
  const counter = new SummaryCounter(output);
  let failed = 0;
  let last: LookupResult | undefined;

  let index = 0;
  for await (const result of lookup(list)) {
    index += 1;
    last = result;
    counter.add(product, result);
    if (result.status === "error") failed += 1;
    const line = resultLine(product, result, fields);
    if (output) {
      appendFileSync(output, `${JSON.stringify(line)}\n`);
      if (isTerminal(io.stderr)) io.stderr.write(`\r${index}/${list.length}`);
      continue;
    }
    if (!several) {
      if (result.status === "ok") writeAnswer(product, result.input, line.data as Record<string, unknown>, json, io);
      continue;
    }
    if (json) io.stdout.write(`${JSON.stringify(line)}\n`);
    else if (result.status === "ok") {
      io.stdout.write(`(${index}/${list.length}) ${product.displayName}: ${result.input}\n`);
      io.stdout.write(readable(product, result.data, linksAllowed(io)));
    } else io.stderr.write(`(${index}/${list.length}) ${result.input}: Error: ${result.error.message}\n`);
  }
  if (output && isTerminal(io.stderr)) io.stderr.write(`\rWrote ${index} ${index === 1 ? "line" : "lines"} to ${output}\n`);

  if (options.summary) {
    const summary = counter.result();
    io.stdout.write(json || output ? `${JSON.stringify({ summary })}\n` : readableSummary(summary));
  }

  if (several) return failed > 0 ? EXIT.someItemsFailed : EXIT.ok;
  if (last?.status === "error") throw last.error;
  return EXIT.ok;
}

/** One answer on stdout: JSON (indented for a person), or the Readable view. */
function writeAnswer(product: Product, input: string, data: Record<string, unknown>, json: boolean, io: Io): void {
  if (json) io.stdout.write(`${JSON.stringify(data, null, isTerminal(io.stdout) ? 2 : undefined)}\n`);
  else io.stdout.write(`${product.displayName}: ${input}\n${readable(product, data, linksAllowed(io))}`);
}

async function confirmList(product: Product, count: number, io: Io, options: LookupOptions): Promise<void> {
  const cost =
    `This list has ${count} ${product.nouns} and uses up to ${count} requests (credits) on your ${product.displayName} plan.` +
    (product.batchUpload ? ` For a file, Batch upload in the dashboard (${DASHBOARD}) checks it without the CLI.` : "");
  if (!canAsk(io, promptsOff(io, options.input)))
    throw new CliError("invalid_usage", `${cost} Run it again with --yes to confirm.`, EXIT.usage);
  if (!(await confirm(io, `${cost} Continue?`)))
    throw new CliError("invalid_usage", "Cancelled. Nothing was looked up.", EXIT.usage);
}

type CheckOptions = { email?: string; phone?: string; ip?: string; json?: boolean; fields?: string };

/** `check`: each product's answer for the items given, keyed by product. No verdict. */
export function addCheckCommand(program: Command, io: Io, setExit: (code: ExitCode) => void): void {
  program
    .command("check")
    .description("Check an email address, a phone number and an IP address together. Each uses one request on its plan.")
    .option("--email <address>", "the email address to check")
    .option("--phone <number>", "the phone number to check")
    .option("--ip <address>", "the IP address to check")
    .option("--json", "print the JSON answers, even in a terminal")
    .option("--fields <paths>", "keep only these fields of each answer, as dot paths")
    .addHelpText(
      "after",
      "\nExamples:\n  abstractapi check --email john@example.com --phone +14155552671 --ip 8.8.8.8\n" +
        "  abstractapi check --email john@example.com --ip 8.8.8.8 --fields email_deliverability.status,security.is_vpn",
    )
    .action(async (options: CheckOptions) => setExit(await runCheck(options, io)));
}

async function runCheck(options: CheckOptions, io: Io): Promise<ExitCode> {
  const asked = PRODUCT_IDS.flatMap((id) => (options[id] === undefined ? [] : [{ product: PRODUCTS[id], item: options[id]!.trim() }]));
  if (asked.length === 0) throw usageError("give at least one of --email, --phone and --ip");
  const fields = options.fields === undefined ? undefined : parseFields(options.fields);
  if (fields?.length === 0) throw usageError("--fields needs at least one field");
  const json = options.json || fields !== undefined || !isTerminal(io.stdout);

  const results = await Promise.all(
    asked.map(async ({ product, item }): Promise<LookupResult> => {
      try {
        const lookup = await openLookup(product, io, fields ? { fields } : {});
        for await (const result of lookup([item])) return result;
        throw new Error("a lookup gave no result");
      } catch (error) {
        if (error instanceof CliError) return { input: item, status: "error", error };
        throw error;
      }
    }),
  );

  if (json) {
    const answers = Object.fromEntries(
      asked.map(({ product }, i) => {
        const result = results[i]!;
        if (result.status === "error") return [product.id, { error: errorBody(result.error) }];
        return [product.id, cut(product, result.data, fields)];
      }),
    );
    io.stdout.write(`${JSON.stringify(answers, null, isTerminal(io.stdout) ? 2 : undefined)}\n`);
  } else
    asked.forEach(({ product }, i) => {
      const result = results[i]!;
      if (result.status === "ok") writeAnswer(product, result.input, result.data, false, io);
      else io.stderr.write(`${product.displayName}: ${result.input}: Error: ${result.error.message}\n`);
    });

  return results.some((result) => result.status === "error") ? EXIT.someItemsFailed : EXIT.ok;
}
