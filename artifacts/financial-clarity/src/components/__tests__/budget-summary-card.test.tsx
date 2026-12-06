import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BudgetSummaryCard } from '@/components/BudgetSummaryCard';
import type { BudgetSummary } from '@/lib/domain/budgets';

const empty = { limit: 0, spent: 0, unbudgeted: 0, count: 0 };

const summary: BudgetSummary = {
  needs: { limit: 70000, spent: 75000, unbudgeted: 17000, count: 5 },
  wants: { limit: 30000, spent: 30000, unbudgeted: 0, count: 3 },
  commitments: { limit: 61000, spent: 56577, unbudgeted: 0, count: 3 },
  savings: { limit: 32000, spent: 32000, unbudgeted: 0, count: 2 },
};

describe('BudgetSummaryCard', () => {
  it('shows each group with spent-of-limit, status, and spending outside budgets', () => {
    render(<BudgetSummaryCard summary={summary} monthLabel="November 2026" />);

    expect(screen.getByText('Budgets for November 2026')).toBeTruthy();
    expect(screen.getByTestId('budget-summary-needs-status').textContent).toBe('₹5,000 over');
    expect(screen.getByTestId('budget-summary-needs-unbudgeted').textContent).toMatch(/₹17,000 spent in categories without a budget/);
    expect(screen.getByTestId('budget-summary-wants-status').textContent).toBe('₹0 left');
    expect(screen.getByTestId('budget-summary-commitments-status').textContent).toBe('₹4,423 to go');
    expect(screen.getByTestId('budget-summary-savings-status').textContent).toBe('Target met');
    // Spending is needs + wants only; commitments and savings are outflows (D12).
    expect(screen.getByTestId('budget-summary-total').textContent).toBe('₹1.22 L');
  });

  it('never shows a commitment above its limit as an error', () => {
    render(
      <BudgetSummaryCard
        summary={{ ...summary, commitments: { limit: 41000, spent: 41000, unbudgeted: 0, count: 1 } }}
        monthLabel="November 2026"
      />,
    );
    expect(screen.getByTestId('budget-summary-commitments-status').textContent).toBe('Fully paid');
  });

  it('says when there is nothing to show', () => {
    render(<BudgetSummaryCard summary={{ needs: empty, wants: empty, commitments: empty, savings: empty }} monthLabel="January 2026" />);
    expect(screen.getByTestId('budget-summary-empty')).toBeTruthy();
  });

  it('shows "No budget set" for a group that only has spending, and refunds as a reduction', () => {
    render(
      <BudgetSummaryCard
        summary={{
          needs: { limit: 0, spent: 0, unbudgeted: 2500, count: 0 },
          wants: { limit: 0, spent: 0, unbudgeted: -400, count: 0 },
          commitments: empty,
          savings: empty,
        }}
        monthLabel="November 2026"
      />,
    );
    expect(screen.getAllByText('No budget set')).toHaveLength(2);
    expect(screen.getByTestId('budget-summary-needs-unbudgeted').textContent).toMatch(/₹2,500/);
    expect(screen.getByTestId('budget-summary-wants-unbudgeted').textContent).toMatch(/₹400 refunded/);
  });
});
