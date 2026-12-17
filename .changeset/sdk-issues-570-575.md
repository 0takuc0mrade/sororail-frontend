---
"@sororail/sdk": minor
---

- `RecurringClient.chargesMade()` and `totalCharged()` expose the on-chain counters (#570).
- `BatchPayoutClient.executeWeighted()` splits a total by basis-point shares that must sum to 10,000 (#574).
- `BatchPayoutClient.execute` and `executeEqual` now send `onlyEoa` (default `false`) and an optional 32-byte `memo`, matching the current contract (#571).
- `BatchPayoutClient.executeManyTokens()` pays recipients across several tokens in one transaction, with the new `MultiTokenPayment` type (#575).
