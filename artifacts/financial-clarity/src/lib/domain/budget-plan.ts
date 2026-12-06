/**
 * Take-home budget plans and presets (PRD FR-05, D12). A plan starts from the
 * month's take-home pay. Commitments come off first, then the preset's
 * savings share; what is left is spendable and splits into needs and wants.
 * Each group's amount is shared across its categories by their spending in
 * the previous months. Carry-forward and savings already held are never
 * part of the plan.
 * Pure: no React, no storage.
 */
import { SYSTEM_ADJUSTMENT_CATEGORY_IDS, type Budget, type BudgetPlan, type Category, type RecurringExpense } from '@/lib/types';
import { categoryKinds, categorySpent, totalIncome, type MetricTransaction } from './finance-metrics';
import { moneyGroupOf, type MoneyGroup } from './money-groups';
import { addMonths } from './periods';

export interface BudgetPreset {
  id: string;
  label: string;
  /** Share of take-home put into savings, in percent. */
  savingsPct: number;
  /** Share of spendable money given to needs, in percent; the rest is wants. */
  needsPct: number;
}

/** Ordered from most saving to most spending. */
export const BUDGET_PRESETS: readonly BudgetPreset[] = [
  { id: 'max-saver', label: 'Max saver', savingsPct: 40, needsPct: 75 },
  { id: 'conservative', label: 'Conservative', savingsPct: 30, needsPct: 70 },
  { id: 'balanced', label: 'Balanced', savingsPct: 20, needsPct: 60 },
  { id: 'relaxed', label: 'Relaxed', savingsPct: 15, needsPct: 55 },
  { id: 'spender', label: 'More spending', savingsPct: 10, needsPct: 50 },
];

export const DEFAULT_PRESET_ID = 'balanced';

export function findPreset(id: string | undefined): BudgetPreset | undefined {
  return BUDGET_PRESETS.find(p => p.id === id);
}

/** Months of history used to share a group's amount across its categories. */
export const PLAN_HISTORY_MONTHS = 3;

const SYSTEM_ID_SET: ReadonlySet<string> = new Set(SYSTEM_ADJUSTMENT_CATEGORY_IDS);

export interface PlanLine {
  categoryId: string;
  group: MoneyGroup;
  limit: number;
}

export interface AutoBudgetPlan {
  takeHome: number;
  presetId: string;
  commitments: number;
  savings: number;
  needs: number;
  wants: number;
  /** Take-home minus commitments and savings (never below zero). */
  spendable: number;
  /** Amount by which commitments exceed take-home. */
  shortfall: number;
  /** Budget limits to set, one per category, rounded to ₹100. */
  lines: PlanLine[];
}

function round100(amount: number): number {
  return Math.round(amount / 100) * 100;
}

type PlanCategory = Pick<Category, 'id' | 'type' | 'group' | 'active'>;

/** Categories a plan can budget: active outflow categories, not system ones. */
export function plannableCategories<T extends PlanCategory>(categories: readonly T[]): T[] {
  return categories.filter(c =>
    !SYSTEM_ID_SET.has(c.id) && c.active !== false && moneyGroupOf(c) !== null);
}

/** Shares `amount` by weight (equally when no category has a weight), rounded to ₹100. */
function share(amount: number, ids: readonly string[], weights: ReadonlyMap<string, number>): Map<string, number> {
  const result = new Map<string, number>();
  if (amount <= 0 || ids.length === 0) return result;
  const total = ids.reduce((s, id) => s + (weights.get(id) ?? 0), 0);
  for (const id of ids) {
    const portion = total > 0 ? amount * (weights.get(id) ?? 0) / total : amount / ids.length;
    const limit = round100(portion);
    if (limit > 0) result.set(id, limit);
  }
  return result;
}

export function planAutoBudget(input: {
  takeHome: number;
  preset: BudgetPreset;
  month: string;
  transactions: readonly MetricTransaction[];
  categories: readonly PlanCategory[];
  recurringExpenses: readonly Pick<RecurringExpense, 'categoryId' | 'amount' | 'active' | 'startMonth'>[];
}): AutoBudgetPlan {
  const { takeHome, preset, month, transactions, categories, recurringExpenses } = input;
  const kinds = categoryKinds(categories);
  const eligible = plannableCategories(categories);

  // Average monthly amount over the previous months, never below zero.
  const history = new Map<string, number>();
  for (const c of eligible) {
    let sum = 0;
    for (let i = 1; i <= PLAN_HISTORY_MONTHS; i++) {
      sum += categorySpent(transactions, c.id, addMonths(month, -i), { kinds });
    }
    history.set(c.id, Math.max(0, sum / PLAN_HISTORY_MONTHS));
  }

  const idsIn = (group: MoneyGroup) => eligible.filter(c => moneyGroupOf(c) === group).map(c => c.id);

  // Commitments: active recurring amounts when there are any, else the average.
  const commitmentLines = new Map<string, number>();
  for (const id of idsIn('commitments')) {
    const recurring = recurringExpenses
      .filter(r => r.active && r.categoryId === id && r.startMonth <= month)
      .reduce((s, r) => s + r.amount, 0);
    const limit = round100(recurring > 0 ? recurring : history.get(id) ?? 0);
    if (limit > 0) commitmentLines.set(id, limit);
  }
  const commitments = [...commitmentLines.values()].reduce((s, v) => s + v, 0);

  const safeTakeHome = Number.isFinite(takeHome) && takeHome > 0 ? takeHome : 0;
  const available = Math.max(0, safeTakeHome - commitments);
  const savings = Math.min(round100(safeTakeHome * preset.savingsPct / 100), available);
  const spendable = available - savings;
  const needs = round100(spendable * preset.needsPct / 100);
  const wants = Math.max(0, spendable - needs);

  const lines: PlanLine[] = [];
  const push = (group: MoneyGroup, limits: Map<string, number>) => {
    for (const [categoryId, limit] of limits) lines.push({ categoryId, group, limit });
  };
  push('commitments', commitmentLines);
  push('savings', share(savings, idsIn('savings'), history));
  push('needs', share(needs, idsIn('needs'), history));
  push('wants', share(wants, idsIn('wants'), history));

  return {
    takeHome: safeTakeHome,
    presetId: preset.id,
    commitments,
    savings,
    needs,
    wants,
    spendable,
    shortfall: Math.max(0, commitments - safeTakeHome),
    lines,
  };
}

export interface BudgetLinesApplyPlan {
  created: PlanLine[];
  overwritten: Array<PlanLine & { budgetId: string; previousLimit: number }>;
  unchanged: number;
}

/** What setting `lines` as `month` budgets would change. Other budgets are kept. */
export function planBudgetLinesApply(budgets: readonly Budget[], lines: readonly PlanLine[], month: string): BudgetLinesApplyPlan {
  const plan: BudgetLinesApplyPlan = { created: [], overwritten: [], unchanged: 0 };
  for (const line of lines) {
    const existing = budgets.find(b => b.month === month && b.categoryId === line.categoryId);
    if (!existing) plan.created.push(line);
    else if (existing.limit === line.limit) plan.unchanged += 1;
    else plan.overwritten.push({ ...line, budgetId: existing.id, previousLimit: existing.limit });
  }
  return plan;
}

/** The budgets after applying `plan`; `newId` supplies IDs for created budgets. */
export function applyBudgetLines(
  budgets: readonly Budget[],
  plan: BudgetLinesApplyPlan,
  month: string,
  newId: () => string,
): Budget[] {
  const limits = new Map(plan.overwritten.map(o => [o.budgetId, o.limit] as const));
  return [
    ...budgets.map(b => (limits.has(b.id) ? { ...b, limit: limits.get(b.id) as number } : b)),
    ...plan.created.map(c => ({ id: newId(), categoryId: c.categoryId, limit: c.limit, month })),
  ];
}

/**
 * Take-home to offer for `month`: its saved plan, else the latest earlier
 * plan, else the previous month's income (salary usually arrives at the end
 * of the month before). `null` when there is nothing to go on.
 */
export function suggestTakeHome(
  plans: readonly BudgetPlan[],
  transactions: readonly MetricTransaction[],
  categories: ReadonlyArray<Pick<Category, 'id' | 'type'>>,
  month: string,
): number | null {
  const own = plans.find(p => p.month === month);
  if (own) return own.takeHome;
  const earlier = plans.filter(p => p.month < month).sort((a, b) => b.month.localeCompare(a.month))[0];
  if (earlier) return earlier.takeHome;
  const income = totalIncome(transactions, addMonths(month, -1), { kinds: categoryKinds(categories) });
  return income > 0 ? Math.round(income) : null;
}

/** Sum of budget limits per group for `month`. */
export function plannedByGroup(
  budgets: readonly Budget[],
  categories: readonly PlanCategory[],
  month: string,
): Record<MoneyGroup, number> {
  const byId = new Map(categories.map(c => [c.id, c] as const));
  const totals: Record<MoneyGroup, number> = { needs: 0, wants: 0, commitments: 0, savings: 0 };
  for (const b of budgets) {
    if (b.month !== month) continue;
    totals[moneyGroupOf(byId.get(b.categoryId)) ?? 'needs'] += b.limit;
  }
  return totals;
}
