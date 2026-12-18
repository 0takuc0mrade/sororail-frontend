import { nativeToScVal, xdr } from "@stellar/stellar-sdk";

import { ValidationError } from "../errors/index.js";
import type {
  EqualSplitReceipt,
  MultiTokenPayment,
  Payment,
  Receipt,
  WeightedShare,
} from "../types/index.js";
import { requirePositive } from "../utils/amounts.js";
import {
  addr,
  asBigInt,
  asNumber,
  asOptional,
  asRecord,
  bool,
  i128,
  u32,
  vec,
} from "../utils/scval.js";
import { BaseClient, type PreparedCall } from "./base.js";

/** Basis points in 100%. Weighted shares must sum to exactly this. */
const MAX_BPS = 10_000;

/** Byte length of a memo, matching the contract's `BytesN<32>`. */
const MEMO_BYTES = 32;

function paymentToScVal(payment: Payment): xdr.ScVal {
  return nativeToScVal(
    { to: payment.to, amount: payment.amount },
    { type: { to: ["symbol", "address"], amount: ["symbol", "i128"] } },
  );
}

function multiTokenPaymentToScVal(payment: MultiTokenPayment): xdr.ScVal {
  return nativeToScVal(
    { to: payment.to, amount: payment.amount, token: payment.token },
    {
      type: {
        to: ["symbol", "address"],
        amount: ["symbol", "i128"],
        token: ["symbol", "address"],
      },
    },
  );
}

/**
 * Encodes an optional 32-byte memo as `Option<BytesN<32>>`: `None` becomes void,
 * `Some` the raw bytes. Rejects any other length locally, so a bad memo fails
 * before the RPC is touched (#571).
 */
function memoToScVal(memo: Uint8Array | null | undefined): xdr.ScVal {
  if (memo == null) return xdr.ScVal.scvVoid();
  if (memo.length !== MEMO_BYTES) {
    throw new ValidationError(
      `memo must be exactly ${MEMO_BYTES} bytes, got ${memo.length}.`,
    );
  }
  return xdr.ScVal.scvBytes(Buffer.from(memo));
}

/** Decodes `Option<BytesN<32>>`: `null` when the caller supplied no memo. */
function asMemo(value: unknown): Uint8Array | null {
  return asOptional(value, (v) => {
    if (v instanceof Uint8Array) return v;
    throw new ValidationError(
      `Expected bytes for "memo", got ${JSON.stringify(v)}. The deployed contract may not match this SDK version.`,
    );
  });
}

function parseReceipt(value: unknown): Receipt {
  const raw = asRecord(value, "Receipt");
  return {
    count: asNumber(raw["count"], "count"),
    total: asBigInt(raw["total"], "total"),
    memo: asMemo(raw["memo"]),
  };
}

function parseEqualSplit(value: unknown): EqualSplitReceipt {
  const raw = asRecord(value, "EqualSplitReceipt");
  return {
    count: asNumber(raw["count"], "count"),
    total: asBigInt(raw["total"], "total"),
    amountEach: asBigInt(raw["amount_each"], "amount_each"),
    dust: asBigInt(raw["dust"], "dust"),
    memo: asMemo(raw["memo"]),
  };
}

function validate(payments: readonly Payment[]): void {
  if (payments.length === 0) {
    throw new ValidationError("The payment list is empty.");
  }
  for (const [index, payment] of payments.entries()) {
    requirePositive(payment.amount, `payment ${index + 1} of ${payments.length} (to ${payment.to})`);
  }
}

function validateMultiToken(payments: readonly MultiTokenPayment[]): void {
  if (payments.length === 0) {
    throw new ValidationError("The payment list is empty.");
  }
  for (const [index, payment] of payments.entries()) {
    requirePositive(
      payment.amount,
      `payment ${index + 1} of ${payments.length} (token ${payment.token}, to ${payment.to})`,
    );
  }
}

/**
 * Batch payout: one transaction, many recipients.
 *
 * **Stateless and reusable.** Unlike the other contracts, this one holds no
 * position and no funds, so a single deployed address serves everybody.
 *
 * **All-or-nothing.** If any transfer fails, the whole batch reverts and
 * nobody is paid. Check {@link BatchPayoutClient.maxRecipients} and split
 * larger payrolls client-side; duplicates are allowed on-chain, so catch those
 * in your CSV import if you do not want them.
 */
export class BatchPayoutClient extends BaseClient {
  /**
   * Pays each recipient their own amount.
   *
   * `onlyEoa` (default `false`) rejects any recipient that is a smart contract.
   * `memo` is an optional 32-byte reference, such as a pay-run id, echoed in
   * the receipt and the `Executed` event.
   */
  execute(args: {
    funder: string;
    token: string;
    recipients: readonly Payment[];
    onlyEoa?: boolean;
    memo?: Uint8Array | null;
  }): Promise<PreparedCall<Receipt>> {
    validate(args.recipients);
    const memo = memoToScVal(args.memo);
    return this.prepare(
      "execute",
      [
        addr(args.funder),
        addr(args.token),
        vec(args.recipients.map(paymentToScVal)),
        bool(args.onlyEoa ?? false),
        memo,
      ],
      parseReceipt,
    );
  }

  /**
   * Pays every recipient the same amount.
   *
   * Cheaper to submit than {@link BatchPayoutClient.execute} because the
   * amount crosses the wire once rather than once per line. Takes the same
   * optional `onlyEoa` and `memo` as `execute`.
   */
  executeEqual(args: {
    funder: string;
    token: string;
    recipients: readonly string[];
    amountEach: bigint;
    onlyEoa?: boolean;
    memo?: Uint8Array | null;
  }): Promise<PreparedCall<Receipt>> {
    if (args.recipients.length === 0) {
      throw new ValidationError("The recipient list is empty.");
    }
    requirePositive(args.amountEach, "amount");
    const memo = memoToScVal(args.memo);
    return this.prepare(
      "execute_equal",
      [
        addr(args.funder),
        addr(args.token),
        vec(args.recipients.map((r) => addr(r))),
        i128(args.amountEach),
        bool(args.onlyEoa ?? false),
        memo,
      ],
      parseReceipt,
    );
  }

  /**
   * Splits `total` equally across recipients, paying any remainder (the dust)
   * to the last recipient so the payouts sum to exactly `total`.
   *
   * Returns an {@link EqualSplitReceipt} showing `amountEach` and `dust`, so
   * the split can be audited. Takes the same optional `onlyEoa` and `memo` as
   * `execute`.
   */
  executeEqualSplit(args: {
    funder: string;
    token: string;
    recipients: readonly string[];
    total: bigint;
    onlyEoa?: boolean;
    memo?: Uint8Array | null;
  }): Promise<PreparedCall<EqualSplitReceipt>> {
    if (args.recipients.length === 0) {
      throw new ValidationError("The recipient list is empty.");
    }
    requirePositive(args.total, "total");
    const memo = memoToScVal(args.memo);
    return this.prepare(
      "execute_equal_split",
      [
        addr(args.funder),
        addr(args.token),
        vec(args.recipients.map((r) => addr(r))),
        i128(args.total),
        bool(args.onlyEoa ?? false),
        memo,
      ],
      parseEqualSplit,
    );
  }

  /**
   * Totals an equal split without moving anything, as
   * {@link BatchPayoutClient.executeEqualSplit} would. `memo` is always `null`
   * here because a preview takes none.
   */
  previewEqual(args: {
    recipients: readonly string[];
    total: bigint;
    onlyEoa?: boolean;
  }): Promise<EqualSplitReceipt> {
    if (args.recipients.length === 0) {
      throw new ValidationError("The recipient list is empty.");
    }
    requirePositive(args.total, "total");
    return this.read(
      "preview_equal",
      [
        vec(args.recipients.map((r) => addr(r))),
        i128(args.total),
        bool(args.onlyEoa ?? false),
      ],
      parseEqualSplit,
    );
  }

  /**
   * Splits `total` across recipients by basis-point `shares` (`10_000` = 100%).
   *
   * The shares must sum to exactly `10_000`, checked here before any RPC call,
   * because the contract rejects any other sum. Takes the same optional
   * `onlyEoa` and `memo` as `execute` (#574).
   */
  executeWeighted(args: {
    funder: string;
    token: string;
    total: bigint;
    shares: readonly WeightedShare[];
    onlyEoa?: boolean;
    memo?: Uint8Array | null;
  }): Promise<PreparedCall<Receipt>> {
    requirePositive(args.total, "total");
    if (args.shares.length === 0) {
      throw new ValidationError("The share list is empty.");
    }
    let sum = 0;
    for (const [index, share] of args.shares.entries()) {
      if (!Number.isInteger(share.bps) || share.bps < 0 || share.bps > MAX_BPS) {
        throw new ValidationError(
          `share ${index + 1} (to ${share.to}) must be a whole number of basis points from 0 to ${MAX_BPS}.`,
        );
      }
      sum += share.bps;
    }
    if (sum !== MAX_BPS) {
      throw new ValidationError(
        `shares must sum to ${MAX_BPS} basis points, got ${sum}.`,
      );
    }
    const memo = memoToScVal(args.memo);
    return this.prepare(
      "execute_weighted",
      [
        addr(args.funder),
        addr(args.token),
        i128(args.total),
        vec(args.shares.map((s) => xdr.ScVal.scvVec([addr(s.to), u32(s.bps)]))),
        bool(args.onlyEoa ?? false),
        memo,
      ],
      parseReceipt,
    );
  }

  /**
   * Pays recipients from several tokens in one transaction (#575). Each entry
   * names its own token. The receipt total adds raw amounts across tokens and
   * is only meaningful within one token. Takes the same optional `onlyEoa` as
   * `execute`.
   */
  executeManyTokens(args: {
    funder: string;
    payments: readonly MultiTokenPayment[];
    onlyEoa?: boolean;
  }): Promise<PreparedCall<Receipt>> {
    validateMultiToken(args.payments);
    return this.prepare(
      "execute_many_tokens",
      [
        addr(args.funder),
        vec(args.payments.map(multiTokenPaymentToScVal)),
        bool(args.onlyEoa ?? false),
      ],
      parseReceipt,
    );
  }

  /**
   * Totals and validates a batch without moving anything.
   *
   * Runs exactly the checks `execute` does, so a preview that succeeds means
   * the batch will not be rejected for size, an invalid amount, or an
   * overflowing total, or (when `onlyEoa` is set) a smart-contract recipient.
   * Show this before asking for a signature.
   *
   * `onlyEoa` defaults to `false`, matching `execute`. The contract requires
   * the flag, so it is always sent (#572).
   */
  preview(recipients: readonly Payment[], onlyEoa = false): Promise<Receipt> {
    validate(recipients);
    return this.read(
      "preview",
      [vec(recipients.map(paymentToScVal)), bool(onlyEoa)],
      parseReceipt,
    );
  }

  /**
   * The maximum recipients one batch may contain.
   *
   * Read it rather than hardcoding: the contract's cap is derived from network
   * resource limits and may change between deployments.
   */
  maxRecipients(): Promise<number> {
    return this.read("max_recipients", [], (v) => asNumber(v, "max_recipients"));
  }

  /** Splits an oversized payroll into batches this contract will accept. */
  static chunk(
    recipients: readonly Payment[],
    maxRecipients: number,
  ): Payment[][] {
    if (!Number.isInteger(maxRecipients) || maxRecipients < 1) {
      throw new ValidationError("maxRecipients must be a whole number of at least 1.");
    }
    const batches: Payment[][] = [];
    for (let i = 0; i < recipients.length; i += maxRecipients) {
      batches.push(recipients.slice(i, i + maxRecipients));
    }
    return batches;
  }
}
