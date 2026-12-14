import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { lookupError, type ErrorCode } from "../src/errors.js";
import { EXIT } from "../src/exit-codes.js";
import { runCli } from "./harness.js";

/**
 * The agent skill ships with the CLI, so every command, option and environment variable it names
 * must exist in this CLI's `--help`, and its error and exit-code tables must match the CLI's.
 */
// A Windows checkout can give the file CRLF line endings.
const skill = readFileSync(new URL("../skills/abstractapi/SKILL.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/**
 * The help of the program and of each command, by command name ("" for the program). A command
 * with subcommands (`docs search`) gets its subcommands' help too.
 */
const help = new Map<string, string>();

beforeAll(async () => {
  const root = await runCli(["--help"]);
  help.set("", root.stdout);
  for (const command of commandsIn(root.stdout)) {
    const own = (await runCli([command, "--help"])).stdout;
    const subcommands = await Promise.all(commandsIn(own).map(async (sub) => (await runCli([command, sub, "--help"])).stdout));
    help.set(command, [own, ...subcommands].join("\n"));
  }
});

/** The command names in the program's help: the lines under "Commands:". */
function commandsIn(text: string): string[] {
  const section = text.split("Commands:\n")[1] ?? "";
  return [...section.matchAll(/^ {2}([a-z][a-z-]*)\b/gm)].map((match) => match[1]!).filter((name) => name !== "help");
}

/** Each `abstractapi <command> …` the skill runs, up to the end of its code span or line. */
const invocations = [...skill.matchAll(/\babstractapi +([a-z][a-z-]*)([^`\n|<]*)/g)].map((match) => ({
  command: match[1]!,
  options: [...match[2]!.matchAll(/(?<=^|\s)(--?[a-z][a-z-]*)/g)].map((option) => option[1]!),
}));

/** True when `option` is listed in `text`, a help output: `--json`, or `-o` in `-o, --output <file>`. */
function lists(text: string, option: string): boolean {
  return new RegExp(`(^|[\\s,])${option}(?=[\\s,<]|$)`, "m").test(text);
}

describe("the agent skill", () => {
  it("has a name that matches its folder and a description agents can load", () => {
    const frontmatter = skill.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
    expect(frontmatter).toMatch(/^name: abstractapi$/m);
    const description = frontmatter.match(/^description: (.+)$/m)?.[1] ?? "";
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(1024);
  });

  it("runs only commands the CLI has", () => {
    expect(invocations.length).toBeGreaterThan(0);
    for (const { command } of invocations) expect(help.has(command), `abstractapi ${command}`).toBe(true);
  });

  it("gives each command only options its --help lists", () => {
    for (const { command, options } of invocations)
      for (const option of options)
        expect(lists(help.get(command) ?? "", option) || lists(help.get("")!, option), `abstractapi ${command} ${option}`).toBe(true);
  });

  it("names only options some --help lists", () => {
    const everyHelp = [...help.values()].join("\n");
    for (const [option] of skill.matchAll(/(?<=[\s`(])--[a-z][a-z-]*/g)) expect(lists(everyHelp, option), option).toBe(true);
  });

  it("names only environment variables the --help documents", () => {
    const everyHelp = [...help.values()].join("\n");
    const variables = [...skill.matchAll(/\bABSTRACT_[A-Z_]+\b/g)].map((match) => match[0]);
    expect(variables.length).toBeGreaterThan(0);
    for (const variable of variables) expect(everyHelp, variable).toContain(variable);
  });

  it("gives each error code the exit code the CLI gives it", () => {
    const section = skill.split("## Errors")[1]!.split("\n## ")[0]!;
    const rows = [...section.matchAll(/^\| (`[a-z_<>]+`(?:, `[a-z_<>]+`)*) \| (\d) \|/gm)];
    expect(rows.length).toBeGreaterThan(0);
    for (const [, codes, exit] of rows)
      for (const [, code] of codes!.matchAll(/`([a-z_<>]+)`/g)) {
        // `http_<status>`: an error the CLI does not know, which is a product API error.
        const errorCode = (code === "http_<status>" ? "http_418" : code) as ErrorCode;
        expect(lookupError(errorCode, "").exitCode, code).toBe(Number(exit));
      }
  });

  it("lists every exit code the CLI has", () => {
    const section = skill.split("## Exit codes")[1]!;
    const exits = [...section.matchAll(/^\| (\d) \|/gm)].map((match) => Number(match[1]));
    expect(exits).toEqual(Object.values(EXIT));
  });
});
