import { describe, expect, it } from 'vitest';
import type { Category, ParsedSms, Transaction } from '@/lib/types';
import {
  HANDLED_SMS_KEEP_DAYS,
  MAX_DISMISSED_FINGERPRINTS,
  findSmsMatch,
  planSmsSync,
  smsToTransaction,
  type SmsState,
} from '../reconcile';

const AT = new Date(2026, 11, 6, 10, 30).getTime();
const NOW = AT + 60_000;
const EMPTY: SmsState = { pending: [], dismissed: [], linked: {} };

let seq = 0;
function sms(overrides: Partial<ParsedSms> = {}): ParsedSms {
  seq += 1;
  return {
    smsId: `s${seq}`, fingerprint: `fp-${seq}`, senderId: 'HDFCBK', amount: 500, direction: 'debit',
    merchant: 'SWIGGY', accountTail: '1234', paymentMethod: 'bank', txnRef: null, timestamp: AT,
    dateISO: '2026-12-06', suggestedCategoryId: 'dining', reason: 'purchase', rawBody: `Synthetic SMS ${seq}`,
    ...overrides,
  };
}

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return { id: 'tx-1', type: 'expense', amount: 500, categoryId: 'dining', note: 'Dinner', date: '2026-12-06', ...overrides };
}

const CATEGORIES: Category[] = [
  { id: 'dining', name: 'Dining', icon: 'Utensils', color: '#F97316', type: 'expense', active: true },
  { id: 'leisure', name: 'Leisure', icon: 'Smile', color: '#F59E0B', type: 'expense', active: false },
  { id: 'salary', name: 'Salary', icon: 'Briefcase', color: '#10B981', type: 'income', active: true },
  { id: 'other', name: 'Other', icon: 'Receipt', color: '#94A3B8', type: 'expense', active: true },
  { id: 'other-income', name: 'Other Income', icon: 'Banknote', color: '#22C55E', type: 'income', active: true },
];

describe('planSmsSync', () => {
  it('puts new SMS up for review, newest first, and a repeat sync changes nothing', () => {
    const older = sms({ timestamp: AT - 3_600_000, txnRef: 'R1' });
    const newer = sms({ txnRef: 'R2' });
    const first = planSmsSync([older, newer], EMPTY, [], NOW);
    expect(first.pending.map(s => s.fingerprint)).toEqual([newer.fingerprint, older.fingerprint]);
    expect(first).toMatchObject({ added: 2, matched: 0, duplicates: 0, transactions: null });

    const again = planSmsSync([older, newer], first, [], NOW);
    expect(again).toMatchObject({ added: 0, matched: 0, duplicates: 0 });
    expect(again.pending).toEqual(first.pending);
  });

  it('skips SMS that were ignored, matched, or already added', () => {
    const ignored = sms();
    const matched = sms();
    const added = sms();
    const plan = planSmsSync(
      [ignored, matched, added],
      { pending: [], dismissed: [ignored.fingerprint], linked: { [matched.fingerprint]: { ...matched, linkKind: 'matched' } } },
      [tx({ id: 'other', sourceSmsFingerprint: added.fingerprint })],
      NOW,
    );
    expect(plan).toMatchObject({ added: 0, matched: 0, duplicates: 0, pending: [] });
  });

  it('ignores duplicates automatically: same reference, resent SMS, and both sides of a card bill payment', () => {
    const original = sms({ txnRef: 'UPI123456' });
    const sameRef = sms({ senderId: 'HDFCBN', txnRef: 'UPI123456', rawBody: 'Different text' });
    const resent = sms({ rawBody: original.rawBody, timestamp: AT + 5 * 60_000 });
    const cardSide = sms({ senderId: 'SBICRD', amount: 15000, paymentMethod: 'credit-card-payment', reason: 'card-payment', merchant: 'Card bill payment' });
    const bankSide = sms({ senderId: 'SBIINB', amount: 15000, paymentMethod: 'credit-card-payment', reason: 'card-payment', merchant: 'Card bill payment', dateISO: '2026-12-07', timestamp: AT + 86_400_000 });

    const plan = planSmsSync([original, sameRef, resent, cardSide, bankSide], EMPTY, [], NOW);

    expect(plan.pending.map(s => s.fingerprint).sort()).toEqual([cardSide.fingerprint, original.fingerprint].sort());
    expect(plan.duplicates).toBe(3);
    expect(plan.dismissed).toEqual(expect.arrayContaining([sameRef.fingerprint, resent.fingerprint, bankSide.fingerprint]));
  });

  it('keeps two real purchases of the same amount', () => {
    const plan = planSmsSync([sms({ txnRef: 'A111111' }), sms({ txnRef: 'B222222' })], EMPTY, [], NOW);
    expect(plan.added).toBe(2);
  });

  it('links an SMS to the entry the user already added instead of adding a new one', () => {
    const incoming = sms({ merchant: 'Swiggy Instamart' });
    const manual = tx({ note: 'Swiggy dinner', date: '2026-12-05' });
    const plan = planSmsSync([incoming], EMPTY, [manual], NOW);

    expect(plan).toMatchObject({ added: 0, matched: 1, pending: [] });
    expect(plan.transactions).toEqual([{ ...manual, sourceSmsFingerprint: incoming.fingerprint }]);
    expect(plan.linked[incoming.fingerprint]).toMatchObject({ linkKind: 'matched' });
  });

  it('matches one entry to one SMS only', () => {
    const plan = planSmsSync([sms({ txnRef: 'A111111' }), sms({ txnRef: 'B222222' })], EMPTY, [tx()], NOW);
    expect(plan).toMatchObject({ matched: 1, added: 1 });
  });

  it('drops handled SMS older than the keep window and caps ignored fingerprints', () => {
    const old = sms({ timestamp: NOW - (HANDLED_SMS_KEEP_DAYS + 1) * 86_400_000 });
    const dismissed = Array.from({ length: MAX_DISMISSED_FINGERPRINTS }, (_, i) => `old-${i}`);
    const dup = sms({ txnRef: 'SAME99' });
    const plan = planSmsSync(
      [dup, sms({ txnRef: 'SAME99' })],
      { pending: [], dismissed, linked: { [old.fingerprint]: { ...old, linkKind: 'added' } } },
      [],
      NOW,
    );
    expect(plan.linked).toEqual({});
    expect(plan.dismissed).toHaveLength(MAX_DISMISSED_FINGERPRINTS);
    expect(plan.dismissed[0]).toBe('old-1');
  });
});

describe('findSmsMatch', () => {
  it('asks the user when the match is not certain', () => {
    const incoming = sms({ merchant: 'PAYEE' });
    expect(findSmsMatch(incoming, [tx({ date: '2026-12-05' })])).toEqual({ kind: 'possible', transactionIds: ['tx-1'] });
    expect(findSmsMatch(incoming, [tx({ id: 'a' }), tx({ id: 'b' })])).toEqual({ kind: 'possible', transactionIds: ['a', 'b'] });
  });

  it('never matches cash entries, the other direction, bill payments to purchases, or entries two days away', () => {
    const incoming = sms();
    expect(findSmsMatch(incoming, [
      tx({ id: 'cash', paymentMethod: 'cash' }),
      tx({ id: 'income', type: 'income' }),
      tx({ id: 'bill', paymentMethod: 'credit-card-payment' }),
      tx({ id: 'far', date: '2026-12-04' }),
      tx({ id: 'linked', sourceSmsFingerprint: 'fp-other' }),
    ])).toEqual({ kind: 'none' });
  });
});

describe('smsToTransaction', () => {
  it('uses an active suggested category and keeps the SMS link', () => {
    const incoming = sms();
    expect(smsToTransaction(incoming, CATEGORIES)).toEqual({
      type: 'expense', amount: 500, categoryId: 'dining', note: 'SWIGGY', date: '2026-12-06',
      paymentMethod: 'bank', merchant: 'SWIGGY', sourceSmsFingerprint: incoming.fingerprint,
    });
  });

  it('falls back to Other when the suggestion is inactive or does not fit', () => {
    expect(smsToTransaction(sms({ suggestedCategoryId: 'leisure' }), CATEGORIES).categoryId).toBe('other');
    expect(smsToTransaction(sms({ direction: 'credit', reason: 'transfer', suggestedCategoryId: 'dining', merchant: null }), CATEGORIES))
      .toMatchObject({ type: 'income', categoryId: 'other-income', note: 'Money received', paymentMethod: 'bank' });
  });

  it('adds refunds as money back in a spending category and card bills as bill payments', () => {
    expect(smsToTransaction(sms({ direction: 'credit', reason: 'refund', suggestedCategoryId: null }), CATEGORIES))
      .toMatchObject({ type: 'income', categoryId: 'other' });
    expect(smsToTransaction(sms({ paymentMethod: 'credit-card-payment', reason: 'card-payment', merchant: 'Card bill payment', suggestedCategoryId: 'other' }), CATEGORIES))
      .toMatchObject({ type: 'expense', categoryId: 'other', note: 'Card bill payment', paymentMethod: 'credit-card-payment' });
  });
});
