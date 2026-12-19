import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from '@stellar/stellar-sdk';

import {
  NetworkError,
  TimeoutError,
  ValidationError,
  decodeError,
  extractErrorCode,
} from '../errors/index.js';
import type { AuthEntrySigner, Signer } from '../signers/index.js';
import { isValidAccountId, isValidContractId } from '../utils/validation.js';

/** The all-zero account. Valid as a simulation source; never a signer (#446). */
const READ_ONLY_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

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

function isLoopbackRpcUrl(rpcUrl: string): boolean {
  try {
    const url = new URL(rpcUrl);
    return (
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1' ||
        url.hostname === '[::1]' ||
        url.hostname === '::1')
    );
  } catch {
    return false;
  }
}

/**
 * A built, unsent contract call.
 *
 * The stages are deliberately separate — build, simulate, sign, send, confirm
 * — so a caller can inspect exactly what a transaction will do before asking
 * anyone to sign it. That is what makes a confirmation screen honest, so
 * nothing here collapses the steps behind a single "just do it" call.
 */
/**
 * Combines the caller's signal with a per-call timeout. Returns `signal`
 * unchanged when no timeout is configured.
 */
function withTimeout(timeoutMs: number | undefined, signal?: AbortSignal): AbortSignal | undefined {
  if (timeoutMs === undefined) {
    return signal;
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  if (signal === undefined) {
    return timeout;
  }
  const combined = new AbortController();
  const forward = (from: AbortSignal) => () => combined.abort(from.reason);
  for (const from of [signal, timeout]) {
    if (from.aborted) {
      combined.abort(from.reason);
      break;
    }
    from.addEventListener('abort', forward(from), { once: true });
  }
  return combined.signal;
}

/** True when `signal` fired because its timeout elapsed, not because a caller aborted. */
function timedOut(signal: AbortSignal | undefined): boolean {
  const reason: unknown = signal?.reason;
  return signal?.aborted === true && reason instanceof Error && reason.name === 'TimeoutError';
}

/** The error for an aborted signal: a timeout becomes {@link TimeoutError}. */
function abortError(signal: AbortSignal | undefined, message: string, cause?: unknown): Error {
  return timedOut(signal)
    ? new TimeoutError('RPC call aborted: request timeout exceeded.', { cause })
    : new NetworkError(message, { cause });
}

/** Rejects with the signal's reason as soon as it aborts, even if `promise` never settles. */
function abortable<R>(promise: Promise<R>, signal: AbortSignal | undefined): Promise<R> {
  if (signal === undefined) {
    return promise;
  }
  return new Promise<R>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

export class PreparedCall<T> {
  readonly #server: rpc.Server;
  readonly #built: Transaction;
  readonly #parse: (value: unknown) => T;
  readonly #networkPassphrase: string;
  readonly #retryConfig: { attempts: number; baseDelayMs: number };
  readonly #signal?: AbortSignal;
  readonly #timeoutMs: number | undefined;
  readonly #feeMultiplier: number;
  readonly #maxFee: bigint | undefined;
  readonly #pollAttempts: number;
  readonly #pollIntervalMs: number;
  /**
   * Set once {@link addAuthorization} has signed at least one entry.
   * `signAndSend` must reuse this exact assembly rather than re-preparing —
   * a fresh simulation would hand back that entry unsigned again and
   * silently discard the signature.
   */
  #authorized: Transaction | null = null;

  constructor(args: {
    server: rpc.Server;
    built: Transaction;
    parse: (value: unknown) => T;
    networkPassphrase: string;
    retryConfig: { attempts: number; baseDelayMs: number };
    signal?: AbortSignal;
    timeoutMs?: number;
    feeMultiplier?: number;
    maxFee?: string;
    pollAttempts?: number;
    pollIntervalMs?: number;
  }) {
    this.#server = args.server;
    this.#built = args.built;
    this.#parse = args.parse;
    this.#networkPassphrase = args.networkPassphrase;
    this.#retryConfig = args.retryConfig;
    if (args.signal !== undefined) {
      this.#signal = args.signal;
    }
    this.#timeoutMs = args.timeoutMs;
    this.#feeMultiplier = args.feeMultiplier ?? 1;
    this.#maxFee = args.maxFee === undefined ? undefined : BigInt(args.maxFee);
    this.#pollAttempts = args.pollAttempts ?? 30;
    this.#pollIntervalMs = args.pollIntervalMs ?? 1000;
  }

  /** The unsigned transaction, as base64 XDR. */
  toXDR(): string {
    return this.#built.toXDR();
  }

  async #retryOnTransient<R>(
    operation: () => Promise<R>,
    isRetryable: (error: unknown) => boolean,
    signal?: AbortSignal
  ): Promise<R> {
    const effectiveSignal = signal ?? this.#signal;
    let lastError: unknown;
    for (let attempt = 0; attempt < this.#retryConfig.attempts; attempt++) {
      if (effectiveSignal?.aborted) {
        throw abortError(effectiveSignal, 'Operation aborted by signal.');
      }

      try {
        return await operation();
      } catch (error) {
        lastError = error;
        if (
          effectiveSignal?.aborted ||
          !isRetryable(error) ||
          attempt === this.#retryConfig.attempts - 1
        ) {
          throw error;
        }

        const delay = this.#retryConfig.baseDelayMs * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    throw lastError;
  }

  #isTransientError(error: unknown): boolean {
    if (error instanceof NetworkError) {
      const cause = error.cause;
      if (cause instanceof Error) {
        const message = cause.message.toLowerCase();
        if (
          message.includes('429') ||
          message.includes('503') ||
          message.includes('econnreset') ||
          message.includes('network')
        ) {
          return true;
        }
      }
    }
    if (error instanceof Error) {
      const message = error.message.toLowerCase();
      return message.includes('429') || message.includes('503') || message.includes('econnreset');
    }
    return false;
  }

  async #simulateRaw(signal?: AbortSignal): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const effectiveSignal = withTimeout(this.#timeoutMs, signal ?? this.#signal);
    return this.#retryOnTransient(
      async () => {
        let response: rpc.Api.SimulateTransactionResponse;
        try {
          response = await abortable(
            this.#server.simulateTransaction(this.#built),
            effectiveSignal
          );
        } catch (cause) {
          if (effectiveSignal?.aborted) {
            throw abortError(effectiveSignal, 'Simulation was cancelled.', cause);
          }
          throw new NetworkError('Could not reach the network to simulate this call.', {
            cause,
          });
        }

        if (rpc.Api.isSimulationError(response)) {
          // Decode from the error string, but keep the whole response (events,
          // ledger) as the cause for diagnosis.
          throw decodeError(response.error, { cause: response });
        }
        if (!rpc.Api.isSimulationSuccess(response)) {
          throw new NetworkError(
            'The simulation did not complete. The network may be restoring archived state.',
            { cause: response }
          );
        }

        return response;
      },
      (error) => this.#isTransientError(error),
      effectiveSignal
    );
  }

  /**
   * Runs the call without submitting it, returning what it would produce.
   *
   * This is how read-only methods are called, and how a write should be
   * previewed: a simulation that fails tells you the write would fail, before
   * a signature is requested and before any fee is spent.
   */
  async simulate(options?: { signal?: AbortSignal }): Promise<T> {
    const response = await this.#simulateRaw(options?.signal);
    const retval = response.result?.retval;
    return this.#parse(retval === undefined ? undefined : scValToNative(retval));
  }

  /**
   * Simulates and returns the full resource footprint alongside the decoded
   * return value. Useful for showing "estimated network fee" in a
   * confirmation dialog before asking the user to sign.
   */
  async simulateWithResources(options?: { signal?: AbortSignal }): Promise<{
    result: T;
    resources: SimulatedResources;
  }> {
    const response = await this.#simulateRaw(options?.signal);
    const retval = response.result?.retval;
    const result = this.#parse(retval === undefined ? undefined : scValToNative(retval));

    const resources: SimulatedResources = {
      resourceFee: BigInt(response.transactionData.build().resourceFee.toString()),
      minResourceFee: BigInt(response.minResourceFee ?? '0'),
      footprint: response.transactionData.getFootprint(),
    };

    return { result, resources };
  }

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
  async addAuthorization(
    signer: AuthEntrySigner,
    options?: { validUntilLedgerSeq?: number }
  ): Promise<void> {
    const base = this.#authorized ?? this.#built;
    let simulated: rpc.Api.SimulateTransactionResponse;
    try {
      simulated = await this.#server.simulateTransaction(base);
    } catch (cause) {
      throw new NetworkError('Could not reach the network to simulate this call.', {
        cause,
      });
    }
    if (rpc.Api.isSimulationError(simulated)) {
      throw decodeError(simulated.error, { cause: simulated });
    }
    if (!rpc.Api.isSimulationSuccess(simulated)) {
      throw new NetworkError(
        'The simulation did not complete. The network may be restoring archived state.',
        { cause: simulated }
      );
    }

    let assembled: Transaction;
    try {
      assembled = rpc.assembleTransaction(base, simulated).build();
    } catch (cause) {
      throw decodeError(cause);
    }

    const operation = assembled.operations[0];
    if (!operation || operation.type !== 'invokeHostFunction') {
      throw new ValidationError(
        'This call has no contract invocation to attach an authorization entry to.'
      );
    }
    const entries = operation.auth ?? [];
    const index = entries.findIndex((entry) => {
      const credentials = entry.credentials;
      let address: xdr.ScAddress;
      if (credentials.type === 'sorobanCredentialsAddress') {
        address = credentials.address.address;
      } else if (credentials.type === 'sorobanCredentialsAddressV2') {
        address = credentials.addressV2.address;
      } else {
        return false;
      }
      return Address.fromScAddress(address).toString() === signer.publicKey;
    });
    if (index === -1) {
      throw new ValidationError(
        `No authorization entry for ${signer.publicKey} was found on this call. Either it does not require that address's authorization, or it has already been signed.`
      );
    }

    let validUntilLedgerSeq = options?.validUntilLedgerSeq;
    if (validUntilLedgerSeq === undefined) {
      const latest = await this.#server.getLatestLedger();
      validUntilLedgerSeq = latest.sequence + 120;
    }

    const signedEntry = await authorizeEntry(
      entries[index]!,
      async (preimage: xdr.HashIdPreimage) => {
        const signatureB64 = await signer.signAuthEntry(preimage.toXDR('base64'), {
          networkPassphrase: this.#networkPassphrase,
        });
        return Buffer.from(signatureB64, 'base64');
      },
      validUntilLedgerSeq,
      this.#networkPassphrase
    );
    const signedEntries = entries.slice();
    signedEntries[index] = signedEntry;

    const envelope = assembled.toEnvelope();
    if (envelope.type !== 'envelopeTypeTx') {
      throw new ValidationError(
        'Only a standard (non-fee-bump) transaction can carry a Soroban authorization entry.'
      );
    }
    const tx = envelope.v1.tx;
    const op = tx.operations[0]!;
    if (op.body.type !== 'invokeHostFunction') {
      throw new ValidationError(
        'This call has no contract invocation to attach an authorization entry to.'
      );
    }
    const newOperations = tx.operations.slice();
    newOperations[0] = new xdr.Operation({
      sourceAccount: op.sourceAccount,
      body: xdr.OperationBody.invokeHostFunction(
        new xdr.InvokeHostFunctionOp({
          hostFunction: op.body.invokeHostFunctionOp.hostFunction,
          auth: signedEntries,
        })
      ),
    });
    const newTx = new xdr.Transaction({
      sourceAccount: tx.sourceAccount,
      fee: tx.fee,
      seqNum: tx.seqNum,
      cond: tx.cond,
      memo: tx.memo,
      operations: newOperations,
      ext: tx.ext,
    });
    const newEnvelope = xdr.TransactionEnvelope.envelopeTypeTx(
      new xdr.TransactionV1Envelope({
        tx: newTx,
        signatures: envelope.v1.signatures,
      })
    );
    this.#authorized = TransactionBuilder.fromXDR(
      newEnvelope.toXDR('base64'),
      this.#networkPassphrase
    ) as Transaction;
  }

  /**
   * Simulates, asks the signer to sign, submits, and waits for the result.
   *
   * The simulation runs first so that a doomed transaction is rejected before
   * the user is prompted.
   */
  async signAndSend(signer: Signer, options?: { signal?: AbortSignal }): Promise<SentCall<T>> {
    if (options?.signal?.aborted) {
      throw new NetworkError(
        'Transaction was cancelled before it was prepared. Nothing was signed or submitted.'
      );
    }

    let assembled: Transaction;
    if (this.#authorized) {
      // A prior addAuthorization() already simulated, assembled, and signed
      // an entry onto this exact transaction. Re-preparing now would
      // re-simulate from scratch and hand back that entry unsigned again.
      assembled = this.#authorized;
    } else {
      try {
        assembled = await this.#server.prepareTransaction(this.#built);
      } catch (cause) {
        if (extractErrorCode(cause) !== undefined) {
          throw decodeError(cause);
        }
        throw new NetworkError(
          'Could not prepare this transaction: the network did not return a simulation, so nothing was signed or submitted.',
          { cause }
        );
      }
    }

    if (options?.signal?.aborted) {
      throw new NetworkError(
        'Transaction was cancelled before signing. Nothing was signed or submitted.'
      );
    }

    assembled = this.#applyFeePolicy(assembled);

    const signedXdr = await signer.signTransaction(assembled.toXDR(), {
      networkPassphrase: this.#networkPassphrase,
    });
    const signed = TransactionBuilder.fromXDR(signedXdr, this.#networkPassphrase) as Transaction;

    if (options?.signal?.aborted) {
      throw new NetworkError(
        'Transaction was cancelled before submission. The signed transaction was not sent.'
      );
    }

    let sent: rpc.Api.SendTransactionResponse;
    try {
      sent = await this.#server.sendTransaction(signed);
    } catch (cause) {
      if (options?.signal?.aborted) {
        throw new NetworkError('Transaction submission was cancelled.', { cause });
      }
      throw new NetworkError('Could not submit the transaction.', { cause });
    }
    if (sent.status === 'ERROR') {
      throw decodeError(sent.errorResult ?? 'The network rejected the transaction.', {
        cause: sent,
      });
    }

    const confirmed = await this.#confirm(sent.hash, options?.signal);
    return { hash: sent.hash, result: confirmed };
  }

  /**
   * Applies `feeMultiplier` and enforces `maxFee`, after simulation and before
   * anything is signed. The cap is checked even when the multiplier is 1.
   */
  #applyFeePolicy(assembled: Transaction): Transaction {
    if (this.#feeMultiplier === 1 && this.#maxFee === undefined) {
      return assembled;
    }
    const current = BigInt(assembled.fee);
    const adjusted =
      this.#feeMultiplier === 1
        ? current
        : BigInt(Math.ceil(Number(current) * this.#feeMultiplier));

    if (this.#maxFee !== undefined && adjusted > this.#maxFee) {
      throw new ValidationError(
        `Computed fee ${adjusted} stroops exceeds maxFee ${this.#maxFee}. Network conditions require more than the configured maximum.`
      );
    }
    if (adjusted === current) {
      return assembled;
    }
    return TransactionBuilder.cloneFrom(assembled, { fee: adjusted.toString() }).build();
  }

  /** Polls until the transaction is in a ledger, then decodes its result. */
  async #confirm(hash: string, signal?: AbortSignal): Promise<T> {
    let response: rpc.Api.GetTransactionResponse;
    try {
      response = await this.#server.pollTransaction(hash, {
        attempts: this.#pollAttempts,
        sleepStrategy: () => this.#pollIntervalMs,
      });
    } catch (cause) {
      if (signal?.aborted) {
        throw new NetworkError(
          `The transaction was submitted (${hash}) but confirmation was cancelled. It may still have succeeded — check the hash before retrying.`,
          { cause }
        );
      }
      throw new NetworkError(
        `The transaction was submitted (${hash}) but its result could not be read back. It may still have succeeded — check the hash before retrying.`,
        { cause }
      );
    }

    if (response.status === 'SUCCESS') {
      const retval = response.returnValue;
      return this.#parse(retval === undefined ? undefined : scValToNative(retval));
    }
    if (response.status === 'NOT_FOUND') {
      throw new NetworkError(
        `The transaction (${hash}) was not visible on the network in time. It may still land — check the hash before retrying.`,
        { cause: response }
      );
    }
    throw decodeError(
      (response as { resultXdr?: unknown }).resultXdr ?? `Transaction ${hash} failed.`,
      { cause: response }
    );
  }
}

/** Shared plumbing for the per-contract clients. */
export abstract class BaseClient {
  protected readonly server: rpc.Server;
  protected readonly contract: Contract;
  protected readonly options: ClientOptions;
  /**
   * Sequence numbers are cached, not Account objects: TransactionBuilder.build()
   * advances the source account, so a shared Account would drift with every build.
   */
  #sequenceCache: Map<string, { sequence: string; fetchedAt: number }> = new Map();
  /** Sequence numbers are cached for 5 seconds to amortise batch prepare calls. */
  static readonly ACCOUNT_CACHE_TTL_MS = 5_000;

  constructor(options: ClientOptions) {
    if (!isValidContractId(options.contractId)) {
      throw new ValidationError(
        `Invalid contract ID: "${options.contractId}". Expected a valid C... StrKey address.`
      );
    }
    if (options.publicKey && !isValidAccountId(options.publicKey)) {
      throw new ValidationError(
        `Invalid public key: "${options.publicKey}". Expected a valid G... StrKey address.`
      );
    }
    if (
      options.timeoutMs !== undefined &&
      (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)
    ) {
      throw new ValidationError('timeoutMs must be a positive number of milliseconds.');
    }
    if (
      options.feeMultiplier !== undefined &&
      (!Number.isFinite(options.feeMultiplier) || options.feeMultiplier < 1)
    ) {
      throw new ValidationError('feeMultiplier must be a finite number of at least 1.');
    }
    if (options.maxFee !== undefined && !/^\d+$/.test(options.maxFee)) {
      throw new ValidationError('maxFee must be a non-negative integer number of stroops.');
    }
    this.options = options;
    let rpcUrl: URL;
    try {
      rpcUrl = new URL(options.rpcUrl);
    } catch (cause) {
      throw new ValidationError('The RPC URL is invalid.', { cause });
    }
    if (rpcUrl.protocol === 'http:' && options.allowHttp && !isLoopbackRpcUrl(options.rpcUrl)) {
      throw new ValidationError(
        'allowHttp is only permitted for loopback RPC hosts (localhost, 127.0.0.1, or ::1).'
      );
    }
    this.server = new rpc.Server(options.rpcUrl, {
      allowHttp: options.allowHttp ?? false,
    });
    this.contract = new Contract(options.contractId);
  }

  /** The deployed contract address this client talks to. */
  get contractId(): string {
    return this.options.contractId;
  }

  /**
   * Returns the client's `publicKey`, or throws a {@link ValidationError} when
   * it is missing. Methods that put the caller's address into a call use this
   * instead of a non-null assertion, so the failure names the cause.
   */
  protected requirePublicKey(): string {
    const { publicKey } = this.options;
    if (!publicKey) {
      throw new ValidationError(
        "This call needs a publicKey, and this client has none. Pass the signer's address when constructing the client."
      );
    }
    return publicKey;
  }

  /**
   * Clears the account sequence number cache. Call after a failed transaction
   * submission to avoid reusing a stale sequence number.
   */
  clearAccountCache(): void {
    this.#sequenceCache.clear();
  }

  async #getSequence(publicKey: string, signal?: AbortSignal): Promise<string> {
    const cached = this.#sequenceCache.get(publicKey);
    if (cached && Date.now() - cached.fetchedAt < BaseClient.ACCOUNT_CACHE_TTL_MS) {
      return cached.sequence;
    }

    let account: Account;
    try {
      account = await abortable(this.server.getAccount(publicKey), signal);
    } catch (cause) {
      if (signal?.aborted) {
        throw abortError(signal, `Loading account ${publicKey} was cancelled.`, cause);
      }
      throw new NetworkError(
        `Could not load account ${publicKey}. On testnet an account must be funded by friendbot before it can be used.`,
        { cause }
      );
    }

    const sequence = account.sequenceNumber();
    this.#sequenceCache.set(publicKey, { sequence, fetchedAt: Date.now() });
    return sequence;
  }

  /** Builds a call without simulating or sending it. */
  protected async prepare<T>(
    method: string,
    args: xdr.ScVal[],
    parse: (value: unknown) => T,
    signal?: AbortSignal
  ): Promise<PreparedCall<T>> {
    const { publicKey } = this.options;
    if (!publicKey) {
      throw new ValidationError(
        "This client has no publicKey, so it cannot build a transaction. Pass one when constructing the client — the signer's address is the usual choice."
      );
    }

    const sequence = await this.#getSequence(
      publicKey,
      withTimeout(this.options.timeoutMs, signal)
    );
    // A fresh Account per build: build() advances the source's sequence, and that must not leak into the next build.
    return this.#assemble(method, args, parse, new Account(publicKey, sequence), signal);
  }

  #assemble<T>(
    method: string,
    args: xdr.ScVal[],
    parse: (value: unknown) => T,
    source: Account,
    signal?: AbortSignal
  ): PreparedCall<T> {
    const { networkPassphrase } = this.options;
    const built = new TransactionBuilder(source, {
      fee: this.options.fee ?? BASE_FEE,
      networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(this.options.timeoutSeconds ?? 30)
      .build();

    const retryConfig = {
      attempts: this.options.retry?.attempts ?? 3,
      baseDelayMs: this.options.retry?.baseDelayMs ?? 100,
    };

    return new PreparedCall({
      server: this.server,
      built,
      parse,
      networkPassphrase,
      retryConfig,
      ...(signal !== undefined ? { signal } : {}),
      ...(this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : {}),
      ...(this.options.feeMultiplier !== undefined
        ? { feeMultiplier: this.options.feeMultiplier }
        : {}),
      ...(this.options.maxFee !== undefined ? { maxFee: this.options.maxFee } : {}),
      ...(this.options.pollAttempts !== undefined
        ? { pollAttempts: this.options.pollAttempts }
        : {}),
      ...(this.options.pollIntervalMs !== undefined
        ? { pollIntervalMs: this.options.pollIntervalMs }
        : {}),
    });
  }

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
  async *events(options?: {
    fromLedger?: number;
    limit?: number;
  }): AsyncGenerator<{ topics: xdr.ScVal[]; data: xdr.ScVal; ledger: number }> {
    const limit = options?.limit ?? 100;
    const startLedger = options?.fromLedger ?? 0;
    const { contractId } = this.options;
    let cursor: string | undefined;

    for (;;) {
      let response: rpc.Api.GetEventsResponse;
      try {
        response = await this.server.getEvents({
          ...(cursor !== undefined ? { cursor } : { startLedger }),
          filters: [{ type: 'contract', contractIds: [contractId] }],
          limit,
        });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        if (message.includes('ledger') && message.includes('not found')) {
          return;
        }
        throw new NetworkError('Could not fetch events.', { cause });
      }

      if (response.events.length === 0) {
        return;
      }

      for (const event of response.events) {
        const eventContractId =
          typeof event.contractId === 'string' ? event.contractId : event.contractId?.contractId();
        if (event.type === 'contract' && eventContractId === contractId) {
          yield { topics: event.topic, data: event.value, ledger: Number(event.ledger) };
        }
      }

      const last = response.events[response.events.length - 1] as
        { pagingToken?: string; id?: string } | undefined;
      const next = response.cursor || last?.pagingToken || last?.id;
      // A short page, or a cursor that did not advance, means there is nothing more
      // to read; the latter also stops a misbehaving RPC from looping us forever.
      if (!next || next === cursor || response.events.length < limit) {
        return;
      }
      cursor = next;
    }
  }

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
  protected async read<T>(
    method: string,
    args: xdr.ScVal[],
    parse: (value: unknown) => T,
    signal?: AbortSignal
  ): Promise<T> {
    return this.#assemble(method, args, parse, new Account(READ_ONLY_SOURCE, '0'), signal).simulate(
      signal ? { signal } : undefined
    );
  }
}
