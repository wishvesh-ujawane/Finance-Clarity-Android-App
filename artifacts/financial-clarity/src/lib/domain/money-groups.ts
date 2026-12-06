/**
 * Needs, wants, commitments, and savings (PRD §6, D12). Every outflow
 * category belongs to exactly one group:
 * - commitment categories → commitments (fixed outflows, not spending)
 * - savings categories → savings (outflows, not spending)
 * - expense and `both` categories → needs or wants (spending)
 * Spending is needs plus wants, so it equals `totalDayToDay`.
 * Pure: no React, no storage.
 */
import type { Category, SpendingGroup } from '@/lib/types';
import {
  categoryKinds,
  consumptionAmount,
  savingsAmount,
  type CategoryKinds,
  type MetricOptions,
  type MetricTransaction,
} from './finance-metrics';
import { isInMonth } from './periods';

export type MoneyGroup = SpendingGroup | 'commitments' | 'savings';

export const MONEY_GROUP_LABEL: Record<MoneyGroup, string> = {
  needs: 'Needs',
  wants: 'Wants',
  commitments: 'Commitments',
  savings: 'Savings',
};

/** Groups for the built-in categories when the user has not chosen one. */
const DEFAULT_SPENDING_GROUP: Record<string, SpendingGroup> = {
  groceries: 'needs',
  rent: 'needs',
  transport: 'needs',
  health: 'needs',
  leisure: 'wants',
  dining: 'wants',
  other: 'wants',
  '_adjustment-missed-spend': 'wants',
};

type GroupedCategory = Pick<Category, 'id' | 'type'> & { group?: SpendingGroup };

/** Needs or wants for a spending category. Unknown categories count as needs. */
export function spendingGroupOf(category: Pick<Category, 'id'> & { group?: SpendingGroup } | undefined): SpendingGroup {
  if (!category) return 'needs';
  return category.group ?? DEFAULT_SPENDING_GROUP[category.id] ?? 'needs';
}

/** The group an outflow category belongs to, or `null` for income categories. */
export function moneyGroupOf(category: GroupedCategory | undefined): MoneyGroup | null {
  if (!category) return 'needs';
  if (category.type === 'income') return null;
  if (category.type === 'commitment') return 'commitments';
  if (category.type === 'savings') return 'savings';
  return spendingGroupOf(category);
}

export type GroupTotals = Record<MoneyGroup, number>;

/**
 * One month's outflow by group. Needs plus wants equals `totalDayToDay`,
 * commitments equals `totalCommitments`, and savings equals
 * `totalSavingsContributions` for the same month and options.
 */
export function groupTotals(
  transactions: readonly MetricTransaction[],
  categories: readonly GroupedCategory[],
  month: string,
  opts?: MetricOptions,
): GroupTotals {
  const kinds = opts?.kinds ?? categoryKinds(categories);
  const totals: GroupTotals = { needs: 0, wants: 0, commitments: 0, savings: 0 };
  const byId = new Map(categories.map(c => [c.id, c] as const));
  for (const tx of transactions) {
    if (!isInMonth(tx.date, month)) continue;
    if (opts?.through !== undefined && tx.date > opts.through) continue;
    addToGroups(totals, tx, byId, kinds);
  }
  return totals;
}

function addToGroups(
  totals: GroupTotals,
  tx: MetricTransaction,
  byId: ReadonlyMap<string, GroupedCategory>,
  kinds: CategoryKinds,
) {
  const saved = savingsAmount(tx, kinds);
  if (saved !== 0) {
    totals.savings += saved;
    return;
  }
  const spent = consumptionAmount(tx, kinds);
  if (spent === 0) return;
  if (kinds.commitments.has(tx.categoryId)) totals.commitments += spent;
  else totals[spendingGroupOf(byId.get(tx.categoryId))] += spent;
}

/** Spending (needs plus wants) dated from `startDate` to `endDate` inclusive. */
export function spendingBetween(
  transactions: readonly MetricTransaction[],
  categories: readonly GroupedCategory[],
  startDate: string,
  endDate: string,
  opts?: MetricOptions,
): number {
  const kinds = opts?.kinds ?? categoryKinds(categories);
  let total = 0;
  for (const tx of transactions) {
    if (tx.date < startDate || tx.date > endDate) continue;
    if (kinds.commitments.has(tx.categoryId)) continue;
    total += consumptionAmount(tx, kinds);
  }
  return total;
}
