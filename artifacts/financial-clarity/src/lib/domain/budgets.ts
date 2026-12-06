/**
 * Budget rules (PRD FR-05). The monthly summary groups budgets by money
 * group: needs, wants, commitments, and savings. Copying sets limits in the
 * target month (PRD §6 "Budget copying"); it never moves money and never
 * touches spending.
 */
import type { Budget, Category } from '@/lib/types';
import {
  categoryKinds,
  categorySpent,
  consumptionAmount,
  savingsAmount,
  type MetricTransaction,
} from './finance-metrics';
import { moneyGroupOf, spendingGroupOf, type MoneyGroup } from './money-groups';
import { isInMonth } from './periods';

export type BudgetBucketKey = MoneyGroup;

export interface BudgetBucket {
  /** Sum of the limits set in this bucket for the month. */
  limit: number;
  /** Amount counted against those limits (same rule as each budget card). */
  spent: number;
  /** Amount in this bucket's categories that have no budget this month. */
  unbudgeted: number;
  /** Number of budgets in this bucket. */
  count: number;
}

export type BudgetSummary = Record<BudgetBucketKey, BudgetBucket>;

type BudgetCategory = Pick<Category, 'id' | 'type' | 'group'>;

function bucketFor(category: BudgetCategory | undefined): BudgetBucketKey {
  return moneyGroupOf(category) ?? 'needs';
}

/**
 * One month's budgets split into needs, wants, commitments, and savings. The
 * Budgets screen and Analysis both read this, so they always show the same
 * numbers. For each bucket, `spent + unbudgeted` equals that group's total
 * for the month (`groupTotals`).
 */
export function budgetSummary(
  transactions: readonly MetricTransaction[],
  categories: readonly BudgetCategory[],
  budgets: readonly Budget[],
  month: string,
): BudgetSummary {
  const empty = (): BudgetBucket => ({ limit: 0, spent: 0, unbudgeted: 0, count: 0 });
  const summary: BudgetSummary = { needs: empty(), wants: empty(), commitments: empty(), savings: empty() };
  const kinds = categoryKinds(categories);
  const categoryById = new Map(categories.map(c => [c.id, c] as const));
  const budgeted = new Set<string>();

  for (const b of budgets) {
    if (b.month !== month) continue;
    const bucket = summary[bucketFor(categoryById.get(b.categoryId))];
    bucket.limit += b.limit;
    bucket.count += 1;
    if (budgeted.has(b.categoryId)) continue;
    budgeted.add(b.categoryId);
    bucket.spent += categorySpent(transactions, b.categoryId, month, { kinds });
  }

  for (const tx of transactions) {
    if (!isInMonth(tx.date, month) || budgeted.has(tx.categoryId)) continue;
    const saved = savingsAmount(tx, kinds);
    if (saved !== 0) {
      summary.savings.unbudgeted += saved;
      continue;
    }
    const spent = consumptionAmount(tx, kinds);
    if (spent === 0) continue;
    const key = kinds.commitments.has(tx.categoryId) ? 'commitments' : spendingGroupOf(categoryById.get(tx.categoryId));
    summary[key].unbudgeted += spent;
  }
  return summary;
}

export interface BudgetCopyPlan {
  /** Source limits that create a new budget in the target month. */
  created: Array<{ categoryId: string; limit: number }>;
  /** Target budgets whose limit is replaced by the source limit. */
  overwritten: Array<{ budgetId: string; categoryId: string; previousLimit: number; limit: number }>;
  /** Target budgets that already have the same limit. */
  unchanged: number;
  /** Target budgets for categories not in the source month; they are kept. */
  keptInTarget: number;
  /** Source categories that are inactive and have no target budget, so nothing is created. */
  skippedInactive: string[];
}

export function planBudgetCopy(
  budgets: readonly Budget[],
  categories: ReadonlyArray<Pick<Category, 'id' | 'active'>>,
  fromMonth: string,
  toMonth: string,
): BudgetCopyPlan {
  const plan: BudgetCopyPlan = { created: [], overwritten: [], unchanged: 0, keptInTarget: 0, skippedInactive: [] };
  if (fromMonth === toMonth) return plan;
  const source = budgets.filter(b => b.month === fromMonth);
  const target = budgets.filter(b => b.month === toMonth);
  const sourceIds = new Set(source.map(b => b.categoryId));
  const categoryById = new Map(categories.map(c => [c.id, c] as const));

  for (const s of source) {
    const existing = target.find(t => t.categoryId === s.categoryId);
    if (existing) {
      if (existing.limit === s.limit) plan.unchanged += 1;
      else plan.overwritten.push({ budgetId: existing.id, categoryId: s.categoryId, previousLimit: existing.limit, limit: s.limit });
      continue;
    }
    const category = categoryById.get(s.categoryId);
    if (category && category.active === false) {
      plan.skippedInactive.push(s.categoryId);
      continue;
    }
    plan.created.push({ categoryId: s.categoryId, limit: s.limit });
  }
  plan.keptInTarget = target.filter(t => !sourceIds.has(t.categoryId)).length;
  return plan;
}

/** The budgets after applying `plan`; `newId` supplies IDs for created budgets. */
export function applyBudgetCopy(budgets: readonly Budget[], plan: BudgetCopyPlan, toMonth: string, newId: () => string): Budget[] {
  const limits = new Map(plan.overwritten.map(o => [o.budgetId, o.limit] as const));
  return [
    ...budgets.map(b => (limits.has(b.id) ? { ...b, limit: limits.get(b.id) as number } : b)),
    ...plan.created.map(c => ({ id: newId(), categoryId: c.categoryId, limit: c.limit, month: toMonth })),
  ];
}

export function budgetCopyCount(plan: BudgetCopyPlan): number {
  return plan.created.length + plan.overwritten.length + plan.unchanged;
}
