import { describe, expect, it } from 'vitest';
import { computeReviewSnapshot, suggestBudgetForCategory } from '../month-end-review';
import { FIXTURE_CATEGORIES, FIXTURE_TRANSACTIONS, NOV } from '../domain/__tests__/fixtures';

const OCT = '2026-10';

describe('month-end review snapshot (owner decisions D8, D12)', () => {
  it('does not count card bill payments or commitments as spending', () => {
    const snap = computeReviewSnapshot(OCT, FIXTURE_TRANSACTIONS, FIXTURE_CATEGORIES);
    // Card purchase 2000 is spending; rent 15000 is a commitment; the 1500
    // bill payment is a transfer.
    expect(snap.expenses).toBe(2000);
    expect(snap.commitments).toBe(15000);
    expect(snap.topCategories.find(c => c.categoryId === 'groceries')?.amount).toBe(2000);
    expect(snap.topCategories.some(c => c.categoryId === 'rent')).toBe(false);
    expect(snap.savingsGoal).toBe(5000);
    expect(snap.netSaved).toBe(50000 - 2000 - 15000 - 5000);
  });

  it('leaves bill payments out of impulse rows and last month\u2019s comparison', () => {
    const oct = computeReviewSnapshot(OCT, FIXTURE_TRANSACTIONS, FIXTURE_CATEGORIES);
    expect(oct.impulseExpenses.map(r => r.id)).toEqual(['oct-card-buy']);

    const nov = computeReviewSnapshot(NOV, FIXTURE_TRANSACTIONS, FIXTURE_CATEGORIES);
    expect(nov.expenses).toBe(3000 + 1000 + 500);
    expect(nov.spendMoMChangePct).toBeCloseTo(((4500 - 2000) / 2000) * 100);
  });

  it('suggests budgets from what the budget counts', () => {
    // October groceries: 2000 card purchase; the 1500 bill payment is ignored.
    expect(suggestBudgetForCategory('groceries', OCT, FIXTURE_TRANSACTIONS)).toBe(2000);
    expect(suggestBudgetForCategory('savings-goal', OCT, FIXTURE_TRANSACTIONS)).toBe(5000);
  });
});
