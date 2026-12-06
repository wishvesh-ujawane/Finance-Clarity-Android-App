/**
 * Analysis selectors (PRD FR-08). Built on the PRD §6 classification so the
 * Analysis tabs agree with the Dashboard, Budgets, and Transactions screens.
 */
import {
  consumptionAmount,
  consumptionByCategory,
  consumptionByCategoryBetween,
  isConsumptionExpense,
  isIncome,
  isRefund,
  savingsAmount,
  RESERVED_KINDS,
  type CategoryKinds,
  type MetricTransaction,
} from './finance-metrics';
import { isInMonth, monthOf } from './periods';

/**
 * Spendable balance through `today`: income minus consumption minus savings
 * contributions (net of money moved back). Savings set aside are not
 * spendable; card bill payments are transfers and are not counted (their
 * purchases already were). Refunds add back.
 */
export function spendableBalance(
  transactions: readonly MetricTransaction[],
  today: string,
  kinds: CategoryKinds = RESERVED_KINDS,
): number {
  let balance = 0;
  for (const tx of transactions) {
    if (tx.date > today) continue;
    if (tx.savingsCorrection === 'transfer') balance += tx.amount;
    else if (isIncome(tx, kinds)) balance += tx.amount;
    else balance -= consumptionAmount(tx, kinds) + savingsAmount(tx, kinds);
  }
  return balance;
}

/** Consumption and savings contributions dated after `today` within `month` (for example scheduled bills). */
export function futureOutflow(
  transactions: readonly MetricTransaction[],
  month: string,
  today: string,
  kinds: CategoryKinds = RESERVED_KINDS,
): number {
  let total = 0;
  for (const tx of transactions) {
    if (!isInMonth(tx.date, month) || tx.date <= today) continue;
    total += consumptionAmount(tx, kinds) + savingsAmount(tx, kinds);
  }
  return total;
}

/**
 * Consumption entries (and refunds) in `month` grouped by day of month.
 * Pass `exclude` to leave out categories, for example commitments.
 */
export function consumptionByDay<T extends MetricTransaction>(
  transactions: readonly T[],
  month: string,
  kinds: CategoryKinds = RESERVED_KINDS,
  exclude?: ReadonlySet<string>,
): Record<number, { total: number; txns: T[] }> {
  const days: Record<number, { total: number; txns: T[] }> = {};
  for (const tx of transactions) {
    if (!isInMonth(tx.date, month) || exclude?.has(tx.categoryId)) continue;
    if (!isConsumptionExpense(tx, kinds) && !isRefund(tx, kinds)) continue;
    const day = Number(tx.date.slice(8, 10));
    days[day] ??= { total: 0, txns: [] };
    days[day].total += consumptionAmount(tx, kinds);
    days[day].txns.push(tx);
  }
  return days;
}

/** Inclusive `YYYY-MM-DD` date range. */
export interface DateRange {
  start: string;
  end: string;
}

export interface CategorySpendChange {
  categoryId: string;
  current: number;
  previous: number;
  /** current − previous. Positive means more was spent. */
  change: number;
  /** Change as a percentage of `previous`; null when `previous` is 0. */
  changePct: number | null;
}

/**
 * Consumption per category in `current` compared with `previous`, sorted by
 * change (largest increase first). Categories with no change are left out.
 * Pass `exclude` to leave out categories, for example commitments.
 */
export function categorySpendChanges(
  transactions: readonly MetricTransaction[],
  current: DateRange,
  previous: DateRange,
  kinds: CategoryKinds = RESERVED_KINDS,
  exclude?: ReadonlySet<string>,
): CategorySpendChange[] {
  const now = consumptionByCategoryBetween(transactions, current.start, current.end, { kinds });
  const before = consumptionByCategoryBetween(transactions, previous.start, previous.end, { kinds });
  const ids = new Set([...Object.keys(now), ...Object.keys(before)]);
  const rows: CategorySpendChange[] = [];
  for (const categoryId of ids) {
    if (exclude?.has(categoryId)) continue;
    const cur = now[categoryId] ?? 0;
    const prev = before[categoryId] ?? 0;
    const change = cur - prev;
    if (change === 0) continue;
    rows.push({ categoryId, current: cur, previous: prev, change, changePct: prev > 0 ? (change / prev) * 100 : null });
  }
  return rows.sort((a, b) => b.change - a.change);
}

export interface CategoryTrend {
  /** Top categories by total consumption across `months`, largest first. */
  categoryIds: string[];
  /** One row per month: consumption for each top category (0 when none). */
  points: Array<{ month: string; values: Record<string, number> }>;
  /** Total per top category across `months`. */
  totals: Record<string, number>;
}

/** Monthly consumption for the `limit` largest categories across `months`. */
export function topCategoryTrend(
  transactions: readonly MetricTransaction[],
  months: readonly string[],
  limit = 5,
  kinds: CategoryKinds = RESERVED_KINDS,
  exclude?: ReadonlySet<string>,
): CategoryTrend {
  const perMonth = months.map(month => ({ month, byCategory: consumptionByCategory(transactions, month, { kinds }) }));
  const totals: Record<string, number> = {};
  for (const { byCategory } of perMonth) {
    for (const [id, amount] of Object.entries(byCategory)) {
      if (exclude?.has(id)) continue;
      totals[id] = (totals[id] ?? 0) + amount;
    }
  }
  const categoryIds = Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
  return {
    categoryIds,
    points: perMonth.map(({ month, byCategory }) => ({
      month,
      values: Object.fromEntries(categoryIds.map(id => [id, byCategory[id] ?? 0])),
    })),
    totals: Object.fromEntries(categoryIds.map(id => [id, totals[id]])),
  };
}

/**
 * Months before `month` that contain at least one entry. Forecasts need at
 * least one such month; otherwise they show "insufficient history".
 */
export function monthsOfHistoryBefore(transactions: readonly MetricTransaction[], month: string): number {
  return new Set(transactions.map(tx => monthOf(tx.date)).filter(m => m < month)).size;
}
