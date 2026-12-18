---
"@sororail/sdk": minor
---

Bring the SDK in line with the current `sororail-contracts` entry points.

- `BatchPayoutClient.preview` now sends the `onlyEoa` flag the contract requires (#572). It defaults to `false`, so existing calls keep working.
- Adds `BatchPayoutClient.executeEqualSplit` and `previewEqual`, plus the `EqualSplitReceipt` type, which reports `amountEach` and `dust` (#573).
- `Receipt` now decodes the `memo` field, `null` when none was supplied (#576). Code that builds a `Receipt` object by hand must add `memo`.
- Adds `StreamClient.withdrawTo` and `StreamClient.topUpFrom`. Both reject non-positive amounts before any RPC call (#577).
