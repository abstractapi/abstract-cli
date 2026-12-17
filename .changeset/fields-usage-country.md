---
"@abstractapi/cli": minor
---

`--fields` is now sent to the API as its `fields` parameter, on single lookups, lists (in the bulk call's body) and `check`, so the API answers only the fields asked for. The CLI's own filter, used when signed in, follows the same rules as the API: names match in any letter case, each answer keeps its item's own field (`email_address` and `suggested_correction`, `phone_number`, `ip_address`), nesting and key order are kept, a field asked for that has no data is `null`, unknown paths are left out, and a block asked for whole wins over a path inside it. Signed in, `fields` goes to the Abstract API server when it takes it.

`abstractapi usage` works with a product's API key: for each product whose key is set, it reads the Usage API and shows the plan, requests used and left, reset date and rate limit. Signed in, `usage` also shows the rate limit when the server returns it.

`abstractapi phone --country <code>` reads national numbers as numbers of that country (ISO 3166-1 alpha-2, any letter case), for one number or a list. Signed in, it needs a product key until the Abstract API server takes `country`.
