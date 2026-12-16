---
"@abstractapi/cli": patch
---

In Key mode, a list goes to the API's bulk endpoint (`POST /v1/bulk/`) in batches of up to 100 items, or 25 for email addresses: one call per batch instead of one request per item. An API that answers `404` there still gets one request per item. Commands, flags and output do not change.
