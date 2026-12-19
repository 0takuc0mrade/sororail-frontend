// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PayrollPage from '../src/app/payroll/page';

const ADDRESS = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const OTHER_ADDRESS = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

const maxRecipients = vi.fn();
const preview = vi.fn();
const execute = vi.fn();
const fetchTokenDecimals = vi.hoisted(() => vi.fn());
const fetchTokenBalance = vi.hoisted(() => vi.fn());

// Keep the real amount helpers (parseCsv uses toStroops/fromStroops) and the real
// static chunker; only the network-facing client methods are mocked.
vi.mock('@sororail/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sororail/sdk')>();
  class BatchPayoutClient {
    static chunk = actual.BatchPayoutClient.chunk;
    maxRecipients = maxRecipients;
    preview = preview;
    execute = execute;
  }
  class SigningError extends Error {}
  return { ...actual, BatchPayoutClient, SigningError };
});

vi.mock('@/lib/token', () => ({
  fetchTokenDecimals,
  fetchTokenBalance,
  // usePayroll reads decimals through the shared metadata cache (#618).
  fetchTokenMetadata: (tokenId: string) =>
    Promise.resolve(fetchTokenDecimals(tokenId)).then((decimals: number) => ({
      symbol: 'XLM',
      name: 'Stellar Lumens',
      decimals,
    })),
}));

vi.mock('@/lib/wallet', () => ({
  useWallet: () => ({
    address: ADDRESS,
    signer: {},
    connect: vi.fn(),
  }),
}));

beforeEach(() => {
  maxRecipients.mockResolvedValue(500);
  fetchTokenDecimals.mockResolvedValue(7);
  // Far above any test total, so a run is covered unless a test says otherwise.
  fetchTokenBalance.mockResolvedValue(10n ** 15n);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function typeCsv(user: ReturnType<typeof userEvent.setup>, csv: string) {
  const textarea = screen.getByLabelText('Payroll CSV data');
  await user.clear(textarea);
  await user.type(textarea, csv, { skipClick: true });
}

/** The Total figure sits in the same container as its "Total" label. */
function totalAmountText() {
  const label = screen.getByText('Total');
  const amount = label.parentElement!.querySelector('.amount');
  return amount?.textContent ?? '';
}

/** Finds the <tr> for a given recipients-table line number. */
function rowForLine(line: number) {
  const rows = screen.getAllByRole('row');
  const row = rows.find((candidate) => within(candidate).queryByText(String(line)));
  expect(row).toBeDefined();
  return row!;
}

describe('payroll page CSV upload preview', () => {
  it('shows a total matching the sum of valid rows', async () => {
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10{enter}${OTHER_ADDRESS},5`);

    expect(await screen.findByText('2 recipients')).toBeInTheDocument();
    expect(totalAmountText()).toContain('15');
  });

  it('recomputes the total as rows are edited', async () => {
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10`);
    expect(await screen.findByText('1 recipient')).toBeInTheDocument();
    expect(totalAmountText()).toContain('10');

    await typeCsv(user, `${ADDRESS},10{enter}${OTHER_ADDRESS},20`);
    expect(await screen.findByText('2 recipients')).toBeInTheDocument();
    expect(totalAmountText()).toContain('30');
  });

  it('uses the default 7-decimal scale when the token call fails', async () => {
    fetchTokenDecimals.mockRejectedValueOnce(new Error('RPC unavailable'));
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10`);

    expect(await screen.findByText('1 recipient')).toBeInTheDocument();
    expect(totalAmountText()).toContain('10');
  });
});

describe('payroll page error rows', () => {
  it('lists invalid rows with their line numbers and errors', async () => {
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10{enter}invalid,20`);
    await screen.findByText(/line\(s\) to fix/);

    const row = rowForLine(2);
    expect(row.textContent).toContain('Not a valid account address (G…)');
  });

  it('disables the Pay button while any row has an error', async () => {
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10{enter}invalid,20`);
    await screen.findByText(/line\(s\) to fix/);

    const payButton = screen.getByRole('button', { name: /^Pay/ });
    expect(payButton).toBeDisabled();
  });

  it('enables the Pay button once every row is valid', async () => {
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10`);
    await screen.findByText('1 recipient');

    const payButton = screen.getByRole('button', { name: /^Pay/ });
    await waitFor(() => expect(payButton).not.toBeDisabled());
  });

  it('blocks the Pay button when the token balance does not cover the total (#606)', async () => {
    // 10 whole tokens at 7 decimals is 100000000 stroops; hold only 4 tokens.
    fetchTokenBalance.mockResolvedValue(40000000n);
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10`);
    await screen.findByText('1 recipient');

    expect(await screen.findByText(/Insufficient balance/)).toBeInTheDocument();
    const payButton = screen.getByRole('button', { name: /^Pay/ });
    await waitFor(() => expect(payButton).toBeDisabled());
  });

  it('keeps Pay enabled when the balance exactly covers the total (#606)', async () => {
    fetchTokenBalance.mockResolvedValue(100000000n);
    const user = userEvent.setup();
    render(<PayrollPage />);

    await typeCsv(user, `${ADDRESS},10`);
    await screen.findByText('1 recipient');

    const payButton = screen.getByRole('button', { name: /^Pay/ });
    await waitFor(() => expect(payButton).not.toBeDisabled());
    expect(screen.queryByText(/Insufficient balance/)).toBeNull();
  });
});
