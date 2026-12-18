/**
 * Types mirroring the contract structs.
 *
 * Every monetary value is a `bigint` in the token's smallest unit, never a
 * `number` — `Number` loses integer precision above 2^53, which is well inside
 * the range of a real balance. Use `toStroops` / `fromStroops` at the edges.
 *
 * Timestamps are `bigint` seconds (ledger time), for the same reason: the
 * contracts use `u64`.
 */

/** Escrow lifecycle. Discriminants match the contract's ABI. */
export const EscrowState = {
  Created: 0,
  Funded: 1,
  Released: 2,
  Refunded: 3,
  Disputed: 4,
  Resolved: 5,
} as const;

export type EscrowStateName = keyof typeof EscrowState;

/** States from which no further transition is possible. */
export const terminalEscrowStates: readonly EscrowStateName[] = [
  'Released',
  'Refunded',
  'Resolved',
];

export function isTerminalEscrowState(state: EscrowStateName): boolean {
  return terminalEscrowStates.includes(state);
}

/** An escrow agreement. */
export interface Escrow {
  depositor: string;
  beneficiary: string;
  /** `null` when the escrow was created without one; dispute is then unavailable. */
  arbiter: string | null;
  token: string;
  amount: bigint;
  /** Ledger timestamp after which the depositor may unilaterally refund. */
  deadline: bigint;
  state: EscrowStateName;
  /**
   * Ledger timestamp after which a disputed escrow may be resolved by either
   * party via {@link EscrowClient.resolveTimeout}, without waiting on the
   * arbiter.
   */
  disputeTimeout: bigint;
  /** Optional off-chain reference or memo attached at `init`. `null` if none was given. */
  reference: string | null;
  /** The arbiter's cut of a `resolve`d split, in basis points (0-10000). */
  arbiterFeeBps: number;
  /** When `dispute` was called. `null` if the escrow was never disputed. */
  disputedAt: bigint | null;
  /** When the escrow was created (`init`). */
  createdAt: bigint;
  /** When `fund` succeeded. `null` if not yet funded. */
  fundedAt: bigint | null;
}

/** A payment stream. */
export interface Stream {
  sender: string;
  recipient: string;
  token: string;
  ratePerSecond: bigint;
  start: bigint;
  stop: bigint;
  cancellable: boolean;
  /** Always `ratePerSecond * (stop - start)`. */
  deposited: bigint;
  withdrawn: bigint;
  refunded: bigint;
  /** When it was cancelled, if it was. Accrual stops here. */
  cancelledAt: bigint | null;
}

/** A vesting grant. `cliff` and `duration` are spans from `start`, not timestamps. */
export interface Grant {
  grantor: string;
  beneficiary: string;
  token: string;
  total: bigint;
  start: bigint;
  /** Seconds after `start` before anything vests. */
  cliff: bigint;
  /** Seconds after `start` at which the grant is fully vested. */
  duration: bigint;
  revocable: boolean;
  claimed: bigint;
  returned: bigint;
  revokedAt: bigint | null;
}

/** One corner of a vesting schedule: total vested as of `at`. */
export interface Checkpoint {
  at: bigint;
  vested: bigint;
}

/** A recurring pull authorization. */
export interface Authorization {
  payer: string;
  payee: string;
  token: string;
  amountPerPeriod: bigint;
  periodSeconds: bigint;
  /** `null` is open-ended. */
  maxPeriods: number | null;
  periodsCharged: number;
  nextChargeableAt: bigint;
  cancelled: boolean;
  /** Ledger timestamp after which no charge may be taken. `null` means no expiry. */
  validUntil: bigint | null;
  /** Cap on the amount per period. `null` means no cap. */
  maxAmount: bigint | null;
  /** Amount queued by `updateAmount`, applied after the next successful charge. */
  pendingAmountPerPeriod: bigint | null;
  /** Cumulative amount pulled across every successful charge. */
  totalCharged: bigint;
  /** When the payer paused, if currently paused. `null` means active. */
  pausedAt: bigint | null;
}

/** One line of a batch payout. */
export interface Payment {
  to: string;
  amount: bigint;
}

/** One line of a weighted batch: a recipient and its share in basis points (10_000 = 100%). */
export interface WeightedShare {
  to: string;
  bps: number;
}

/** One line of a multi-token batch: which token to draw from, who is paid, and how much. */
export interface MultiTokenPayment {
  token: string;
  to: string;
  amount: bigint;
}

/** The outcome of a batch. */
export interface Receipt {
  count: number;
  total: bigint;
  /** The 32-byte memo echoed back by the contract, or `null` if none was supplied. */
  memo: Uint8Array | null;
}

/**
 * Result of an equal split. `total` is always exactly what was requested:
 * every recipient receives `amountEach`, and the last recipient also receives
 * `dust` (`total % count`).
 */
export interface EqualSplitReceipt {
  count: number;
  total: bigint;
  amountEach: bigint;
  dust: bigint;
  memo: Uint8Array | null;
}
