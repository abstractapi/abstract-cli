# Abstract CLI

`abstractapi` checks email addresses, phone numbers and IP addresses with [Abstract API](https://www.abstractapi.com) from your terminal, on your own plan. It prints the API's answer and nothing more: readable in a terminal, the exact API JSON for scripts and coding agents.

> **Status: in development.** This release has only `--version` and `--help`. The lookup commands (`email`, `phone`, `ip`, `check`), `login` and `usage` come in the next releases.

## Install

```bash
npx @abstractapi/cli --help
```

Or install it globally: `npm install -g @abstractapi/cli`. Requires Node.js 22.12 or later. Homebrew, an install script and standalone binaries come later.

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
