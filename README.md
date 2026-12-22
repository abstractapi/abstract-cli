# Abstract CLI

`abstractapi` checks email addresses, phone numbers and IP addresses with [Abstract API](https://www.abstractapi.com) from your terminal, on your own plan. It prints the API's answer and nothing more: readable in a terminal, the exact API JSON for scripts and coding agents.

> **Status: in development.** The commands and their JSON can still change before 1.0.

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

Sign in with your Abstract account. The CLI opens your browser, you allow it, and it keeps the sign-in in your OS keychain (or, on a machine with none, in a file only you can read):

```bash
abstractapi login
```

On a machine with no browser, open the URL the CLI prints in any browser on the same machine. The sign-in lasts up to 90 days, and ends after 30 days without use. `abstractapi logout` ends it.

This is **Account mode**: lookups use the API keys of your account, and `abstractapi usage` shows each product's plan, requests left, reset date and rate limit. `abstractapi docs search <words>` searches the docs.

### Key mode

You can also give the CLI the API key of a product, from the [dashboard](https://app.abstractapi.com), for CI or a machine where you do not sign in. Set it in an environment variable:

```bash
export ABSTRACT_EMAIL_INTELLIGENCE_API_KEY=...
export ABSTRACT_PHONE_INTELLIGENCE_API_KEY=...
export ABSTRACT_IP_INTELLIGENCE_API_KEY=...
```

Or save it once. The CLI reads the key from stdin, or asks for it without echo, so it never goes into your shell history:

```bash
abstractapi login --with-key --product email
```

A key in the environment wins over a saved key, and a product's key wins over the sign-in. `abstractapi whoami` shows whether you are signed in and which credentials each product uses, and `abstractapi logout` signs out and removes the saved keys.

`abstractapi usage` works in Key mode too: for each product whose key is set, it reads the Usage API (`GET /v1/usage/`, with the key in the `Authorization` header) and shows the plan, requests used and left, reset date and rate limit in requests per second. It uses no requests. Products with no key set come from your sign-in, when you are signed in.

Then check items. Each item uses one request on your plan, exactly like an API call:

```bash
abstractapi email john@example.com
abstractapi phone +14155552671
abstractapi phone --country US 4155552671
abstractapi ip 8.8.8.8
abstractapi check --email john@example.com --phone +14155552671 --ip 8.8.8.8
```

In a terminal, you see the main fields in the API's own words, each linked to its docs. Add `--json` for the API's JSON answer.

A phone number written without its country code (a national number) needs `--country` with the ISO 3166-1 alpha-2 code of its country, such as `US` or `gb`. It applies to every number in the command. An invalid code exits `1` before any request. Signed in, `--country` needs a product key until the Abstract API server takes it.

### Lists

Give several items as arguments, or one per line on stdin:

```bash
abstractapi ip 1.1.1.1 8.8.8.8
cat emails.txt | abstractapi email --yes --output results.ndjson --summary
```

In Key mode, the CLI sends a list to the API's bulk endpoint, `POST /v1/bulk/`, in batches of up to 100 items (25 for email addresses), one call per batch. When your plan takes fewer items in one call, the CLI sends smaller batches. One item, or an API that answers `404` there, gets one request per item, one at a time. Either way the CLI obeys the API's rate limit: after a `429` it waits for `Retry-After` and tries the call again, 3 tries in all. A `429` uses no credits. When the answer of a batch is lost (a timeout or a dropped connection), the CLI does not send the batch again: its items get a `network_error`. They can have used their credits, and if you send them again, they are charged again. In Account mode, it sends the items in groups of 10, and on a free plan it refuses a list that has more items than the plan has requests left, before it looks anything up. A failed item gets an error line and never stops the others. Above 10 items, the CLI says how many requests the list uses and asks before it runs; `--yes` confirms without a question. For a file of email addresses or phone numbers, Batch upload in the dashboard also works.

| Option | What it does |
|---|---|
| `--json` | Print the API's JSON, even in a terminal |
| `--fields <paths>` | Only these fields of each answer, as blocks or dot paths: `--fields security.is_vpn,location`. The API answers only them, and each answer keeps its item's own field (`email_address`, `phone_number`, `ip_address`) |
| `--country <code>` | `phone` only: the country of national numbers, ISO 3166-1 alpha-2 (`US`) |
| `-o, --output <file>` | Write one JSON line per item to a file |
| `--summary` | Print counts, credits used and failed items at the end |
| `-y, --yes` | Confirm a list of more than 10 items |
| `--no-input` | Never ask a question (also `ABSTRACT_NO_INPUT=1`) |

## For scripts and agents

When stdout is not a terminal, the CLI writes JSON:

- **One item**: the API's JSON answer, exactly as the API gives it.
- **A list** (several arguments, or stdin): one JSON line per item, in input order: `{"input", "status": "ok", "data"}` or `{"input", "status": "error", "error"}`. A line is printed as soon as its item is done; in Key mode, where a list goes in bulk calls, that is when its batch is done. A run that stops keeps the lines already printed, and a batch that was sent can have used its credits before its lines are printed.
- **`check`**: one object keyed by product (`email`, `phone`, `ip`). Each value is that API's answer, or `{"error": {...}}`.
- **`--summary`**: one last line, `{"summary": {...}}`.
- **`usage`**: `{"products": [{"product", "plan", "requests_included", "requests_used", "requests_left", "reset_date", "rate_limit"}]}`. `reset_date` is `null` on a free plan; `rate_limit` is in requests per second. In Key mode each entry is the Usage API's answer for that product's key, which also has `period_start` and `renews`; a product whose key failed is `{"product", "error": {...}}`.
- **`--fields`**: the same rules as the APIs' `fields` parameter. Names are matched in any letter case, the item's own field is always kept, nesting and key order are kept, a field asked for that has no data is `null`, and a path the answer does not have is left out, with no error.
- **`docs search`**: `{"text": "..."}`, the matching sections with their links.

In Account mode, each lookup call's trace id goes to stderr as one JSON line, `{"trace_id": "..."}`. Give it to support when a lookup goes wrong.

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
| `not_signed_in` | Not signed in and no API key for this product, or the sign-in expired or was revoked |
| `email_not_verified` | Reserved: the account's email address is not verified |
| `unauthorized` | The API refused the API key |
| `key_whitelist` | The key's domain and IP whitelist refuses this machine |
| `no_api_key`, `api_key_disabled` | Account mode: the account has no API key for this product, or it is disabled |
| `quota_reached`, `plan_limit_reached` | The plan has no requests left (or, on a free plan, fewer than the list) |
| `payment_required` | The plan does not include this request |
| `too_many_requests` | Rate limited, after 3 tries |
| `not_sent` | Signed in: not sent, to stay within the rate limit; nothing was looked up |
| `network_error` | The API could not be reached, or did not answer in time |
| `upstream_error` | The Abstract API server failed, or gave an answer the CLI cannot read |
| `cli_outdated` | The server no longer matches this version of the CLI: update it |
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
