import { createRequire } from "node:module";

// The standalone binaries have no `package.json` beside them, so their build defines this constant
// (see `scripts/build-binaries.mjs`). The npm package reads its own `package.json`.
declare const ABSTRACTAPI_VERSION: string | undefined;

export const VERSION: string = typeof ABSTRACTAPI_VERSION === "string" ? ABSTRACTAPI_VERSION : packageVersion();

function packageVersion(): string {
  // `package.json` is one level up from both `src/` (tests) and `dist/` (the package).
  return (createRequire(import.meta.url)("../package.json") as { version: string }).version;
}
