---
"@abstractapi/cli": minor
---

Account mode: `abstractapi login` signs in with your Abstract account in the browser, and lookups without an API key use your account. The sign-in is kept in the OS keychain, or in a file only you can read. New commands: `abstractapi usage` (plan and requests left) and `abstractapi docs search`. `logout` now also ends the sign-in, and `whoami` shows it. New error codes: `upstream_error` and `cli_outdated`; `email_not_verified` is reserved.
