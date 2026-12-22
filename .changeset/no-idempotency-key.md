---
"@abstractapi/cli": minor
---

In Key mode, the CLI no longer sends an `Idempotency-Key` with a list, and no longer sends a batch again when its answer is lost (a timeout or a dropped connection). The items of that batch get a `network_error`: they can have used their credits, and if you send them again, they are charged again. After a `429`, which uses no credits, the CLI still tries again.
