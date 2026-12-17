import type { Command } from "commander";
import { accountClient, type McpClient } from "../account/mcp-client.js";
import { discover, mcpUrl, notSignedIn, revoke, signIn } from "../account/oauth.js";
import { loadAccount, saveTokens } from "../account/session.js";
import { credentialsPath, removeCredentials, saveProductKey } from "../credentials.js";
import { CliError, errorBody, lookupError, usageError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { isTerminal, type Io } from "../io.js";
import { findKey, keyCaller, userAgent } from "../lookup.js";
import { DASHBOARD, PRODUCT_IDS, PRODUCTS, productOf, type Product } from "../products.js";
import { keyUsage, USAGE_URL } from "../key-client.js";
import { readSecret } from "../prompt.js";

type LoginOptions = { withKey?: boolean; product?: string };

const STORE_TEXT = { keychain: "the OS keychain", file: "a file only you can read" } as const;

/** `login`, `logout`, `whoami`, `usage` and `docs search`. */
export function addAccountCommands(program: Command, io: Io, setExit: (code: ExitCode) => void): void {
  program
    .command("login")
    .description("Sign in with your Abstract account in the browser (Account mode), or save a product's API key (Key mode).")
    .option("--with-key", "save an API key instead (read from stdin, or asked without echo in a terminal)")
    .option("--product <product>", `with --with-key, the key's product: ${PRODUCT_IDS.join(", ")}`)
    .addHelpText(
      "after",
      "\nExamples:\n  abstractapi login\n  abstractapi login --with-key --product email\n" +
        '  printf "%s" "$ABSTRACT_KEY" | abstractapi login --with-key --product ip',
    )
    .action(async (options: LoginOptions) => setExit(await (options.withKey ? saveKey(options, io) : login(options, io))));

  program
    .command("logout")
    .description("Sign out (the sign-in is revoked), and remove the API keys saved with `abstractapi login --with-key`.")
    .action(async () => setExit(await logout(io)));

  program
    .command("whoami")
    .description("Show whether you are signed in, and which credentials each product uses. Never prints a key or token.")
    .action(async () => setExit(await whoami(io)));

  program
    .command("usage")
    .description(
      "Show each product's plan, requests used and left, reset date and rate limit. Uses no requests. " +
        "A product with an API key set reads it with that key; the others, with your sign-in.",
    )
    .option("--json", "print the JSON answer, even in a terminal")
    .action(async (options: { json?: boolean }) => setExit(await usage(options.json || !isTerminal(io.stdout), io)));

  const docs = program.command("docs").description("Search the Abstract API docs.");
  docs
    .command("search")
    .description("Search the docs, and print the matching sections with their links. Needs `abstractapi login`.")
    .argument("<query...>", "what to search for")
    .option("--json", "print the JSON answer, even in a terminal")
    .addHelpText("after", '\nExamples:\n  abstractapi docs search "is_disposable"\n  abstractapi docs search phone line type')
    .action(async (query: string[], options: { json?: boolean }) => {
      const client = await signedInClient(io, "`abstractapi docs search` needs Account mode");
      const text = await client.callTool("docs_search", { query: query.join(" ") });
      io.stdout.write(options.json || !isTerminal(io.stdout) ? `${JSON.stringify({ text })}\n` : `${text}\n`);
      setExit(EXIT.ok);
    });
  for (const command of docs.commands)
    command.exitOverride().configureOutput({
      writeOut: (text) => io.stdout.write(text),
      writeErr: (text) => io.stderr.write(text),
      outputError: () => {},
    });
}

async function signedInClient(io: Io, what: string): Promise<McpClient> {
  const client = await accountClient(io, userAgent());
  if (!client) throw notSignedIn(`${what}. Run \`abstractapi login\` to sign in with your Abstract account.`);
  return client;
}

async function login(options: LoginOptions, io: Io): Promise<ExitCode> {
  if (options.product !== undefined) throw usageError("--product goes with --with-key");
  const resource = mcpUrl(io.env);
  const server = await discover(resource);
  const tokens = await signIn(io, resource, server);
  const store = await saveTokens(
    io,
    resource,
    { token_endpoint: server.token_endpoint, revocation_endpoint: server.revocation_endpoint },
    tokens,
  );
  if (isTerminal(io.stdout))
    io.stdout.write(
      `Signed in. Products with no API key set now use your Abstract account. Your sign-in is in ${STORE_TEXT[store]}.\n`,
    );
  else io.stdout.write(`${JSON.stringify({ signed_in: true, credentials_store: store })}\n`);
  return EXIT.ok;
}

async function logout(io: Io): Promise<ExitCode> {
  const resource = mcpUrl(io.env);
  const account = await loadAccount(io, resource);
  let revoked = false;
  if (account?.record.revocation_endpoint) revoked = await revoke(account.record.revocation_endpoint, account.tokens.refresh_token);
  if (io.keychain) await io.keychain.delete(resource).catch(() => {});
  const removed = await removeCredentials(io.env, resource);
  if (isTerminal(io.stdout)) {
    if (!removed) io.stdout.write("You were not signed in, and no API keys were saved.\n");
    else io.stdout.write(account ? "Signed out, and removed the saved API keys.\n" : "Removed the saved API keys.\n");
    if (account && !revoked) io.stdout.write(`The server did not confirm the sign-out: you can remove the CLI's access in the dashboard at ${DASHBOARD}.\n`);
  } else io.stdout.write(`${JSON.stringify({ removed, revoked })}\n`);
  return EXIT.ok;
}

async function whoami(io: Io): Promise<ExitCode> {
  const account = await loadAccount(io, mcpUrl(io.env));
  const products = await Promise.all(
    PRODUCT_IDS.map(async (id) => {
      const found = await findKey(PRODUCTS[id], io);
      const keyFrom = found ? (found.source.kind === "env" ? found.source.variable : "saved") : null;
      return [id, { mode: found ? "key" : account ? "account" : null, key_from: keyFrom }] as const;
    }),
  );
  const answer = {
    account: { signed_in: account !== undefined, credentials_store: account?.record.store ?? null },
    ...Object.fromEntries(products),
  };
  if (!isTerminal(io.stdout)) {
    io.stdout.write(`${JSON.stringify(answer)}\n`);
    return EXIT.ok;
  }
  io.stdout.write(account ? `Signed in (your sign-in is in ${STORE_TEXT[account.record.store]}).\n` : "Not signed in.\n");
  for (const [id, { mode, key_from }] of products) {
    const how =
      mode === "account" ? "Account mode" : key_from === null ? "no API key" : key_from === "saved" ? "Key mode, saved key" : `Key mode, ${key_from}`;
    io.stdout.write(`${PRODUCTS[id].displayName.padEnd(19)}  ${how}\n`);
  }
  return EXIT.ok;
}

/** One product in `usage`: its usage, as the Usage API or `get_usage` gives it, or its error. */
type UsageEntry = { data: Record<string, unknown> } | { product: Product; error: CliError };

/**
 * `usage`: each product with an API key set reads the Usage API with that key (Key mode); the
 * other products come from `get_usage` when signed in (Account mode). With neither, exit 2.
 * Signed in with no key set, `get_usage`'s answer is printed as-is.
 */
async function usage(json: boolean, io: Io): Promise<ExitCode> {
  const found = await Promise.all(PRODUCT_IDS.map(async (id) => ({ product: PRODUCTS[id], key: await findKey(PRODUCTS[id], io) })));
  const keyed = found.flatMap(({ product, key }) => (key ? [{ product, key }] : []));
  const client = keyed.length < PRODUCT_IDS.length ? await accountClient(io, userAgent()) : undefined;

  if (keyed.length === 0) {
    if (!client)
      throw notSignedIn(
        "Not signed in, and no API key set. Run `abstractapi login` to use your Abstract account, " +
          `or set a product's API key, such as ${PRODUCTS.email.keyEnv} (your keys are in the dashboard at ${DASHBOARD}).`,
      );
    const text = await client.callTool("get_usage", {});
    const products = json ? undefined : accountProducts(text);
    if (products) writeUsage(products, io);
    else io.stdout.write(`${text}\n`);
    return EXIT.ok;
  }

  // A product pointed at another server (`ABSTRACT_…_API_URL`) holds that server's key: it is not
  // sent to the production Usage API, only to the one ABSTRACT_USAGE_API_URL names.
  const usageUrl = io.env.ABSTRACT_USAGE_API_URL;
  const [fromKeys, fromAccount] = await Promise.all([
    Promise.all(
      keyed.map(async ({ product, key }): Promise<UsageEntry> => {
        if (io.env[product.urlEnv] && !usageUrl)
          return {
            product,
            error: new CliError(
              "invalid_usage",
              `${product.urlEnv} points ${product.displayName} at another server, so its API key is not sent to ${USAGE_URL}. ` +
                "Set ABSTRACT_USAGE_API_URL to that server's Usage API.",
              EXIT.usage,
            ),
          };
        const result = await keyUsage(product, keyCaller(key, usageUrl || USAGE_URL));
        return result.status === "ok" ? { data: result.data } : { product, error: result.error };
      }),
    ),
    client ? signedInUsage(client) : Promise.resolve(undefined),
  ]);
  // A product with a key reads its own usage: the sign-in's entry for it is left out.
  const keyedNames = new Set(keyed.map(({ product }) => product.displayName));
  const entries: UsageEntry[] = [
    ...fromKeys,
    ...(Array.isArray(fromAccount) ? fromAccount : []).filter((entry) => !keyedNames.has(String(entry.product))).map((data) => ({ data })),
  ];
  const order = (entry: UsageEntry) => {
    const name = "data" in entry ? entry.data.product : entry.product.displayName;
    const index = PRODUCT_IDS.findIndex((id) => PRODUCTS[id].displayName === name);
    return index < 0 ? PRODUCT_IDS.length : index;
  };
  entries.sort((a, b) => order(a) - order(b));
  // The sign-in failed: the products with a key still show, and the sign-in's error goes to stderr.
  const accountError = fromAccount instanceof CliError ? fromAccount : undefined;

  const failed = entries.flatMap((entry) => ("error" in entry ? [entry] : []));
  if (entries.length === 1 && failed.length === 1 && !accountError) throw failed[0]!.error;
  if (json) {
    io.stdout.write(
      `${JSON.stringify({
        products: entries.map((entry) =>
          "data" in entry ? entry.data : { product: entry.product.displayName, error: errorBody(entry.error) },
        ),
      })}\n`,
    );
    if (accountError) io.stderr.write(`${JSON.stringify({ error: errorBody(accountError) })}\n`);
  } else {
    writeUsage(entries.flatMap((entry) => ("data" in entry ? [entry.data] : [])), io);
    for (const { product, error } of failed) io.stderr.write(`${product.displayName}: Error: ${error.message}\n`);
    if (accountError) io.stderr.write(`Products with no API key: Error: ${accountError.message}\n`);
  }
  return failed.length > 0 || accountError ? EXIT.someItemsFailed : EXIT.ok;
}

/** `get_usage`'s products, or its error: a failed sign-in must not hide the products read with a key. */
async function signedInUsage(client: McpClient): Promise<Record<string, unknown>[] | CliError> {
  try {
    const products = accountProducts(await client.callTool("get_usage", {}));
    if (products) return products;
    return lookupError("upstream_error", "The Abstract API server gave a usage answer the CLI cannot read. Try again in a moment.");
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
}

/** The products of a `get_usage` answer, or undefined when the CLI cannot read it. */
function accountProducts(text: string): Record<string, unknown>[] | undefined {
  try {
    const products = (JSON.parse(text) as { products?: unknown }).products;
    return Array.isArray(products) ? (products as Record<string, unknown>[]) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One line per product for a person: plan, requests, the billing period when the answer has it,
 * and the rate limit. A free plan's requests do not renew.
 */
function writeUsage(products: Record<string, unknown>[], io: Io): void {
  for (const entry of products) {
    const started = entry.period_start ? `, period started ${String(entry.period_start)}` : "";
    const resets = entry.reset_date ? `, resets ${String(entry.reset_date)}` : "";
    const renews = entry.renews === false ? ", does not renew" : "";
    const rate =
      typeof entry.rate_limit === "number"
        ? `, ${entry.rate_limit} ${entry.rate_limit === 1 ? "request" : "requests"} per second`
        : "";
    io.stdout.write(
      `${String(entry.product).padEnd(19)}  ${String(entry.plan)}: ${String(entry.requests_used)} of ${String(entry.requests_included)} requests used, ` +
        `${String(entry.requests_left)} left${started}${resets}${renews}${rate}\n`,
    );
  }
}

async function saveKey(options: LoginOptions, io: Io): Promise<ExitCode> {
  if (options.product === undefined) throw usageError(`--with-key needs --product (${PRODUCT_IDS.join(", ")})`);
  const product = productOf(options.product);
  if (!product) throw usageError(`unknown product '${options.product}': use ${PRODUCT_IDS.join(", ")}`);

  const key = await readSecret(io, `Paste your ${product.displayName} API key (from ${DASHBOARD}): `);
  if (key.length === 0) throw usageError("no API key on stdin");
  if (/\s/.test(key)) throw usageError("an API key has no spaces");
  await saveProductKey(io.env, product.id, key);

  const path = credentialsPath(io.env);
  const shadowed = Boolean(io.env[product.keyEnv]?.trim());
  if (isTerminal(io.stdout)) {
    io.stdout.write(`Saved your ${product.displayName} API key to ${path}.\n`);
    if (shadowed) io.stdout.write(`${product.keyEnv} is set, and it wins over the saved key.\n`);
  } else io.stdout.write(`${JSON.stringify({ product: product.id, saved_to: path, env_wins: shadowed })}\n`);
  return EXIT.ok;
}
