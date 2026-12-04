#!/bin/sh
# Install the abstractapi CLI on macOS or Linux: download the binary for this machine from GitHub
# Releases, check its SHA-256, and put it in ~/.local/bin.
#
#   curl -fsSL https://github.com/abstractapi/abstract-cli/releases/latest/download/install.sh | sh
#
# Settings, all optional:
#   ABSTRACTAPI_VERSION=0.1.0           install this version, not the latest one
#   ABSTRACTAPI_INSTALL_DIR=/usr/local/bin
#   ABSTRACTAPI_DOWNLOAD_URL=<url>      download the files from this folder (a mirror), not GitHub
set -eu

releases="https://github.com/abstractapi/abstract-cli/releases"
install_dir="${ABSTRACTAPI_INSTALL_DIR:-$HOME/.local/bin}"

fail() {
  echo "abstractapi install: $*" >&2
  exit 1
}

npm_hint="Install it with npm instead: npm install -g @abstractapi/cli"

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "no binary for $(uname -s). $npm_hint" ;;
esac

case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) fail "no binary for the $(uname -m) CPU. $npm_hint" ;;
esac

# A shell under Rosetta reports x86_64 on an Apple silicon Mac: install the native binary.
if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
  arch=arm64
fi

# The Linux binaries need glibc. Alpine and other musl systems use the npm package.
if [ "$os" = linux ] && ldd --version 2>&1 | grep -qi musl; then
  fail "the Linux binaries need glibc, and this system uses musl. $npm_hint"
fi

if [ -n "${ABSTRACTAPI_DOWNLOAD_URL:-}" ]; then
  base="${ABSTRACTAPI_DOWNLOAD_URL%/}"
elif [ -n "${ABSTRACTAPI_VERSION:-}" ]; then
  base="$releases/download/v${ABSTRACTAPI_VERSION#v}"
else
  base="$releases/latest/download"
fi

asset="abstractapi-$os-$arch"

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 3 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$1"
  else
    fail "curl or wget is needed to download the CLI"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum or shasum is needed to check the download"
  fi
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

download "$base/$asset" "$tmp/$asset" || fail "could not download $base/$asset"
download "$base/SHA256SUMS" "$tmp/SHA256SUMS" || fail "could not download $base/SHA256SUMS"

expected="$(awk -v name="$asset" '$2 == name { print $1 }' "$tmp/SHA256SUMS")"
[ -n "$expected" ] || fail "SHA256SUMS has no line for $asset"
actual="$(sha256 "$tmp/$asset")"
[ "$actual" = "$expected" ] || fail "the SHA-256 of $asset is $actual, but SHA256SUMS says $expected. Nothing was installed."

chmod 755 "$tmp/$asset"
mkdir -p "$install_dir"
mv "$tmp/$asset" "$install_dir/abstractapi"

echo "Installed abstractapi $("$install_dir/abstractapi" --version) to $install_dir/abstractapi"
case ":$PATH:" in
  *":$install_dir:"*) ;;
  *) echo "Add $install_dir to your PATH to run abstractapi from any folder." ;;
esac
