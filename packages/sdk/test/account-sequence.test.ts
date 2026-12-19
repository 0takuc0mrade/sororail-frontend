import { beforeEach, describe, expect, it, vi } from 'vitest';

// #584: BaseClient caches the sequence number, not an Account. Each build gets
// a fresh Account, so builds that are never submitted do not advance the
// sequence, and reads do not touch it at all.
const seen = vi.hoisted(() => ({
  builtFrom: [] as string[],
  getAccount: [] as string[],
}));

vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stellar/stellar-sdk')>();
  class FakeServer {
    async getAccount(publicKey: string) {
      seen.getAccount.push(publicKey);
      return new actual.Account(publicKey, '123');
    }
    async simulateTransaction() {
      return { error: 'Error(Contract, #1)' };
    }
  }
  class FakeContract {
    constructor(_contractId: string) {}
    call(method: string, ...args: unknown[]) {
      return { method, args };
    }
  }
  class FakeTransactionBuilder {
    constructor(
      private readonly source: { sequenceNumber(): string; incrementSequenceNumber(): void },
      _opts: unknown
    ) {
      // Record the sequence this build starts from, as the real builder would use it.
      seen.builtFrom.push(source.sequenceNumber());
    }
    addOperation(_op: unknown) {
      return this;
    }
    setTimeout(_seconds: number) {
      return this;
    }
    build() {
      // The real builder advances its source account here.
      this.source.incrementSequenceNumber();
      return { toXDR: () => 'AAAA' };
    }
  }
  return {
    ...actual,
    rpc: { ...actual.rpc, Server: FakeServer },
    Contract: FakeContract,
    TransactionBuilder: FakeTransactionBuilder,
  };
});

import { VestingClient } from '../src/clients/vesting.js';

const CONTRACT = 'CDKJ56S7K7QC4LG6SFF2OGDTG6N4QBCJOVRWHY7MKCWD5JPQ6MDAHRAM';
const ACCOUNT = 'GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H';

function client(): VestingClient {
  return new VestingClient({
    contractId: CONTRACT,
    rpcUrl: 'http://localhost:8000',
    networkPassphrase: 'Test SoroRail Network ; July 2026',
    publicKey: ACCOUNT,
    allowHttp: true,
  });
}

beforeEach(() => {
  seen.builtFrom.length = 0;
  seen.getAccount.length = 0;
});

describe('account sequence caching (#584)', () => {
  it('two builds without submission start from the same sequence number', async () => {
    const vesting = client();
    await vesting.revoke();
    await vesting.revoke();
    expect(seen.builtFrom).toEqual(['123', '123']);
  });

  it('the sequence is fetched once and cached between builds', async () => {
    const vesting = client();
    await vesting.revoke();
    await vesting.revoke();
    expect(seen.getAccount).toEqual([ACCOUNT]);
  });

  it('reads do not advance the sequence used by a later build', async () => {
    const vesting = client();
    await vesting.get().catch(() => undefined);
    await vesting.revoke();
    expect(seen.builtFrom).toEqual(['0', '123']);
  });
});
