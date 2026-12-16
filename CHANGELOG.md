# @abstractapi/cli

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
