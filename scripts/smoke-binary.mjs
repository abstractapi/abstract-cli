// Run a standalone binary from `dist-bin/` as a user would, with no repo around it: it must print
// the package version, give a JSON usage error with exit code 1 for an unknown command, and sign
// out with no network, which loads the OS keychain's native module (or falls back without it).
//
//   node scripts/smoke-binary.mjs dist-bin/abstractapi-linux-x64
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const binary = resolve(process.argv[2] ?? "");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const cwd = mkdtempSync(`${tmpdir()}/abstractapi-binary-`);
try {
  const printed = check(["--version"], 0).stdout.trim();
  if (printed !== version) throw new Error(`expected version ${version}, got ${printed}`);
  const { stderr } = check(["frobnicate"], 1);
  if (JSON.parse(stderr).error?.code !== "invalid_usage") throw new Error(`expected a usage error, got ${stderr}`);
  const logout = JSON.parse(check(["logout"], 0).stdout);
  if (logout.removed !== false) throw new Error(`expected nothing to remove, got ${JSON.stringify(logout)}`);
  console.log(`binary ${printed} runs`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

function check(args, exitCode) {
  // Its own config folder, so the run never reads or changes the machine's credentials.
  const env = { ...process.env, XDG_CONFIG_HOME: cwd, APPDATA: cwd };
  const result = spawnSync(binary, args, { cwd, env, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== exitCode)
    throw new Error(`${binary} ${args.join(" ")}: exit ${result.status ?? result.signal}, expected ${exitCode}\n${result.stderr}`);
  return result;
}
