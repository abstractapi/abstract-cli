# @abstractapi/cli

## 0.2.0

### Minor Changes

- db6e96d: Add an agent skill, `skills/abstractapi/SKILL.md`, that teaches coding agents to use the CLI: the commands for each task, the JSON shapes, `--output` and `--summary` for large lists, and what to do on each error and exit code. It ships in the npm package and with each GitHub release. Install it with `npx skills add abstractapi/abstract-cli`.

## 0.1.0

### Minor Changes

- 0363bc7: First release of the `abstractapi` CLI, with `--version` and `--help`.
- b755d14: Add the lookup commands in Key mode: `email`, `phone`, `ip` and `check`, with lists from arguments or stdin, `--json`, `--fields`, `--output`, `--summary`, `--yes` and `--no-input`. Add `login --with-key`, `logout` and `whoami` for product API keys.
- 0363bc7: Standalone binaries for macOS, Linux and Windows on each GitHub release, and an install script for macOS and Linux.
