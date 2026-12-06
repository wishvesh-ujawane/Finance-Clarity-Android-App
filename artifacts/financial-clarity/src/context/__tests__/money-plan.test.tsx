import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { FinanceProvider, useFinance } from '../FinanceContext';

function wrapper({ children }: { children: ReactNode }) {
  return <FinanceProvider>{children}</FinanceProvider>;
}

const TX_KEY = 'financial-clarity:transactions';
const PLANS_KEY = 'financial-clarity:budget-plans';

function render() {
  return renderHook(() => useFinance(), { wrapper });
}

describe('take-home plans and presets (PRD FR-05, D12)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('saves a take-home and applies a plan with its budgets in one save', () => {
    const { result } = render();
    act(() => { result.current.setTakeHome('2026-12', 185000); });
    expect(result.current.getTakeHome('2026-12')).toBe(185000);

    let outcome: ReturnType<typeof result.current.applyBudgetPlan> | undefined;
    act(() => {
      outcome = result.current.applyBudgetPlan({
        month: '2026-12',
        takeHome: 190000,
        presetId: 'conservative',
        lines: [
          { categoryId: 'groceries', group: 'needs', limit: 12000 },
          { categoryId: 'dining', group: 'wants', limit: 4000 },
        ],
      });
    });
    expect(outcome).toEqual({ ok: true, count: 2 });
    expect(JSON.parse(localStorage.getItem(PLANS_KEY) ?? '[]')).toEqual([{ month: '2026-12', takeHome: 190000, presetId: 'conservative' }]);
    expect(result.current.budgets.filter(b => b.month === '2026-12').map(b => [b.categoryId, b.limit]))
      .toEqual([['groceries', 12000], ['dining', 4000]]);
  });

  it('refuses an invalid take-home and leaves storage unchanged when the save fails', () => {
    const { result } = render();
    let outcome: ReturnType<typeof result.current.setTakeHome> | undefined;
    act(() => { outcome = result.current.setTakeHome('2026-12', 0); });
    expect(outcome).toMatchObject({ ok: false });

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    act(() => { outcome = result.current.setTakeHome('2026-12', 50000); });
    expect(outcome).toMatchObject({ ok: false });
    expect(result.current.getTakeHome('2026-12')).toBeNull();
  });
});

describe('moving entries between categories (D12)', () => {
  beforeEach(() => localStorage.clear());

  it('moves income into a savings category so it becomes money moved back, not income', () => {
    localStorage.setItem(TX_KEY, JSON.stringify([
      { id: 'from-ef', type: 'income', amount: 100000, categoryId: 'other-income', note: 'From Emergency Fund', date: '2026-07-15' },
      { id: 'spend', type: 'expense', amount: 500, categoryId: 'groceries', note: '', date: '2026-07-16' },
    ]));
    const { result } = render();
    expect(result.current.getTotalIncome('2026-07')).toBe(100000);

    let outcome: ReturnType<typeof result.current.recategorizeTransactions> | undefined;
    act(() => { outcome = result.current.recategorizeTransactions(['from-ef'], 'savings-emergency'); });
    expect(outcome).toEqual({ ok: true });
    expect(result.current.getTotalIncome('2026-07')).toBe(0);
    expect(result.current.getTotalSavings('2026-07')).toBe(-100000);
  });

  it('refuses to move an expense into an income category', () => {
    localStorage.setItem(TX_KEY, JSON.stringify([
      { id: 'spend', type: 'expense', amount: 500, categoryId: 'groceries', note: '', date: '2026-07-16' },
    ]));
    const { result } = render();
    let outcome: ReturnType<typeof result.current.recategorizeTransactions> | undefined;
    act(() => { outcome = result.current.recategorizeTransactions(['spend'], 'salary'); });
    expect(outcome).toMatchObject({ ok: false });
    expect(result.current.transactions[0].categoryId).toBe('groceries');
  });
});

describe('own savings categories (D12)', () => {
  beforeEach(() => localStorage.clear());

  it('keeps a new savings category as savings so its entries are not spending', () => {
    const { result } = render();
    let id = '';
    act(() => {
      const created = result.current.addCategory({ name: 'SIP', icon: 'TrendingUp', color: '#2563EB', type: 'savings' });
      if (created.ok) id = created.category.id;
    });
    expect(result.current.categories.find(c => c.id === id)?.type).toBe('savings');
    act(() => { result.current.addTransaction({ type: 'expense', amount: 2500, categoryId: id, note: '', date: '2026-07-05' }); });
    expect(result.current.getTotalExpenses('2026-07')).toBe(0);
    expect(result.current.getTotalSavings('2026-07')).toBe(2500);
  });
});

describe('reconciliation amounts (bug: float noise)', () => {
  beforeEach(() => localStorage.clear());

  it('stores the adjustment in whole paise', () => {
    localStorage.setItem(TX_KEY, JSON.stringify([
      { id: 'a', type: 'income', amount: 0.1, categoryId: 'salary', note: '', date: '2026-07-01' },
      { id: 'b', type: 'income', amount: 0.2, categoryId: 'salary', note: '', date: '2026-07-02' },
    ]));
    const { result } = render();
    const expected = result.current.getExpectedBankBalanceAtEndOf('2026-07');
    act(() => {
      result.current.addReconciliation({ month: '2026-07', actualBalance: 0, expectedBalance: expected, adjustmentAmount: expected - 0 });
    });
    const adjustment = result.current.transactions.find(t => t.categoryId === '_adjustment-missed-spend');
    expect(adjustment?.amount).toBe(0.3);
  });
});
