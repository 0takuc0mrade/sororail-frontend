/**
 * Network and contract configuration.
 *
 * Defaults to testnet. The contracts are unaudited, and there is no network
 * switcher in the UI: the passphrase is fixed at build time from configuration,
 * never chosen by the user at runtime (see SECURITY.md).
 */
import { parseEnv } from "./env";

/** The passphrase `Networks.TESTNET` uses. The fallback when nothing is configured. */
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

/**
 * The network passphrase the app signs for and checks the RPC against (#611).
 *
 * Read from `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE`. When that is unset the
 * testnet passphrase is used, so the default build still targets testnet. See
 * `.env.example` for the variable.
 */
export const NETWORK_PASSPHRASE =
  process.env["NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE"]?.trim() || TESTNET_PASSPHRASE;

const env = parseEnv({
  NEXT_PUBLIC_RPC_URL: process.env["NEXT_PUBLIC_RPC_URL"],
  NEXT_PUBLIC_TOKEN_ID: process.env["NEXT_PUBLIC_TOKEN_ID"],
  NEXT_PUBLIC_BATCH_PAYOUT_ID: process.env["NEXT_PUBLIC_BATCH_PAYOUT_ID"],
  NEXT_PUBLIC_EXPLORER_URL: process.env["NEXT_PUBLIC_EXPLORER_URL"],
  NEXT_PUBLIC_LOW_XLM_THRESHOLD: process.env["NEXT_PUBLIC_LOW_XLM_THRESHOLD"],
  NEXT_PUBLIC_HORIZON_URL: process.env["NEXT_PUBLIC_HORIZON_URL"],
});

export const RPC_URL = env.rpcUrl;

/** Below this many XLM, fees are likely to fail (#400). */
export const LOW_XLM_THRESHOLD = env.lowXlmThreshold;

/** Horizon base URL for account lookups. */
export const HORIZON_URL = env.horizonUrl;

/** Native XLM's Stellar Asset Contract on testnet. */
export const NATIVE_TOKEN = env.tokenId;

/**
 * The `batch_payout` deployment.
 *
 * This is the only contract with a shared address: it is stateless and holds
 * no funds, so one deployment serves everybody. The other four hold one
 * position per instance, which is why they are not listed here — a user
 * deploys their own and registers the address.
 *
 * From DEPLOYMENTS.md in the contracts repo.
 */
export const BATCH_PAYOUT_CONTRACT = env.batchPayoutId;

/** Where to send someone to fund a testnet account. */
export const FRIENDBOT_URL = "https://friendbot.stellar.org";

const TESTNET_EXPLORER = "https://stellar.expert/explorer/testnet";

/**
 * Where the block explorer for the configured network lives, or `null`.
 *
 * `NEXT_PUBLIC_EXPLORER_URL` wins when set. Otherwise the base is derived from
 * `RPC_URL`: an RPC on a testnet host maps to the testnet explorer, and
 * anything else (a local quickstart node, futurenet, an unrecognised
 * provider) has none, because a link into the wrong network's explorer 404s
 * for every transaction and contract on it.
 */
export function resolveExplorerBase(
  rpcUrl: string,
  override?: string,
): string | null {
  const explicit = override?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;

  try {
    const { hostname } = new URL(rpcUrl);
    return hostname.toLowerCase().includes("testnet") ? TESTNET_EXPLORER : null;
  } catch {
    return null;
  }
}

const EXPLORER_BASE = resolveExplorerBase(
  RPC_URL,
  env.explorerUrl ?? undefined,
);

/** Block explorer link for a transaction, or `null` if the network has none. */
export function explorerTx(hash: string): string | null {
  return EXPLORER_BASE ? `${EXPLORER_BASE}/tx/${hash}` : null;
}

/** Block explorer link for a contract, or `null` if the network has none. */
export function explorerContract(id: string): string | null {
  return EXPLORER_BASE ? `${EXPLORER_BASE}/contract/${id}` : null;
}

/** Shortens an address for display without hiding which one it is. */
export function shortAddress(address: string, chars = 4): string {
  if (address.length <= chars * 2 + 3) return address;
  return `${address.slice(0, chars)}…${address.slice(-chars)}`;
}
