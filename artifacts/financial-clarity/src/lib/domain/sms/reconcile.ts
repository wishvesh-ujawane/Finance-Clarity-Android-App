/**
 * SMS reconciliation and duplicate handling (PRD FR-10). Pure functions:
 * the context supplies current state and saves the result.
 *
 * - A **duplicate** is a second SMS for the same money movement (resent SMS,
 *   same bank reference, or the bank and card SMS for one card bill
 *   payment). Duplicates are handled automatically and never shown.
 * - A **strong match** is an entry the user already added for the same
 *   money movement. The SMS is linked to it; no new entry is made.
 * - A **possible match** needs the user to decide; the SMS stays pending.
 */
import type { Category, ParsedSms, Transaction } from '@/lib/types';
import { isCategoryActive } from '@/lib/category-rules';
import { daysBetween } from '../periods';

/** Handled SMS older than this are dropped from the linked list (their entries keep the fingerprint). */
export const HANDLED_SMS_KEEP_DAYS = 90;
/** Most recent ignored fingerprints kept, so storage cannot grow without limit. */
export const MAX_DISMISSED_FINGERPRINTS = 3000;
const DAY_MS = 86_400_000;
const RESEND_WINDOW_MS = 30 * 60_000;

export interface SmsState {
  pending: ParsedSms[];
  dismissed: string[];
  linked: Record<string, ParsedSms>;
}

export type SmsMatch =
  | { kind: 'none' }
  | { kind: 'strong'; transactionId: string }
  | { kind: 'possible'; transactionIds: string[] };

const COMMON_WORDS = new Set(['the', 'and', 'pvt', 'ltd', 'limited', 'private', 'india', 'payment', 'bank', 'upi', 'card', 'bill', 'store', 'stores']);

function paise(amount: number): number {
  return Math.round(amount * 100);
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length >= 3 && !COMMON_WORDS.has(word));
}

function sameMoneyDirection(sms: ParsedSms, tx: Transaction): boolean {
  return sms.direction === 'debit' ? tx.type === 'expense' : tx.type === 'income';
}

/** Whether a manual entry's payment method can describe the same movement as the SMS. */
function compatibleMethod(sms: ParsedSms, tx: Transaction): boolean {
  if (sms.paymentMethod === 'credit-card-payment') return tx.paymentMethod === 'credit-card-payment';
  if (tx.paymentMethod === 'credit-card-payment' || tx.paymentMethod === 'cash') return false;
  if (sms.paymentMethod === 'credit-card') return tx.paymentMethod !== 'bank';
  return tx.paymentMethod !== 'credit-card';
}

function namesOverlap(sms: ParsedSms, tx: Transaction): boolean {
  if (!sms.merchant) return false;
  const txWords = new Set(words(`${tx.note} ${tx.merchant ?? ''}`));
  return words(sms.merchant).some(word => txWords.has(word));
}

/**
 * Finds an entry the user already added for this SMS: same amount, same
 * direction, a compatible payment method, and a date within a day (three
 * days for card bill payments). Entries already tied to an SMS, savings
 * corrections, and reconciliation adjustments are never matched.
 */
export function findSmsMatch(
  sms: ParsedSms,
  transactions: readonly Transaction[],
  claimed: ReadonlySet<string> = new Set(),
): SmsMatch {
  const window = sms.reason === 'card-payment' ? 3 : 1;
  const candidates = transactions.filter(tx =>
    !tx.sourceSmsFingerprint &&
    !claimed.has(tx.id) &&
    !tx.savingsCorrection &&
    !tx.categoryId.startsWith('_adjustment') &&
    paise(tx.amount) === paise(sms.amount) &&
    sameMoneyDirection(sms, tx) &&
    compatibleMethod(sms, tx) &&
    Math.abs(daysBetween(sms.dateISO, tx.date)) <= window,
  );
  if (candidates.length === 0) return { kind: 'none' };

  const byName = candidates.filter(tx => namesOverlap(sms, tx));
  if (byName.length === 1) return { kind: 'strong', transactionId: byName[0].id };
  if (candidates.length === 1 && candidates[0].date === sms.dateISO) {
    return { kind: 'strong', transactionId: candidates[0].id };
  }
  const nearestFirst = [...candidates].sort((a, b) =>
    Math.abs(daysBetween(sms.dateISO, a.date)) - Math.abs(daysBetween(sms.dateISO, b.date)) || a.id.localeCompare(b.id));
  return { kind: 'possible', transactionIds: nearestFirst.map(tx => tx.id) };
}

function normalizedBody(body: string): string {
  return body.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** True when `sms` reports the same money movement as an SMS already seen. */
export function isDuplicateSms(sms: ParsedSms, seen: readonly ParsedSms[]): boolean {
  return seen.some(other => {
    if (other.fingerprint === sms.fingerprint) return true;
    if (sms.txnRef && other.txnRef === sms.txnRef && other.direction === sms.direction) return true;
    const body = normalizedBody(sms.rawBody);
    if (body && other.senderId === sms.senderId && normalizedBody(other.rawBody) === body &&
      Math.abs(other.timestamp - sms.timestamp) <= RESEND_WINDOW_MS) return true;
    // The bank's debit SMS and the card issuer's "payment received" SMS describe one bill payment.
    return sms.reason === 'card-payment' && other.reason === 'card-payment' &&
      paise(other.amount) === paise(sms.amount) && Math.abs(daysBetween(sms.dateISO, other.dateISO)) <= 2;
  });
}

export interface SmsSyncPlan extends SmsState {
  /** Updated transactions when any were linked, otherwise `null`. */
  transactions: Transaction[] | null;
  added: number;
  matched: number;
  duplicates: number;
}

/**
 * Folds newly read SMS into the stored state. Already-known fingerprints are
 * skipped, duplicates are ignored, strong matches are linked, and the rest
 * wait for approval. Repeating a sync with the same SMS changes nothing.
 */
export function planSmsSync(
  incoming: readonly ParsedSms[],
  state: SmsState,
  transactions: readonly Transaction[],
  nowMs: number,
): SmsSyncPlan {
  const known = new Set<string>([
    ...state.pending.map(sms => sms.fingerprint),
    ...state.dismissed,
    ...Object.keys(state.linked),
  ]);
  for (const tx of transactions) if (tx.sourceSmsFingerprint) known.add(tx.sourceSmsFingerprint);

  const seen: ParsedSms[] = [...state.pending, ...Object.values(state.linked)];
  const pending = [...state.pending];
  const dismissed = [...state.dismissed];
  const linked = { ...state.linked };
  const claimed = new Set<string>();
  const links = new Map<string, string>();
  let added = 0;
  let matched = 0;
  let duplicates = 0;

  for (const sms of [...incoming].sort((a, b) => a.timestamp - b.timestamp)) {
    if (known.has(sms.fingerprint)) continue;
    known.add(sms.fingerprint);
    if (isDuplicateSms(sms, seen)) {
      dismissed.push(sms.fingerprint);
      duplicates += 1;
      continue;
    }
    seen.push(sms);
    const match = findSmsMatch(sms, transactions, claimed);
    if (match.kind === 'strong') {
      claimed.add(match.transactionId);
      links.set(match.transactionId, sms.fingerprint);
      linked[sms.fingerprint] = { ...sms, linkKind: 'matched' };
      matched += 1;
    } else {
      pending.unshift(sms);
      added += 1;
    }
  }

  const keepAfter = nowMs - HANDLED_SMS_KEEP_DAYS * DAY_MS;
  for (const [fingerprint, sms] of Object.entries(linked)) {
    if (sms.timestamp < keepAfter) delete linked[fingerprint];
  }

  return {
    pending,
    dismissed: dismissed.slice(-MAX_DISMISSED_FINGERPRINTS),
    linked,
    transactions: links.size === 0
      ? null
      : transactions.map(tx => (links.has(tx.id) ? { ...tx, sourceSmsFingerprint: links.get(tx.id) } : tx)),
    added,
    matched,
    duplicates,
  };
}

/** Short title for an SMS: the payee when known, otherwise what kind of movement it was. */
export function smsTitle(sms: Pick<ParsedSms, 'merchant' | 'direction' | 'paymentMethod' | 'reason'>): string {
  if (sms.merchant) return sms.merchant;
  if (sms.reason === 'refund') return 'Refund';
  if (sms.direction === 'credit') return 'Money received';
  return sms.paymentMethod === 'credit-card' ? 'Card purchase' : 'Bank payment';
}

function fitsCategory(sms: ParsedSms, category: Category): boolean {
  if (sms.direction === 'credit' && sms.reason !== 'refund') return category.type === 'income' || category.type === 'both';
  if (sms.reason === 'refund') return category.type === 'expense' || category.type === 'commitment';
  return category.type !== 'income';
}

/**
 * The entry an SMS becomes when approved without edits. Uses the suggested
 * category when it exists, is active, and fits; otherwise the "Other"
 * fallbacks, which are always active (DATABASE §6.2).
 */
export function smsToTransaction(sms: ParsedSms, categories: readonly Category[]): Omit<Transaction, 'id'> {
  const suggested = categories.find(c => c.id === sms.suggestedCategoryId);
  const fallback = sms.direction === 'credit' && sms.reason !== 'refund' ? 'other-income' : 'other';
  const categoryId = suggested && isCategoryActive(suggested) && !suggested.id.startsWith('_adjustment') && fitsCategory(sms, suggested)
    ? suggested.id
    : fallback;
  const tx: Omit<Transaction, 'id'> = {
    type: sms.direction === 'debit' ? 'expense' : 'income',
    amount: sms.amount,
    categoryId,
    note: smsTitle(sms),
    date: sms.dateISO,
    paymentMethod: sms.direction === 'debit' ? sms.paymentMethod : 'bank',
    sourceSmsFingerprint: sms.fingerprint,
  };
  if (sms.merchant) tx.merchant = sms.merchant;
  return tx;
}
