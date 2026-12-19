// @vitest-environment jsdom
/**
 * Verifies that every disabled action button in GrantCard and StreamCard
 * carries aria-describedby pointing to its nearby hint element (#633).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GrantCard } from '../src/components/GrantCard';
import { StreamCard } from '../src/components/StreamCard';
import { RPC_URL } from '../src/lib/network';
import type { Position } from '../src/lib/positions';

// ── shared addresses ──────────────────────────────────────────────────────────
const GRANTOR = 'GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJSY3NXMOCLWEZDTWE47XLNZT7';
const BENEFICIARY = 'GCKFBEIYTKP5RDBQMUQ5G5NB5Z7F6T5XHKXVZX4MKZVNQPRJVKQKJT3L';
const SENDER = GRANTOR;
const RECIPIENT = BENEFICIARY;

let walletAddress: string | null = null;
let grantCardData: Record<string, unknown>;
let streamCardData: Record<string, unknown>;

// ── mocks ─────────────────────────────────────────────────────────────────────
vi.mock('@sororail/sdk', () => {
  class VestingClient {}
  class StreamClient {}
  class SigningError extends Error {}
  const formatAmount = (v: unknown) => String(v);
  function accruedAt(stream: Record<string, unknown>, ts: bigint): bigint {
    const start = stream.start as bigint;
    const stop = stream.stop as bigint;
    const cancelledAt = stream.cancelledAt as bigint | null;
    const ratePerSecond = stream.ratePerSecond as bigint;
    const deposited = stream.deposited as bigint;
    const withdrawn = stream.withdrawn as bigint;
    let effective = ts;
    if (cancelledAt !== null && cancelledAt < effective) effective = cancelledAt;
    if (effective >= stop) effective = stop;
    if (effective <= start) return 0n;
    const accrued = ratePerSecond * (effective - start);
    const capped = accrued < deposited ? accrued : deposited;
    const available = capped - withdrawn;
    return available > 0n ? available : 0n;
  }
  return { VestingClient, StreamClient, SigningError, formatAmount, accruedAt };
});

vi.mock('@/lib/wallet', () => ({
  useWallet: () => ({ address: walletAddress, signer: null }),
}));

vi.mock('@/hooks/usePositionCard', () => ({
  usePositionCard: (_Cls: unknown, pos: { kind: string }) =>
    pos.kind === 'vesting'
      ? { data: grantCardData, loadError: null, isLoading: false, client: {}, refresh: vi.fn() }
      : { data: streamCardData, loadError: null, isLoading: false, client: {}, refresh: vi.fn() },
}));

vi.mock('@/components/PositionRegistry', () => ({
  usePositionPolling: () => {},
  PositionHeader: () => <div />,
}));

// ── positions ─────────────────────────────────────────────────────────────────
const CONTRACT_ID = 'CB' + 'B'.repeat(54);

const grantPos: Position = {
  kind: 'vesting',
  contractId: CONTRACT_ID,
  label: 'test grant',
  addedAt: Date.now(),
  network: RPC_URL,
};

const streamPos: Position = {
  kind: 'stream',
  contractId: CONTRACT_ID,
  label: 'test stream',
  addedAt: Date.now(),
  network: RPC_URL,
};

// ── helpers ───────────────────────────────────────────────────────────────────
function descriptionOf(button: HTMLElement): string | null {
  const id = button.getAttribute('aria-describedby');
  if (!id) return null;
  return document.getElementById(id)?.textContent ?? null;
}

// ── setup ─────────────────────────────────────────────────────────────────────
beforeEach(() => {
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  grantCardData = {
    grantor: GRANTOR,
    beneficiary: BENEFICIARY,
    token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    total: 10_000n,
    start: nowSec - 100n,
    cliff: 1_000n,
    duration: 2_000n,
    revocable: true,
    claimed: 0n,
    returned: 0n,
    revokedAt: null,
  };
  streamCardData = {
    sender: SENDER,
    recipient: RECIPIENT,
    ratePerSecond: 1n,
    deposited: 1_000n,
    withdrawn: 0n,
    start: 0n,
    stop: 9_999_999_999n,
    cancellable: true,
    cancelledAt: null,
  };
  walletAddress = null;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ── GrantCard tests ───────────────────────────────────────────────────────────
describe('GrantCard: disabled buttons carry aria-describedby (#633)', () => {
  it('Claim button links to hint when wallet is not the beneficiary', () => {
    walletAddress = GRANTOR; // grantor, not beneficiary
    render(<GrantCard position={grantPos} />);
    const btn = screen.getByRole('button', { name: 'Claim' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toBeTruthy();
    expect(desc).toContain('beneficiary');
  });

  it('Claim button hint text is correct before the cliff', () => {
    walletAddress = BENEFICIARY;
    render(<GrantCard position={grantPos} />); // cliff is 1000s in the future
    const btn = screen.getByRole('button', { name: 'Claim' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toContain('cliff');
  });

  it('Revoke button links to hint when grant is non-revocable', () => {
    walletAddress = GRANTOR;
    grantCardData = { ...grantCardData, revocable: false };
    render(<GrantCard position={grantPos} />);
    const btn = screen.getByRole('button', { name: 'Revoke' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toBeTruthy();
    expect(desc).toContain('non-revocable');
  });

  it('Revoke button links to hint when grant is already revoked', () => {
    walletAddress = GRANTOR;
    grantCardData = { ...grantCardData, revokedAt: 5n };
    render(<GrantCard position={grantPos} />);
    const btn = screen.getByRole('button', { name: 'Revoke' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toBeTruthy();
    expect(desc).toContain('revoked');
  });
});

// ── StreamCard tests ──────────────────────────────────────────────────────────
describe('StreamCard: disabled buttons carry aria-describedby (#633)', () => {
  it('Withdraw button links to hint when wallet is not the recipient', () => {
    walletAddress = SENDER;
    render(<StreamCard position={streamPos} />);
    const btn = screen.getByRole('button', { name: 'Withdraw' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toBeTruthy();
    expect(desc).toContain('recipient');
  });

  it('Top up button links to hint when stream has ended', () => {
    walletAddress = SENDER;
    streamCardData = { ...streamCardData, stop: 1n }; // stop in the past
    render(<StreamCard position={streamPos} />);
    const btn = screen.getByRole('button', { name: 'Top up' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toBeTruthy();
    expect(desc).toMatch(/ended|cancelled/i);
  });

  it('Extend button shares hint with Top up when stream is cancelled', () => {
    walletAddress = SENDER;
    streamCardData = { ...streamCardData, cancelledAt: 100n };
    render(<StreamCard position={streamPos} />);
    const topUp = screen.getByRole('button', { name: 'Top up' });
    const extend = screen.getByRole('button', { name: 'Extend' });
    expect(topUp.getAttribute('aria-describedby')).toBe(extend.getAttribute('aria-describedby'));
    expect(descriptionOf(topUp)).toContain('cancelled');
  });

  it('Cancel button links to hint when stream is non-cancellable', () => {
    walletAddress = SENDER;
    streamCardData = { ...streamCardData, cancellable: false };
    render(<StreamCard position={streamPos} />);
    const btn = screen.getByRole('button', { name: 'Cancel stream' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toBeTruthy();
    expect(desc).toContain('non-cancellable');
  });

  it('Cancel button links to hint when wallet is not the sender', () => {
    walletAddress = RECIPIENT;
    render(<StreamCard position={streamPos} />);
    const btn = screen.getByRole('button', { name: 'Cancel stream' });
    expect(btn).toBeDisabled();
    const desc = descriptionOf(btn);
    expect(desc).toBeTruthy();
    expect(desc).toContain('sender');
  });

  it('hint ids are unique per contract id (no cross-card collisions)', () => {
    walletAddress = null;
    const posA: Position = { ...streamPos, contractId: 'CA' + 'A'.repeat(54) };
    const posB: Position = { ...streamPos, contractId: 'CB' + 'B'.repeat(54) };
    render(
      <>
        <StreamCard position={posA} />
        <StreamCard position={posB} />
      </>
    );
    const withdrawButtons = screen.getAllByRole('button', { name: 'Withdraw' });
    expect(withdrawButtons).toHaveLength(2);
    const [idA, idB] = withdrawButtons.map((b) => b.getAttribute('aria-describedby'));
    expect(idA).not.toBe(idB);
  });
});
