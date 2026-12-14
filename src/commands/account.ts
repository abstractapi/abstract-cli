import type { Command } from "commander";
import { accountClient, type McpClient } from "../account/mcp-client.js";
import { discover, mcpUrl, notSignedIn, revoke, signIn } from "../account/oauth.js";
import { loadAccount, saveTokens } from "../account/session.js";
import { credentialsPath, removeCredentials, saveProductKey } from "../credentials.js";
import { usageError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { isTerminal, type Io } from "../io.js";
import { findKey, userAgent } from "../lookup.js";
import { DASHBOARD, PRODUCT_IDS, PRODUCTS, productOf } from "../products.js";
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
    .description("Show each product's plan, requests used and requests left. Needs `abstractapi login`.")
    .option("--json", "print the JSON answer, even in a terminal")
    .action(async (options: { json?: boolean }) => {
      const client = await signedInClient(io, "`abstractapi usage` needs Account mode");
      const text = await client.callTool("get_usage", {});
      writeUsage(text, options.json || !isTerminal(io.stdout), io);
      setExit(EXIT.ok);
    });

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

/** `get_usage`'s answer: as-is for a program, one line per product for a person. */
function writeUsage(text: string, json: boolean, io: Io): void {
  if (json) {
    io.stdout.write(`${text}\n`);
    return;
  }
  let products: Record<string, unknown>[] = [];
  try {
    products = (JSON.parse(text) as { products?: Record<string, unknown>[] }).products ?? [];
  } catch {
    io.stdout.write(`${text}\n`);
    return;
  }
  for (const entry of products) {
    const resets = entry.reset_date ? `, resets ${String(entry.reset_date)}` : "";
    io.stdout.write(
      `${String(entry.product).padEnd(19)}  ${String(entry.plan)}: ${String(entry.requests_used)} of ${String(entry.requests_included)} requests used, ` +
        `${String(entry.requests_left)} left${resets}\n`,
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
