# Abstract CLI

`abstractapi` checks email addresses, phone numbers and IP addresses with [Abstract API](https://www.abstractapi.com) from your terminal, on your own plan. It prints the API's answer and nothing more: readable in a terminal, the exact API JSON for scripts and coding agents.

> **Status: in development.** This release has only `--version` and `--help`. The lookup commands (`email`, `phone`, `ip`, `check`), `login` and `usage` come in the next releases.

## Install

With npm (Node.js 22.12 or later):

```bash
npx @abstractapi/cli --help
npm install -g @abstractapi/cli
```

With Homebrew, on macOS or Linux:

```bash
brew install abstractapi/tap/abstractapi
```

As a standalone binary on macOS or Linux, with no Node.js:

```bash
curl -fsSL https://github.com/abstractapi/abstract-cli/releases/latest/download/install.sh | sh
```

The script downloads the binary for your system from [GitHub Releases](https://github.com/abstractapi/abstract-cli/releases), checks its SHA-256, and puts it in `~/.local/bin`. Set `ABSTRACTAPI_INSTALL_DIR` to install it somewhere else, or `ABSTRACTAPI_VERSION` to install a given version. Each release also has the binaries for Windows and the `SHA256SUMS` file, to download them yourself.

## For scripts and agents

When stdout is not a terminal, the CLI writes JSON. Errors go to stderr as one JSON object:

```json
{"error":{"code":"invalid_usage","message":"unknown command 'foo'. Run `abstractapi --help` to see the commands and options.","retryable":false,"retry_after":null}}
```

The CLI never asks a question when stdin is not a terminal.

| Exit code | Meaning |
|---|---|
| 0 | The API answered and the answer is printed |
| 1 | Usage error, or input the API rejects |
| 2 | Not signed in, token expired, or email not verified |
| 3 | Plan or quota refusal |
| 4 | Rate limited, after the retries |
| 5 | Product API, MCP or network error |
| 6 | Several items: at least one item failed |

The exit code depends only on whether the lookup worked, never on what the answer says.

## Privacy

The CLI sends nothing from your computer besides the API requests your commands make. No telemetry.

## License

[MIT](./LICENSE)
