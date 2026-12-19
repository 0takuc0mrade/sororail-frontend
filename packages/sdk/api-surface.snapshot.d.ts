// ---- src/clients/base.d.ts ----
import { Contract, rpc, xdr, type Transaction } from '@stellar/stellar-sdk';
import type { AuthEntrySigner, Signer } from '../signers/index.js';
/** Connection and contract details every client needs. */
export interface ClientOptions {
  /** The deployed contract address (`C...`). */
  contractId: string;
  /** Soroban RPC endpoint. */
  rpcUrl: string;
  /** Network passphrase, e.g. `Networks.TESTNET`. */
  networkPassphrase: string;
  /**
   * Account that builds and simulates calls. Required for anything that
   * touches the network; the signer's key is the usual choice.
   */
  publicKey?: string;
  /**
   * Inclusion fee in stroops. Defaults to `BASE_FEE`.
   *
   * The fee is deducted from the account's balance for each transaction built
   * and submitted, even if the transaction later fails. Choose a fee that
   * reflects the current network congestion to avoid overpaying or timing out.
   */
  fee?: string;
  /** Transaction validity window in seconds. Defaults to 30. */
  timeoutSeconds?: number;
  /**
   * Maximum number of poll attempts when waiting for transaction confirmation.
   * Defaults to 30.
   */
  pollAttempts?: number;
  /**
   * Interval in milliseconds between poll attempts for transaction confirmation.
   * Defaults to 1000.
   */
  pollIntervalMs?: number;
  /**
   * Allow plain HTTP connections. Only for a local quickstart node.
   *
   * ⚠️ **Security warning**: Enabling this for a remote RPC URL sends
   * unsigned/simulated transaction data over plaintext HTTP. This exposes
   * contract calls, amounts, recipient addresses, and account state to
   * network eavesdropping. Use only with local nodes where the RPC connection
   * does not cross untrusted networks. For remote RPC endpoints, always use
   * HTTPS (the default; this must remain `false`).
   */
  allowHttp?: boolean;
  /**
   * Maximum time in milliseconds to wait for each RPC call.
   *
   * Applies to account loads, simulations and reads: when it elapses the call
   * is abandoned and a {@link TimeoutError} is thrown. It does not apply to
   * signing, submission or confirmation polling (see `pollAttempts` and
   * `pollIntervalMs`), so a user deliberating in a wallet is never cut off.
   * Unset means no limit.
   */
  timeoutMs?: number;
  /**
   * Multiplier applied to the simulated transaction fee before signing.
   * Defaults to 1 (no change). Use a value above 1 during surge pricing, e.g.
   * `1.5` adds a 50% buffer against `txINSUFFICIENT_FEE`.
   */
  feeMultiplier?: number;
  /**
   * Hard cap, in stroops (a non-negative integer string), on the fee this
   * client will sign. Checked after `feeMultiplier` is applied and before the
   * wallet is asked to sign, so a fee spike is rejected with a
   * {@link ValidationError} instead of being paid. Enforced even when
   * `feeMultiplier` is left at 1.
   */
  maxFee?: string;
  /**
   * Retry configuration for transient RPC errors.
   *
   * Defaults to 3 attempts with 100ms base delay and exponential backoff.
   * Only idempotent reads and simulations are retried; submissions never are.
   */
  retry?: {
    /** Maximum number of attempts (including the initial call). Defaults to 3. */
    attempts?: number;
    /** Base delay in milliseconds before the first retry. Defaults to 100. */
    baseDelayMs?: number;
  };
}
/** A submitted transaction and its decoded return value. */
export interface SentCall<T> {
  /** Transaction hash, for a block explorer link. */
  hash: string;
  /** The contract's return value, decoded. */
  result: T;
}
/**
 * The resource footprint from a simulation, useful for showing estimated
 * network fees before signing.
 */
export interface SimulatedResources {
  /** The simulated resource fee in stroops. */
  resourceFee: bigint;
  /** The minimum resource fee required. */
  minResourceFee: bigint;
  /** The storage footprint, if present. */
  footprint?: xdr.LedgerFootprint;
}
export declare class PreparedCall<T> {
  #private;
  constructor(args: {
    server: rpc.Server;
    built: Transaction;
    parse: (value: unknown) => T;
    networkPassphrase: string;
    retryConfig: {
      attempts: number;
      baseDelayMs: number;
    };
    signal?: AbortSignal;
    timeoutMs?: number;
    feeMultiplier?: number;
    maxFee?: string;
    pollAttempts?: number;
    pollIntervalMs?: number;
  });
  /** The unsigned transaction, as base64 XDR. */
  toXDR(): string;
  /**
   * Runs the call without submitting it, returning what it would produce.
   *
   * This is how read-only methods are called, and how a write should be
   * previewed: a simulation that fails tells you the write would fail, before
   * a signature is requested and before any fee is spent.
   */
  simulate(options?: { signal?: AbortSignal }): Promise<T>;
  /**
   * Simulates and returns the full resource footprint alongside the decoded
   * return value. Useful for showing "estimated network fee" in a
   * confirmation dialog before asking the user to sign.
   */
  simulateWithResources(options?: { signal?: AbortSignal }): Promise<{
    result: T;
    resources: SimulatedResources;
  }>;
  /**
   * Adds one party's signature to a Soroban authorization entry this call
   * needs from an address *other than* the transaction's own source account
   * — for example `EscrowClient.extendDeadline`, which `require_auth`s both
   * the depositor and the beneficiary. Call it once per such address, before
   * `signAndSend`. The source account's own authorization is still covered
   * by the ordinary transaction signature in `signAndSend` — never call this
   * for that address.
   *
   * @param signer Signs for `signer.publicKey`, which must match one of the
   *   entries the simulation says this call needs authorized.
   * @param options.validUntilLedgerSeq How long the signature stays valid.
   *   Defaults to roughly 10 minutes (120 ledgers) past the latest ledger.
   */
  addAuthorization(
    signer: AuthEntrySigner,
    options?: {
      validUntilLedgerSeq?: number;
    }
  ): Promise<void>;
  /**
   * Simulates, asks the signer to sign, submits, and waits for the result.
   *
   * The simulation runs first so that a doomed transaction is rejected before
   * the user is prompted.
   */
  signAndSend(
    signer: Signer,
    options?: {
      signal?: AbortSignal;
    }
  ): Promise<SentCall<T>>;
}
/** Shared plumbing for the per-contract clients. */
export declare abstract class BaseClient {
  #private;
  protected readonly server: rpc.Server;
  protected readonly contract: Contract;
  protected readonly options: ClientOptions;
  /** Sequence numbers are cached for 5 seconds to amortise batch prepare calls. */
  static readonly ACCOUNT_CACHE_TTL_MS = 5000;
  constructor(options: ClientOptions);
  /** The deployed contract address this client talks to. */
  get contractId(): string;
  /**
   * Clears the account sequence number cache. Call after a failed transaction
   * submission to avoid reusing a stale sequence number.
   */
  clearAccountCache(): void;
  /** Builds a call without simulating or sending it. */
  protected prepare<T>(
    method: string,
    args: xdr.ScVal[],
    parse: (value: unknown) => T,
    signal?: AbortSignal
  ): Promise<PreparedCall<T>>;
  /**
   * Fetches this contract's events with automatic cursor pagination.
   *
   * Yields each event's topics and data as raw `ScVal`s, ready for
   * `decodeEvent`. Stops when the RPC has no more events, and ends quietly if
   * the requested ledger has aged out of the RPC's retention window.
   *
   * @param options.fromLedger First ledger to read (inclusive). Defaults to 0.
   * @param options.limit Events per page. Defaults to 100.
   */
  events(options?: { fromLedger?: number; limit?: number }): AsyncGenerator<{
    topics: xdr.ScVal[];
    data: xdr.ScVal;
    ledger: number;
  }>;
  /**
   * Builds a call and simulates it immediately. For read-only methods.
   *
   * Always simulated from the null account (`GAAA…WHF`, sequence 0), as
   * stellar-sdk's own contract client does: simulation never checks the source
   * or its sequence. So a read never loads the account, never calls getAccount,
   * works for an unfunded `publicKey`, and never advances a sequence number.
   * Nothing built this way can be signed or sent; writes still require a
   * `publicKey`.
   */
  protected read<T>(
    method: string,
    args: xdr.ScVal[],
    parse: (value: unknown) => T,
    signal?: AbortSignal
  ): Promise<T>;
}

// ---- src/clients/batchPayout.d.ts ----
import type {
  EqualSplitReceipt,
  MultiTokenPayment,
  Payment,
  Receipt,
  WeightedShare,
} from '../types/index.js';
import { BaseClient, type PreparedCall } from './base.js';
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
export declare class BatchPayoutClient extends BaseClient {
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
  }): Promise<PreparedCall<Receipt>>;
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
  }): Promise<PreparedCall<Receipt>>;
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
  }): Promise<PreparedCall<EqualSplitReceipt>>;
  /**
   * Totals an equal split without moving anything, as
   * {@link BatchPayoutClient.executeEqualSplit} would. `memo` is always `null`
   * here because a preview takes none.
   */
  previewEqual(args: {
    recipients: readonly string[];
    total: bigint;
    onlyEoa?: boolean;
  }): Promise<EqualSplitReceipt>;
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
  }): Promise<PreparedCall<Receipt>>;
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
  }): Promise<PreparedCall<Receipt>>;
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
  preview(recipients: readonly Payment[], onlyEoa?: boolean): Promise<Receipt>;
  /**
   * The maximum recipients one batch may contain.
   *
   * Read it rather than hardcoding: the contract's cap is derived from network
   * resource limits and may change between deployments.
   */
  maxRecipients(): Promise<number>;
  /** Splits an oversized payroll into batches this contract will accept. */
  static chunk(recipients: readonly Payment[], maxRecipients: number): Payment[][];
}

// ---- src/clients/escrow.d.ts ----
import { type Escrow, type EscrowStateName } from '../types/index.js';
import { BaseClient, type PreparedCall } from './base.js';
/**
 * Escrow: funds held by the contract, released on a condition.
 *
 * One agreement per deployed contract. `init` claims the instance
 * permanently — a second call fails with `AlreadyInitialized` — so deploy one
 * contract per escrow rather than reusing an address.
 */
export declare class EscrowClient extends BaseClient {
  /**
   * Configures the escrow. Requires the depositor's signature: `init` decides
   * whose funds `fund` will later pull.
   *
   * `deadline` is a ledger timestamp in seconds and must be in the future.
   */
  init(args: {
    depositor: string;
    beneficiary: string;
    /** Optional. Without one, `dispute` and `resolve` are unavailable. */
    arbiter?: string | null;
    token: string;
    amount: bigint;
    deadline: bigint;
  }): Promise<PreparedCall<void>>;
  /** Pulls the agreed amount from the depositor into the contract. */
  fund(): Promise<PreparedCall<void>>;
  /**
   * Pays the beneficiary. Callable by the depositor or the arbiter — never by
   * the beneficiary, which is the point of the escrow.
   */
  release(): Promise<PreparedCall<void>>;
  /**
   * Returns the funds to the depositor.
   *
   * The depositor may only do this once the deadline has passed; the arbiter
   * may do it at any time.
   */
  refund(): Promise<PreparedCall<void>>;
  /** Freezes the escrow pending an arbiter decision. Either party may call. */
  dispute(): Promise<PreparedCall<void>>;
  /**
   * Cancels the escrow before it has been funded, returning it to a
   * terminal state with no funds ever having moved. Depositor only — once
   * {@link EscrowClient.fund} has succeeded, use {@link EscrowClient.refund}
   * instead.
   */
  cancel(): Promise<PreparedCall<void>>;
  /**
   * Splits the funds. Arbiter only.
   *
   * @param splitBps The beneficiary's share in basis points, 0–10000. The
   *   depositor receives the remainder, computed by subtraction so the two
   *   payments always sum to exactly the escrowed amount.
   */
  resolve(splitBps: number): Promise<PreparedCall<void>>;
  /**
   * Resolves a disputed escrow once {@link Escrow.disputeTimeout} has passed,
   * without waiting for the arbiter to act. Either party may call.
   *
   * @param caller The account to authorize the call as. Defaults to this
   *   client's `publicKey`.
   */
  resolveTimeout(caller?: string): Promise<PreparedCall<void>>;
  /**
   * Extends the deadline. The contract requires authorization from **both**
   * the depositor and the beneficiary, which a single `signAndSend` cannot
   * provide on its own — one of them is the transaction's source account (and
   * so is covered by the normal transaction signature), but the other party's
   * address-scoped authorization entry must be added separately before the
   * call is sent. See {@link PreparedCall.addAuthorization} and
   * `examples/escrow-extend-deadline.ts` for the full two-signer flow:
   *
   * ```ts
   * const call = await escrow.extendDeadline(newDeadline);
   * // The signer for whichever party is NOT the transaction source.
   * await call.addAuthorization(otherPartySigner);
   * await call.signAndSend(depositorSigner);
   * ```
   */
  extendDeadline(newDeadline: bigint): Promise<PreparedCall<void>>;
  /** The current lifecycle position. */
  state(): Promise<EscrowStateName>;
  /** The full agreement. */
  get(): Promise<Escrow>;
  /**
   * Seconds until the deadline, by the ledger clock. Returns `0` once the
   * deadline has been reached.
   */
  timeToDeadline(): Promise<bigint>;
  /** Whether the escrow can currently be funded. */
  isFundable(): Promise<boolean>;
  /** The arbiter, or `null` when the escrow was created without one. */
  arbiter(): Promise<string | null>;
  /** The depositor and beneficiary of the agreement. */
  parties(): Promise<{
    depositor: string;
    beneficiary: string;
  }>;
}

// ---- src/clients/recurring.d.ts ----
import type { Authorization } from '../types/index.js';
import { BaseClient, type PreparedCall } from './base.js';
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
export declare class RecurringClient extends BaseClient {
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
  }): Promise<PreparedCall<void>>;
  /**
   * Suspends charges until {@link RecurringClient.resume}. Requires the payer's
   * signature. The allowance and the schedule are left untouched.
   */
  pause(): Promise<PreparedCall<void>>;
  /**
   * Resumes a paused authorization. Requires the payer's signature. The paused
   * time is added to the schedule, so the payer is not charged the moment they
   * resume.
   */
  resume(): Promise<PreparedCall<void>>;
  /**
   * Changes the amount per period, effective from the next period. Requires the
   * payer's signature. The period already due keeps the old amount.
   *
   * @param newAmount The new amount, in the token's smallest unit. Must be
   *   greater than zero, and no more than the cap set on the authorization.
   */
  updateAmount(newAmount: bigint): Promise<PreparedCall<void>>;
  /**
   * Pulls one period's payment from payer to payee, returning the amount.
   * Callable by the payee.
   */
  charge(): Promise<PreparedCall<bigint>>;
  /** Cancels the authorization immediately. Either party may call. */
  cancel(): Promise<PreparedCall<void>>;
  /**
   * The earliest timestamp at which the next charge may be taken.
   *
   * Reports the stored schedule regardless of cancellation or exhaustion; use
   * {@link RecurringClient.isChargeable} for whether a charge would succeed.
   */
  nextChargeableAt(): Promise<bigint>;
  /** Whether a charge would succeed right now. */
  isChargeable(): Promise<boolean>;
  /** Charges still permitted under the cap, or `null` if open-ended. */
  remainingPeriods(): Promise<number | null>;
  /** How many charges have been taken so far. */
  chargesMade(): Promise<number>;
  /** Cumulative amount charged so far, in the token's smallest unit (includes charges made after an amount change). */
  totalCharged(): Promise<bigint>;
  /** The full authorization record. */
  get(): Promise<Authorization>;
}

// ---- src/clients/stream.d.ts ----
import type { Stream } from '../types/index.js';
import { BaseClient, type PreparedCall } from './base.js';
/**
 * Stream: continuous per-second transfer from sender to recipient.
 *
 * One stream per deployed contract, funded up front for its whole span. There
 * is no per-second state on chain — accrual is computed from the ledger
 * timestamp whenever it is read.
 */
export declare class StreamClient extends BaseClient {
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
  }): Promise<PreparedCall<void>>;
  /**
   * Withdraws accrued funds to the recipient, returning the amount taken.
   *
   * Omit `amount` to withdraw everything currently available.
   */
  withdraw(amount?: bigint | null): Promise<PreparedCall<bigint>>;
  /**
   * Withdraws accrued funds to `destination` instead of the recipient, returning
   * the amount taken. Recipient only, same rules as {@link StreamClient.withdraw}.
   *
   * Omit `amount` to withdraw everything currently available. `destination`
   * may be the recipient itself; it may not be the stream contract.
   */
  withdrawTo(destination: string, amount?: bigint | null): Promise<PreparedCall<bigint>>;
  /**
   * Cancels the stream: settles what has accrued to the recipient and returns
   * the rest to the sender. Sender only, and only if created cancellable.
   */
  cancel(): Promise<PreparedCall<void>>;
  /**
   * Adds funds, extending `stop` by the span they buy.
   *
   * `amount` must be an exact multiple of `ratePerSecond`; a partial second
   * cannot be represented, and the contract rejects it rather than stranding
   * the remainder.
   */
  topUp(amount: bigint): Promise<PreparedCall<void>>;
  /**
   * Adds funds on behalf of `funder`, extending `stop` by the span they buy.
   *
   * Unlike {@link StreamClient.topUp}, the tokens come from `funder`, who must
   * authorize the call. Funding confers no rights over the stream; a cancel
   * still refunds the sender. `amount` must be a multiple of `ratePerSecond`,
   * as with `topUp`.
   */
  topUpFrom(funder: string, amount: bigint): Promise<PreparedCall<void>>;
  /** Extends `stop`, pulling the additional funds the longer span requires. */
  extend(newStop: bigint): Promise<PreparedCall<void>>;
  /**
   * Accrued but unwithdrawn for the recipient; refundable remainder for the
   * sender; zero for anyone else.
   */
  balanceOf(who: string): Promise<bigint>;
  /** What the contract still holds for this stream. */
  remaining(): Promise<bigint>;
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
  }): Promise<bigint>;
  /** Whether accrual has reached `stop` as of the ledger time. */
  hasEnded(): Promise<boolean>;
  /**
   * Hands the recipient role to `newRecipient`. Only the current recipient can
   * call it, and it is refused on a cancelled stream. Accrued but unwithdrawn
   * funds stay with the old recipient, so they should withdraw first.
   *
   * Pass `currentRecipient` when known to reject a no-op transfer locally.
   */
  transferRecipient(newRecipient: string, currentRecipient?: string): Promise<PreparedCall<void>>;
  /** The full stream record. */
  get(): Promise<Stream>;
}

// ---- src/clients/vesting.d.ts ----
import type { Checkpoint, Grant } from '../types/index.js';
import { BaseClient, type PreparedCall } from './base.js';
/**
 * Vesting: scheduled release against a schedule, with a cliff.
 *
 * One grant per deployed contract, funded up front. Nothing vests before the
 * cliff; after it, vesting is linear until fully vested at `start + duration`.
 */
export declare class VestingClient extends BaseClient {
  /**
   * Creates and fully funds a grant.
   *
   * **`cliff` and `duration` are spans in seconds from `start`, not
   * timestamps.** `cliff === duration` is a legal all-or-nothing unlock;
   * `cliff === 0n` is linear vesting with no cliff. A cliff after the end is
   * rejected.
   */
  create(args: {
    grantor: string;
    beneficiary: string;
    token: string;
    total: bigint;
    start: bigint;
    cliff: bigint;
    duration: bigint;
    revocable: boolean;
  }): Promise<PreparedCall<void>>;
  /**
   * Transfers vested-but-unclaimed tokens to the beneficiary, returning the
   * amount claimed. Still available after revocation — a revoked grant keeps
   * its vested portion claimable.
   */
  claim(): Promise<PreparedCall<bigint>>;
  /**
   * Claims a specific amount of what is claimable, returning the amount taken.
   * Rejects non-positive amounts locally.
   */
  claimAmount(amount: bigint): Promise<PreparedCall<bigint>>;
  /**
   * Reclaims the unvested portion for the grantor, returning the amount
   * returned. Vesting freezes here; whatever had vested stays claimable.
   */
  revoke(): Promise<PreparedCall<bigint>>;
  /** Total vested as of `at` (a ledger timestamp), whether claimed or not. */
  vestedAmount(at: bigint): Promise<bigint>;
  /** Vested but not yet claimed, as of now. */
  claimable(): Promise<bigint>;
  /** What the contract still holds for this grant. */
  remaining(): Promise<bigint>;
  /**
   * Hands the beneficiary role to `newBeneficiary`. Refused on a revoked grant.
   * The new beneficiary must differ from the old one and from the grantor.
   * Pass the known values to reject those cases locally.
   */
  transferBeneficiary(
    newBeneficiary: string,
    known?: {
      beneficiary?: string;
      grantor?: string;
    }
  ): Promise<PreparedCall<void>>;
  /** Unvested as of `at` (a ledger timestamp), whether claimed or not. */
  unvested(at: bigint): Promise<bigint>;
  /** Percentage of the total vested as of `at`, in basis points (0-10000). */
  percentVestedBps(at: bigint): Promise<bigint>;
  /** The next unlock time after `at`, or `null` once fully vested. */
  nextUnlockAt(at: bigint): Promise<bigint | null>;
  /** The schedule as checkpoints in ascending time order, as created. */
  schedule(): Promise<Checkpoint[]>;
  /** The full grant record. */
  get(): Promise<Grant>;
}

// ---- src/config.d.ts ----
import { Networks } from '@stellar/stellar-sdk';
/** Shared defaults for the testnet-only examples and reference app. */
export declare const TESTNET_DEFAULTS: {
  readonly rpcUrl: 'https://soroban-testnet.stellar.org';
  readonly networkPassphrase: Networks.TESTNET;
  readonly nativeToken: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
};
/**
 * Validates network defaults configuration.
 *
 * Ensures rpcUrl is a valid parseable URL and networkPassphrase is a non-empty string.
 * Throws a ValidationError if any requirement is violated.
 */
export declare function validateTestnetDefaults(defaults: {
  rpcUrl: unknown;
  networkPassphrase: unknown;
  nativeToken?: unknown;
}): void;

// ---- src/errors/codes.d.ts ----
/**
 * Contract error codes, mirroring `sororail_common::errors::Error`.
 *
 * These integers are the contracts' public ABI. A released variant is never
 * renumbered and never removed, so this table can be relied on across
 * contract versions. It must stay in lockstep with
 * `contracts/common/src/errors.rs` in the `sororail-contracts` repo — the
 * ranges below are the ones reserved there.
 *
 * | Range   | Owner          |
 * |---------|----------------|
 * | 1–19    | generic        |
 * | 20–39   | `escrow`       |
 * | 40–59   | `stream`       |
 * | 60–79   | `vesting`      |
 * | 80–99   | `recurring`    |
 * | 100–119 | `batch_payout` |
 */
export declare const ErrorCode: {
  readonly AlreadyInitialized: 1;
  readonly NotInitialized: 2;
  readonly Unauthorized: 3;
  readonly InvalidAmount: 4;
  readonly InvalidTimeRange: 5;
  readonly Overflow: 6;
  readonly Underflow: 7;
  readonly DivisionByZero: 8;
  readonly InvalidBasisPoints: 9;
  readonly InvalidState: 10;
  readonly DeadlineNotReached: 11;
  readonly DeadlinePassed: 12;
  readonly InsufficientBalance: 13;
  readonly InvalidDuration: 14;
  readonly IdenticalParties: 15;
  readonly EscrowNotFundable: 20;
  readonly EscrowNotFunded: 21;
  readonly EscrowClosed: 22;
  readonly EscrowNoArbiter: 23;
  readonly EscrowNotDisputed: 24;
  readonly EscrowAlreadyDisputed: 25;
  readonly EscrowNotCancellable: 26;
  readonly EscrowArbiterNotNeutral: 27;
  readonly EscrowNoDisputeTimeout: 28;
  readonly EscrowDisputeTimeoutNotReached: 29;
  readonly EscrowBalanceMismatch: 30;
  readonly StreamNotFound: 40;
  readonly StreamCancelled: 41;
  readonly StreamNotCancellable: 42;
  readonly StreamInsufficientAccrued: 43;
  readonly StreamNotExtendable: 44;
  readonly VestingNotFound: 60;
  readonly VestingCliffNotReached: 61;
  readonly VestingNotRevocable: 62;
  readonly VestingRevoked: 63;
  readonly VestingCliffAfterEnd: 64;
  readonly VestingNothingToClaim: 65;
  readonly VestingScheduleOverflow: 66;
  readonly VestingTooManyCheckpoints: 67;
  readonly RecurringNotFound: 80;
  readonly RecurringCancelled: 81;
  readonly RecurringPeriodNotElapsed: 82;
  readonly RecurringExhausted: 83;
  readonly RecurringPaused: 84;
  readonly RecurringNotPaused: 85;
  readonly RecurringInsufficientAllowance: 86;
  readonly BatchEmpty: 100;
  readonly BatchTooLarge: 101;
  readonly BatchRecipientIsContract: 103;
};
export type ErrorCodeName = keyof typeof ErrorCode;
export type ErrorCodeValue = (typeof ErrorCode)[ErrorCodeName];
/** Reverse lookup: code number to its name. */
export declare const errorCodeNames: ReadonlyMap<number, ErrorCodeName>;
/**
 * Human-readable messages.
 *
 * A user must never see a bare error code, so every variant has a sentence
 * that says what happened and, where there is one, what to do about it.
 */
export declare const errorMessages: Record<ErrorCodeName, string>;

// ---- src/errors/index.d.ts ----
import { ErrorCode, errorCodeNames, errorMessages, type ErrorCodeName } from './codes.js';
export { ErrorCode, errorCodeNames, errorMessages };
export type { ErrorCodeName, ErrorCodeValue } from './codes.js';
/** Which contract a decoded error came from, inferred from its code range. */
export type ContractName =
  'escrow' | 'stream' | 'vesting' | 'recurring' | 'batch_payout' | 'common';
/** Maps a code to the contract that owns its reserved range. */
export declare function contractForCode(code: number): ContractName;
/**
 * Base class for everything this SDK throws.
 *
 * When an error wraps a failure from the RPC, a simulation or a transaction,
 * the original object (the thrown error or the full RPC response) is kept on
 * `cause`, so a bug report can include exactly what the network returned.
 * `toString()` stays a one-line `Name: message` and never includes `cause`.
 */
export declare class SororailError extends Error {
  readonly name: string;
  constructor(
    message: string,
    options?: {
      cause?: unknown;
    }
  );
  /** `Name: message` on one line. The wrapped `cause` is never included. */
  toString(): string;
  toJSON(): {
    name: string;
    message: string;
    cause: unknown;
  };
}
/**
 * A failure returned by a contract, decoded from its numeric code.
 *
 * The numeric `code` is preserved so callers can branch on it precisely,
 * `name` gives the variant, and `message` is the sentence to show a user.
 */
export declare class ContractError extends SororailError {
  readonly name: string;
  /** The ABI integer. Stable across contract versions. */
  readonly code: number;
  /** The variant name, e.g. `StreamInsufficientAccrued`. */
  readonly variant: ErrorCodeName | 'Unknown';
  /** Which contract owns this code's range. */
  readonly contract: ContractName;
  constructor(
    code: number,
    variant: ErrorCodeName | 'Unknown',
    message: string,
    options?: {
      cause?: unknown;
    }
  );
  /** Whether this is the given variant. */
  is(variant: ErrorCodeName): boolean;
  toJSON(): {
    code: number;
    variant:
      | 'AlreadyInitialized'
      | 'NotInitialized'
      | 'Unauthorized'
      | 'InvalidAmount'
      | 'InvalidTimeRange'
      | 'Overflow'
      | 'Underflow'
      | 'DivisionByZero'
      | 'InvalidBasisPoints'
      | 'InvalidState'
      | 'DeadlineNotReached'
      | 'DeadlinePassed'
      | 'InsufficientBalance'
      | 'InvalidDuration'
      | 'IdenticalParties'
      | 'EscrowNotFundable'
      | 'EscrowNotFunded'
      | 'EscrowClosed'
      | 'EscrowNoArbiter'
      | 'EscrowNotDisputed'
      | 'EscrowAlreadyDisputed'
      | 'EscrowNotCancellable'
      | 'EscrowArbiterNotNeutral'
      | 'EscrowNoDisputeTimeout'
      | 'EscrowDisputeTimeoutNotReached'
      | 'EscrowBalanceMismatch'
      | 'StreamNotFound'
      | 'StreamCancelled'
      | 'StreamNotCancellable'
      | 'StreamInsufficientAccrued'
      | 'StreamNotExtendable'
      | 'VestingNotFound'
      | 'VestingCliffNotReached'
      | 'VestingNotRevocable'
      | 'VestingRevoked'
      | 'VestingCliffAfterEnd'
      | 'VestingNothingToClaim'
      | 'VestingScheduleOverflow'
      | 'VestingTooManyCheckpoints'
      | 'RecurringNotFound'
      | 'RecurringCancelled'
      | 'RecurringPeriodNotElapsed'
      | 'RecurringExhausted'
      | 'RecurringPaused'
      | 'RecurringNotPaused'
      | 'RecurringInsufficientAllowance'
      | 'BatchEmpty'
      | 'BatchTooLarge'
      | 'BatchRecipientIsContract'
      | 'Unknown';
    contract: ContractName;
    name: string;
    message: string;
    cause: unknown;
  };
}
/**
 * Type guard that narrows an unknown error to a ContractError with a specific code.
 *
 * Usage:
 * ```ts
 * try {
 *   await stream.withdraw();
 * } catch (e) {
 *   if (isContractError(e, "StreamInsufficientAccrued")) {
 *     // e is narrowed to ContractError with variant "StreamInsufficientAccrued"
 *   }
 * }
 * ```
 */
export declare function isContractError<T extends ErrorCodeName>(
  error: unknown,
  name: T
): error is ContractError & {
  variant: T;
};
/** Thrown when a call could not be simulated or submitted at all. */
export declare class NetworkError extends SororailError {
  readonly name: string;
}
/** Thrown when an RPC call exceeds the configured `timeoutMs`. */
export declare class TimeoutError extends SororailError {
  readonly name: string;
}
/** Thrown when arguments fail validation before anything is sent. */
export declare class ValidationError extends SororailError {
  readonly name: string;
}
/**
 * Extracts the numeric contract error code from a host error.
 *
 * The RPC surfaces contract failures as strings containing
 * `Error(Contract, #N)`. This is deliberately tolerant: the exact shape has
 * changed between protocol versions, so several spellings are matched, and
 * anything unrecognised returns `undefined` rather than a wrong code.
 */
export declare function extractErrorCode(input: unknown): number | undefined;
/**
 * Turns whatever the RPC threw into a typed error.
 *
 * A recognised contract code becomes a {@link ContractError} carrying a
 * readable message. Anything else becomes a {@link NetworkError} with the
 * original attached as `cause` — never a bare code, and never a silently
 * swallowed failure.
 *
 * The code and message are read from `input`. `cause` defaults to `input`;
 * pass `options.cause` to attach a richer original instead, such as the full
 * RPC response that `input` (its error string or result XDR) was taken from.
 */
export declare function decodeError(
  input: unknown,
  options?: {
    cause?: unknown;
  }
): SororailError;
/** Rethrows `input` as a typed SoroRail error. Never returns. */
export declare function throwDecoded(input: unknown): never;

// ---- src/events/index.d.ts ----
import { xdr } from '@stellar/stellar-sdk';
import type { ContractName } from '../errors/index.js';
export interface RawEvent {
  type: string;
  contractId?: string;
  topics: xdr.ScVal[];
  data: xdr.ScVal;
}
type EscrowEvent =
  | {
      type: 'Initialized';
      depositor: string;
      beneficiary: string;
      arbiter: string | null;
      token: string;
      amount: bigint;
      deadline: bigint;
    }
  | {
      type: 'Funded';
      amount: bigint;
    }
  | {
      type: 'Released';
      beneficiary: string;
      amount: bigint;
    }
  | {
      type: 'Refunded';
      depositor: string;
      amount: bigint;
    }
  | {
      type: 'Disputed';
      caller: string;
    }
  | {
      type: 'Resolved';
      beneficiaryAmount: bigint;
      depositorAmount: bigint;
    };
type StreamEvent =
  | {
      type: 'StreamCreated';
      id: bigint;
      sender: string;
      recipient: string;
      token: string;
      ratePerSecond: bigint;
      startsAt: bigint;
      endsAt: bigint;
    }
  | {
      type: 'StreamWithdrawn';
      id: bigint;
      recipient: string;
      amount: bigint;
    }
  | {
      type: 'StreamCancelled';
      id: bigint;
      sender: string;
      remainingBalance: bigint;
    }
  | {
      type: 'StreamPaused';
      id: bigint;
    }
  | {
      type: 'StreamResumed';
      id: bigint;
    };
type VestingEvent =
  | {
      type: 'VestingCreated';
      id: bigint;
      beneficiary: string;
      token: string;
      totalAmount: bigint;
      startTime: bigint;
      cliffTime: bigint;
      endTime: bigint;
    }
  | {
      type: 'VestingClaimed';
      id: bigint;
      beneficiary: string;
      amount: bigint;
    }
  | {
      type: 'VestingRevoked';
      id: bigint;
      unvestedAmount: bigint;
    };
type RecurringEvent =
  | {
      type: 'SubscriptionCreated';
      id: bigint;
      subscriber: string;
      recipient: string;
      token: string;
      amount: bigint;
      interval: bigint;
    }
  | {
      type: 'PaymentProcessed';
      id: bigint;
      amount: bigint;
      timestamp: bigint;
    }
  | {
      type: 'SubscriptionCancelled';
      id: bigint;
      timestamp: bigint;
    };
type BatchPayoutEvent =
  | {
      type: 'BatchCreated';
      id: bigint;
      sender: string;
      token: string;
      recipientCount: number;
    }
  | {
      type: 'PayoutExecuted';
      id: bigint;
      recipient: string;
      amount: bigint;
    }
  | {
      type: 'BatchCompleted';
      id: bigint;
      totalAmount: bigint;
    };
export type DecodedEvent =
  | (EscrowEvent & {
      contract: 'escrow';
    })
  | (StreamEvent & {
      contract: 'stream';
    })
  | (VestingEvent & {
      contract: 'vesting';
    })
  | (RecurringEvent & {
      contract: 'recurring';
    })
  | (BatchPayoutEvent & {
      contract: 'batch_payout';
    });
/**
 * Decode a contract event into a typed discriminated union.
 *
 * @param contract - The contract that emitted the event
 * @param rawEvent - The raw event from the RPC including topics and data
 * @returns A typed event object with discriminated union based on event type
 *
 * @example
 * ```ts
 * const event = decodeEvent("escrow", rawEvent);
 * if (event.type === "Released") {
 *   console.log(`${event.beneficiary} received ${event.amount}`);
 * }
 * ```
 */
export declare function decodeEvent(contract: ContractName, rawEvent: RawEvent): DecodedEvent;
export {};

// ---- src/index.d.ts ----
/**
 * `@sororail/sdk` — typed TypeScript client for the SoroRail Soroban payment
 * contracts.
 *
 * Zero framework dependencies: no React, no assumptions about where it runs.
 * Signing is injected rather than performed here, so the SDK never holds a
 * secret key.
 *
 * ```ts
 * import {
 *   StreamClient,
 *   KeypairSigner,
 *   ContractError,
 *   NetworkError,
 *   SigningError,
 *   ValidationError,
 * } from "@sororail/sdk";
 * import { Networks } from "@stellar/stellar-sdk";
 *
 * const signer = new KeypairSigner(process.env.SECRET_KEY!);
 * const stream = new StreamClient({
 *   contractId: "CBEE...CGC7",
 *   rpcUrl: "https://soroban-testnet.stellar.org",
 *   networkPassphrase: Networks.TESTNET,
 *   publicKey: signer.publicKey,
 * });
 *
 * try {
 *   // Build and inspect before anyone signs.
 *   const call = await stream.withdraw();
 *   const wouldReceive = await call.simulate();
 *
 *   // Then commit.
 *   const { hash, result } = await call.signAndSend(signer);
 * } catch (error) {
 *   if (error instanceof ContractError) {
 *     // The contract refused. `message` is a sentence to show a person;
 *     // branch on the variant (or the stable numeric `code`) to recover.
 *     if (error.is("StreamInsufficientAccrued")) {
 *       // Asked for more than has accrued: withdraw less, or wait.
 *     }
 *   } else if (error instanceof ValidationError) {
 *     // Rejected before anything was sent. Fix the arguments.
 *   } else if (error instanceof SigningError) {
 *     // No wallet, locked, declined, or on the wrong network.
 *   } else if (error instanceof NetworkError) {
 *     // Could not simulate or submit. The original failure is `error.cause`.
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 *
 * Everything the SDK throws extends `SororailError`, so anything else that
 * reaches the final branch is a bug in the calling code, not a failed call.
 *
 * ## Unaudited
 *
 * The contracts this talks to have not been audited. Testnet only — do not use
 * them with real value.
 */
export { BaseClient, PreparedCall } from './clients/base.js';
export type { ClientOptions, SentCall } from './clients/base.js';
export { TESTNET_DEFAULTS } from './config.js';
export { EscrowClient } from './clients/escrow.js';
export { StreamClient } from './clients/stream.js';
export { VestingClient } from './clients/vesting.js';
export { RecurringClient } from './clients/recurring.js';
export { BatchPayoutClient } from './clients/batchPayout.js';
export {
  ContractError,
  NetworkError,
  SororailError,
  TimeoutError,
  ValidationError,
  ErrorCode,
  contractForCode,
  decodeError,
  errorCodeNames,
  errorMessages,
  extractErrorCode,
  isContractError,
  throwDecoded,
} from './errors/index.js';
export type { ContractName, ErrorCodeName, ErrorCodeValue } from './errors/index.js';
export {
  FreighterSigner,
  KeypairSigner,
  NetworkMismatchError,
  SigningError,
} from './signers/index.js';
export type { FreighterApi, Signer } from './signers/index.js';
export { EscrowState, isTerminalEscrowState, terminalEscrowStates } from './types/index.js';
export type {
  Authorization,
  EqualSplitReceipt,
  Escrow,
  EscrowStateName,
  Grant,
  MultiTokenPayment,
  Payment,
  Receipt,
  Stream,
  WeightedShare,
} from './types/index.js';
export {
  STROOPS_DECIMALS,
  formatAmount,
  fromStroops,
  parseAmountInput,
  requirePositive,
  toStroops,
} from './utils/amounts.js';
export { batchRead, batchReadSafe } from './utils/batch.js';
export {
  toUnixSeconds,
  fromUnixSeconds,
  seconds,
  minutes,
  hours,
  days,
  weeks,
} from './utils/time.js';
export { ratePerSecond } from './utils/rates.js';
export type { RateResult } from './utils/rates.js';
export { isValidAccountId, isValidContractId } from './utils/validation.js';
export { splitBps } from './utils/math.js';
export { waitForTransaction } from './utils/transaction.js';
export type {
  TransactionResult,
  TransactionStatus,
  WaitForTransactionOptions,
} from './utils/transaction.js';
export { decodeEvent } from './events/index.js';
export type { DecodedEvent, RawEvent } from './events/index.js';
export { accruedAt, vestedAt } from './utils/accrual.js';

// ---- src/signers/index.d.ts ----
import { SororailError } from '../errors/index.js';
/**
 * Signing is injected, never performed by the SDK.
 *
 * The SDK builds and submits transactions but never holds a secret key. A
 * caller supplies whatever can produce a signature — a browser wallet, an HSM,
 * a test keypair — and the SDK only ever sees signed XDR coming back.
 */
export interface Signer {
  /** The account the signature will be attributed to (`G...`). */
  readonly publicKey: string;
  /**
   * Signs a transaction envelope.
   *
   * @param xdr Base64 transaction envelope XDR.
   * @returns The signed envelope, also base64 XDR.
   */
  signTransaction(
    xdr: string,
    options: {
      networkPassphrase: string;
    }
  ): Promise<string>;
}
/** Thrown when a wallet is missing, locked, or the user declines to sign. */
export declare class SigningError extends SororailError {
  readonly name: string;
}
/**
 * Signs a single Soroban authorization entry, independently of the
 * transaction that carries it.
 *
 * Needed whenever a contract call requires `require_auth()` from an account
 * other than the transaction's source — that account never sees or signs the
 * transaction envelope itself, only the specific invocation it is
 * authorizing. See `PreparedCall.addAuthorization` in `../clients/base.js`.
 */
export interface AuthEntrySigner {
  /** The address this signer authorizes entries for (`G...`). */
  readonly publicKey: string;
  /**
   * @param preimageXdr Base64 XDR of the `HashIdPreimage` to sign — the
   *   payload that, hashed, is what the contract actually checks.
   * @returns The base64-encoded raw Ed25519 signature over
   *   `sha256(preimageXdr)`.
   */
  signAuthEntry(
    preimageXdr: string,
    options: {
      networkPassphrase: string;
    }
  ): Promise<string>;
}
/**
 * Thrown when the wallet is set to a different network than the one a
 * transaction is for. Signing there would fail or be rejected, so this says
 * which network to switch to instead.
 */
export declare class NetworkMismatchError extends SigningError {
  readonly name: string;
  /** The passphrase the wallet is currently set to. */
  readonly walletNetworkPassphrase: string;
  /** The passphrase the transaction was built for. */
  readonly expectedNetworkPassphrase: string;
  constructor(walletNetworkPassphrase: string, expectedNetworkPassphrase: string);
}
/**
 * Signs with a raw secret key held in memory.
 *
 * **For tests, scripts and server-side keys you already control.** Never ship
 * this to a browser: it means the secret is in page memory, where any script
 * on the origin can read it. Use {@link FreighterSigner} there.
 */
export declare class KeypairSigner implements Signer, AuthEntrySigner {
  #private;
  constructor(secretKey: string);
  /** Generates a fresh random keypair. Useful in tests. */
  static random(): KeypairSigner;
  get publicKey(): string;
  signTransaction(
    xdr: string,
    options: {
      networkPassphrase: string;
    }
  ): Promise<string>;
  /**
   * Signs a Soroban authorization entry's hash directly with the held key.
   * Used for a second party's `require_auth()` — see
   * `EscrowClient.extendDeadline` for an example.
   */
  signAuthEntry(preimageXdr: string): Promise<string>;
}
/** The subset of the Freighter browser API this SDK uses. */
export interface FreighterApi {
  isConnected(): Promise<
    | boolean
    | {
        isConnected: boolean;
      }
  >;
  getAddress?(): Promise<{
    address: string;
    error?: string;
  }>;
  getPublicKey?(): Promise<string>;
  /** Older versions return the network name, newer ones an object. */
  getNetwork?(): Promise<
    | string
    | {
        network: string;
        networkPassphrase: string;
        error?: string;
      }
  >;
  getNetworkDetails?(): Promise<{
    network: string;
    networkPassphrase: string;
    error?: string;
  }>;
  signTransaction(
    xdr: string,
    options: {
      networkPassphrase?: string;
      address?: string;
    }
  ): Promise<
    | string
    | {
        signedTxXdr: string;
        error?: string;
      }
  >;
}
/**
 * Signs through the Freighter browser extension.
 *
 * Construct it with {@link FreighterSigner.connect}, which resolves the user's
 * address once so that `publicKey` can stay synchronous afterwards. The user
 * can still switch account or network inside the extension afterwards, so
 * {@link FreighterSigner.currentAddress} and
 * {@link FreighterSigner.networkPassphrase} read the live values, and
 * `signTransaction` refuses to sign when either no longer matches.
 *
 * The Freighter API has changed shape across versions — `getPublicKey` became
 * `getAddress`, and `signTransaction` began returning an object rather than a
 * string — so both spellings are accepted rather than pinning users to one
 * extension version.
 */
export declare class FreighterSigner implements Signer {
  #private;
  readonly publicKey: string;
  private constructor();
  /**
   * Connects to the extension and resolves the active address.
   *
   * @param api Defaults to `globalThis.freighterApi`. Pass explicitly when
   *   using the `@stellar/freighter-api` package, or a stub in tests.
   */
  static connect(api?: FreighterApi): Promise<FreighterSigner>;
  /**
   * The account currently selected in the extension. This differs from
   * `publicKey` once the user switches accounts; connect again to follow it.
   */
  currentAddress(): Promise<string>;
  /**
   * The network passphrase the extension is currently set to, or `null` when
   * this version of Freighter cannot report it.
   */
  networkPassphrase(): Promise<string | null>;
  /**
   * Throws {@link NetworkMismatchError} when the extension is on a different
   * network than `expected`. Passes when the network cannot be read.
   */
  assertNetwork(expected: string): Promise<void>;
  signTransaction(
    xdr: string,
    options: {
      networkPassphrase: string;
    }
  ): Promise<string>;
}

// ---- src/types/index.d.ts ----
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
export declare const EscrowState: {
  readonly Created: 0;
  readonly Funded: 1;
  readonly Released: 2;
  readonly Refunded: 3;
  readonly Disputed: 4;
  readonly Resolved: 5;
};
export type EscrowStateName = keyof typeof EscrowState;
/** States from which no further transition is possible. */
export declare const terminalEscrowStates: readonly EscrowStateName[];
export declare function isTerminalEscrowState(state: EscrowStateName): boolean;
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

// ---- src/utils/accrual.d.ts ----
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
export declare function accruedAt(stream: Stream, ts: bigint): bigint;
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
export declare function vestedAt(grant: Grant, ts: bigint): bigint;

// ---- src/utils/amounts.d.ts ----
/**
 * Decimal places for a classic Stellar asset and for the native XLM balance.
 *
 * **The decimals trap.** This is the default, not a guarantee. A custom
 * Soroban token can declare any number of decimals, and the contracts here
 * work in the token's smallest unit without knowing or caring which. Read
 * `decimals()` off the token contract rather than assuming 7 — getting this
 * wrong scales every amount by a factor of ten.
 */
export declare const STROOPS_DECIMALS = 7;
/**
 * Converts a human-readable decimal string to the token's smallest unit.
 *
 * Takes a **string**, not a number: `0.1 + 0.2 !== 0.3` in float, and a
 * payment amount is exactly the wrong place to discover that. Truncation is
 * refused rather than performed silently — an amount with more precision than
 * the token supports is a mistake worth surfacing.
 *
 * @example toStroops("1.5") === 15000000n
 */
export declare function toStroops(amount: string, decimals?: number): bigint;
/**
 * Converts the token's smallest unit back to a decimal string.
 *
 * Returns a string rather than a number so that large balances survive the
 * trip: `Number` loses integer precision above 2^53. Keep arithmetic on
 * `bigint`-typed amount fields in `bigint`; `Number` conversion or arithmetic
 * on those fields should be flagged in review.
 *
 * @example fromStroops(15000000n) === "1.5"
 */
export declare function fromStroops(amount: bigint, decimals?: number): string;
/**
 * Formats an amount for display, keeping the token's full precision but
 * grouping the whole part so long figures stay readable in a table.
 *
 * @param amount - The raw amount in smallest units (bigint)
 * @param options - Formatting options including custom decimals and locale
 * @returns A locale-formatted decimal string
 * @example formatAmount(12345678900000n) === "1,234,567.89"
 */
export declare function formatAmount(
  amount: bigint,
  options?: {
    decimals?: number;
    locale?: string;
  }
): string;
/**
 * Parses a user-typed amount string using the grouping and decimal separators
 * of the given locale and returns a strict decimal string suitable for
 * {@link toStroops}.
 *
 * Where `toStroops` only accepts plain `"1234.5"`-style strings (intentionally
 * strict to prevent silent mistakes), this function is lenient: it strips
 * locale-appropriate grouping characters, normalises the decimal character to
 * `.`, and returns a canonical string.
 *
 * **Ambiguous input** (e.g. `"1,234"`) is resolved by the locale: in `en-US`
 * the comma is a grouping separator so `"1,234"` → `"1234"`; in `de-DE` the
 * comma is the decimal separator so `"1,234"` → `"1.234"`.
 *
 * Space-like separators (regular space, non-breaking space ` `, narrow
 * no-break space ` `) are all accepted when the locale uses any of them
 * as the grouping character — so `"1 234,5"` and `"1 234,5"` are
 * equivalent for `fr-FR`.
 *
 * @param input  - User-typed string, e.g. `"1.234,5"` for de-DE
 * @param locale - BCP-47 locale tag, defaults to `"en-US"`
 * @returns A strict decimal string ready for {@link toStroops}
 * @throws {ValidationError} When the input cannot be parsed as a number in the given locale
 *
 * @example
 * parseAmountInput("1,234.50", "en-US") // → "1234.50"
 * parseAmountInput("1.234,5",  "de-DE") // → "1234.5"
 * parseAmountInput("1 234,5",  "fr-FR") // → "1234.5"
 */
export declare function parseAmountInput(input: string, locale?: string): string;
/**
 * Asserts an amount is strictly positive (> 0n), as every contract requires.
 *
 * @param amount - The amount to validate
 * @param label - Descriptive label for the amount field used in the error message
 * @throws {ValidationError} When the amount is zero or negative
 * @example requirePositive(100n, "deposit") // passes
 * @example requirePositive(0n, "deposit") // throws ValidationError("The deposit must be greater than zero.")
 */
export declare function requirePositive(amount: bigint, label?: string): void;

// ---- src/utils/batch.d.ts ----
/**
 * #77 — Batch/multi-get helper for reading several positions in fewer round
 * trips. Each read is an independent Soroban simulation, so they run
 * concurrently rather than one after another.
 *
 * Pass one thunk per read. Each thunk is a call to a typed client method, so
 * the compiler checks its name and arguments (#591).
 *
 * @example
 * ```ts
 * const values = await batchRead([
 *   () => streamClient.get_balance(streamId),
 *   () => vestingClient.get_vested(vestingId),
 *   () => escrowClient.get_balance(escrowId),
 * ]);
 * // values[0] → the first successful result, in input order
 * // if any read rejects, the whole batch rejects
 * ```
 */
export declare function batchRead<T>(calls: Array<() => Promise<T>>): Promise<T[]>;
/**
 * Returns one settled result per call in input order. Successful reads keep
 * their values, while failed reads retain their rejection reasons so callers
 * can render partial success without losing track of which call failed.
 */
export declare function batchReadSafe<T>(
  calls: Array<() => Promise<T>>
): Promise<PromiseSettledResult<T>[]>;

// ---- src/utils/math.d.ts ----
/**
 * Split an amount by basis points with identical rounding to common::math::split_bps.
 *
 * Returns `[high, low]` where `high` is the BPS share and `low` is the remainder.
 * Halves always sum to exactly the original amount.
 *
 * @param amount - The total amount to split (in stroops)
 * @param bps - Basis points (0-10,000, where 10,000 = 100%)
 * @throws {ValidationError} When bps is above 10,000
 *
 * @example
 * ```ts
 * const [fee, remainder] = splitBps(1000n, 250); // 2.5% fee
 * // fee = 25n, remainder = 975n
 * ```
 */
export declare function splitBps(amount: bigint, bps: number): [bigint, bigint];

// ---- src/utils/rates.d.ts ----
export interface RateResult {
  rate: bigint;
  remainder: bigint;
}
export declare function ratePerSecond(amountPerPeriod: bigint, periodSeconds: bigint): RateResult;

// ---- src/utils/scval.d.ts ----
import { xdr } from '@stellar/stellar-sdk';
/** Builders for contract arguments, so call sites stay readable. */
export declare function addr(value: string): xdr.ScVal;
export declare function i128(value: bigint): xdr.ScVal;
export declare function u64(value: bigint | number): xdr.ScVal;
export declare function u32(value: number): xdr.ScVal;
export declare function bool(value: boolean): xdr.ScVal;
/** `Option<T>`: `null`/`undefined` becomes void, anything else the value. */
export declare function some(value: xdr.ScVal | null | undefined): xdr.ScVal;
export declare function optionAddress(value: string | null | undefined): xdr.ScVal;
export declare function optionI128(value: bigint | null | undefined): xdr.ScVal;
export declare function optionU32(value: number | null | undefined): xdr.ScVal;
export declare function optionU64(value: bigint | null | undefined): xdr.ScVal;
export declare function vec(values: xdr.ScVal[]): xdr.ScVal;
/** Parsers for what `scValToNative` hands back. */
export declare function asBigInt(value: unknown, field: string): bigint;
export declare function asNumber(value: unknown, field: string): number;
export declare function asString(value: unknown, field: string): string;
export declare function asBoolean(value: unknown, field: string): boolean;
/** `Option<T>` comes back as `undefined` or `null` when empty. */
export declare function asOptional<T>(value: unknown, parse: (value: unknown) => T): T | null;
export declare function asRecord(value: unknown, what: string): Record<string, unknown>;
/**
 * Checks the return value of an entry point that returns `()`. A void result
 * comes back as `undefined` (no return value) or `null` (`scvVoid`); anything
 * else means the deployed contract does not match this SDK version.
 */
export declare function asVoid(value?: unknown): void;

// ---- src/utils/time.d.ts ----
export declare function toUnixSeconds(date: Date): bigint;
export declare function fromUnixSeconds(ts: bigint): Date;
export declare const seconds = 1n;
export declare const minutes = 60n;
export declare const hours = 3600n;
export declare const days = 86400n;
export declare const weeks = 604800n;

// ---- src/utils/transaction.d.ts ----
import { rpc } from '@stellar/stellar-sdk';
export type TransactionStatus = 'SUCCESS' | 'FAILED' | 'NOT_FOUND';
export interface WaitForTransactionOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
}
export interface TransactionResult<T = unknown> {
  status: TransactionStatus;
  ledger?: number;
  returnValue?: T;
}
/**
 * Wait for a transaction to be confirmed with timeout and abort support.
 *
 * Polls getTransaction until the transaction reaches a terminal state or the
 * timeout is exceeded.
 *
 * @param server - The RPC server instance
 * @param hash - Transaction hash to poll
 * @param options - Configuration for timeout, interval, and abort signal
 * @returns Transaction result with status, ledger, and decoded return value
 * @throws {NetworkError} When the transaction cannot be retrieved or times out
 *
 * @example
 * ```ts
 * const controller = new AbortController();
 * const result = await waitForTransaction(server, hash, {
 *   timeoutMs: 60_000,
 *   intervalMs: 1_000,
 *   signal: controller.signal
 * });
 *
 * if (result.status === "SUCCESS") {
 *   console.log("Transaction confirmed in ledger", result.ledger);
 *   console.log("Return value:", result.returnValue);
 * }
 * ```
 */
export declare function waitForTransaction<T = unknown>(
  server: rpc.Server,
  hash: string,
  options?: WaitForTransactionOptions
): Promise<TransactionResult<T>>;

// ---- src/utils/validation.d.ts ----
export declare function isValidAccountId(value: string): boolean;
export declare function isValidContractId(value: string): boolean;
