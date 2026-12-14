import { Command, CommanderError } from "commander";
import { addAccountCommands } from "./commands/account.js";
import { addCheckCommand, addLookupCommand } from "./commands/lookup.js";
import { CliError, errorBody, usageError } from "./errors.js";
import { EXIT, type ExitCode } from "./exit-codes.js";
import { isTerminal, type Io } from "./io.js";
import { PRODUCT_IDS, PRODUCTS } from "./products.js";
import { VERSION } from "./version.js";

/**
 * Run the CLI once: parse `io.argv`, run the command, write to `io.stdout` and `io.stderr`, and
 * return the exit code. This is the seam the tests drive. It never calls `process.exit`.
 */
export async function run(io: Io): Promise<number> {
  let exitCode: ExitCode = EXIT.ok;
  const program = buildProgram(io, (code) => (exitCode = code));
  if (io.argv.length === 0) {
    program.outputHelp();
    return EXIT.ok;
  }
  const command = io.argv[0]!;
  if (!command.startsWith("-") && !isCommand(program, command))
    return report(usageError(`unknown command '${command}'`), io);
  try {
    await program.parseAsync([...io.argv], { from: "user" });
    return exitCode;
  } catch (error) {
    return report(error, io);
  }
}

function isCommand(program: Command, name: string): boolean {
  return name === "help" || program.commands.some((command) => command.name() === name || command.aliases().includes(name));
}

function buildProgram(io: Io, setExit: (code: ExitCode) => void): Command {
  const program = new Command("abstractapi")
    .description("Check email addresses, phone numbers and IP addresses with Abstract API.")
    .version(VERSION, "-v, --version", "Print the CLI version.")
    .helpOption("-h, --help", "Print help for a command.")
    .exitOverride()
    .configureOutput({
      writeOut: (text) => io.stdout.write(text),
      writeErr: (text) => io.stderr.write(text),
      // Errors go through `report`, in the CLI's own error shape.
      outputError: () => {},
    });
  for (const id of PRODUCT_IDS) addLookupCommand(program, PRODUCTS[id], io, setExit);
  addCheckCommand(program, io, setExit);
  addAccountCommands(program, io, setExit);
  // Every subcommand reports its errors through `report`, like the program.
  for (const command of program.commands)
    command.exitOverride().configureOutput({
      writeOut: (text) => io.stdout.write(text),
      writeErr: (text) => io.stderr.write(text),
      outputError: () => {},
    });
  program.addHelpText(
    "after",
    "\nAccount mode: run `abstractapi login` to sign in with your Abstract account in the browser.\n" +
      "\nKey mode: set ABSTRACT_EMAIL_INTELLIGENCE_API_KEY, ABSTRACT_PHONE_INTELLIGENCE_API_KEY or\n" +
      "ABSTRACT_IP_INTELLIGENCE_API_KEY, or save a key with `abstractapi login --with-key --product <product>`.\n" +
      "A product's API key wins over the sign-in.\n" +
      "\nDocs: https://docs.abstractapi.com",
  );
  return program;
}

/** Write an error to stderr, as JSON when stdout is not a terminal, and give its exit code. */
function report(error: unknown, io: Io): number {
  if (error instanceof CommanderError) {
    // `--help` and `--version` end the parse by throwing, with exit code 0.
    if (error.exitCode === 0) return EXIT.ok;
    error = usageError(error.message.replace(/^error: /, "").replace(/\.$/, ""));
  }
  if (!(error instanceof CliError)) throw error;
  if (isTerminal(io.stdout)) io.stderr.write(`Error: ${error.message}\n`);
  else io.stderr.write(`${JSON.stringify({ error: errorBody(error) })}\n`);
  return error.exitCode;
}
