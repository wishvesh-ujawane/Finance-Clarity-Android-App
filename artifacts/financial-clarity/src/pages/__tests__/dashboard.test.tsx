import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FinanceProvider } from '@/context/FinanceContext';
import Dashboard from '../Dashboard';

vi.mock('@/components/ConnectDriveBanner', () => ({ ConnectDriveBanner: () => null }));
vi.mock('@/components/MonthEndReviewBanner', () => ({ MonthEndReviewBanner: () => null }));
vi.mock('@/hooks/useDefaultFabMenu', () => ({ useDefaultFabMenu: () => undefined }));

const CATEGORIES = [
  { id: 'groceries', name: 'Groceries', icon: 'ShoppingCart', color: '#10B981', type: 'expense' },
  { id: 'dining', name: 'Dining', icon: 'Utensils', color: '#F97316', type: 'expense', group: 'wants' },
  { id: 'rent', name: 'Rent', icon: 'Home', color: '#6366F1', type: 'commitment' },
  { id: 'salary', name: 'Salary', icon: 'Briefcase', color: '#10B981', type: 'income' },
  { id: 'savings-goal', name: 'Goal Savings', icon: 'PiggyBank', color: '#0EA5E9', type: 'savings' },
  { id: 'savings-emergency', name: 'Emergency Fund', icon: 'ShieldCheck', color: '#14B8A6', type: 'savings' },
];

const TRANSACTIONS = [
  { id: 't-sal', type: 'income', amount: 60000, categoryId: 'salary', note: '', date: '2026-11-01' },
  { id: 't-groc', type: 'expense', amount: 3000, categoryId: 'groceries', note: '', date: '2026-11-14' },
  { id: 't-a', type: 'expense', amount: 100, categoryId: 'groceries', note: '', date: '2026-11-02' },
  { id: 't-b', type: 'expense', amount: 200, categoryId: 'groceries', note: '', date: '2026-11-04' },
  { id: 't-dine', type: 'expense', amount: 1000, categoryId: 'dining', note: 'Synthetic dinner', date: '2026-11-10' },
  { id: 't-rent', type: 'expense', amount: 20000, categoryId: 'rent', note: '', date: '2026-11-05' },
  { id: 't-goal', type: 'expense', amount: 6000, categoryId: 'savings-goal', note: '', date: '2026-11-03' },
  { id: 't-goal-old', type: 'expense', amount: 5000, categoryId: 'savings-goal', note: '', date: '2025-12-20' },
  { id: 't-em', type: 'expense', amount: 15000, categoryId: 'savings-emergency', note: '', date: '2026-03-01' },
];

const BUDGETS = [
  { id: 'b-groc', categoryId: 'groceries', limit: 2000, month: '2026-11' },
  { id: 'b-dine', categoryId: 'dining', limit: 5000, month: '2026-11' },
  { id: 'b-rent', categoryId: 'rent', limit: 20000, month: '2026-11' },
];

function recurring(id: string, description: string, dayOfMonth: number, lastGeneratedMonth: string) {
  return { id, description, amount: 500, categoryId: 'rent', dayOfMonth, active: true, startMonth: '2026-01', lastGeneratedMonth };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 14, 10, 0));
  localStorage.clear();
  localStorage.setItem('financial-clarity:categories', JSON.stringify(CATEGORIES));
  localStorage.setItem('financial-clarity:transactions', JSON.stringify(TRANSACTIONS));
  localStorage.setItem('financial-clarity:budgets', JSON.stringify(BUDGETS));
  localStorage.setItem('financial-clarity:recurring', JSON.stringify([
    recurring('r-early', 'Synthetic early bill', 5, '2026-11'),
    recurring('r-today', 'Synthetic phone', 14, '2026-11'),
    recurring('r-sip', 'Synthetic SIP', 20, '2026-10'),
    recurring('r-gym', 'Synthetic gym', 25, '2026-10'),
  ]));
  localStorage.setItem('financial-clarity:savings-goal', JSON.stringify({
    goal: { monthly: 0, annual: 20000 },
    emergency: { monthly: 1000, annual: 0 },
  }));
});

afterEach(() => vi.useRealTimers());

function renderDashboard() {
  return render(<FinanceProvider><Dashboard /></FinanceProvider>);
}

describe('Dashboard', () => {
  it('never shows negative spending today when a refund is larger than today\u2019s spending', () => {
    localStorage.setItem('financial-clarity:transactions', JSON.stringify([
      ...TRANSACTIONS,
      { id: 't-refund', type: 'income', amount: 5000, categoryId: 'dining', note: 'Synthetic refund', date: '2026-11-14' },
    ]));
    renderDashboard();
    expect(screen.getByTestId('pace-strip').textContent).toContain('Spent ₹0 today');
  });

  it('shows the daily pace with days left in the month', () => {
    renderDashboard();
    const pace = screen.getByTestId('pace-strip').textContent;
    expect(pace).toContain('Spent ₹3,000 today');
    expect(pace).toContain('Avg ₹307/day · 16 days left');
  });

  it('lists budgets needing attention and the next two upcoming payments, but not today’s', () => {
    renderDashboard();
    const over = screen.getByTestId('budget-alert-groceries').textContent;
    expect(over).toContain('Over budget');
    expect(over).toContain('over by ₹1,300');
    expect(screen.getByTestId('budget-alert-rent').textContent).toContain('Paid');
    expect(screen.queryByTestId('budget-alert-dining')).toBeNull();

    expect(screen.getByTestId('upcoming-r-sip').textContent).toContain('₹500 in 6 days');
    expect(screen.getByTestId('upcoming-r-gym')).toBeTruthy();
    expect(screen.queryByTestId('upcoming-r-today')).toBeNull();
    expect(screen.queryByTestId('upcoming-r-early')).toBeNull();
  });

  it('splits outflow into four groups and compares spending with its budget', () => {
    renderDashboard();
    expect(screen.getByTestId('bucket-row-needs').textContent).toContain('₹3,300');
    expect(screen.getByTestId('bucket-row-commitments').textContent).toContain('66% share');
    expect(screen.getByTestId('bucket-total').textContent).toBe('₹30,300');
    expect(screen.getByTestId('spending-budget-badge').textContent).toBe('61% of spending budget');
    expect(screen.getByTestId('spending-budget-status').textContent).toBe('₹2,700 left of ₹7,000');
  });

  it('shows this calendar year’s savings against each yearly target', () => {
    renderDashboard();
    const goal = screen.getByTestId('savings-target-savings-goal').textContent;
    expect(goal).toContain('30%');
    expect(goal).toContain('₹6,000 of ₹20,000');
    expect(screen.getByTestId('savings-target-savings-emergency').textContent).toContain('Target met');
    expect(screen.getByTestId('savings-target-tile').textContent).toContain('Saved Jan–Nov 2026');
  });

  it('lists the latest five entries with note and date, and links to all of them', () => {
    renderDashboard();
    const list = screen.getByTestId('recent-activity');
    expect(list.textContent).toContain('7 transactions in November 2026');
    expect(list.textContent).toContain('Latest 5');
    expect(screen.getByTestId('transaction-t-dine').textContent).toContain('Synthetic dinner · 10 Nov');
    expect(screen.queryByTestId('transaction-t-a')).toBeNull();
    expect(screen.getByTestId('view-all-transactions').textContent).toContain('View all 7 transactions');
  });

  it('asks for a spending budget and a savings target when none exist', () => {
    localStorage.setItem('financial-clarity:budgets', '[]');
    localStorage.removeItem('financial-clarity:savings-goal');
    renderDashboard();
    expect(screen.queryByTestId('spending-budget-badge')).toBeNull();
    expect(screen.getByTestId('spending-budget-tile').textContent).toContain('No spending budget for November 2026');
    expect(screen.getByTestId('savings-target-tile').textContent).toContain('No savings target yet');
  });
});
