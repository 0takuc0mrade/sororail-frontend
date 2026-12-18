---
"@sororail/sdk": minor
---

`EscrowClient` gains `extendDeadline(newDeadline)`. Because the contract's `extend_deadline` requires authorization from both the depositor and the beneficiary, `PreparedCall` gains `addAuthorization(signer)` to sign a second party's Soroban authorization entry before `signAndSend`, and `KeypairSigner` implements the new `AuthEntrySigner` interface it needs (#565). See `examples/escrow-extend-deadline.ts` for the full two-signer flow.
