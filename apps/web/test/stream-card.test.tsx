// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StreamCard } from '../src/components/StreamCard';
import { READ_ONLY_REASON } from '../src/components/ReadOnly';
import { RPC_URL } from '../src/lib/network';
import type { Position } from '../src/lib/positions';

const SENDER = 'GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJSY3NXMOCLWEZDTWE47XLNZT7';
const RECIPIENT = 'GCKFBEIYTKP5RDBQMUQ5G5NB5Z7F6T5XHKXVZX4MKZVNQPRJVKQKJT3L';

let walletAddress: string | null = RECIPIENT;
let card: { data: Record<string, unknown> | null; loadError: unknown; isLoading: boolean };
let tokenMetadataState: Record<string, unknown> = { status: 'idle' };

vi.mock('@sororail/sdk', () => {
  class StreamClient {}
  class SigningError extends Error {}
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
  return { StreamClient, SigningError, accruedAt };
});

vi.mock('@/lib/wallet', () => ({
  useWallet: () => ({ address: walletAddress, signer: {} }),
}));

vi.mock('@/hooks/useTokenMetadata', () => ({
  useTokenMetadata: () => tokenMetadataState,
}));

vi.mock('@/hooks/usePositionCard', () => ({
  usePositionCard: () => ({ ...card, client: {}, refresh: vi.fn() }),
}));

vi.mock('@/components/PositionRegistry', () => ({
  usePositionPolling: () => {},
  PositionHeader: () => <div>Stream card</div>,
}));

const position: Position = {
  kind: 'stream',
  contractId: 'CA' + 'A'.repeat(54),
  label: 'Stream card',
  addedAt: Date.now(),
  network: RPC_URL,
};

beforeEach(() => {
  walletAddress = RECIPIENT;
  card = {
    data: {
      sender: SENDER,
      recipient: RECIPIENT,
      ratePerSecond: 1n,
      deposited: 1_000n,
      withdrawn: 0n,
      token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      start: 0n,
      stop: 9_999_999_999n,
      cancellable: true,
      cancelledAt: null,
    },
    loadError: null,
    isLoading: false,
  };
  tokenMetadataState = { status: 'idle' };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('StreamCard (#439)', () => {
  it("renders a live stream with its status and the recipient's view", () => {
    render(<StreamCard position={position} />);
    expect(screen.getByText('Streaming')).toBeInTheDocument();
    expect(screen.getByText('You receive')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel stream' })).toBeDisabled();
  });

  it('reads the stream without a wallet and makes its actions read-only (#446)', () => {
    walletAddress = null;
    render(<StreamCard position={position} />);
    expect(screen.queryByText(/Connect a wallet to read/)).not.toBeInTheDocument();
    expect(screen.getByText('Streaming')).toBeInTheDocument();
    expect(screen.getByText(READ_ONLY_REASON)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  });

  it('refuses a position from a different network', () => {
    render(<StreamCard position={{ ...position, network: 'https://other.example' }} />);
    expect(screen.getByText('Different network')).toBeInTheDocument();
    expect(screen.queryByText('Streaming')).not.toBeInTheDocument();
  });

  it('shows a skeleton while the stream is loading', () => {
    card = { data: null, loadError: null, isLoading: true };
    render(<StreamCard position={position} />);
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
    expect(screen.queryByText('Streaming')).not.toBeInTheDocument();
  });

  it('marks a cancelled stream and disables its actions', () => {
    card.data = { ...card.data, cancelledAt: 10n };
    render(<StreamCard position={position} />);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Top up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Extend' })).toBeDisabled();
  });

  it('allows Top up and Extend only for the sender (#599)', () => {
    walletAddress = RECIPIENT;
    const { rerender } = render(<StreamCard position={position} />);
    expect(screen.getByRole('button', { name: 'Top up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Extend' })).toBeDisabled();
    expect(
      screen.getByText('Only the sender can top up or extend this stream.')
    ).toBeInTheDocument();

    const thirdParty = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
    walletAddress = thirdParty;
    rerender(<StreamCard position={position} />);
    expect(screen.getByRole('button', { name: 'Top up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Extend' })).toBeDisabled();
  });

  it('uses a custom token symbol and decimals (#600, #601)', () => {
    tokenMetadataState = {
      status: 'ready',
      metadata: { symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    };
    card.data = {
      ...card.data,
      token: 'CUSDCXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
      deposited: 1_500_000n,
      withdrawn: 250_000n,
      ratePerSecond: 1_000n,
    };
    render(<StreamCard position={position} />);
    expect(screen.getAllByText('USDC').length).toBeGreaterThan(0);
    expect(screen.getByText('1.500000')).toBeInTheDocument();
  });

  it('validates top-up amount input before enabling confirm (#598)', () => {
    render(<StreamCard position={position} />);
    const topUpButton = screen.getByRole('button', { name: 'Top up' });
    topUpButton.click();

    const amountInput = screen.getByPlaceholderText('e.g. 10') as HTMLInputElement;
    expect(amountInput).toBeInTheDocument();

    const confirmButton = screen.getByRole('button', { name: 'Top up' });

    // Empty input should disable confirm
    expect(amountInput.value).toBe('');
    expect(confirmButton).toBeDisabled();

    // Invalid input should show error
    amountInput.value = 'not a number';
    amountInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(screen.getByText('Please enter a valid number')).toBeInTheDocument();
    expect(confirmButton).toBeDisabled();

    // Negative input should show error
    amountInput.value = '-10';
    amountInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(screen.getByText('Amount must be positive')).toBeInTheDocument();
    expect(confirmButton).toBeDisabled();

    // Valid input should enable confirm
    amountInput.value = '10.0000001';
    amountInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(screen.queryByText(/Please enter|must be positive/)).not.toBeInTheDocument();
    expect(confirmButton).not.toBeDisabled();
  });

  it('handles large and small top-up amounts with precision (#598)', () => {
    render(<StreamCard position={position} />);
    const topUpButton = screen.getByRole('button', { name: 'Top up' });
    topUpButton.click();

    const amountInput = screen.getByPlaceholderText('e.g. 10') as HTMLInputElement;

    // Test 7-decimal precision
    amountInput.value = '0.0000001';
    amountInput.dispatchEvent(new Event('change', { bubbles: true }));
    const confirmButton = screen.getByRole('button', { name: 'Top up' });
    expect(confirmButton).not.toBeDisabled();

    // Test large amount
    amountInput.value = '1000000';
    amountInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(confirmButton).not.toBeDisabled();
  });
});
