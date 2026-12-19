import { rpc } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StreamClient } from '../src/clients/stream.js';
import { NetworkError } from '../src/errors/index.js';
import { CONTRACT, clientOptions } from './helpers/rpc.js';

const event = (ledger: string, pagingToken: string, contractId = CONTRACT) => ({
  type: 'contract',
  contractId,
  topic: [],
  value: {},
  ledger,
  pagingToken,
});

function collect(client: StreamClient, options?: { fromLedger?: number; limit?: number }) {
  return (async () => {
    const out = [];
    for await (const e of client.events(options)) {
      out.push(e);
    }
    return out;
  })();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BaseClient.events', () => {
  const client = new StreamClient({
    ...clientOptions,
    rpcUrl: 'https://soroban-testnet.stellar.org',
  });

  it('follows the cursor across pages until the RPC returns an empty page', async () => {
    const getEvents = vi
      .spyOn(rpc.Server.prototype, 'getEvents')
      .mockResolvedValueOnce({ events: [event('100', 't1')], latestLedger: 102 } as never)
      .mockResolvedValueOnce({ events: [event('101', 't2')], latestLedger: 102 } as never)
      .mockResolvedValueOnce({ events: [], latestLedger: 102 } as never);

    const events = await collect(client, { fromLedger: 100, limit: 1 });

    expect(events.map((e) => e.ledger)).toEqual([100, 101]);
    expect(getEvents).toHaveBeenCalledTimes(3);
    // First page starts at the ledger; later pages continue from the cursor.
    expect(getEvents.mock.calls[0]![0]).toMatchObject({ startLedger: 100, limit: 1 });
    expect(getEvents.mock.calls[1]![0]).toMatchObject({ cursor: 't1' });
    expect(getEvents.mock.calls[2]![0]).toMatchObject({ cursor: 't2' });
  });

  it('stops after a short page without asking again', async () => {
    const getEvents = vi
      .spyOn(rpc.Server.prototype, 'getEvents')
      .mockResolvedValue({ events: [event('100', 't1')], latestLedger: 100 } as never);

    const events = await collect(client, { limit: 10 });

    expect(events).toHaveLength(1);
    expect(getEvents).toHaveBeenCalledTimes(1);
  });

  it('stops if the RPC repeats a cursor instead of advancing', async () => {
    const getEvents = vi
      .spyOn(rpc.Server.prototype, 'getEvents')
      .mockResolvedValue({ events: [event('100', 'same')], latestLedger: 100 } as never);

    const events = await collect(client, { limit: 1 });

    // Page 1 yields, page 2 yields, then the repeated cursor ends it.
    expect(events).toHaveLength(2);
    expect(getEvents).toHaveBeenCalledTimes(2);
  });

  it('skips events from other contracts', async () => {
    const other = 'C' + 'A'.repeat(55); // a different contract
    vi.spyOn(rpc.Server.prototype, 'getEvents').mockResolvedValue({
      events: [event('100', 't1', other), event('101', 't2')],
      latestLedger: 101,
    } as never);

    const events = await collect(client, { limit: 10 });

    expect(events.map((e) => e.ledger)).toEqual([101]);
  });

  it('ends quietly when the ledger has left the retention window', async () => {
    vi.spyOn(rpc.Server.prototype, 'getEvents').mockRejectedValue(new Error('ledger 50 not found'));

    await expect(collect(client, { fromLedger: 50 })).resolves.toEqual([]);
  });

  it('wraps other RPC failures in a NetworkError', async () => {
    vi.spyOn(rpc.Server.prototype, 'getEvents').mockRejectedValue(new Error('boom'));

    await expect(collect(client)).rejects.toThrow(NetworkError);
  });
});
