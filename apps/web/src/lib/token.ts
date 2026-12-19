import {
  Account,
  Address,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';

import { NETWORK_PASSPHRASE } from './network';
import { getDefaultRpc } from './rpc';

/**
 * Reads `decimals()` off a token contract.
 *
 * Amounts are entered as decimal strings and converted to the token's smallest
 * unit, so the scale has to come from the token itself: 7 is only the default
 * for classic Stellar assets, and a custom token can declare anything.
 */
export async function fetchTokenDecimals(
  tokenId: string,
  sourceAddress: string,
  server: rpc.Server = getDefaultRpc().server
): Promise<number> {
  const transaction = new TransactionBuilder(new Account(sourceAddress, '0'), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: tokenId,
        function: 'decimals',
        args: [],
      })
    )
    .setTimeout(30)
    .build();

  const response = await server.simulateTransaction(transaction);
  if (!rpc.Api.isSimulationSuccess(response) || !response.result) {
    throw new Error("Could not read the token's decimals.");
  }
  const decimals = Number(scValToNative(response.result.retval));
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 38) {
    throw new Error(`The token reported an invalid decimals value: ${decimals}.`);
  }
  return decimals;
}

/**
 * Reads `balance(holder)` off a token contract, in the token's smallest unit.
 *
 * Returned as a `bigint`, the same as every other amount in the payroll flow,
 * so it can be compared with a total without going through `Number`.
 */
export async function fetchTokenBalance(
  tokenId: string,
  holder: string,
  server: rpc.Server = getDefaultRpc().server
): Promise<bigint> {
  const transaction = new TransactionBuilder(new Account(READ_ONLY_SOURCE, '0'), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: tokenId,
        function: 'balance',
        args: [new Address(holder).toScVal()],
      })
    )
    .setTimeout(30)
    .build();

  const response = await server.simulateTransaction(transaction);
  if (!rpc.Api.isSimulationSuccess(response) || !response.result) {
    throw new Error('Could not read the token balance.');
  }
  const balance = scValToNative(response.result.retval);
  if (typeof balance !== 'bigint' || balance < 0n) {
    throw new Error(`The token reported an invalid balance: ${String(balance)}.`);
  }
  return balance;
}

/** What a token contract says about itself (#411, #412). */
export interface TokenMetadata {
  symbol: string;
  name: string;
  decimals: number;
}

/** Thrown when the contract does not answer the token interface (`symbol`, `name`, `decimals`). */
export class NotATokenError extends Error {}

/** Read-only simulations need a source account but never sign; the SDK uses the same all-zero account. */
const READ_ONLY_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

async function readTokenField(
  tokenId: string,
  fn: 'symbol' | 'name' | 'decimals',
  server: rpc.Server
): Promise<unknown> {
  const transaction = new TransactionBuilder(new Account(READ_ONLY_SOURCE, '0'), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.invokeContractFunction({ contract: tokenId, function: fn, args: [] }))
    .setTimeout(30)
    .build();
  const response = await server.simulateTransaction(transaction);
  if (!rpc.Api.isSimulationSuccess(response) || !response.result) {
    throw new NotATokenError(`This contract does not look like a token (no ${fn}()).`);
  }
  return scValToNative(response.result.retval);
}

const metadataCache = new Map<string, Promise<TokenMetadata>>();

/**
 * Reads `symbol()`, `name()` and `decimals()` from a token contract, cached per
 * (rpcUrl, tokenId) pair so switching RPC providers never returns stale data
 * from a different network (#619). A failed read is evicted so it can be retried.
 */
export function fetchTokenMetadata(
  tokenId: string,
  server: rpc.Server = getDefaultRpc().server,
  rpcUrl: string = getDefaultRpc().rpcUrl
): Promise<TokenMetadata> {
  const cacheKey = `${rpcUrl}\0${tokenId}`;
  const cached = metadataCache.get(cacheKey);
  if (cached) return cached;
  const pending = (async () => {
    const [symbol, name, decimals] = await Promise.all([
      readTokenField(tokenId, 'symbol', server),
      readTokenField(tokenId, 'name', server),
      readTokenField(tokenId, 'decimals', server),
    ]);
    const d = Number(decimals);
    if (
      typeof symbol !== 'string' ||
      typeof name !== 'string' ||
      !Number.isInteger(d) ||
      d < 0 ||
      d > 38
    ) {
      throw new NotATokenError('This contract returned values that are not token metadata.');
    }
    return { symbol, name, decimals: d };
  })();
  metadataCache.set(cacheKey, pending);
  pending.catch(() => metadataCache.delete(cacheKey));
  return pending;
}

/** Test seam. */
export function clearTokenMetadataCache(): void {
  metadataCache.clear();
}
