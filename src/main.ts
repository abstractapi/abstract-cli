#!/usr/bin/env node
import { spawn } from "node:child_process";
import { osKeychain } from "./account/keychain.js";
import { run } from "./cli.js";

process.exitCode = await run({
  argv: process.argv.slice(2),
  env: process.env,
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  keychain: osKeychain,
  openUrl,
});

/** Open a URL in the default browser. False when there is none to open, such as over SSH on Linux. */
function openUrl(url: string): Promise<boolean> {
  const linux = process.platform !== "darwin" && process.platform !== "win32";
  if (linux && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return Promise.resolve(false);
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}
