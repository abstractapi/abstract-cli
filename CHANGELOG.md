# @abstractapi/cli

## 0.6.0

### Minor Changes

- ea71abd: In Key mode, the CLI no longer sends an `Idempotency-Key` with a list, and no longer sends a batch again when its answer is lost (a timeout or a dropped connection). The items of that batch get a `network_error`: they can have used their credits, and if you send them again, they are charged again. After a `429`, which uses no credits, the CLI still tries again.

## 0.5.0

### Minor Changes

- ad6a995: `--fields` is now sent to the API as its `fields` parameter, on single lookups, lists (in the bulk call's body) and `check`, so the API answers only the fields asked for. The CLI's own filter, used when signed in, follows the same rules as the API: names match in any letter case, each answer keeps its item's own field (`email_address` and `suggested_correction`, `phone_number`, `ip_address`), nesting and key order are kept, a field asked for that has no data is `null`, unknown paths are left out, and a block asked for whole wins over a path inside it. Signed in, `fields` goes to the Abstract API server when it takes it.
  
  `abstractapi usage` works with a product's API key: for each product whose key is set, it reads the Usage API and shows the plan, requests used and left, reset date and rate limit. Signed in, `usage` also shows the rate limit when the server returns it.
  
  `abstractapi phone --country <code>` reads national numbers as numbers of that country (ISO 3166-1 alpha-2, any letter case), for one number or a list. Signed in, it needs a product key until the Abstract API server takes `country`.

## 0.4.0

### Minor Changes

- 70f6b96: In Key mode, a list goes to the API's bulk endpoint (`POST /v1/bulk/`) in batches of up to 100 items, or 25 for email addresses: one call per batch instead of one request per item. When a plan takes fewer items in one call, the CLI sends smaller batches. Each batch carries an `Idempotency-Key`, so a batch sent again after a lost answer is not charged twice. An API that answers `404` there still gets one request per item.
  
  Commands, flags and the shape of the output do not change. The timing does: the lines of a list are printed when their batch is done, not one by one.

### Patch Changes

- c28902b: When signed in, an error that the Abstract API server sends as JSON shows its message, not the raw JSON. A list item the server did not send, to stay within the rate limit, keeps its code `not_sent` and is retryable.

## 0.3.1

### Patch Changes

- 26558dc: Name items in the right plural ("email addresses", "IP addresses") in help and list messages, and show "—" instead of `null` or an empty cell in the readable view. JSON output is unchanged.
- 56c05c2: `abstractapi login`: the page your browser shows after you sign in now looks like Abstract's consent page, with the logo and a centered card. When the sign-in fails (you deny it, the answer is not for this sign-in, or the token exchange fails), the page says why, with the same message as the terminal, instead of saying you are signed in before the CLI knows.

## 0.3.0

### Minor Changes

- 603d333: Account mode: `abstractapi login` signs in with your Abstract account in the browser, and lookups without an API key use your account. The sign-in is kept in the OS keychain, or in a file only you can read. New commands: `abstractapi usage` (plan and requests left) and `abstractapi docs search`. `logout` now also ends the sign-in, and `whoami` shows it. New error codes: `upstream_error` and `cli_outdated`; `email_not_verified` is reserved.

## 0.2.0

### Minor Changes

- db6e96d: Add an agent skill, `skills/abstractapi/SKILL.md`, that teaches coding agents to use the CLI: the commands for each task, the JSON shapes, `--output` and `--summary` for large lists, and what to do on each error and exit code. It ships in the npm package and with each GitHub release. Install it with `npx skills add abstractapi/abstract-cli`.

## 0.1.0

### Minor Changes

- 0363bc7: First release of the `abstractapi` CLI, with `--version` and `--help`.
- b755d14: Add the lookup commands in Key mode: `email`, `phone`, `ip` and `check`, with lists from arguments or stdin, `--json`, `--fields`, `--output`, `--summary`, `--yes` and `--no-input`. Add `login --with-key`, `logout` and `whoami` for product API keys.
- 0363bc7: Standalone binaries for macOS, Linux and Windows on each GitHub release, and an install script for macOS and Linux.
