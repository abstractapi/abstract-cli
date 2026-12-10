---
name: abstractapi
description: Check email addresses, phone numbers and IP addresses with the Abstract API CLI (`abstractapi`) — email deliverability and risk, phone validity and carrier, IP location and VPN, proxy or Tor flags. Use when screening a sign-up, cleaning or enriching a list of emails, phone numbers or IPs, looking up one item, or writing code against the Email Reputation, Phone Intelligence or IP Intelligence API responses.
license: MIT
---

# Abstract API CLI

`abstractapi` sends each item to Abstract API on the user's own plan and prints the API's answer as-is. It adds no verdict: you read the fields and decide, or report them to the user.

The CLI runs in **Key mode**: one API key per product. Signing in with the browser, and a command that shows the plan's usage, come in a later release.

## Credits

Every item you look up spends one **credit**, one request on the user's paid or free plan, exactly like an API call. An item the CLI or the API refuses (an error line) spends none.

- Look up only the items the user asked about.
- A list of more than 10 items needs the user's OK in the conversation first. Tell them how many items, and so how many credits, then pass `--yes`. Without `--yes` the CLI refuses the list with exit code 1 and sends nothing.
- To retry, send only the failed items again, never the whole list.

## Before the first lookup

1. Find the CLI: `abstractapi --version`. If the command is missing, run it as `npx @abstractapi/cli` with the same arguments, or ask the user to install it (`npm install -g @abstractapi/cli`, or `brew install abstractapi/tap/abstractapi`).
2. See which products have a key: `abstractapi whoami`. It prints `{"email":{"mode":"key","key_from":"ABSTRACT_EMAIL_INTELLIGENCE_API_KEY"},"phone":{"mode":null,"key_from":null},...}` and never a key. `key_from` is the environment variable, `"saved"` for a key saved with `login --with-key`, or `null` for no key.
3. For a product with no key, ask the user to give one, from their dashboard at https://app.abstractapi.com, in one of these ways:
   - set `ABSTRACT_EMAIL_INTELLIGENCE_API_KEY`, `ABSTRACT_PHONE_INTELLIGENCE_API_KEY` or `ABSTRACT_IP_INTELLIGENCE_API_KEY` in the environment you run commands in; or
   - run `abstractapi login --with-key --product <email|phone|ip>` in their own terminal. It reads the key from stdin without echo and saves it for every later run.

   The key stays out of the conversation and out of command arguments: ask the user to set it, never to paste it to you. A key in the environment wins over a saved key.

Pass `--json` and `--no-input` on every lookup. `--json` gives the API's JSON even when your shell is a terminal; `--no-input` makes sure the CLI never waits for an answer (`ABSTRACT_NO_INPUT=1` does the same for every command).

## Commands

| Task | Command |
|---|---|
| One email address | `abstractapi email john@example.com --json` |
| One phone number (E.164 is safest) | `abstractapi phone +14155552671 --json` |
| One IP address (IPv4 or IPv6) | `abstractapi ip 8.8.8.8 --json` |
| Screen a sign-up: several products at once | `abstractapi check --email john@example.com --phone +14155552671 --ip 203.0.113.7 --json` |
| Several items | `abstractapi email a@example.com b@example.com --json` |
| A list from a file, one item per line | `abstractapi email --yes --no-input --output results.ndjson --summary < emails.txt` |
| Only some fields | `abstractapi ip 8.8.8.8 --fields security.is_vpn,location.country_code` |

`check` takes any of `--email`, `--phone` and `--ip`, one item each, and spends one credit per item given. `email`, `phone` and `ip` take items as arguments, or one per line on stdin when there are no arguments.

**Use cases.**

- **Screen a sign-up**: `check` with the email, phone and IP you have. Read `email_deliverability.status`, `email_quality.is_disposable`, `phone_validation.is_valid`, `security.is_vpn` and `security.is_proxy`, and give the user the facts. The decision is theirs.
- **Clean a list**: `email` with `--output` and `--summary` (see **Large lists**). The summary counts `deliverable`, `undeliverable` and `unknown`.
- **Enrich a lead**: `email` for the address, `ip` for the sign-up IP (`location.*`, `company.name`, `asn.name`), `phone` for the carrier and line type.
- **Build an integration**: run one real lookup with `--json` and copy its exact shape into your types and code. The fields are documented at https://docs.abstractapi.com/api/email-reputation, https://docs.abstractapi.com/api/phone-intelligence and https://docs.abstractapi.com/api/ip-intelligence. Application code calls the REST API directly, as the docs show; the CLI is for trying it.

For a file of thousands of email addresses or phone numbers, Batch upload in the dashboard (https://app.abstractapi.com) is the alternative to a CLI list. IP addresses have no Batch upload.

## Output

stdout has only results; errors and progress go to stderr. The JSON shapes:

- **One item as an argument**: the API's JSON answer, unchanged.
- **A list** (several arguments, or anything on stdin, even one line): one JSON line per item, in input order, printed as soon as the item is done: `{"input":"…","status":"ok","data":{…}}` or `{"input":"…","status":"error","error":{…}}`. `data` is the API's answer, unchanged. If the run stops, the lines already printed stay valid, and their credits are spent.
- **`check`**: one object keyed by product: `{"email":{…},"phone":{…},"ip":{…}}`. Each value is that API's answer, or `{"error":{…}}`.
- **An error**: `{"code":"…","message":"…","retryable":false,"retry_after":null}`. A single item's or a command's error is on stderr as `{"error":{…}}`. `retry_after` is the seconds to wait, when the API named a wait.
- **`--fields`**: a comma list of dot paths. The CLI keeps only those fields, with their nesting, in every shape above. A path the answer does not have is left out, with no error. `--fields` always gives JSON.

## Large lists

Keep a list's results out of your context: write them to a file and read only what you need.

```bash
abstractapi email --yes --no-input --output results.ndjson --summary < emails.txt
```

With `--output`, the item lines go to the file, and stdout gets only the `--summary` line:

```json
{"summary":{"items":4,"ok":3,"failed":1,"credits_used":3,"counts":{"email":{"deliverable":2,"undeliverable":1}},"failed_items":[{"input":"bad","code":"invalid_input"}],"output":"/abs/path/results.ndjson"}}
```

`counts` holds Email's `email_deliverability.status` values, Phone's `valid` and `invalid`, and IP's `is_vpn`, `is_proxy`, `is_tor` and `is_hosting` (when true) plus `top_country_codes`. Then query the file with `jq`:

```bash
jq -r 'select(.status == "ok" and .data.email_deliverability.status == "undeliverable") | .input' results.ndjson
jq -r 'select(.status == "error") | .input' results.ndjson > retry.txt
```

The CLI sends one request at a time and obeys the plan's rate limit, so a long list takes a while on a free plan (about one item per second). Run it in the background when your tools allow.

## Errors

Read `code` first; `retryable` says whether the same request can pass later.

| `code` | Exit | What happened | What you do |
|---|---|---|---|
| `invalid_usage` | 1 | Wrong command, option or argument, or a list of more than 10 items without `--yes` | Fix the command. For the list: get the user's OK on the credit count, then add `--yes` |
| `invalid_input` | 1 | Not a valid item; nothing was sent | Fix the item or report it. Sending it again gives the same error |
| `validation_error` | 1 | The API refused the item as not valid input | Report the item to the user |
| `not_signed_in` | 2 | No API key for this product | Ask the user for a key (see **Before the first lookup**) |
| `unauthorized` | 2 | The API refused the key | Stop. Ask the user to check the key in the dashboard |
| `key_whitelist` | 2 | The key's domain or IP whitelist refuses this machine | Stop. The user changes the whitelist in the dashboard |
| `quota_reached`, `plan_limit_reached` | 3 | The plan has no requests left | Stop. Tell the user; retrying spends nothing and passes nothing |
| `payment_required` | 3 | The plan does not include this request | Stop. Tell the user |
| `too_many_requests` | 4 | Rate limited, after 3 tries that obeyed `Retry-After` | Wait `retry_after` seconds (or a minute), then send only these items again |
| `network_error` | 5 | No answer, or no answer in 20 seconds | Retry once after a short wait; if it fails again, tell the user |
| `http_<status>` | 5 | The API answered an error the CLI does not know | `retryable: true` (a 5xx): retry once later. Else stop and report it |

## Exit codes

The exit code says whether the lookups worked, never what the answers say: an `undeliverable` email still exits 0.

| Exit | Meaning |
|---|---|
| 0 | Every lookup worked, and its answer is printed |
| 1 | Usage error, or input the API rejects |
| 2 | No key, or the key is refused |
| 3 | Plan or quota refusal |
| 4 | Rate limited, after the retries |
| 5 | Network or API error |
| 6 | A list or `check`: at least one item failed; its own line or `error` object says why |
