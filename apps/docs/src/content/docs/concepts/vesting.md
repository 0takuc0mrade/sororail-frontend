---
title: Vesting
description: How token grants vest over time — create, cliffs, linear schedules, remaining, revocation and claiming.
---

A vesting grant releases tokens to a beneficiary on a schedule. The grantor
funds the contract up front; the contract releases tokens linearly between the
cliff and the end of the schedule, and the beneficiary claims what has vested
at any point.

## Creating a grant

Deploy one contract per grant, then call `create` to record the terms and
transfer the total amount from the grantor in one step:

```ts
const call = await vesting.create({
  grantor:     'G...grantor',
  beneficiary: 'G...beneficiary',
  token:       'C...token',
  total:       100_000n,   // in the token's smallest unit
  start:       BigInt(Math.floor(Date.now() / 1000)),
  cliff:       90n  * 24n * 60n * 60n,  // 90 days
  duration:    365n * 24n * 60n * 60n,  // 1 year
  revocable:   true,
});
await call.signAndSend(grantorSigner);
```

| Parameter | Type | Description |
| --- | --- | --- |
| `grantor` | `string` | Account that funds the grant and may revoke it. |
| `beneficiary` | `string` | Account that receives vested tokens. |
| `token` | `string` | SAC or custom token contract address. |
| `total` | `bigint` | Total amount locked in the contract (must be > 0). |
| `start` | `bigint` | Ledger timestamp (seconds) when vesting begins. |
| `cliff` | `bigint` | Seconds from `start` before anything vests (0 for no cliff). |
| `duration` | `bigint` | Seconds from `start` when the grant is fully vested. |
| `revocable` | `boolean` | Whether the grantor can call `revoke` later. |

`cliff` must not exceed `duration`. `create` fails with `AlreadyInitialized`
on a second call — deploy a fresh instance for every grant.

## Spans, not timestamps

`cliff` and `duration` are **spans in seconds from `start`**, not absolute
timestamps.

```
start ──── cliff ──────────────── start + duration
              │                           │
              └─── linear release ────────┘
```

| Field | Meaning |
| --- | --- |
| `start` | Ledger timestamp when the grant begins (seconds). |
| `cliff` | Seconds from `start` before anything vests. |
| `duration` | Seconds from `start` when the grant is fully vested. |

The cliff span must be less than or equal to the duration span. Setting
`cliff === duration` creates an all-or-nothing unlock: nothing vests before
the cliff, then everything vests at once. Setting `cliff === 0n` creates a
linear schedule with no cliff.

## What the vested amount formula returns

Nothing vests before `start + cliff`. After the cliff, vesting is linear
until `start + duration`, when the whole grant is vested.

```
                 (now - start - cliff)
vested = total × ─────────────────────
                 (duration - cliff)
```

The result is a `bigint` truncated toward zero. Rounding is intentional: the
beneficiary never receives more than the linear fraction implies, and the
grantor never loses a stroop to rounding.

`vestedAmount(timestamp)` is a pure read — it does not cost a transaction:

```ts
const vested = await vesting.vestedAmount(now + 30n); // hypothetical future
```

## Claiming

`claimable()` returns the amount vested minus what has already been claimed.
The beneficiary calls `claim()` to pull that amount into their wallet. Claims
are additive: a beneficiary who waits until the schedule ends and then claims
once receives the full grant minus anything claimed earlier.

```ts
const amount = await vesting.claimable();
if (amount > 0n) {
  const call = await vesting.claim();
  await call.signAndSend(signer);
}
```

A claim on a revoked grant is still valid: vested tokens remain claimable
after revocation.

## Reading grant state

Three cheap reads give a full picture without spending a transaction:

| Method | Returns |
| --- | --- |
| `claimable()` | Amount vested minus already claimed — what the beneficiary can pull now. |
| `remaining()` | Amount still locked in the contract (unvested + unclaimed vested). |
| `vestedAmount(at)` | Hypothetical vested amount at ledger timestamp `at`. |
| `get()` | The full `Grant` record: all fields including `claimed`, `returned`, `revokedAt`. |

```ts
const remaining = await vesting.remaining();
// remaining drops to 0 once the schedule ends and the beneficiary has claimed everything.

const record = await vesting.get();
// record.revokedAt is null until revoke() has been called.
```

`remaining()` is useful on a dashboard: when it reaches zero the contract can
be archived and no further interaction is needed.

## Revocation

A grant is revocable only when `create` was called with `revocable: true`.
Revocation can be called at any time by the grantor:

1. The unvested portion is returned to the grantor immediately.
2. Whatever had already vested stays in the contract and remains claimable by
   the beneficiary.
3. `grant.revokedAt` is set to the ledger timestamp of the revocation call.
4. `grant.returned` records how many tokens came back.

```ts
// returned.result is the unvested amount the grantor got back.
const returned = await (await vesting.revoke()).signAndSend(signer);
console.log("returned to grantor:", fromStroops(returned.result));
```

Attempting to revoke a non-revocable grant, or revoking a grant that has
already been revoked, fails with a contract error.

## One grant per contract

Each deployed vesting contract holds exactly one grant. `create` claims the
instance permanently; a second call fails with `AlreadyInitialized`. Deploy a
fresh instance for every grant.

## Relationship to the contract tests

The acceptance criteria for issue [#448](https://github.com/Sororail/sororail-frontend/issues/448)
require this page to be accurate against the contract tests. The
`vesting-lifecycle.ts` example in `packages/sdk/examples/` runs against a live
testnet deployment and asserts the behaviour described here.
