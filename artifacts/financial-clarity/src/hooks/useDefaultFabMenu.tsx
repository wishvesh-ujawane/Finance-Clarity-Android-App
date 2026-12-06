import { useMemo } from 'react';
import { CreditCard, Minus, Plus, PiggyBank, Target } from 'lucide-react';
import { useFabMenu, type FabMenuItem } from '@/context/FabContext';
import { useFinance } from '@/context/FinanceContext';

/**
 * Registers the standard FAB speed-dial for the primary screens
 * (Dashboard, Transactions, Budgets). Every way money moves starts here:
 *
 * - Add expense  → Add Transaction sheet in `expense` mode
 * - Add income   → Add Transaction sheet in `income` mode (also refunds and
 *   money moved back from savings)
 * - Pay card bill → "On your card" sheet (global, mounted in App.tsx)
 * - Add budget   → Add Budget sheet (global, mounted in App.tsx)
 * - Add savings  → Add Transaction sheet in `save` mode
 *
 * Screens that need a different single-action FAB (e.g. Recurring
 * Expenses) should keep using `useFabAction` instead.
 *
 * NOTE: `items` MUST be memoized. `useFabMenu` → `useFabAction` has
 * `menuItems` in its useEffect dependency array; passing a fresh array
 * literal on every render causes `setFabAction` to fire on every render
 * and produces an infinite render loop (React #185, "Maximum update
 * depth exceeded"), which crashes the screen to a blank state.
 */
export function useDefaultFabMenu() {
  const { openSheet, openBudgetSheet, openCardSheet } = useFinance();

  const items = useMemo<FabMenuItem[]>(
    () => [
      {
        onClick: () => openSheet('expense'),
        label: 'Add expense',
        icon: <Minus size={20} strokeWidth={2.5} />,
        testId: 'fab-menu-expense',
        className: 'bg-spending text-hero-foreground',
      },
      {
        onClick: () => openSheet('income'),
        label: 'Add income',
        icon: <Plus size={20} strokeWidth={2.5} />,
        testId: 'fab-menu-income',
        className: 'bg-income text-hero-foreground',
      },
      {
        onClick: () => openCardSheet(),
        label: 'Pay card bill',
        icon: <CreditCard size={20} strokeWidth={2.5} />,
        testId: 'fab-menu-card',
        className: 'bg-hero text-hero-foreground',
      },
      {
        onClick: () => openBudgetSheet(),
        label: 'Add budget',
        icon: <Target size={20} strokeWidth={2.5} />,
        testId: 'fab-menu-budget',
        className: 'bg-accent text-accent-foreground',
      },
      {
        onClick: () => openSheet('save'),
        label: 'Add savings',
        icon: <PiggyBank size={20} strokeWidth={2.5} />,
        testId: 'fab-menu-save',
        className: 'bg-savings text-hero-foreground',
      },
    ],
    [openSheet, openBudgetSheet, openCardSheet],
  );

  useFabMenu(items, 'fab-add');
}
