---
"@sororail/sdk": minor
---

- Remove the private workspace root from the published dependencies (#590). A `prepack` check now fails on any `file:`, `link:`, `workspace:` or `portal:` dependency.
- **Breaking:** `batchRead` and `batchReadSafe` take an array of thunks (`() => Promise<T>`) instead of `{ client, method, args }` objects (#591). Call the typed client method inside each thunk.
- `toStroops` accepts commas only as thousands separators in groups of three, and rejects them elsewhere (#592).
- `formatAmount` joins the fraction with the locale's decimal separator, so `de-DE` gives `1.234,5` (#593).
