import { ValidationError } from "../errors/index.js";
import type { Stream } from "../types/index.js";
import { requirePositive } from "../utils/amounts.js";
import {
  addr,
  asBigInt,
  asBoolean,
  asOptional,
  asRecord,
  asString,
  asVoid,
  bool,
  i128,
  optionI128,
  u64,
} from "../utils/scval.js";
import { BaseClient, type PreparedCall } from "./base.js";

function parseStream(value: unknown): Stream {
  const raw = asRecord(value, "Stream");
  return {
    sender: asString(raw["sender"], "sender"),
    recipient: asString(raw["recipient"], "recipient"),
    token: asString(raw["token"], "token"),
    ratePerSecond: asBigInt(raw["rate_per_second"], "rate_per_second"),
    start: asBigInt(raw["start"], "start"),
    stop: asBigInt(raw["stop"], "stop"),
    cancellable: asBoolean(raw["cancellable"], "cancellable"),
    deposited: asBigInt(raw["deposited"], "deposited"),
    withdrawn: asBigInt(raw["withdrawn"], "withdrawn"),
    refunded: asBigInt(raw["refunded"], "refunded"),
    cancelledAt: asOptional(raw["cancelled_at"], (v) =>
      asBigInt(v, "cancelled_at"),
    ),
  };
}

const parseAmount = (value: unknown): bigint => asBigInt(value, "amount");

/**
 * Stream: continuous per-second transfer from sender to recipient.
 *
 * One stream per deployed contract, funded up front for its whole span. There
 * is no per-second state on chain — accrual is computed from the ledger
 * timestamp whenever it is read.
 */
export class StreamClient extends BaseClient {
  /**
   * Creates and fully funds a stream.
   *
   * `ratePerSecond * (stop - start)` is pulled from the sender immediately, so
   * the recipient can rely on the whole span being covered. `start` may be in
   * the past, which backdates accrual.
   */
  create(args: {
    sender: string;
    recipient: string;
    token: string;
    ratePerSecond: bigint;
    start: bigint;
    stop: bigint;
    cancellable: boolean;
  }): Promise<PreparedCall<void>> {
    requirePositive(args.ratePerSecond, "rate");
    if (args.stop <= args.start) {
      throw new ValidationError("The stream must stop after it starts.");
    }
    return this.prepare(
      "create",
      [
        addr(args.sender),
        addr(args.recipient),
        addr(args.token),
        i128(args.ratePerSecond),
        u64(args.start),
        u64(args.stop),
        bool(args.cancellable),
      ],
      asVoid,
    );
  }

  /**
   * Withdraws accrued funds to the recipient, returning the amount taken.
   *
   * Omit `amount` to withdraw everything currently available.
   */
  withdraw(amount?: bigint | null): Promise<PreparedCall<bigint>> {
    if (amount !== undefined && amount !== null) {
      requirePositive(amount, "withdrawal amount");
    }
    return this.prepare("withdraw", [optionI128(amount ?? null)], parseAmount);
  }

  /**
   * Withdraws accrued funds to `destination` instead of the recipient, returning
   * the amount taken. Recipient only, same rules as {@link StreamClient.withdraw}.
   *
   * Omit `amount` to withdraw everything currently available. `destination`
   * may be the recipient itself; it may not be the stream contract.
   */
  withdrawTo(
    destination: string,
    amount?: bigint | null,
  ): Promise<PreparedCall<bigint>> {
    if (amount !== undefined && amount !== null) {
      requirePositive(amount, "withdrawal amount");
    }
    return this.prepare(
      "withdraw_to",
      [addr(destination), optionI128(amount ?? null)],
      parseAmount,
    );
  }

  /**
   * Cancels the stream: settles what has accrued to the recipient and returns
   * the rest to the sender. Sender only, and only if created cancellable.
   */
  cancel(): Promise<PreparedCall<void>> {
    return this.prepare("cancel", [], asVoid);
  }

  /**
   * Adds funds, extending `stop` by the span they buy.
   *
   * `amount` must be an exact multiple of `ratePerSecond`; a partial second
   * cannot be represented, and the contract rejects it rather than stranding
   * the remainder.
   */
  topUp(amount: bigint): Promise<PreparedCall<void>> {
    requirePositive(amount, "top-up amount");
    return this.prepare("top_up", [i128(amount)], asVoid);
  }

  /**
   * Adds funds on behalf of `funder`, extending `stop` by the span they buy.
   *
   * Unlike {@link StreamClient.topUp}, the tokens come from `funder`, who must
   * authorize the call. Funding confers no rights over the stream; a cancel
   * still refunds the sender. `amount` must be a multiple of `ratePerSecond`,
   * as with `topUp`.
   */
  topUpFrom(funder: string, amount: bigint): Promise<PreparedCall<void>> {
    requirePositive(amount, "top-up amount");
    return this.prepare("top_up_from", [addr(funder), i128(amount)], asVoid);
  }

  /** Extends `stop`, pulling the additional funds the longer span requires. */
  extend(newStop: bigint): Promise<PreparedCall<void>> {
    return this.prepare("extend", [u64(newStop)], asVoid);
  }

  /**
   * Accrued but unwithdrawn for the recipient; refundable remainder for the
   * sender; zero for anyone else.
   */
  balanceOf(who: string): Promise<bigint> {
    return this.read("balance_of", [addr(who)], parseAmount);
  }

  /** What the contract still holds for this stream. */
  remaining(): Promise<bigint> {
    return this.read("remaining", [], parseAmount);
  }

  /**
   * The deposit `create` would pull from the sender for these arguments, as a
   * read. Returns `ratePerSecond * (stop - start)`.
   */
  previewCreate(args: {
    sender: string;
    recipient: string;
    token: string;
    ratePerSecond: bigint;
    start: bigint;
    stop: bigint;
    cancellable: boolean;
  }): Promise<bigint> {
    requirePositive(args.ratePerSecond, "rate");
    if (args.stop <= args.start) {
      throw new ValidationError("The stream must stop after it starts.");
    }
    return this.read(
      "preview_create",
      [
        addr(args.sender),
        addr(args.recipient),
        addr(args.token),
        i128(args.ratePerSecond),
        u64(args.start),
        u64(args.stop),
        bool(args.cancellable),
      ],
      parseAmount,
    );
  }

  /** Whether accrual has reached `stop` as of the ledger time. */
  hasEnded(): Promise<boolean> {
    return this.read("has_ended", [], (value) => asBoolean(value, "has_ended"));
  }

  /**
   * Hands the recipient role to `newRecipient`. Only the current recipient can
   * call it, and it is refused on a cancelled stream. Accrued but unwithdrawn
   * funds stay with the old recipient, so they should withdraw first.
   *
   * Pass `currentRecipient` when known to reject a no-op transfer locally.
   */
  transferRecipient(
    newRecipient: string,
    currentRecipient?: string,
  ): Promise<PreparedCall<void>> {
    if (currentRecipient !== undefined && currentRecipient === newRecipient) {
      throw new ValidationError("The new recipient must differ from the current one.");
    }
    return this.prepare("transfer_recipient", [addr(newRecipient)], asVoid);
  }

  /** The full stream record. */
  get(): Promise<Stream> {
    return this.read("get", [], parseStream);
  }
}
