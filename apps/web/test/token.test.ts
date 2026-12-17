import { type Mock, beforeEach, describe, expect, it, vi } from "vitest";

import {
  NotATokenError,
  clearTokenMetadataCache,
  fetchTokenMetadata,
} from "../src/lib/token";

const TOKEN_A = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const TOKEN_B = "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBIVKJ";
const RPC_1 = "https://rpc1.example.com";
const RPC_2 = "https://rpc2.example.com";

function makeServer(symbol: string, name: string, decimals: number) {
  const simulateTransaction: Mock = vi.fn().mockResolvedValue({
    result: { retval: { _type: "symbol", value: symbol } },
  });
  // return different values per invocation: symbol, name, decimals
  let call = 0;
  simulateTransaction.mockImplementation(() => {
    const values = [symbol, name, decimals];
    const v = values[call++ % values.length];
    return Promise.resolve({ result: { retval: v } });
  });
  return { simulateTransaction, _symbol: symbol } as unknown as import("@stellar/stellar-sdk").rpc.Server;
}

// stub readTokenField internals — easier to mock at the simulateTransaction level
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      Api: {
        ...actual.rpc.Api,
        isSimulationSuccess: (_r: unknown) => true,
      },
    },
    scValToNative: (v: unknown) => v,
    Account: actual.Account,
    BASE_FEE: actual.BASE_FEE,
    Operation: actual.Operation,
    TransactionBuilder: actual.TransactionBuilder,
  };
});

beforeEach(() => {
  clearTokenMetadataCache();
  vi.clearAllMocks();
});

describe("fetchTokenMetadata cache key includes rpcUrl", () => {
  it("calls the server again for the same token id on a different RPC URL", async () => {
    const server1 = {
      simulateTransaction: vi.fn().mockResolvedValue({
        result: { retval: "XLM" },
      }),
    } as unknown as import("@stellar/stellar-sdk").rpc.Server;
    const server2 = {
      simulateTransaction: vi.fn().mockResolvedValue({
        result: { retval: "XLM" },
      }),
    } as unknown as import("@stellar/stellar-sdk").rpc.Server;

    // First call — provider 1
    fetchTokenMetadata(TOKEN_A, server1, RPC_1);
    // Second call — same token, different provider
    fetchTokenMetadata(TOKEN_A, server2, RPC_2);

    // Both servers must have been contacted; nothing was served from cache
    expect(server1.simulateTransaction).toHaveBeenCalled();
    expect(server2.simulateTransaction).toHaveBeenCalled();
  });

  it("serves from cache for the same token id on the same RPC URL", async () => {
    const server = {
      simulateTransaction: vi.fn().mockResolvedValue({
        result: { retval: "XLM" },
      }),
    } as unknown as import("@stellar/stellar-sdk").rpc.Server;

    fetchTokenMetadata(TOKEN_A, server, RPC_1);
    fetchTokenMetadata(TOKEN_A, server, RPC_1);

    // simulateTransaction is called 3 times total (symbol/name/decimals), not 6
    expect(server.simulateTransaction).toHaveBeenCalledTimes(3);
  });

  it("caches independently for different tokens on the same RPC URL", async () => {
    const server = {
      simulateTransaction: vi.fn().mockResolvedValue({
        result: { retval: "XLM" },
      }),
    } as unknown as import("@stellar/stellar-sdk").rpc.Server;

    fetchTokenMetadata(TOKEN_A, server, RPC_1);
    fetchTokenMetadata(TOKEN_B, server, RPC_1);

    // 3 calls per token = 6 total
    expect(server.simulateTransaction).toHaveBeenCalledTimes(6);
  });

  it("evicts a failed entry so the next call retries", async () => {
    let attempts = 0;
    const server = {
      simulateTransaction: vi.fn().mockImplementation(() => {
        attempts++;
        if (attempts <= 3) return Promise.resolve({ result: null });
        return Promise.resolve({ result: { retval: "XLM" } });
      }),
    } as unknown as import("@stellar/stellar-sdk").rpc.Server;

    await fetchTokenMetadata(TOKEN_A, server, RPC_1).catch(() => {});
    // After failure the entry is evicted; second call must hit the server again
    fetchTokenMetadata(TOKEN_A, server, RPC_1);
    expect(server.simulateTransaction).toHaveBeenCalledTimes(6); // 3 + 3
  });
});
