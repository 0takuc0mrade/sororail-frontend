import { afterEach, describe, expect, it, vi } from 'vitest';

import { StreamClient } from '../src/clients/stream.js';
import { NetworkError, TimeoutError } from '../src/errors/index.js';
import { clientOptions, mockRpc } from './helpers/rpc.js';

/** Never settles, like an RPC that has hung. */
const hang = () => new Promise<never>(() => {});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('timeoutMs', () => {
  it('abandons a hung account load with a TimeoutError', async () => {
    const rpc = mockRpc();
    rpc.getAccount.mockImplementation(hang);
    const client = new StreamClient({ ...clientOptions, timeoutMs: 50 });

    await expect(client.withdraw(null)).rejects.toThrow(TimeoutError);
  });

  it('abandons a hung simulation with a TimeoutError, without retrying it', async () => {
    const rpc = mockRpc();
    rpc.simulateTransaction.mockImplementation(hang);
    const client = new StreamClient({ ...clientOptions, timeoutMs: 50 });

    await expect(client.get()).rejects.toThrow(TimeoutError);
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not time out a simulation started long after the call was prepared', async () => {
    const rpc = mockRpc();
    rpc.simulateTransaction.mockRejectedValue(new Error('simulated failure'));
    const client = new StreamClient({ ...clientOptions, timeoutMs: 50, retry: { attempts: 1 } });

    const call = await client.withdraw(null);
    await new Promise((resolve) => setTimeout(resolve, 120));

    // The timer is per call: it must not have expired while the call sat prepared,
    // so the failure is the simulated one (a NetworkError), not a TimeoutError.
    await expect(call.simulate()).rejects.toThrow(NetworkError);
  });

  it('leaves calls without timeoutMs unbounded by a timer', async () => {
    const rpc = mockRpc();
    rpc.simulateTransaction.mockRejectedValue(new Error('simulated failure'));
    const client = new StreamClient({ ...clientOptions, retry: { attempts: 1 } });

    await expect(client.get()).rejects.toThrow(NetworkError);
  });

  it("reports a caller's own abort as a NetworkError, not a timeout", async () => {
    const rpc = mockRpc();
    rpc.simulateTransaction.mockImplementation(hang);
    const client = new StreamClient({ ...clientOptions, timeoutMs: 10_000 });
    const call = await client.withdraw(null);

    const controller = new AbortController();
    const pending = call.simulate({ signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toThrow(NetworkError);
  });
});
