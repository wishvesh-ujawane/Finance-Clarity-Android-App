import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { FinanceProvider, useFinance } from '../FinanceContext';
import { SmsImportProvider, useSmsImport } from '../SmsImportContext';
import type { ParsedSms } from '@/lib/types';
import * as smsInbox from '@/lib/platform/sms-inbox';

vi.mock('@/lib/platform/sms-inbox', () => ({
  checkSmsPermission: vi.fn(),
  requestSmsPermission: vi.fn(),
  readSmsInbox: vi.fn(),
  openSmsAppSettings: vi.fn(),
}));

const TX_KEY = 'financial-clarity:transactions';
const PENDING_KEY = 'financial-clarity:sms-pending';
const LINKED_KEY = 'financial-clarity:sms-linked';
const DISMISSED_KEY = 'financial-clarity:sms-dismissed';
const LAST_SCAN_KEY = 'financial-clarity:sms-last-scan';

const AT = new Date(2026, 11, 6, 10, 30).getTime();

let seq = 0;
function sms(overrides: Partial<ParsedSms> = {}): ParsedSms {
  seq += 1;
  return {
    smsId: `s${seq}`, fingerprint: `fp-${seq}`, senderId: 'HDFCBK', amount: 500, direction: 'debit',
    merchant: 'SWIGGY', accountTail: '1234', paymentMethod: 'bank', txnRef: `REF${seq}00000`, timestamp: AT,
    dateISO: '2026-12-06', suggestedCategoryId: 'dining', reason: 'purchase', rawBody: `Synthetic SMS ${seq}`,
    ...overrides,
  };
}

function failWritesTo(...keys: string[]) {
  const original = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (keys.includes(key)) throw new DOMException('Storage full', 'QuotaExceededError');
    return original.call(this, key, value);
  });
}

function financeWrapper({ children }: { children: ReactNode }) {
  return <FinanceProvider>{children}</FinanceProvider>;
}

function bothWrapper({ children }: { children: ReactNode }) {
  return <FinanceProvider><SmsImportProvider>{children}</SmsImportProvider></FinanceProvider>;
}

const stored = (key: string): unknown => JSON.parse(localStorage.getItem(key) ?? 'null');

describe('FinanceContext SMS actions', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('saves a sync before reporting it, and leaves everything unchanged when the save fails', () => {
    const { result } = renderHook(() => useFinance(), { wrapper: financeWrapper });
    const first = sms();

    failWritesTo(PENDING_KEY);
    let failed: ReturnType<typeof result.current.applySmsSync> | undefined;
    act(() => { failed = result.current.applySmsSync([first], AT); });
    expect(failed).toMatchObject({ ok: false, message: expect.stringContaining('Your data is unchanged') });
    expect(result.current.pendingSms).toEqual([]);
    expect(localStorage.getItem(LAST_SCAN_KEY)).toBeNull();
    vi.restoreAllMocks();

    let saved: ReturnType<typeof result.current.applySmsSync> | undefined;
    act(() => { saved = result.current.applySmsSync([first], AT); });
    expect(saved).toEqual({ ok: true, counts: { added: 1, matched: 0, duplicates: 0 } });
    expect(result.current.pendingSms).toEqual([first]);
    expect(result.current.transactions).toEqual([]);
    expect(stored(PENDING_KEY)).toEqual([first]);
    expect(stored(LAST_SCAN_KEY)).toBe(AT);
  });

  it('adds approved SMS as entries with their categories and never brings them back', () => {
    const { result } = renderHook(() => useFinance(), { wrapper: financeWrapper });
    const first = sms();
    act(() => { result.current.applySmsSync([first], AT); });

    let outcome: ReturnType<typeof result.current.approveSms> | undefined;
    act(() => { outcome = result.current.approveSms([first.fingerprint]); });

    expect(outcome).toEqual({ ok: true, count: 1 });
    expect(result.current.pendingSms).toEqual([]);
    expect(result.current.transactions).toEqual([expect.objectContaining({
      type: 'expense', amount: 500, categoryId: 'dining', date: '2026-12-06', paymentMethod: 'bank', sourceSmsFingerprint: first.fingerprint,
    })]);
    expect(stored(LINKED_KEY)).toEqual({ [first.fingerprint]: expect.objectContaining({ linkKind: 'added', rawBody: '' }) });

    act(() => { result.current.applySmsSync([first], AT + 1000); });
    expect(result.current.pendingSms).toEqual([]);
    expect(result.current.transactions).toHaveLength(1);
  });

  it('keeps SMS pending when approval cannot be saved', () => {
    const { result } = renderHook(() => useFinance(), { wrapper: financeWrapper });
    const first = sms();
    act(() => { result.current.applySmsSync([first], AT); });
    failWritesTo(TX_KEY);

    let outcome: ReturnType<typeof result.current.approveSms> | undefined;
    act(() => { outcome = result.current.approveSms([first.fingerprint]); });

    expect(outcome).toMatchObject({ ok: false });
    expect(result.current.pendingSms).toEqual([first]);
    expect(result.current.transactions).toEqual([]);
    expect(stored(PENDING_KEY)).toEqual([first]);
  });

  it('adds the user\u2019s corrections and refuses an inactive category', () => {
    const { result } = renderHook(() => useFinance(), { wrapper: financeWrapper });
    const first = sms();
    act(() => { result.current.applySmsSync([first], AT); });
    act(() => { result.current.setCategoryActive('leisure', false); });
    const corrected = { type: 'expense' as const, amount: 450, categoryId: 'groceries', note: 'Weekly groceries', date: '2026-12-05', paymentMethod: 'bank' as const };

    let refused: ReturnType<typeof result.current.approveSmsWithEdits> | undefined;
    act(() => { refused = result.current.approveSmsWithEdits(first.fingerprint, { ...corrected, categoryId: 'leisure' }); });
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining('inactive') });
    expect(result.current.pendingSms).toHaveLength(1);

    let outcome: ReturnType<typeof result.current.approveSmsWithEdits> | undefined;
    act(() => { outcome = result.current.approveSmsWithEdits(first.fingerprint, corrected); });
    expect(outcome).toEqual({ ok: true });
    expect(result.current.transactions).toEqual([expect.objectContaining({ ...corrected, sourceSmsFingerprint: first.fingerprint })]);
    expect(result.current.pendingSms).toEqual([]);
  });

  it('refuses a card bill payment larger than the unpaid card amount', () => {
    const { result } = renderHook(() => useFinance(), { wrapper: financeWrapper });
    const bill = sms({ amount: 15000, paymentMethod: 'credit-card-payment', reason: 'card-payment', merchant: 'Card bill payment', suggestedCategoryId: 'other' });
    act(() => { result.current.applySmsSync([bill], AT); });

    let outcome: ReturnType<typeof result.current.approveSms> | undefined;
    act(() => { outcome = result.current.approveSms([bill.fingerprint]); });

    expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining('more than the unpaid card amount') });
    expect(result.current.transactions).toEqual([]);
    expect(result.current.pendingSms).toHaveLength(1);
  });

  it('ignores SMS for good', () => {
    const { result } = renderHook(() => useFinance(), { wrapper: financeWrapper });
    const first = sms();
    act(() => { result.current.applySmsSync([first], AT); });
    act(() => { result.current.ignoreSms([first.fingerprint]); });
    expect(result.current.pendingSms).toEqual([]);
    expect(stored(DISMISSED_KEY)).toEqual([first.fingerprint]);

    act(() => { result.current.applySmsSync([first], AT + 1000); });
    expect(result.current.pendingSms).toEqual([]);
  });

  it('links an SMS to an existing entry and can undo the match', () => {
    const { result } = renderHook(() => useFinance(), { wrapper: financeWrapper });
    act(() => { result.current.addTransaction({ type: 'expense', amount: 500, categoryId: 'dining', note: 'Dinner', date: '2026-12-05' }); });
    const entryId = result.current.transactions[0].id;
    const first = sms({ merchant: 'PAYEE' });
    act(() => { result.current.applySmsSync([first], AT); });
    expect(result.current.pendingSms).toEqual([first]);

    act(() => { result.current.linkSmsToTransaction(first.fingerprint, entryId); });
    expect(result.current.pendingSms).toEqual([]);
    expect(result.current.transactions).toEqual([expect.objectContaining({ id: entryId, sourceSmsFingerprint: first.fingerprint })]);
    expect(result.current.linkedSms[first.fingerprint]).toMatchObject({ linkKind: 'matched', rawBody: first.rawBody });

    act(() => { result.current.unlinkSms(first.fingerprint); });
    expect(result.current.transactions[0]).not.toHaveProperty('sourceSmsFingerprint');
    expect(result.current.pendingSms).toEqual([first]);
    expect(result.current.linkedSms).toEqual({});
  });
});

describe('SmsImportContext sync', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(smsInbox.checkSmsPermission).mockResolvedValue('granted');
    vi.mocked(smsInbox.readSmsInbox).mockResolvedValue({ ok: true, messages: [] });
  });
  afterEach(() => vi.clearAllMocks());

  it('reads bank SMS, skips everything else, and saves them for review', async () => {
    vi.mocked(smsInbox.readSmsInbox).mockResolvedValue({
      ok: true,
      messages: [
        { id: '1', sender: 'AD-HDFCBK-S', body: 'Sent Rs.500.00 From HDFC Bank A/C *1234 To SWIGGY On 06/12/26 Ref 434512345678', timestamp: AT },
        { id: '2', sender: 'AD-HDFCBK-S', body: 'Your OTP is 123456. Do not share.', timestamp: AT },
        { id: '3', sender: '+919876543210', body: 'Paid Rs 200 for lunch', timestamp: AT },
      ],
    });
    const { result } = renderHook(() => ({ finance: useFinance(), sms: useSmsImport() }), { wrapper: bothWrapper });

    let outcome: Awaited<ReturnType<typeof result.current.sms.syncNow>> | undefined;
    await act(async () => { outcome = await result.current.sms.syncNow(); });

    expect(outcome).toEqual({ ok: true, counts: { added: 1, matched: 0, duplicates: 0 } });
    expect(result.current.finance.pendingSms).toEqual([expect.objectContaining({ merchant: 'SWIGGY', amount: 500, fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) })]);
    expect(result.current.finance.transactions).toEqual([]);
    expect(vi.mocked(smsInbox.readSmsInbox).mock.calls[0][0]).toBeLessThan(Date.now() - 29 * 86_400_000);
  });

  it('reports missing access and read failures without saving anything', async () => {
    const { result } = renderHook(() => ({ finance: useFinance(), sms: useSmsImport() }), { wrapper: bothWrapper });

    vi.mocked(smsInbox.checkSmsPermission).mockResolvedValue('denied');
    let denied: Awaited<ReturnType<typeof result.current.sms.syncNow>> | undefined;
    await act(async () => { denied = await result.current.sms.syncNow(); });
    expect(denied).toMatchObject({ ok: false, error: 'permission' });
    expect(smsInbox.readSmsInbox).not.toHaveBeenCalled();

    vi.mocked(smsInbox.checkSmsPermission).mockResolvedValue('granted');
    vi.mocked(smsInbox.readSmsInbox).mockResolvedValue({ ok: false, error: 'failed' });
    let failed: Awaited<ReturnType<typeof result.current.sms.syncNow>> | undefined;
    await act(async () => { failed = await result.current.sms.syncNow(); });
    expect(failed).toMatchObject({ ok: false, error: 'read-failed', message: expect.stringContaining('Your data is unchanged') });
    expect(result.current.sms.lastError).toContain('Couldn\u2019t read SMS');
    expect(localStorage.getItem(LAST_SCAN_KEY)).toBeNull();
  });

  it('syncs automatically only when SMS access is already allowed, and never asks for it', async () => {
    const { result } = renderHook(() => useSmsImport(), { wrapper: bothWrapper });

    vi.mocked(smsInbox.checkSmsPermission).mockResolvedValue('prompt');
    let skipped: Awaited<ReturnType<typeof result.current.autoSync>> | undefined;
    await act(async () => { skipped = await result.current.autoSync(); });
    expect(skipped).toBeNull();
    expect(smsInbox.requestSmsPermission).not.toHaveBeenCalled();
    expect(smsInbox.readSmsInbox).not.toHaveBeenCalled();
  });

  it('re-reads from shortly before the last sync', async () => {
    localStorage.setItem(LAST_SCAN_KEY, String(AT));
    const { result } = renderHook(() => useSmsImport(), { wrapper: bothWrapper });
    await act(async () => { await result.current.syncNow(); });
    expect(vi.mocked(smsInbox.readSmsInbox).mock.calls[0][0]).toBe(AT - 2 * 86_400_000);
  });
});
