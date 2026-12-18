import { Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EscrowClient } from '../src/clients/escrow.js';
import { ValidationError } from '../src/errors/index.js';
import { EscrowState } from '../src/types/index.js';
import {
  ARBITER,
  CONTRACT,
  PAYEE,
  PAYER,
  TOKEN,
  clientOptions,
  contractInvocation,
  mockRpc,
  simulation,
} from './helpers/rpc.js';

const AMOUNT = 9_007_199_254_740_993n;
const DEADLINE = 1_900_000_000n;
const DISPUTE_TIMEOUT = 1_900_086_400n;
const CREATED_AT = 1_800_000_000n;

function escrowValue(arbiter: xdr.ScVal | undefined, state: xdr.ScVal): xdr.ScVal {
  const fields: Record<string, xdr.ScVal> = {
    depositor: nativeToScVal(PAYER, { type: 'address' }),
    beneficiary: nativeToScVal(PAYEE, { type: 'address' }),
    token: nativeToScVal(TOKEN, { type: 'address' }),
    amount: nativeToScVal(AMOUNT, { type: 'i128' }),
    deadline: nativeToScVal(DEADLINE, { type: 'u64' }),
    state,
    dispute_timeout: nativeToScVal(DISPUTE_TIMEOUT, { type: 'u64' }),
    arbiter_fee_bps: nativeToScVal(250, { type: 'u32' }),
    created_at: nativeToScVal(CREATED_AT, { type: 'u64' }),
  };
  if (arbiter !== undefined) fields['arbiter'] = arbiter;
  return xdr.ScVal.scvMap(
    Object.entries(fields)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([key, val]) =>
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol(key),
            val,
          })
      )
  );
}

describe('EscrowClient.refund', () => {
  let rpc: ReturnType<typeof mockRpc>;

  beforeEach(() => {
    rpc = mockRpc();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("encodes the caller's publicKey as an address argument", async () => {
    rpc.simulateTransaction.mockResolvedValue(simulation(xdr.ScVal.scvVoid()));

    await new EscrowClient(clientOptions).refund();

    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(1);
    const transaction = rpc.simulateTransaction.mock.calls[0]![0];
    const invocation = contractInvocation(transaction);
    expect(Address.fromScAddress(invocation.contractAddress).toString()).toBe(CONTRACT);
    expect(invocation.functionName.toString()).toBe('refund');
    expect(invocation.args).toHaveLength(1);
    expect(Address.fromScVal(invocation.args[0]!).toString()).toBe(PAYER);
  });

  it('rejects when publicKey is not set', async () => {
    const client = new EscrowClient({ ...clientOptions, publicKey: undefined });
    await expect(client.refund()).rejects.toThrow(ValidationError);
  });
});

describe('EscrowClient.get', () => {
  let rpc: ReturnType<typeof mockRpc>;

  beforeEach(() => {
    rpc = mockRpc();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['present', nativeToScVal(ARBITER, { type: 'address' }), ARBITER],
    ['void', xdr.ScVal.scvVoid(), null],
    ['missing', undefined, null],
  ] as const)('maps the full agreement with a %s arbiter', async (_label, value, arbiter) => {
    rpc.simulateTransaction.mockResolvedValue(
      simulation(escrowValue(value, nativeToScVal(EscrowState.Funded, { type: 'u32' })))
    );

    await expect(new EscrowClient(clientOptions).get()).resolves.toEqual({
      depositor: PAYER,
      beneficiary: PAYEE,
      arbiter,
      token: TOKEN,
      amount: AMOUNT,
      deadline: DEADLINE,
      state: 'Funded',
      disputeTimeout: DISPUTE_TIMEOUT,
      reference: null,
      arbiterFeeBps: 250,
      disputedAt: null,
      createdAt: CREATED_AT,
      fundedAt: null,
    });

    expect(rpc.getAccount).toHaveBeenCalledWith(PAYER);
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(1);
    const transaction = rpc.simulateTransaction.mock.calls[0]![0];
    const invocation = contractInvocation(transaction);
    expect(Address.fromScAddress(invocation.contractAddress).toString()).toBe(CONTRACT);
    expect(invocation.functionName.toString()).toBe('get');
    expect(invocation.args).toEqual([]);
  });

  it('accepts a lifecycle state returned by name', async () => {
    rpc.simulateTransaction.mockResolvedValue(
      simulation(escrowValue(xdr.ScVal.scvVoid(), xdr.ScVal.scvSymbol('Released')))
    );
    expect((await new EscrowClient(clientOptions).get()).state).toBe('Released');
  });

  it('rejects a present arbiter that is not an address or string', async () => {
    rpc.simulateTransaction.mockResolvedValue(
      simulation(escrowValue(nativeToScVal(7, { type: 'u32' }), nativeToScVal(0, { type: 'u32' })))
    );
    const result = new EscrowClient(clientOptions).get();
    await expect(result).rejects.toThrow(ValidationError);
    await expect(result).rejects.toThrow(/arbiter/);
  });
});

describe('EscrowClient views', () => {
  let rpc: ReturnType<typeof mockRpc>;

  beforeEach(() => {
    rpc = mockRpc();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('decodes timeToDeadline as a bigint beyond Number.MAX_SAFE_INTEGER', async () => {
    rpc.simulateTransaction.mockResolvedValue(
      simulation(nativeToScVal(9_007_199_254_740_993n, { type: 'u64' }))
    );
    const result = await new EscrowClient(clientOptions).timeToDeadline();
    expect(typeof result).toBe('bigint');
    expect(result).toBe(9_007_199_254_740_993n);

    const invocation = contractInvocation(rpc.simulateTransaction.mock.calls[0]![0]);
    expect(Address.fromScAddress(invocation.contractAddress).toString()).toBe(CONTRACT);
    expect(invocation.functionName.toString()).toBe('time_to_deadline');
    expect(invocation.args).toEqual([]);
  });

  it.each([
    ['true', true],
    ['false', false],
  ] as const)('decodes isFundable when %s', async (_label, fundable) => {
    rpc.simulateTransaction.mockResolvedValue(simulation(xdr.ScVal.scvBool(fundable)));
    await expect(new EscrowClient(clientOptions).isFundable()).resolves.toBe(fundable);

    const invocation = contractInvocation(rpc.simulateTransaction.mock.calls[0]![0]);
    expect(invocation.functionName.toString()).toBe('is_fundable');
    expect(invocation.args).toEqual([]);
  });

  it('rejects a non-boolean isFundable value', async () => {
    rpc.simulateTransaction.mockResolvedValue(simulation(nativeToScVal(1, { type: 'u32' })));
    const result = new EscrowClient(clientOptions).isFundable();
    await expect(result).rejects.toThrow(ValidationError);
    await expect(result).rejects.toThrow(/is_fundable/);
  });

  it.each([
    ['present', nativeToScVal(ARBITER, { type: 'address' }), ARBITER],
    ['void', xdr.ScVal.scvVoid(), null],
  ] as const)('decodes arbiter when %s', async (_label, value, expected) => {
    rpc.simulateTransaction.mockResolvedValue(simulation(value));
    await expect(new EscrowClient(clientOptions).arbiter()).resolves.toBe(expected);

    const invocation = contractInvocation(rpc.simulateTransaction.mock.calls[0]![0]);
    expect(invocation.functionName.toString()).toBe('arbiter');
    expect(invocation.args).toEqual([]);
  });

  it('rejects an arbiter that is not an address', async () => {
    rpc.simulateTransaction.mockResolvedValue(simulation(nativeToScVal(7, { type: 'u32' })));
    const result = new EscrowClient(clientOptions).arbiter();
    await expect(result).rejects.toThrow(ValidationError);
    await expect(result).rejects.toThrow(/arbiter/);
  });

  it('decodes parties as the depositor and beneficiary pair', async () => {
    rpc.simulateTransaction.mockResolvedValue(
      simulation(
        xdr.ScVal.scvVec([
          nativeToScVal(PAYER, { type: 'address' }),
          nativeToScVal(PAYEE, { type: 'address' }),
        ])
      )
    );
    await expect(new EscrowClient(clientOptions).parties()).resolves.toEqual({
      depositor: PAYER,
      beneficiary: PAYEE,
    });

    const invocation = contractInvocation(rpc.simulateTransaction.mock.calls[0]![0]);
    expect(invocation.functionName.toString()).toBe('parties');
    expect(invocation.args).toEqual([]);
  });

  it('rejects parties that are not a two-element pair', async () => {
    rpc.simulateTransaction.mockResolvedValue(
      simulation(xdr.ScVal.scvVec([nativeToScVal(PAYER, { type: 'address' })]))
    );
    const result = new EscrowClient(clientOptions).parties();
    await expect(result).rejects.toThrow(ValidationError);
    await expect(result).rejects.toThrow(/parties/);
  });
});

describe('EscrowClient.cancel', () => {
  beforeEach(() => {
    mockRpc();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("encodes the caller's publicKey as an address argument", async () => {
    const call = await new EscrowClient(clientOptions).cancel();

    const invocation = contractInvocation(call);
    expect(Address.fromScAddress(invocation.contractAddress).toString()).toBe(CONTRACT);
    expect(invocation.functionName.toString()).toBe('cancel');
    expect(invocation.args).toHaveLength(1);
    expect(Address.fromScVal(invocation.args[0]!).toString()).toBe(PAYER);
  });

  it('rejects when publicKey is not set', async () => {
    const client = new EscrowClient({ ...clientOptions, publicKey: undefined });
    await expect(client.cancel()).rejects.toThrow(ValidationError);
  });
});

describe('EscrowClient.resolveTimeout', () => {
  beforeEach(() => {
    mockRpc();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults the caller to the client's publicKey", async () => {
    const call = await new EscrowClient(clientOptions).resolveTimeout();

    const invocation = contractInvocation(call);
    expect(invocation.functionName.toString()).toBe('resolve_timeout');
    expect(invocation.args).toHaveLength(1);
    expect(Address.fromScVal(invocation.args[0]!).toString()).toBe(PAYER);
  });

  it('encodes an explicit caller', async () => {
    const call = await new EscrowClient(clientOptions).resolveTimeout(ARBITER);

    const invocation = contractInvocation(call);
    expect(Address.fromScVal(invocation.args[0]!).toString()).toBe(ARBITER);
  });

  it('rejects when no caller is given and publicKey is not set', () => {
    const client = new EscrowClient({ ...clientOptions, publicKey: undefined });
    expect(() => client.resolveTimeout()).toThrow(ValidationError);
    expect(() => client.resolveTimeout()).toThrow(/caller/);
  });
});

describe('EscrowClient.extendDeadline', () => {
  beforeEach(() => {
    mockRpc();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('encodes the new deadline as a u64 argument', async () => {
    const newDeadline = 2_000_000_000n;

    const call = await new EscrowClient(clientOptions).extendDeadline(newDeadline);

    const invocation = contractInvocation(call);
    expect(invocation.functionName.toString()).toBe('extend_deadline');
    expect(invocation.args).toHaveLength(1);
    expect(scValToNative(invocation.args[0]!)).toBe(newDeadline);
  });
});
