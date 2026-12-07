import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { FinanceProvider } from '@/context/FinanceContext';
import { FabProvider } from '@/context/FabContext';
import { SmsImportProvider } from '@/context/SmsImportContext';
import { localDateStr } from '@/lib/finance-utils';
import type { ParsedSms } from '@/lib/types';
import Settings from '../Settings';
import SmsImport from '../SmsImport';
import Transactions from '../Transactions';

vi.mock('wouter', async importOriginal => {
  const actual = await importOriginal<typeof import('wouter')>();
  return {
    ...actual,
    Link: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  };
});

vi.mock('@/context/SecurityContext', () => ({
  useSecurity: () => ({ isAppLockEnabled: false, settings: {} }),
}));

vi.mock('@/context/BackupContext', () => ({
  useBackup: () => ({ user: null }),
}));

const today = localDateStr(new Date());

const legacyTransaction = {
  id: 'legacy-sms-transaction',
  type: 'expense',
  amount: 1250,
  categoryId: 'groceries',
  note: 'Legacy purchase',
  date: today,
  paymentMethod: 'credit-card',
  merchant: 'Reliance Fresh',
  sourceSmsFingerprint: 'legacy-fingerprint',
};

function pending(overrides: Partial<ParsedSms>): ParsedSms {
  return {
    smsId: '1', fingerprint: 'fp-1', senderId: 'HDFCBK', amount: 500, direction: 'debit', merchant: 'SWIGGY',
    accountTail: '1234', paymentMethod: 'bank', txnRef: null, timestamp: Date.now(), dateISO: today,
    suggestedCategoryId: 'dining', reason: 'purchase', rawBody: 'Synthetic SMS', ...overrides,
  };
}

function renderWithProviders(children: ReactNode) {
  return render(
    <FinanceProvider>
      <SmsImportProvider>
        <FabProvider>{children}</FabProvider>
      </SmsImportProvider>
    </FinanceProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('financial-clarity:transactions', JSON.stringify([legacyTransaction]));
});

describe('SMS import screens', () => {
  it('keeps entries added from SMS in earlier releases and points to SMS waiting for review', () => {
    localStorage.setItem('financial-clarity:sms-pending', JSON.stringify([pending({})]));
    renderWithProviders(<Transactions />);

    expect(screen.getByText('Legacy purchase')).toBeTruthy();
    expect(screen.getByText('1 bank SMS waits for your review.')).toBeTruthy();
  });

  it('shows the SMS import entry in Settings with the review count', () => {
    localStorage.setItem('financial-clarity:sms-pending', JSON.stringify([pending({}), pending({ fingerprint: 'fp-2' })]));
    renderWithProviders(<Settings />);

    expect(screen.getByText('SMS import')).toBeTruthy();
    expect(screen.getByText('2 bank SMS to review')).toBeTruthy();
  });

  it('shows the empty state and explains that sync needs the Android app', async () => {
    renderWithProviders(<SmsImport />);

    expect(screen.getByTestId('sms-empty').textContent).toContain('Nothing to review');
    await waitFor(() => expect(screen.getByTestId('sms-unsupported')).toBeTruthy());
  });

  it('adds selected SMS only after approval', async () => {
    localStorage.setItem('financial-clarity:sms-pending', JSON.stringify([
      pending({ fingerprint: 'fp-a', merchant: 'SWIGGY', amount: 500 }),
      pending({ fingerprint: 'fp-b', merchant: 'UBER', amount: 230, suggestedCategoryId: 'transport' }),
    ]));
    renderWithProviders(<SmsImport />);

    expect(screen.queryByTestId('sms-approve-bar')).toBeNull();
    const row = screen.getByTestId('sms-row-fp-b');
    fireEvent.click(within(row).getByTestId('sms-select'));
    await act(async () => { fireEvent.click(screen.getByTestId('sms-approve-selected')); });

    expect(screen.getByTestId('sms-notice').textContent).toContain('Added 1 entry.');
    expect(screen.queryByTestId('sms-row-fp-b')).toBeNull();
    expect(screen.getByTestId('sms-row-fp-a')).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem('financial-clarity:transactions') ?? '[]') as Array<Record<string, unknown>>;
    expect(saved[0]).toMatchObject({ amount: 230, categoryId: 'transport', sourceSmsFingerprint: 'fp-b' });
  });

  it('ignores selected SMS after confirmation, adds nothing, and keeps the rest', async () => {
    localStorage.setItem('financial-clarity:sms-pending', JSON.stringify([
      pending({ fingerprint: 'fp-a' }),
      pending({ fingerprint: 'fp-b', merchant: 'UBER', amount: 230 }),
      pending({ fingerprint: 'fp-c', merchant: 'ZEPTO', amount: 120 }),
    ]));
    renderWithProviders(<SmsImport />);

    fireEvent.click(within(screen.getByTestId('sms-row-fp-b')).getByTestId('sms-select'));
    fireEvent.click(within(screen.getByTestId('sms-row-fp-c')).getByTestId('sms-select'));
    fireEvent.click(screen.getByTestId('sms-ignore-selected'));
    expect(screen.getByRole('alertdialog').textContent).toContain('Ignore 2 SMS?');
    await act(async () => { fireEvent.click(screen.getByTestId('sms-ignore-selected-confirm')); });

    expect(screen.getByTestId('sms-notice').textContent).toContain('Ignored 2 SMS.');
    expect(screen.queryByTestId('sms-row-fp-b')).toBeNull();
    expect(screen.queryByTestId('sms-row-fp-c')).toBeNull();
    expect(screen.getByTestId('sms-row-fp-a')).toBeTruthy();
    expect(screen.queryByTestId('sms-approve-bar')).toBeNull();
    expect(JSON.parse(localStorage.getItem('financial-clarity:sms-dismissed') ?? '[]')).toEqual(['fp-b', 'fp-c']);
    expect(JSON.parse(localStorage.getItem('financial-clarity:transactions') ?? '[]')).toHaveLength(1);
  });

  it('flags a possible duplicate and links it to the existing entry instead of adding one', async () => {
    const manual = { id: 'manual-1', type: 'expense', amount: 640, categoryId: 'groceries', note: 'Weekly shop', date: today };
    localStorage.setItem('financial-clarity:transactions', JSON.stringify([legacyTransaction, manual]));
    localStorage.setItem('financial-clarity:sms-pending', JSON.stringify([
      pending({ fingerprint: 'fp-dup', amount: 640, merchant: 'PAYEE' }),
    ]));
    renderWithProviders(<SmsImport />);

    const row = screen.getByTestId('sms-row-fp-dup');
    expect(within(row).getByTestId('sms-possible-match').textContent).toContain('Weekly shop');
    expect(screen.queryByTestId('sms-select-all')).toBeNull();
    await act(async () => { fireEvent.click(within(row).getByTestId('sms-link')); });

    expect(screen.getByTestId('sms-notice').textContent).toContain('Matched');
    expect(screen.getByTestId('sms-empty')).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem('financial-clarity:transactions') ?? '[]') as Array<Record<string, unknown>>;
    expect(saved).toHaveLength(2);
    expect(saved.find(t => t.id === 'manual-1')).toMatchObject({ sourceSmsFingerprint: 'fp-dup' });
  });
});
