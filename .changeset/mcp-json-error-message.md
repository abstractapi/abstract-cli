---
"@abstractapi/cli": patch
---

When signed in, an error that the Abstract API server sends as JSON shows its message, not the raw JSON. A list item the server did not send, to stay within the rate limit, keeps its code `not_sent` and is retryable.
