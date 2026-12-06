import { addMonths, currentMonth, localDateStr } from '@/lib/domain/periods';
import {
  totalIncome,
  type CategoryKinds,
  type MetricTransaction,
} from '@/lib/domain/finance-metrics';
import { spendingBetween } from '@/lib/domain/money-groups';
import type { Category } from '@/lib/types';
import { formatMonthShort } from '@/lib/format';

export const shiftMonth = addMonths;

export function getLastNMonths(endMonth: string, count: number): string[] {
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    months.push(shiftMonth(endMonth, -i));
  }
  return months;
}

export const monthLabel = formatMonthShort;

export function getBudgetPill(pct: number) {
  if (pct > 100) {
    return { label: 'Over budget', className: 'bg-red-500/15 text-red-600 dark:text-red-400' };
  }
  // One warning threshold everywhere (DESIGN §5.9, G5).
  if (pct >= 75) {
    return { label: 'Watch', className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' };
  }
  return { label: 'On track', className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' };
}

/** Income in `month` (PRD §6); refunds and money moved back from savings are not income. */
export function getMonthIncome(transactions: readonly MetricTransaction[], month: string, kinds?: CategoryKinds) {
  return totalIncome(transactions, month, { kinds });
}

export const getMonthKey = currentMonth;

export function startOfWeekMonday(date: Date) {
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setDate(start.getDate() + diff);
  return start;
}

export function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Spending (needs + wants) dated from `start` to `end`, both inclusive local days. */
export function getDateRangeExpenseTotal(
  transactions: readonly MetricTransaction[],
  categories: ReadonlyArray<Pick<Category, 'id' | 'type' | 'group'>>,
  start: Date,
  end: Date,
  kinds?: CategoryKinds,
) {
  return spendingBetween(transactions, categories, localDateStr(start), localDateStr(end), { kinds });
}
