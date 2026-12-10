// Pack the package, install the tarball into an empty folder, and run the installed CLI, as a
// user who runs `npm install -g @abstractapi/cli` would. Catches a wrong `bin`, a missing file in
// `files` (the agent skill included), or a build that does not run without the repo around it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const shell = process.platform === "win32";
const { version, bin } = JSON.parse(readFileSync("package.json", "utf8"));
const dir = mkdtempSync(join(tmpdir(), "abstractapi-smoke-"));
try {
  const [{ filename }] = JSON.parse(execFileSync(npm, ["pack", "--json", "--pack-destination", dir], { encoding: "utf8", shell }));
  execFileSync(npm, ["install", "--prefix", dir, "--no-audit", "--no-fund", join(dir, filename)], { stdio: "inherit", shell });
  const entry = join(dir, "node_modules", "@abstractapi", "cli", bin.abstractapi);
  if (!readFileSync(entry, "utf8").startsWith("#!/usr/bin/env node")) throw new Error(`${entry} has no node shebang`);
  const printed = execFileSync(process.execPath, [entry, "--version"], { encoding: "utf8" }).trim();
  if (printed !== version) throw new Error(`expected version ${version}, got ${printed}`);
  const skill = join(dir, "node_modules", "@abstractapi", "cli", "skills", "abstractapi", "SKILL.md");
  if (!/^---\r?\nname: abstractapi\r?\n/.test(readFileSync(skill, "utf8"))) throw new Error(`${skill} is not the agent skill`);
  console.log(`packed CLI ${printed} runs`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
