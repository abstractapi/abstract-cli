import { createInterface } from "node:readline";
import { CliError } from "./errors.js";
import { EXIT } from "./exit-codes.js";
import { isTerminal, type Io } from "./io.js";

/** The whole of stdin as text. */
export async function readAll(stream: Io["stdin"]): Promise<string> {
  let text = "";
  for await (const chunk of stream) text += String(chunk);
  return text;
}

/** True when the CLI may ask a question: stdin and stdout are a terminal, and no switch turned prompts off. */
export function canAsk(io: Io, noInput: boolean): boolean {
  return !noInput && isTerminal(io.stdin) && isTerminal(io.stdout);
}

/** `--no-input`, or `ABSTRACT_NO_INPUT` set to anything but empty or `0`. */
export function promptsOff(io: Io, inputOption: boolean | undefined): boolean {
  const env = io.env.ABSTRACT_NO_INPUT;
  return inputOption === false || (env !== undefined && env !== "" && env !== "0");
}

/** Ask a yes/no question on stderr; true only for an explicit yes. */
export async function confirm(io: Io, question: string): Promise<boolean> {
  io.stderr.write(`${question} [y/N] `);
  const answer = await firstLine(io.stdin);
  return /^(y|yes)$/i.test(answer.trim());
}

async function firstLine(stream: Io["stdin"]): Promise<string> {
  const lines = createInterface({ input: stream, crlfDelay: Infinity, terminal: false });
  try {
    for await (const line of lines) return line;
    return "";
  } finally {
    lines.close();
  }
}

type RawInput = Io["stdin"] & { setRawMode?: (raw: boolean) => unknown };

/**
 * Read a secret. On a terminal: ask, and read it without echo. Else: the first line of stdin, so
 * `echo "$KEY" | abstractapi login --with-key` works and the key stays out of the arguments.
 */
export async function readSecret(io: Io, question: string): Promise<string> {
  const stdin = io.stdin as RawInput;
  if (!isTerminal(stdin) || typeof stdin.setRawMode !== "function") return (await firstLine(stdin)).trim();

  io.stderr.write(question);
  stdin.setRawMode(true);
  try {
    let value = "";
    for await (const chunk of stdin) {
      for (const char of String(chunk)) {
        if (char === "\r" || char === "\n") {
          io.stderr.write("\n");
          return value.trim();
        }
        if (char === "\u0003") {
          io.stderr.write("\n");
          throw new CliError("invalid_usage", "Cancelled. Nothing was saved.", EXIT.usage);
        }
        value = char === "\u007f" || char === "\b" ? value.slice(0, -1) : value + char;
      }
    }
    return value.trim();
  } finally {
    stdin.setRawMode(false);
    (stdin as NodeJS.ReadStream).pause?.();
  }
}
