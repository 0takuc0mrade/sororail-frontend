import { ValidationError } from "../errors/index.js";
import type { Authorization } from "../types/index.js";
import { requirePositive } from "../utils/amounts.js";
import {
  addr,
  asBigInt,
  asBoolean,
  asNumber,
  asOptional,
  asRecord,
  asString,
  asVoid,
  optionU32,
  optionU64,
  u64,
  i128,
} from "../utils/scval.js";
import { BaseClient, type PreparedCall } from "./base.js";

function parseAuthorization(value: unknown): Authorization {
  const raw = asRecord(value, "Authorization");
  return {
    payer: asString(raw["payer"], "payer"),
    payee: asString(raw["payee"], "payee"),
    token: asString(raw["token"], "token"),
    amountPerPeriod: asBigInt(raw["amount_per_period"], "amount_per_period"),
    periodSeconds: asBigInt(raw["period_seconds"], "period_seconds"),
    maxPeriods: asOptional(raw["max_periods"], (v) => asNumber(v, "max_periods")),
    periodsCharged: asNumber(raw["periods_charged"], "periods_charged"),
    nextChargeableAt: asBigInt(raw["next_chargeable_at"], "next_chargeable_at"),
    cancelled: asBoolean(raw["cancelled"], "cancelled"),
    validUntil: asOptional(raw["valid_until"], (v) => asBigInt(v, "valid_until")),
    maxAmount: asOptional(raw["max_amount"], (v) => asBigInt(v, "max_amount")),
    pendingAmountPerPeriod: asOptional(raw["pending_amount_per_period"], (v) =>
      asBigInt(v, "pending_amount_per_period"),
    ),
    totalCharged: asBigInt(raw["total_charged"], "total_charged"),
    pausedAt: asOptional(raw["paused_at"], (v) => asBigInt(v, "paused_at")),
  };
}

/**
 * Recurring: pull-based authorization for subscriptions.
 *
 * **This contract never holds funds.** The payer grants it an allowance on the
 * token with `approve`, and each charge moves money straight from payer to
 * payee via `transfer_from`. Revoking that allowance on the token stops
 * charges immediately, with or without cancelling here — see
 * {@link RecurringClient.authorize}.
 *
 * **Skipped periods are forfeited, not banked.** The next charge is scheduled
 * at `now + periodSeconds` each time, so a payee who forgets to charge for
 * three months cannot then take three payments. Surface this in any UI: it is
 * a deliberate consumer-protection choice and it surprises merchants.
 */
export class RecurringClient extends BaseClient {
  /**
   * Records the authorization. Requires the payer's signature.
   *
   * The first charge becomes available one full period after this call.
   *
   * **This alone does not let the payee take anything.** The payer must also
   * `approve` this contract as a spender on the token, for at least the total
   * they intend to allow. That allowance is the real cap.
   */
  authorize(args: {
    payer: string;
    payee: string;
    token: string;
    amountPerPeriod: bigint;
    periodSeconds: bigint;
    /** Cap on the number of charges. Omit for open-ended. */
    maxPeriods?: number | null;
    /**
     * Ledger timestamp in seconds after which no charge may be taken. Omit for
     * no expiry.
     */
    validUntil?: bigint | null;
  }): Promise<PreparedCall<void>> {
    requirePositive(args.amountPerPeriod, "amount per period");
    requirePositive(args.periodSeconds, "period");
    if (args.maxPeriods !== undefined && args.maxPeriods !== null) {
      if (!Number.isInteger(args.maxPeriods) || args.maxPeriods < 1) {
        throw new ValidationError(
          "maxPeriods must be a whole number of at least 1, or omitted for open-ended.",
        );
      }
    }
    return this.prepare(
      "authorize",
      [
        addr(args.payer),
        addr(args.payee),
        addr(args.token),
        i128(args.amountPerPeriod),
        u64(args.periodSeconds),
        optionU32(args.maxPeriods ?? null),
        optionU64(args.validUntil ?? null),
      ],
      asVoid,
    );
  }

  /**
   * Suspends charges until {@link RecurringClient.resume}. Requires the payer's
   * signature. The allowance and the schedule are left untouched.
   */
  pause(): Promise<PreparedCall<void>> {
    return this.prepare("pause", [], asVoid);
  }

  /**
   * Resumes a paused authorization. Requires the payer's signature. The paused
   * time is added to the schedule, so the payer is not charged the moment they
   * resume.
   */
  resume(): Promise<PreparedCall<void>> {
    return this.prepare("resume", [], asVoid);
  }

  /**
   * Changes the amount per period, effective from the next period. Requires the
   * payer's signature. The period already due keeps the old amount.
   *
   * @param newAmount The new amount, in the token's smallest unit. Must be
   *   greater than zero, and no more than the cap set on the authorization.
   */
  updateAmount(newAmount: bigint): Promise<PreparedCall<void>> {
    requirePositive(newAmount, "amount per period");
    return this.prepare("update_amount", [i128(newAmount)], asVoid);
  }

  /**
   * Pulls one period's payment from payer to payee, returning the amount.
   * Callable by the payee.
   */
  charge(): Promise<PreparedCall<bigint>> {
    return this.prepare("charge", [], (v) => asBigInt(v, "amount"));
  }

  /** Cancels the authorization immediately. Either party may call. */
  cancel(): Promise<PreparedCall<void>> {
    return this.prepare("cancel", [addr(this.options.publicKey!)], asVoid);
  }

  /**
   * The earliest timestamp at which the next charge may be taken.
   *
   * Reports the stored schedule regardless of cancellation or exhaustion; use
   * {@link RecurringClient.isChargeable} for whether a charge would succeed.
   */
  nextChargeableAt(): Promise<bigint> {
    return this.read("next_chargeable_at", [], (v) =>
      asBigInt(v, "next_chargeable_at"),
    );
  }

  /** Whether a charge would succeed right now. */
  isChargeable(): Promise<boolean> {
    return this.read("is_chargeable", [], (v) => asBoolean(v, "is_chargeable"));
  }

  /** Charges still permitted under the cap, or `null` if open-ended. */
  remainingPeriods(): Promise<number | null> {
    return this.read("remaining_periods", [], (v) =>
      asOptional(v, (inner) => asNumber(inner, "remaining_periods")),
    );
  }

  /** How many charges have been taken so far. */
  chargesMade(): Promise<number> {
    return this.read("charges_made", [], (v) => asNumber(v, "charges_made"));
  }

  /** Cumulative amount charged so far, in the token's smallest unit (includes charges made after an amount change). */
  totalCharged(): Promise<bigint> {
    return this.read("total_charged", [], (v) => asBigInt(v, "total_charged"));
  }

  /** The full authorization record. */
  get(): Promise<Authorization> {
    return this.read("get", [], parseAuthorization);
  }
}
