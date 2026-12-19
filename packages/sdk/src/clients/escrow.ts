import { ValidationError } from '../errors/index.js';
import { EscrowState, type Escrow, type EscrowStateName } from '../types/index.js';
import { requirePositive } from '../utils/amounts.js';
import {
  addr,
  asBigInt,
  asBoolean,
  asNumber,
  asOptional,
  asRecord,
  asString,
  asVoid,
  i128,
  optionAddress,
  u32,
  u64,
} from '../utils/scval.js';
import { BaseClient, type PreparedCall } from './base.js';

const stateNames = Object.entries(EscrowState).reduce<Record<number, EscrowStateName>>(
  (acc, [name, code]) => {
    acc[code] = name as EscrowStateName;
    return acc;
  },
  {}
);

function parseState(value: unknown): EscrowStateName {
  // Soroban unit enums cross the boundary as their u32 discriminant; some
  // versions hand back the variant name instead, so both are accepted.
  if (typeof value === 'string' && value in EscrowState) {
    return value as EscrowStateName;
  }
  const code = Number(asBigInt(value, 'state'));
  const name = stateNames[code];
  if (!name) {
    throw new ValidationError(
      `The contract returned escrow state ${code}, which this SDK does not know. It may be newer than the SDK.`
    );
  }
  return name;
}

function parseParties(value: unknown): { depositor: string; beneficiary: string } {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new ValidationError(
      `Expected the parties from the contract as a (depositor, beneficiary) pair, got ${JSON.stringify(value)}.`
    );
  }
  return {
    depositor: asString(value[0], 'depositor'),
    beneficiary: asString(value[1], 'beneficiary'),
  };
}

function parseEscrow(value: unknown): Escrow {
  const raw = asRecord(value, 'Escrow');
  return {
    depositor: asString(raw['depositor'], 'depositor'),
    beneficiary: asString(raw['beneficiary'], 'beneficiary'),
    arbiter: asOptional(raw['arbiter'], (v) => asString(v, 'arbiter')),
    token: asString(raw['token'], 'token'),
    amount: asBigInt(raw['amount'], 'amount'),
    deadline: asBigInt(raw['deadline'], 'deadline'),
    state: parseState(raw['state']),
    disputeTimeout: asBigInt(raw['dispute_timeout'], 'dispute_timeout'),
    reference: asOptional(raw['reference'], (v) => asString(v, 'reference')),
    arbiterFeeBps: asNumber(raw['arbiter_fee_bps'], 'arbiter_fee_bps'),
    disputedAt: asOptional(raw['disputed_at'], (v) => asBigInt(v, 'disputed_at')),
    createdAt: asBigInt(raw['created_at'], 'created_at'),
    fundedAt: asOptional(raw['funded_at'], (v) => asBigInt(v, 'funded_at')),
  };
}

/**
 * Escrow: funds held by the contract, released on a condition.
 *
 * One agreement per deployed contract. `init` claims the instance
 * permanently — a second call fails with `AlreadyInitialized` — so deploy one
 * contract per escrow rather than reusing an address.
 */
export class EscrowClient extends BaseClient {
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
  }): Promise<PreparedCall<void>> {
    requirePositive(args.amount, 'escrow amount');
    return this.prepare(
      'init',
      [
        addr(args.depositor),
        addr(args.beneficiary),
        optionAddress(args.arbiter),
        addr(args.token),
        i128(args.amount),
        u64(args.deadline),
      ],
      asVoid
    );
  }

  /** Pulls the agreed amount from the depositor into the contract. */
  fund(): Promise<PreparedCall<void>> {
    return this.prepare('fund', [], asVoid);
  }

  /**
   * Pays the beneficiary. Callable by the depositor or the arbiter — never by
   * the beneficiary, which is the point of the escrow.
   */
  async release(): Promise<PreparedCall<void>> {
    return this.prepare('release', [addr(this.requirePublicKey())], asVoid);
  }

  /**
   * Returns the funds to the depositor.
   *
   * The depositor may only do this once the deadline has passed; the arbiter
   * may do it at any time.
   */
  async refund(): Promise<PreparedCall<void>> {
    return this.prepare('refund', [addr(this.requirePublicKey())], asVoid);
  }

  /** Freezes the escrow pending an arbiter decision. Either party may call. */
  async dispute(): Promise<PreparedCall<void>> {
    return this.prepare('dispute', [addr(this.requirePublicKey())], asVoid);
  }

  /**
   * Cancels the escrow before it has been funded, returning it to a
   * terminal state with no funds ever having moved. Depositor only — once
   * {@link EscrowClient.fund} has succeeded, use {@link EscrowClient.refund}
   * instead.
   */
  async cancel(): Promise<PreparedCall<void>> {
    return this.prepare('cancel', [addr(this.requirePublicKey())], asVoid);
  }

  /**
   * Splits the funds. Arbiter only.
   *
   * @param splitBps The beneficiary's share in basis points, 0–10000. The
   *   depositor receives the remainder, computed by subtraction so the two
   *   payments always sum to exactly the escrowed amount.
   */
  resolve(splitBps: number): Promise<PreparedCall<void>> {
    if (!Number.isInteger(splitBps) || splitBps < 0 || splitBps > 10_000) {
      throw new ValidationError(
        'The split must be a whole number of basis points between 0 and 10000.'
      );
    }
    return this.prepare('resolve', [u32(splitBps)], asVoid);
  }

  /**
   * Resolves a disputed escrow once {@link Escrow.disputeTimeout} has passed,
   * without waiting for the arbiter to act. Either party may call.
   *
   * @param caller The account to authorize the call as. Defaults to this
   *   client's `publicKey`.
   */
  resolveTimeout(caller?: string): Promise<PreparedCall<void>> {
    const resolvedCaller = caller ?? this.options.publicKey;
    if (!resolvedCaller) {
      throw new ValidationError(
        'resolveTimeout needs a caller address. Pass one explicitly, or construct this client with a publicKey.'
      );
    }
    return this.prepare('resolve_timeout', [addr(resolvedCaller)], asVoid);
  }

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
  extendDeadline(newDeadline: bigint): Promise<PreparedCall<void>> {
    return this.prepare('extend_deadline', [u64(newDeadline)], asVoid);
  }

  /** The current lifecycle position. */
  state(): Promise<EscrowStateName> {
    return this.read('state', [], parseState);
  }

  /** The full agreement. */
  get(): Promise<Escrow> {
    return this.read('get', [], parseEscrow);
  }

  /**
   * Seconds until the deadline, by the ledger clock. Returns `0` once the
   * deadline has been reached.
   */
  timeToDeadline(): Promise<bigint> {
    return this.read('time_to_deadline', [], (v) => asBigInt(v, 'time_to_deadline'));
  }

  /** Whether the escrow can currently be funded. */
  isFundable(): Promise<boolean> {
    return this.read('is_fundable', [], (v) => asBoolean(v, 'is_fundable'));
  }

  /** The arbiter, or `null` when the escrow was created without one. */
  arbiter(): Promise<string | null> {
    return this.read('arbiter', [], (v) => asOptional(v, (inner) => asString(inner, 'arbiter')));
  }

  /** The depositor and beneficiary of the agreement. */
  parties(): Promise<{ depositor: string; beneficiary: string }> {
    return this.read('parties', [], parseParties);
  }
}
