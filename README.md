# Abstract CLI

`abstractapi` checks email addresses, phone numbers and IP addresses with [Abstract API](https://www.abstractapi.com) from your terminal, on your own plan. It prints the API's answer and nothing more: readable in a terminal, the exact API JSON for scripts and coding agents.

> **Status: in development.** Key mode works today: you give the CLI a product's API key. Signing in with the browser (`abstractapi login`) and `usage` come in the next releases.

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

## Use

Give the CLI the API key of each product you use, from the [dashboard](https://app.abstractapi.com), in an environment variable:

```bash
export ABSTRACT_EMAIL_INTELLIGENCE_API_KEY=...
export ABSTRACT_PHONE_INTELLIGENCE_API_KEY=...
export ABSTRACT_IP_INTELLIGENCE_API_KEY=...
```

Or save it once. The CLI reads the key from stdin, or asks for it without echo, so it never goes into your shell history:

```bash
abstractapi login --with-key --product email
```

A key in the environment wins over a saved key. `abstractapi whoami` shows which key each product uses, and `abstractapi logout` removes the saved keys.

Then check items. Each item uses one request on your plan, exactly like an API call:

```bash
abstractapi email john@example.com
abstractapi phone +14155552671
abstractapi ip 8.8.8.8
abstractapi check --email john@example.com --phone +14155552671 --ip 8.8.8.8
```

In a terminal, you see the main fields in the API's own words, each linked to its docs. Add `--json` for the API's JSON answer.

### Lists

Give several items as arguments, or one per line on stdin:

```bash
abstractapi ip 1.1.1.1 8.8.8.8
cat emails.txt | abstractapi email --yes --output results.ndjson --summary
```

The CLI sends one request per item, one at a time, and obeys the API's rate limit: after a `429` it waits for `Retry-After` and tries again, 3 tries in all. A failed item gets an error line and never stops the others. Above 10 items, the CLI says how many requests the list uses and asks before it runs; `--yes` confirms without a question. For a file of email addresses or phone numbers, Batch upload in the dashboard also works.

| Option | What it does |
|---|---|
| `--json` | Print the API's JSON, even in a terminal |
| `--fields <paths>` | Keep only these fields, with their nesting: `--fields security.is_vpn,location.country` |
| `-o, --output <file>` | Write one JSON line per item to a file |
| `--summary` | Print counts, credits used and failed items at the end |
| `-y, --yes` | Confirm a list of more than 10 items |
| `--no-input` | Never ask a question (also `ABSTRACT_NO_INPUT=1`) |

## For scripts and agents

When stdout is not a terminal, the CLI writes JSON:

- **One item**: the API's JSON answer, exactly as the API gives it.
- **A list** (several arguments, or stdin): one JSON line per item, in input order, printed as soon as the item is done: `{"input", "status": "ok", "data"}` or `{"input", "status": "error", "error"}`. A run that stops keeps the lines already printed.
- **`check`**: one object keyed by product (`email`, `phone`, `ip`). Each value is that API's answer, or `{"error": {...}}`.
- **`--summary`**: one last line, `{"summary": {...}}`.

Errors go to stderr as one JSON object:

```json
{"error":{"code":"invalid_usage","message":"unknown command 'foo'. Run `abstractapi --help` to see the commands and options.","retryable":false,"retry_after":null}}
```

The CLI never asks a question when stdin is not a terminal.

| Error code | Meaning |
|---|---|
| `invalid_usage` | Wrong command, option or argument |
| `invalid_input` | Not a valid item; nothing was sent |
| `validation_error` | The API refused the item as not valid input |
| `not_signed_in` | No API key for this product |
| `unauthorized` | The API refused the API key |
| `key_whitelist` | The key's domain and IP whitelist refuses this machine |
| `quota_reached`, `plan_limit_reached` | The plan has no requests left |
| `payment_required` | The plan does not include this request |
| `too_many_requests` | Rate limited, after 3 tries |
| `network_error` | The API could not be reached, or did not answer in time |
| `http_<status>` | The API answered an error with no code the CLI knows |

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

### Agent skill

The CLI ships an [Agent Skill](https://agentskills.io), [`skills/abstractapi/SKILL.md`](./skills/abstractapi/SKILL.md), that teaches coding agents when to use `abstractapi`, which command fits each task, the JSON shapes, and what to do on each error code. It also tells the agent to ask you before a list spends more than 10 credits.

Install it with the [`skills`](https://github.com/vercel-labs/skills) installer, which asks which agents to add it to:

```bash
npx skills add abstractapi/abstract-cli
```

Or copy the skill of the latest release into your agent's skills folder. For Claude Code:

```bash
curl -fsSL --create-dirs -o ~/.claude/skills/abstractapi/SKILL.md https://github.com/abstractapi/abstract-cli/releases/latest/download/SKILL.md
```

| Agent | For you, in every project | For one project |
|---|---|---|
| Claude Code | `~/.claude/skills/abstractapi/SKILL.md` | `.claude/skills/abstractapi/SKILL.md` |
| Codex | `~/.agents/skills/abstractapi/SKILL.md` | `.agents/skills/abstractapi/SKILL.md` |
| Cursor | `~/.cursor/skills/abstractapi/SKILL.md` | `.agents/skills/abstractapi/SKILL.md` |

The npm package has the same file, for the version you installed, at `skills/abstractapi/SKILL.md` in the package folder (`npm root -g` shows where global packages are).

## Privacy

The CLI sends nothing from your computer besides the API requests your commands make. No telemetry.

## License

[MIT](./LICENSE)
