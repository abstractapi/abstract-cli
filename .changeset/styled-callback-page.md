---
"@abstractapi/cli": patch
---

`abstractapi login`: the page your browser shows after you sign in now looks like Abstract's consent page, with the logo and a centered card. When the sign-in fails (you deny it, the answer is not for this sign-in, or the token exchange fails), the page says why, with the same message as the terminal, instead of saying you are signed in before the CLI knows.
