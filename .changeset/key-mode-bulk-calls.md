---
"@abstractapi/cli": minor
---

In Key mode, a list goes to the API's bulk endpoint (`POST /v1/bulk/`) in batches of up to 100 items, or 25 for email addresses: one call per batch instead of one request per item. When a plan takes fewer items in one call, the CLI sends smaller batches. Each batch carries an `Idempotency-Key`, so a batch sent again after a lost answer is not charged twice. An API that answers `404` there still gets one request per item.

Commands, flags and the shape of the output do not change. The timing does: the lines of a list are printed when their batch is done, not one by one.
