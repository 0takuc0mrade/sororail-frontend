---
"@sororail/sdk": minor
---

- `RecurringClient.authorize` takes an optional `validUntil` and sends it as the eighth contract argument (#567). Without it, subscription creation failed against the current contract.
- `RecurringClient` gains `pause()`, `resume()` and `updateAmount(newAmount)` (#569). `updateAmount` rejects a non-positive amount before any RPC call.
- `Authorization` now decodes `validUntil`, `maxAmount`, `pendingAmountPerPeriod`, `totalCharged` and `pausedAt` (#568). Consumers building `Authorization` values by hand need the new fields.
- `EscrowClient` gains the reads `timeToDeadline()`, `isFundable()`, `arbiter()` and `parties()` (#566).
