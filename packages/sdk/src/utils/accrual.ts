import type { Grant, Stream } from '../types/index.js';

/**
 * The amount a stream has accrued by `ts` that its recipient has not yet
 * withdrawn.
 *
 * Mirrors the stream contract's `accrued_at` less `withdrawn`: accrual runs at
 * `ratePerSecond` from `start`, stops at `stop` or at cancellation (whichever
 * is first), and never exceeds `deposited`. Never negative.
 *
 * @param stream The stream record
 * @param ts Timestamp in seconds
 */
export function accruedAt(stream: Stream, ts: bigint): bigint {
  let effective = ts;
  if (stream.cancelledAt !== null && stream.cancelledAt < effective) {
    effective = stream.cancelledAt;
  }
  if (effective >= stream.stop) {
    effective = stream.stop;
  }
  if (effective <= stream.start) {
    return 0n;
  }

  const accrued = stream.ratePerSecond * (effective - stream.start);
  const capped = accrued < stream.deposited ? accrued : stream.deposited;
  const available = capped - stream.withdrawn;
  return available > 0n ? available : 0n;
}

/**
 * The amount a vesting grant has vested by `ts` that its beneficiary has not
 * yet claimed.
 *
 * Mirrors the vesting contract's `vested_amount` less `claimed`: nothing
 * vests before `start + cliff`, everything has vested at `start + duration`,
 * and in between it vests linearly *from `start`* (so the amount steps up at
 * the cliff). A revoked grant stops vesting at `revokedAt`. Never negative.
 *
 * @param grant The grant record
 * @param ts Timestamp in seconds
 */
export function vestedAt(grant: Grant, ts: bigint): bigint {
  const effective = grant.revokedAt !== null && grant.revokedAt < ts ? grant.revokedAt : ts;

  let vested: bigint;
  if (effective < grant.start + grant.cliff) {
    vested = 0n;
  } else if (effective >= grant.start + grant.duration) {
    vested = grant.total;
  } else {
    // Here `start + duration > effective >= start`, so `duration > 0`.
    vested = (grant.total * (effective - grant.start)) / grant.duration;
  }

  const claimable = vested - grant.claimed;
  return claimable > 0n ? claimable : 0n;
}
