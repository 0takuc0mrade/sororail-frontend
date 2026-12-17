---
"@sororail/sdk": patch
---

- Error codes now cover every variant in the contracts' shared error enum, including `IdenticalParties`, the newer escrow, vesting and recurring errors, and `BatchRecipientIsContract`. Before, these surfaced as an unknown error.
- Building a transaction no longer advances a sequence number that is reused. Only the sequence number is cached, and each build starts from a fresh account, so a simulate-only read cannot change the sequence of a later transaction.
- Read calls simulate from the read-only source even when a `publicKey` is set. An unfunded key can now read a position, and a read makes no account lookup.
