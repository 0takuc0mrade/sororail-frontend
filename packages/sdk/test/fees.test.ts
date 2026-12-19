import {
  Account,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StreamClient } from '../src/clients/stream.js';
import { ValidationError } from '../src/errors/index.js';
import { KeypairSigner } from '../src/signers/index.js';
import { PAYER, clientOptions, mockRpc } from './helpers/rpc.js';

/** A one-operation transaction, so its fee is exactly `fee` (fee = base fee x operations). */
function preparedTransaction(fee: string) {
  return new TransactionBuilder(new Account(PAYER, '1'), {
    fee,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: '2' }))
    .setTimeout(30)
    .build();
}

/** Drives `withdraw` through signAndSend and returns the fee the signer was asked to sign. */
async function signedFee(
  options: { feeMultiplier?: number; maxFee?: string },
  simulatedFee: string
) {
  mockRpc();
  vi.spyOn(rpc.Server.prototype, 'prepareTransaction').mockResolvedValue(
    preparedTransaction(simulatedFee)
  );
  vi.spyOn(rpc.Server.prototype, 'sendTransaction').mockResolvedValue({
    status: 'PENDING',
    hash: 'abc123',
  } as never);
  vi.spyOn(rpc.Server.prototype, 'pollTransaction').mockResolvedValue({
    status: 'SUCCESS',
    returnValue: nativeToScVal(0n, { type: 'i128' }),
  } as never);

  const signer = new KeypairSigner(Keypair.random().secret());
  const signTransaction = vi.spyOn(signer, 'signTransaction');
  const client = new StreamClient({ ...clientOptions, ...options });
  const call = await client.withdraw(null);

  return {
    signTransaction,
    run: () => call.signAndSend(signer),
    feeSigned: () =>
      TransactionBuilder.fromXDR(signTransaction.mock.calls[0]![0], Networks.TESTNET).fee,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('feeMultiplier and maxFee', () => {
  it('signs the simulated fee unchanged by default', async () => {
    const t = await signedFee({}, '100000');
    await t.run();
    expect(t.feeSigned()).toBe('100000');
  });

  it('scales the simulated fee by feeMultiplier', async () => {
    const t = await signedFee({ feeMultiplier: 1.5 }, '100000');
    await t.run();
    expect(t.feeSigned()).toBe('150000');
  });

  it('rounds a fractional fee up', async () => {
    const t = await signedFee({ feeMultiplier: 1.5 }, '100001');
    await t.run();
    expect(t.feeSigned()).toBe('150002');
  });

  it('rejects before signing when the scaled fee exceeds maxFee', async () => {
    const t = await signedFee({ feeMultiplier: 10, maxFee: '100000' }, '50000');
    await expect(t.run()).rejects.toThrow(ValidationError);
    expect(t.signTransaction).not.toHaveBeenCalled();
  });

  it('allows a fee exactly at maxFee', async () => {
    const t = await signedFee({ feeMultiplier: 1.5, maxFee: '150000' }, '100000');
    await t.run();
    expect(t.feeSigned()).toBe('150000');
  });

  it('enforces maxFee even when feeMultiplier is left at 1', async () => {
    const t = await signedFee({ maxFee: '50000' }, '100000');
    await expect(t.run()).rejects.toThrow(ValidationError);
    expect(t.signTransaction).not.toHaveBeenCalled();
  });
});

describe('option validation', () => {
  it.each([0, 0.5, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects feeMultiplier %s',
    (feeMultiplier) => {
      expect(() => new StreamClient({ ...clientOptions, feeMultiplier })).toThrow(ValidationError);
    }
  );

  it.each(['-1', '1.5', 'abc', ''])('rejects maxFee %j', (maxFee) => {
    expect(() => new StreamClient({ ...clientOptions, maxFee })).toThrow(ValidationError);
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])('rejects timeoutMs %s', (timeoutMs) => {
    expect(() => new StreamClient({ ...clientOptions, timeoutMs })).toThrow(ValidationError);
  });
});
