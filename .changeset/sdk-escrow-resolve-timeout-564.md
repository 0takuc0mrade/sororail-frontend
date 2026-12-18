---
"@sororail/sdk": minor
---

`EscrowClient` gains `resolveTimeout(caller?)`, exposing the contract's `resolve_timeout` entry point. `caller` defaults to the client's `publicKey`, and the method throws a clear `ValidationError` when neither is available (#564).
