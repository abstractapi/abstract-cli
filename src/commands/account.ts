import type { Command } from "commander";
import { credentialsPath, removeCredentials, saveProductKey } from "../credentials.js";
import { usageError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { isTerminal, type Io } from "../io.js";
import { findKey } from "../lookup.js";
import { DASHBOARD, PRODUCT_IDS, PRODUCTS, productOf } from "../products.js";
import { readSecret } from "../prompt.js";

type LoginOptions = { withKey?: boolean; product?: string };

/** `login`, `logout` and `whoami`. Today they handle Product keys (Key mode). */
export function addAccountCommands(program: Command, io: Io, setExit: (code: ExitCode) => void): void {
  program
    .command("login")
    .description("Save a product's API key for Key mode. The key is read from stdin, never from an argument.")
    .option("--with-key", "save an API key (read from stdin, or asked without echo in a terminal)")
    .option("--product <product>", `the key's product: ${PRODUCT_IDS.join(", ")}`)
    .addHelpText(
      "after",
      "\nExamples:\n  abstractapi login --with-key --product email\n" +
        '  printf "%s" "$ABSTRACT_KEY" | abstractapi login --with-key --product ip',
    )
    .action(async (options: LoginOptions) => setExit(await login(options, io)));

  program
    .command("logout")
    .description("Remove the API keys saved with `abstractapi login --with-key`.")
    .action(async () => {
      const removed = await removeCredentials(io.env);
      if (isTerminal(io.stdout))
        io.stdout.write(removed ? "Removed the saved API keys.\n" : "No API keys were saved.\n");
      else io.stdout.write(`${JSON.stringify({ removed })}\n`);
      setExit(EXIT.ok);
    });

  program
    .command("whoami")
    .description("Show which credentials each product uses. Never prints a key.")
    .action(async () => {
      const modes = Object.fromEntries(
        await Promise.all(
          PRODUCT_IDS.map(async (id) => {
            const found = await findKey(PRODUCTS[id], io);
            const keyFrom = found ? (found.source.kind === "env" ? found.source.variable : "saved") : null;
            return [id, { mode: found ? "key" : null, key_from: keyFrom }] as const;
          }),
        ),
      );
      if (!isTerminal(io.stdout)) io.stdout.write(`${JSON.stringify(modes)}\n`);
      else
        for (const id of PRODUCT_IDS) {
          const { key_from } = modes[id]!;
          const how = key_from === null ? "no API key" : key_from === "saved" ? "Key mode, saved key" : `Key mode, ${key_from}`;
          io.stdout.write(`${PRODUCTS[id].displayName.padEnd(19)}  ${how}\n`);
        }
      setExit(EXIT.ok);
    });
}

async function login(options: LoginOptions, io: Io): Promise<ExitCode> {
  if (!options.withKey)
    throw usageError("signing in with the browser is not available yet; save an API key with `abstractapi login --with-key --product <product>`");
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
