// Build the standalone `abstractapi` binaries with `bun build --compile`, one per target, into
// `dist-bin/`, with a `SHA256SUMS` file. The release uploads them to GitHub Releases, where the
// install script downloads them.
//
//   node scripts/build-binaries.mjs          # every target (macOS only: it signs the macOS ones)
//   node scripts/build-binaries.mjs --host   # only the target of this machine
//
// macOS kills an unsigned arm64 binary, and Bun leaves its binaries unsigned, so each macOS binary
// gets an ad-hoc signature here. That needs `codesign`, so a full build runs on macOS.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The x64 targets use Bun's "baseline" build, which also runs on CPUs without AVX2.
const TARGETS = {
  "darwin-arm64": "bun-darwin-arm64",
  "darwin-x64": "bun-darwin-x64-baseline",
  "linux-arm64": "bun-linux-arm64",
  "linux-x64": "bun-linux-x64-baseline",
  "windows-x64": "bun-windows-x64-baseline",
};

const OUT = "dist-bin";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const host = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
const names = process.argv.includes("--host") ? [host] : Object.keys(TARGETS);

for (const name of names) {
  if (!TARGETS[name]) throw new Error(`no binary target for ${name}`);
  if (name.startsWith("darwin-") && process.platform !== "darwin")
    throw new Error(`${name} must be built on macOS, to sign it`);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
const sums = [];
for (const name of names) {
  const file = join(OUT, `abstractapi-${name}${name.startsWith("windows-") ? ".exe" : ""}`);
  run("bun", [
    "build", "src/main.ts", "--compile", `--target=${TARGETS[name]}`, `--outfile=${file}`,
    `--define=ABSTRACTAPI_VERSION=${JSON.stringify(version)}`,
    // A binary must not read a `.env` or `bunfig.toml` from the folder it runs in.
    "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
  ]);
  if (name.startsWith("darwin-")) {
    // Bun writes a signature placeholder that `codesign` cannot replace: remove it, then sign.
    run("codesign", ["--remove-signature", file]);
    run("codesign", ["--sign", "-", file]);
  }
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  sums.push(`${hash}  ${file.slice(OUT.length + 1)}`);
}
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(`built ${names.length} binaries of abstractapi ${version} in ${OUT}/`);

function run(command, args) {
  execFileSync(command, args, { stdio: "inherit" });
}
