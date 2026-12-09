import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The install script runs on macOS and Linux only. These tests serve a release from a local
// folder through ABSTRACTAPI_DOWNLOAD_URL, with a stand-in binary that prints a version.
const script = new URL("../install.sh", import.meta.url).pathname;
const asset = `abstractapi-${process.platform}-${process.arch}`;

describe.skipIf(process.platform === "win32")("install.sh", () => {
  let dir: string;
  let release: string;
  let installDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "abstractapi-install-"));
    release = join(dir, "release");
    installDir = join(dir, "bin");
    mkdirSync(release);
    writeFileSync(join(release, asset), "#!/bin/sh\necho 9.9.9\n");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function sums(hash: string) {
    writeFileSync(join(release, "SHA256SUMS"), `${hash}  ${asset}\nffff  abstractapi-other\n`);
  }

  function install() {
    return spawnSync("sh", [script], {
      encoding: "utf8",
      env: {
        ...process.env,
        ABSTRACTAPI_DOWNLOAD_URL: pathToFileURL(release).href,
        ABSTRACTAPI_INSTALL_DIR: installDir,
      },
    });
  }

  it("installs the binary for this machine when its SHA-256 matches", () => {
    sums(createHash("sha256").update(readFileSync(join(release, asset))).digest("hex"));

    const result = install();

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Installed abstractapi 9.9.9 to ${installDir}/abstractapi`);
    expect(spawnSync(join(installDir, "abstractapi"), { encoding: "utf8" }).stdout).toBe("9.9.9\n");
  });

  it("installs nothing when the SHA-256 does not match", () => {
    sums("0".repeat(64));

    const result = install();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`the SHA-256 of ${asset} is`);
    expect(result.stderr).toContain("Nothing was installed.");
    expect(existsSync(join(installDir, "abstractapi"))).toBe(false);
  });

  it("installs nothing when the release has no binary for this machine", () => {
    rmSync(join(release, asset));
    sums("0".repeat(64));

    const result = install();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`could not download`);
    expect(existsSync(join(installDir, "abstractapi"))).toBe(false);
  });
});

