// Persistence + trigger helpers for the Month-End Review flow.
//
// Storage: one key per month under the existing `financial-clarity:` namespace,
// e.g. `financial-clarity:month-end-review:2026-06`, valued
// `"completed:<ts>" | "skipped:<ts>" | "dismissed:<ts>"`. Absent = pending.
//
// See docs/knowledge-base/features/month-end-review.md and
// docs/knowledge-base/decisions/0002-month-end-review-flow.md.

import { Transaction, Category } from '@/lib/types';
import { addMonths, currentMonth } from '@/lib/finance-utils';
import { monthReviewKey } from '@/lib/storage/keys';
import {
  categoryKinds,
  consumptionAmount,
  isConsumptionExpense,
  isIncome,
  RESERVED_KINDS,
  savingsAmount,
  type CategoryKinds,
} from '@/lib/domain/finance-metrics';

const MAX_LOOKBACK_MONTHS = 12;

/** Minimum single-transaction amount to be considered an impulse expense. */
export const IMPULSE_MIN_AMOUNT = 500;
/** Cap on how many impulse rows we show in the analysis card. */
export const IMPULSE_MAX_ROWS = 5;
/** Cap on how many top-category rows we show. */
export const TOP_CATEGORY_ROWS = 5;
/** Number of past months averaged when suggesting a next-month budget. */
export const BUDGET_AVG_WINDOW = 3;

export type ReviewState = 'completed' | 'skipped' | 'dismissed' | 'pending';

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function safeSet(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

function reviewKey(month: string): string {
  return monthReviewKey(month);
}

export function getReviewState(month: string): ReviewState {
  const raw = safeGet(reviewKey(month));
  if (!raw) return 'pending';
  if (raw.startsWith('completed:')) return 'completed';
  if (raw.startsWith('skipped:')) return 'skipped';
  if (raw.startsWith('dismissed:')) return 'dismissed';
  return 'pending';
}

export function markReviewCompleted(month: string) {
  safeSet(reviewKey(month), `completed:${Date.now()}`);
}

export function markReviewSkipped(month: string) {
  safeSet(reviewKey(month), `skipped:${Date.now()}`);
}

export function markReviewDismissedForNow(month: string) {
  safeSet(reviewKey(month), `dismissed:${Date.now()}`);
}

/** Is `today` the last calendar day of `today.getMonth()`? */
export function isLastDayOfMonth(today: Date = new Date()): boolean {
  const test = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  return test.getDate() === 1;
}

/**
 * Returns the most recent month (YYYY-MM) that is eligible for review:
 *  - fully past OR (current month AND today is last calendar day)
 *  - has at least one transaction
 *  - review state is not "completed"
 * Skipped / dismissed months are still returned so the Dashboard banner can
 * surface them. Returns null when nothing qualifies.
 */
export function getPendingReviewMonth(
  transactions: Pick<Transaction, 'date'>[],
  today: Date = new Date(),
): string | null {
  let candidate = currentMonth();
  const currentEligible = isLastDayOfMonth(today);
  if (!currentEligible) candidate = addMonths(candidate, -1);

  for (let i = 0; i < MAX_LOOKBACK_MONTHS; i++) {
    if (getReviewState(candidate) === 'completed') return null;
    const hasTxn = transactions.some(t => t.date.startsWith(candidate));
    if (hasTxn) return candidate;
    candidate = addMonths(candidate, -1);
  }
  return null;
}

/**
 * Should we auto-open the modal on app launch? True only when the pending
 * review is fresh (pending state — user hasn't skipped or dismissed yet).
 * When user has already skipped/dismissed we only show the banner and wait
 * for an explicit tap.
 */
export function shouldAutoOpenReview(
  transactions: Pick<Transaction, 'date'>[],
  today: Date = new Date(),
): { month: string; autoOpen: boolean } | null {
  const month = getPendingReviewMonth(transactions, today);
  if (!month) return null;
  const state = getReviewState(month);
  return { month, autoOpen: state === 'pending' };
}

// ─────────────────────────────────────────────────────────────
// Analysis snapshot
// ─────────────────────────────────────────────────────────────

export interface ImpulseRow {
  id: string;
  amount: number;
  note: string;
  date: string;
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
}

export interface TopCategoryRow {
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  amount: number;
  pctOfSpend: number;
}

export interface ReviewSnapshot {
  month: string;
  income: number;
  /** Spending: needs and wants, net of refunds (commitments are separate). */
  expenses: number;
  commitments: number;
  savingsEmergency: number;
  savingsGoal: number;
  savingsTotal: number;
  netSaved: number;
  savingsRatePct: number;
  spendMoMChangePct: number | null;
  spendMoMLabel: string;
  topCategories: TopCategoryRow[];
  impulseExpenses: ImpulseRow[];
}

/**
 * Build the analysis snapshot for a given month. All money math flows
 * through the PRD §6 classification so the numbers match the Dashboard.
 */
export function computeReviewSnapshot(
  month: string,
  transactions: Transaction[],
  categories: Category[],
): ReviewSnapshot {
  const monthTxns = transactions.filter(t => t.date.startsWith(month));
  const prevMonth = addMonths(month, -1);
  const prevTxns = transactions.filter(t => t.date.startsWith(prevMonth));

  const catById = new Map(categories.map(c => [c.id, c] as const));
  const kinds = categoryKinds(categories);

  let income = 0;
  let expenses = 0;
  let commitments = 0;
  let savingsEmergency = 0;
  let savingsGoal = 0;
  let savingsOther = 0;
  const bySpend: Record<string, number> = {};

  for (const t of monthTxns) {
    if (t.savingsCorrection) continue;
    if (isIncome(t, kinds)) {
      income += t.amount;
      continue;
    }
    const saved = savingsAmount(t, kinds);
    if (saved !== 0) {
      if (t.categoryId === 'savings-emergency') savingsEmergency += saved;
      else if (t.categoryId === 'savings-goal') savingsGoal += saved;
      else savingsOther += saved;
      continue;
    }
    // Card bill payments are transfers, not spending (PRD §6; owner decision D8).
    const spent = consumptionAmount(t, kinds);
    if (spent === 0) continue;
    if (kinds.commitments.has(t.categoryId)) {
      commitments += spent;
      continue;
    }
    expenses += spent;
    bySpend[t.categoryId] = (bySpend[t.categoryId] || 0) + spent;
  }

  let prevExpenses = 0;
  for (const t of prevTxns) {
    if (!kinds.commitments.has(t.categoryId)) prevExpenses += consumptionAmount(t, kinds);
  }

  const totalSpendForPct = Object.values(bySpend).reduce((s, v) => s + Math.max(0, v), 0);
  const topCategories: TopCategoryRow[] = Object.entries(bySpend)
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_CATEGORY_ROWS)
    .map(([categoryId, amount]) => {
      const cat = catById.get(categoryId);
      return {
        categoryId,
        categoryName: cat?.name ?? 'Unknown',
        categoryIcon: cat?.icon ?? 'DollarSign',
        categoryColor: cat?.color ?? '#94A3B8',
        amount,
        pctOfSpend: totalSpendForPct > 0 ? (amount / totalSpendForPct) * 100 : 0,
      };
    });

  const impulseExpenses: ImpulseRow[] = monthTxns
    .filter(t => isConsumptionExpense(t, kinds))
    .filter(t => !kinds.commitments.has(t.categoryId))
    .filter(t => t.amount >= IMPULSE_MIN_AMOUNT)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, IMPULSE_MAX_ROWS)
    .map(t => {
      const cat = catById.get(t.categoryId);
      return {
        id: t.id,
        amount: t.amount,
        note: t.note ?? '',
        date: t.date,
        categoryId: t.categoryId,
        categoryName: cat?.name ?? 'Unknown',
        categoryIcon: cat?.icon ?? 'DollarSign',
        categoryColor: cat?.color ?? '#94A3B8',
      };
    });

  const savingsTotal = savingsEmergency + savingsGoal + savingsOther;
  const netSaved = income - expenses - commitments - savingsTotal;
  const savingsRatePct = income > 0 ? (savingsTotal / income) * 100 : 0;

  let spendMoMChangePct: number | null = null;
  let spendMoMLabel = '';
  if (prevExpenses > 0) {
    spendMoMChangePct = ((expenses - prevExpenses) / prevExpenses) * 100;
  } else if (expenses > 0) {
    spendMoMLabel = 'No spending last month';
  } else {
    spendMoMLabel = 'No spending this month';
  }

  return {
    month,
    income,
    expenses,
    commitments,
    savingsEmergency,
    savingsGoal,
    savingsTotal,
    netSaved,
    savingsRatePct,
    spendMoMChangePct,
    spendMoMLabel,
    topCategories,
    impulseExpenses,
  };
}

// ─────────────────────────────────────────────────────────────
// Budget suggestion (step 2)
// ─────────────────────────────────────────────────────────────

/**
 * Average spend for `categoryId` across the last `BUDGET_AVG_WINDOW` fully-past
 * months relative to `reviewMonth`. When `reviewMonth` is the just-ended
 * month (typical case), the window is the 3 months preceding the NEXT month
 * — i.e. reviewMonth, reviewMonth-1, reviewMonth-2. Rounded to nearest ₹100.
 * Returns `null` when the category has zero history in those months.
 *
 * Counts what the category's budget counts: net savings for a savings
 * category, consumption net of refunds otherwise (card bill payments excluded).
 */
export function suggestBudgetForCategory(
  categoryId: string,
  reviewMonth: string,
  transactions: Transaction[],
  window: number = BUDGET_AVG_WINDOW,
  kinds: CategoryKinds = RESERVED_KINDS,
): number | null {
  const nextMonth = addMonths(reviewMonth, 1);
  const amountOf = kinds.savings.has(categoryId) ? savingsAmount : consumptionAmount;
  let totalSpend = 0;
  let monthsWithHistory = 0;

  for (let i = 1; i <= window; i++) {
    const m = addMonths(nextMonth, -i);
    let monthSpend = 0;
    let sawAny = false;
    for (const t of transactions) {
      if (t.categoryId !== categoryId) continue;
      if (!t.date.startsWith(m)) continue;
      const amount = amountOf(t, kinds);
      if (amount === 0) continue;
      monthSpend += amount;
      sawAny = true;
    }
    if (sawAny) {
      totalSpend += monthSpend;
      monthsWithHistory += 1;
    }
  }

  if (monthsWithHistory === 0) return null;
  const avg = Math.max(0, totalSpend / monthsWithHistory);
  return Math.round(avg / 100) * 100;
}
