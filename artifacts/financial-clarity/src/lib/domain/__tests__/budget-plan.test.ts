import { describe, expect, it } from 'vitest';
import type { Budget, Category, RecurringExpense } from '@/lib/types';
import {
  applyBudgetLines,
  BUDGET_PRESETS,
  findPreset,
  planAutoBudget,
  planBudgetLinesApply,
  plannedByGroup,
  suggestTakeHome,
} from '../budget-plan';
import type { MetricTransaction } from '../finance-metrics';

const categories: Category[] = [
  { id: 'rent', name: 'Rent', icon: 'Home', color: '#6366F1', type: 'commitment' },
  { id: 'groceries', name: 'Groceries', icon: 'ShoppingCart', color: '#10B981', type: 'expense' },
  { id: 'fuel', name: 'Fuel', icon: 'Car', color: '#3B82F6', type: 'expense', group: 'needs' },
  { id: 'dining', name: 'Dining', icon: 'Utensils', color: '#F97316', type: 'expense', group: 'wants' },
  { id: 'sip', name: 'SIP', icon: 'TrendingUp', color: '#2563EB', type: 'savings' },
  { id: 'savings-emergency', name: 'Emergency Fund', icon: 'ShieldCheck', color: '#14B8A6', type: 'savings' },
  { id: 'old', name: 'Old', icon: 'X', color: '#000000', type: 'expense', group: 'wants', active: false },
  { id: 'salary', name: 'Salary', icon: 'Briefcase', color: '#10B981', type: 'income' },
];

const history: MetricTransaction[] = ['2026-09', '2026-10', '2026-11'].flatMap(m => [
  { type: 'expense' as const, amount: 6000, categoryId: 'groceries', date: `${m}-05` },
  { type: 'expense' as const, amount: 2000, categoryId: 'dining', date: `${m}-06` },
  { type: 'expense' as const, amount: 3000, categoryId: 'sip', date: `${m}-07` },
  { type: 'expense' as const, amount: 500, categoryId: 'old', date: `${m}-08` },
]);

const recurring: Pick<RecurringExpense, 'categoryId' | 'amount' | 'active' | 'startMonth'>[] = [
  { categoryId: 'rent', amount: 15000, active: true, startMonth: '2026-01' },
  { categoryId: 'rent', amount: 999, active: false, startMonth: '2026-01' },
];

const balanced = findPreset('balanced') ?? BUDGET_PRESETS[0];

describe('budget presets (PRD FR-05, D12)', () => {
  it('run from most saving to most spending', () => {
    const savings = BUDGET_PRESETS.map(p => p.savingsPct);
    expect([...savings].sort((a, b) => b - a)).toEqual(savings);
  });

  it('takes commitments first, then savings, and splits the rest into needs and wants', () => {
    const plan = planAutoBudget({
      takeHome: 100000, preset: balanced, month: '2026-12', transactions: history, categories, recurringExpenses: recurring,
    });
    expect(plan).toMatchObject({ commitments: 15000, savings: 20000, spendable: 65000, needs: 39000, wants: 26000, shortfall: 0 });
    expect(plan.lines).toEqual([
      { categoryId: 'rent', group: 'commitments', limit: 15000 },
      { categoryId: 'sip', group: 'savings', limit: 20000 },
      { categoryId: 'groceries', group: 'needs', limit: 39000 },
      { categoryId: 'dining', group: 'wants', limit: 26000 },
    ]);
  });

  it('never plans inactive categories and never uses more than the take-home', () => {
    const plan = planAutoBudget({
      takeHome: 100000, preset: balanced, month: '2026-12', transactions: history, categories, recurringExpenses: recurring,
    });
    expect(plan.lines.some(l => l.categoryId === 'old')).toBe(false);
    expect(plan.commitments + plan.savings + plan.needs + plan.wants).toBeLessThanOrEqual(100000);
  });

  it('reports a shortfall when commitments exceed take-home', () => {
    const plan = planAutoBudget({
      takeHome: 10000, preset: balanced, month: '2026-12', transactions: history, categories, recurringExpenses: recurring,
    });
    expect(plan).toMatchObject({ savings: 0, spendable: 0, needs: 0, wants: 0, shortfall: 5000 });
    expect(plan.lines.map(l => l.categoryId)).toEqual(['rent']);
  });

  it('shares a group equally when its categories have no history', () => {
    const plan = planAutoBudget({
      takeHome: 50000, preset: balanced, month: '2026-12', transactions: [], categories, recurringExpenses: [],
    });
    const needs = plan.lines.filter(l => l.group === 'needs');
    expect(needs.map(l => l.categoryId).sort()).toEqual(['fuel', 'groceries']);
    expect(needs[0].limit).toBe(needs[1].limit);
  });
});

describe('applying a plan', () => {
  const budgets: Budget[] = [
    { id: 'b-groceries', categoryId: 'groceries', limit: 30000, month: '2026-12' },
    { id: 'b-fuel', categoryId: 'fuel', limit: 4000, month: '2026-12' },
    { id: 'b-nov', categoryId: 'dining', limit: 1000, month: '2026-11' },
  ];
  const lines = [
    { categoryId: 'groceries', group: 'needs' as const, limit: 39000 },
    { categoryId: 'dining', group: 'wants' as const, limit: 26000 },
  ];

  it('lists created and replaced limits and keeps other budgets', () => {
    const plan = planBudgetLinesApply(budgets, lines, '2026-12');
    expect(plan.created).toEqual([lines[1]]);
    expect(plan.overwritten).toEqual([{ ...lines[0], budgetId: 'b-groceries', previousLimit: 30000 }]);
    const next = applyBudgetLines(budgets, plan, '2026-12', () => 'new');
    expect(next).toEqual([
      { id: 'b-groceries', categoryId: 'groceries', limit: 39000, month: '2026-12' },
      budgets[1],
      budgets[2],
      { id: 'new', categoryId: 'dining', limit: 26000, month: '2026-12' },
    ]);
    expect(plannedByGroup(next, categories, '2026-12')).toEqual({ needs: 43000, wants: 26000, commitments: 0, savings: 0 });
  });
});

describe('take-home suggestion', () => {
  const income: MetricTransaction[] = [
    { type: 'income', amount: 185000, categoryId: 'salary', date: '2026-11-29' },
    { type: 'income', amount: 500, categoryId: 'dining', date: '2026-11-30' },
  ];

  it('uses the saved plan, then the latest earlier plan, then last month\u2019s income without refunds', () => {
    expect(suggestTakeHome([{ month: '2026-12', takeHome: 190000 }], income, categories, '2026-12')).toBe(190000);
    expect(suggestTakeHome([{ month: '2026-10', takeHome: 180000 }], income, categories, '2026-12')).toBe(180000);
    expect(suggestTakeHome([], income, categories, '2026-12')).toBe(185000);
    expect(suggestTakeHome([], [], categories, '2026-12')).toBeNull();
  });
});
