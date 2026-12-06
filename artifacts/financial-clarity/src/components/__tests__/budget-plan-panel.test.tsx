import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FinanceProvider } from '@/context/FinanceContext';
import { BudgetPlanPanel } from '@/components/BudgetPlanPanel';

const MONTH = '2026-12';

function renderPanel() {
  return render(<FinanceProvider><BudgetPlanPanel month={MONTH} /></FinanceProvider>);
}

beforeEach(() => localStorage.clear());

describe('BudgetPlanPanel', () => {
  it('shows the full planner while the month has no budgets', () => {
    renderPanel();
    expect(screen.getByTestId('budget-presets')).toBeTruthy();
    expect(screen.getByTestId('take-home-input')).toBeTruthy();
    expect(screen.queryByTestId('budget-plan-change')).toBeNull();
  });

  it('folds to one row once the month has a budget, and Change plan opens the planner again', () => {
    localStorage.setItem('financial-clarity:budgets', JSON.stringify([
      { id: 'b1', categoryId: 'groceries', limit: 8000, month: MONTH },
    ]));
    renderPanel();

    expect(screen.getByTestId('budget-plan-summary').textContent).toContain('Budgets set');
    expect(screen.queryByTestId('budget-presets')).toBeNull();
    expect(screen.queryByTestId('take-home-input')).toBeNull();
    expect(screen.queryByTestId('budget-surplus-bar')).toBeNull();

    fireEvent.click(screen.getByTestId('budget-plan-change'));
    expect(screen.getByTestId('budget-presets')).toBeTruthy();
    expect(screen.getByTestId('budget-surplus-bar')).toBeTruthy();
  });
});
