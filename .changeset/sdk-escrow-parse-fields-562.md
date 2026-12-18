---
"@sororail/sdk": patch
---

`EscrowClient`'s `parseEscrow` now decodes `disputeTimeout`, `reference`, `arbiterFeeBps`, `disputedAt`, `createdAt` and `fundedAt` on the `Escrow` type (#562). These fields were present on the contract but previously dropped by the SDK.
