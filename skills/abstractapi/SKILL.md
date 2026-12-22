---
name: abstractapi
description: Check email addresses, phone numbers and IP addresses with the Abstract API CLI (`abstractapi`) — email deliverability and risk, phone validity and carrier, IP location and VPN, proxy or Tor flags. Use when screening a sign-up, cleaning or enriching a list of emails, phone numbers or IPs, looking up one item, or writing code against the Email Reputation, Phone Intelligence or IP Intelligence API responses.
license: MIT
---

# Abstract API CLI

`abstractapi` sends each item to Abstract API on the user's own plan and prints the API's answer as-is. It adds no verdict: you read the fields and decide, or report them to the user.

The CLI has two modes. **Account mode**: the user signed in with `abstractapi login`, and lookups use their account's API keys. **Key mode**: an API key per product, in the environment or saved. A product's key wins over the sign-in.

## Credits

Every item you look up spends one **credit**, one request on the user's paid or free plan, exactly like an API call. An item the CLI or the API refuses (an error line) spends none.

- Look up only the items the user asked about.
- A list of more than 10 items needs the user's OK in the conversation first. Tell them how many items, and so how many credits, then pass `--yes`. Without `--yes` the CLI refuses the list with exit code 1 and sends nothing.
- To retry, send only the failed items again, never the whole list.

## Before the first lookup

1. Find the CLI: `abstractapi --version`. If the command is missing, run it as `npx @abstractapi/cli` with the same arguments, or ask the user to install it (`npm install -g @abstractapi/cli`, or `brew install abstractapi/tap/abstractapi`).
2. See how each product runs: `abstractapi whoami`. It prints `{"account":{"signed_in":true,"credentials_store":"keychain"},"email":{"mode":"account","key_from":null},"phone":{"mode":"key","key_from":"ABSTRACT_PHONE_INTELLIGENCE_API_KEY"},...}` and never a key or token. `mode` is `"account"`, `"key"`, or `null` when the product has neither. `key_from` is the environment variable, `"saved"` for a key saved with `login --with-key`, or `null`.
3. When a product's `mode` is `null`, ask the user to run `abstractapi login` in their own terminal: it opens their browser, they allow the CLI, and every later run uses their account. Where they cannot sign in (CI, a server), they give a product's API key from their dashboard at https://app.abstractapi.com instead:
   - set `ABSTRACT_EMAIL_INTELLIGENCE_API_KEY`, `ABSTRACT_PHONE_INTELLIGENCE_API_KEY` or `ABSTRACT_IP_INTELLIGENCE_API_KEY` in the environment you run commands in; or
   - run `abstractapi login --with-key --product <email|phone|ip>` in their own terminal. It reads the key from stdin without echo and saves it for every later run.

   Keys and sign-ins stay out of the conversation and out of command arguments: ask the user to set them, never to paste them to you. A key in the environment wins over a saved key.

Pass `--json` and `--no-input` on every lookup. `--json` gives the API's JSON even when your shell is a terminal; `--no-input` makes sure the CLI never waits for an answer (`ABSTRACT_NO_INPUT=1` does the same for every command).

## Commands

| Task | Command |
|---|---|
| One email address | `abstractapi email john@example.com --json` |
| One phone number (E.164 is safest) | `abstractapi phone +14155552671 --json` |
| A national number (no country code) | `abstractapi phone --country US 4155552671 --json` |
| One IP address (IPv4 or IPv6) | `abstractapi ip 8.8.8.8 --json` |
| Screen a sign-up: several products at once | `abstractapi check --email john@example.com --phone +14155552671 --ip 203.0.113.7 --json` |
| Several items | `abstractapi email a@example.com b@example.com --json` |
| A list from a file, one item per line | `abstractapi email --yes --no-input --output results.ndjson --summary < emails.txt` |
| Only some fields | `abstractapi ip 8.8.8.8 --fields security.is_vpn,location.country_code` |
| Plan, requests left and rate limit | `abstractapi usage --json` |
| Search the docs (Account mode) | `abstractapi docs search phone line type --json` |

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
- **A list** (several arguments, or anything on stdin, even one line): one JSON line per item, in input order: `{"input":"…","status":"ok","data":{…}}` or `{"input":"…","status":"error","error":{…}}`. `data` is the API's answer, unchanged. Lines are printed when their batch is done (up to 100 items in Key mode, 25 for email addresses), not one by one. If the run stops, the lines already printed stay valid, and their credits are spent; a batch that was sent and not yet printed can have used its credits too.
- **`check`**: one object keyed by product: `{"email":{…},"phone":{…},"ip":{…}}`. Each value is that API's answer, or `{"error":{…}}`.
- **An error**: `{"code":"…","message":"…","retryable":false,"retry_after":null}`. A single item's or a command's error is on stderr as `{"error":{…}}`. `retry_after` is the seconds to wait, when the API named a wait.
- **`usage`**: `{"products":[{"product":"IP Intelligence","plan":"Free","requests_included":1000,"requests_used":5,"requests_left":995,"reset_date":null,"rate_limit":1}]}`. `reset_date` is `null` on a free plan. `rate_limit` is the requests per second the plan allows: pace a long list to it. A paid plan can show `requests_left: 0` and still answer, when it allows overage. It works in both modes: a product with a key set reads its own key's usage (with `period_start` and `renews` too), and uses no requests. A product whose key failed is `{"product":"…","error":{…}}`, and the command exits 6.
- **`docs search`**: `{"text":"…"}`, the matching doc sections with their links.
- **Trace ids**: in Account mode, each lookup call writes `{"trace_id":"…"}` to stderr. Give it to the user when they contact support.
- **`--fields`**: a comma list of top-level blocks or dot paths, in any letter case. The API answers only those fields, with their nesting and key order, in every shape above. Each answer keeps its item's own field (`email_address` and `suggested_correction`, `phone_number`, `ip_address`), so you can match it to its input. A field asked for that has no data is `null`; a path the answer does not have is left out, with no error. `--fields` always gives JSON.
- **`--country`**: on `phone` only. Phone numbers written without their country code (`4155552671`) come back invalid unless you pass the country as an ISO 3166-1 alpha-2 code (`--country US`). Use it whenever the user's numbers are national. It applies to every number in the command; an invalid code exits 1 before any request. Signed in with no Phone Intelligence key, it exits 1 until the Abstract API server takes it: ask the user for a key, or for the numbers in E.164.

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

In Key mode the CLI sends a list in bulk calls of up to 100 items (25 for email addresses), or fewer when the plan takes fewer in one call. Where the API has no bulk endpoint, it sends one request at a time and obeys the plan's rate limit, so a long list takes a while on a free plan (about one item per second). Account mode sends groups of 10. Run a long list in the background when your tools allow.

On a free plan, Account mode refuses a list with more items than the plan has requests left (`quota_reached`, before any lookup). Check `abstractapi usage --json` first, and send a shorter list.

## Errors

Read `code` first; `retryable` says whether the same request can pass later.

| `code` | Exit | What happened | What you do |
|---|---|---|---|
| `invalid_usage` | 1 | Wrong command, option or argument, or a list of more than 10 items without `--yes` | Fix the command. For the list: get the user's OK on the credit count, then add `--yes` |
| `invalid_input` | 1 | Not a valid item; nothing was sent | Fix the item or report it. Sending it again gives the same error |
| `validation_error` | 1 | The API refused the item as not valid input | Report the item to the user |
| `not_signed_in` | 2 | Not signed in and no API key for this product, or the sign-in expired or was revoked | Ask the user to run `abstractapi login` (see **Before the first lookup**) |
| `email_not_verified` | 2 | Reserved: the account's email address is not verified | Ask the user to verify it in the dashboard, then `abstractapi login` |
| `unauthorized` | 2 | The API refused the key | Stop. Ask the user to check the key in the dashboard |
| `key_whitelist` | 2 | The key's domain or IP whitelist refuses this machine | Stop. The user changes the whitelist in the dashboard |
| `no_api_key`, `api_key_disabled` | 3 | Account mode: the account has no API key for this product, or it is disabled | Stop. The user creates or enables the key in the dashboard |
| `quota_reached`, `plan_limit_reached` | 3 | The plan has no requests left, or (free plan, Account mode) fewer than the list | Stop. Tell the user; retrying spends nothing and passes nothing |
| `payment_required` | 3 | The plan does not include this request | Stop. Tell the user |
| `too_many_requests` | 4 | Rate limited, after up to 3 tries that obeyed `Retry-After` | Wait `retry_after` seconds (or a minute), then send only these items again |
| `not_sent` | 4 | Signed in: the server did not send the item, to stay within the rate limit; nothing was looked up | Send only these items again in a moment |
| `network_error` | 5 | No answer, or no answer in time (20 seconds for one item, 55 for a bulk call). A bulk call is not sent again: its items can have used their credits | One item: retry once after a short wait; if it fails again, tell the user. Items of a list: ask the user before you send them again, since they can be charged twice |
| `upstream_error` | 5 | The Abstract API server failed | Retry once after a short wait; if it fails again, tell the user with the trace id |
| `cli_outdated` | 5 | This CLI version no longer matches the server | Ask the user to update the CLI (`npm install -g @abstractapi/cli@latest`, or `brew upgrade abstractapi`) |
| `http_<status>` | 5 | The API answered an error the CLI does not know | `retryable: true` (a 5xx): retry once later. Else stop and report it |

## Exit codes

The exit code says whether the lookups worked, never what the answers say: an `undeliverable` email still exits 0.

| Exit | Meaning |
|---|---|
| 0 | Every lookup worked, and its answer is printed |
| 1 | Usage error, or input the API rejects |
| 2 | Not signed in and no key, the sign-in expired, or the key is refused |
| 3 | Plan or quota refusal |
| 4 | Rate limited, after the retries |
| 5 | Network, API or server error, or the CLI is outdated |
| 6 | A list or `check`: at least one item failed; its own line or `error` object says why |
