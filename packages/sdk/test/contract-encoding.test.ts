import { describe, expect, it } from 'vitest';
import { StreamClient } from '../src/clients/stream.js';
import { EscrowClient } from '../src/clients/escrow.js';
import { VestingClient } from '../src/clients/vesting.js';
import { RecurringClient } from '../src/clients/recurring.js';
import { BatchPayoutClient } from '../src/clients/batchPayout.js';
import { KeypairSigner } from '../src/signers/index.js';
import { clientOptions } from './helpers/rpc.js';

describe('Contract encoding - method signature validation', () => {
  it('StreamClient.create has correct arity', async () => {
    const signer = new KeypairSigner.random();
    const client = new StreamClient({
      ...clientOptions,
      publicKey: signer.publicKey,
    });

    const call = await client.create({
      sender: signer.publicKey,
      recipient: signer.publicKey,
      token: 'CABD7T2MPEKP42GHZG54KJXDDZSD5FL2V7YXSVEXQDV2G5MY6Q7M2ZC2',
      ratePerSecond: 100n,
      start: 1000n,
      stop: 2000n,
      cancellable: true,
    });
    expect(call).toBeDefined();
  });

  it('StreamClient.topUp requires amount argument', async () => {
    const signer = new KeypairSigner.random();
    const client = new StreamClient({
      ...clientOptions,
      publicKey: signer.publicKey,
    });

    const call = await client.topUp(1000n);
    expect(call).toBeDefined();
  });

  it('EscrowClient.init has correct arity', async () => {
    const signer = new KeypairSigner.random();
    const client = new EscrowClient({
      ...clientOptions,
      publicKey: signer.publicKey,
    });

    const call = await client.init({
      depositor: signer.publicKey,
      beneficiary: signer.publicKey,
      arbiter: null,
      token: 'CABD7T2MPEKP42GHZG54KJXDDZSD5FL2V7YXSVEXQDV2G5MY6Q7M2ZC2',
      amount: 1000n,
      deadline: 2000n,
    });
    expect(call).toBeDefined();
  });

  it('VestingClient.authorize has correct arity', async () => {
    const signer = new KeypairSigner.random();
    const client = new VestingClient({
      ...clientOptions,
      publicKey: signer.publicKey,
    });

    const call = await client.authorize({
      beneficiary: signer.publicKey,
      token: 'CABD7T2MPEKP42GHZG54KJXDDZSD5FL2V7YXSVEXQDV2G5MY6Q7M2ZC2',
      totalAmount: 1000n,
      start: 1000n,
      cliff: 1500n,
      end: 2000n,
    });
    expect(call).toBeDefined();
  });

  it('RecurringClient.authorize has correct arity', async () => {
    const signer = new KeypairSigner.random();
    const client = new RecurringClient({
      ...clientOptions,
      publicKey: signer.publicKey,
    });

    const call = await client.authorize({
      payee: signer.publicKey,
      token: 'CABD7T2MPEKP42GHZG54KJXDDZSD5FL2V7YXSVEXQDV2G5MY6Q7M2ZC2',
      amount: 1000n,
      period: 100n,
    });
    expect(call).toBeDefined();
  });

  it('BatchPayoutClient.execute has correct arity', async () => {
    const signer = new KeypairSigner.random();
    const client = new BatchPayoutClient({
      ...clientOptions,
      publicKey: signer.publicKey,
    });

    const call = await client.execute({
      token: 'CABD7T2MPEKP42GHZG54KJXDDZSD5FL2V7YXSVEXQDV2G5MY6Q7M2ZC2',
      payments: [
        { to: signer.publicKey, amount: 100n },
        { to: signer.publicKey, amount: 200n },
      ],
    });
    expect(call).toBeDefined();
  });

  it('throws when required arguments are missing', async () => {
    const signer = new KeypairSigner.random();
    const client = new StreamClient({
      ...clientOptions,
      publicKey: signer.publicKey,
    });

    // This should throw or fail during creation
    await expect(async () => {
      await client.create({
        sender: signer.publicKey,
        recipient: signer.publicKey,
        token: 'CABD7T2MPEKP42GHZG54KJXDDZSD5FL2V7YXSVEXQDV2G5MY6Q7M2ZC2',
        // Missing required fields: ratePerSecond, start, stop, cancellable
      } as unknown as Parameters<typeof client.create>[0]);
    }).rejects.toThrow();
  });
});
