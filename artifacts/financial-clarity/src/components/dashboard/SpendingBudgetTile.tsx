import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatAmount } from '@/lib/format';

interface Props {
  /** Needs + wants spent in categories that have a budget. */
  spent: number;
  /** Needs + wants limits for the month. */
  limit: number;
  /** Needs + wants spent in categories without a budget. */
  unbudgeted: number;
  monthLabel: string;
  onOpen: () => void;
}

/**
 * Spending (needs + wants) against this month's spending budgets, using the
 * same budget summary as Budgets and Analysis (PRD FR-05, D12).
 */
export function SpendingBudgetTile({ spent, limit, unbudgeted, monthLabel, onOpen }: Props) {
  const hasBudget = limit > 0;
  const pct = hasBudget ? (spent / limit) * 100 : 0;
  const over = hasBudget && spent > limit;
  const fill = over ? 'bg-destructive' : pct >= 75 ? 'bg-warning-fill' : 'bg-accent';

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-full min-h-12 w-full flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:bg-muted/40"
      data-testid="spending-budget-tile"
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted-foreground">Spending budget</span>
        <ChevronRight size={14} className="flex-shrink-0 text-muted-foreground" aria-hidden="true" />
      </span>
      {hasBudget ? (
        <>
          <span className="amount text-lg font-bold leading-tight text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
            {formatAmount(spent)}
          </span>
          <span className={cn('amount text-xs font-medium', over ? 'text-destructive' : 'text-muted-foreground')} data-testid="spending-budget-status">
            {over ? `${formatAmount(spent - limit)} over ${formatAmount(limit)}` : `${formatAmount(limit - spent)} left of ${formatAmount(limit)}`}
          </span>
          <span className="mt-auto block h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <span className={cn('block h-full rounded-full', fill)} style={{ width: `${spent > 0 ? Math.max(2, Math.min(100, pct)) : 0}%` }} />
          </span>
          {unbudgeted > 0 && (
            <span className="amount text-[11px] text-muted-foreground">+ {formatAmount(unbudgeted)} without a budget</span>
          )}
        </>
      ) : (
        <>
          <span className="text-sm text-foreground">No spending budget for {monthLabel}</span>
          <span className="mt-auto text-xs font-semibold text-accent">Set budgets</span>
        </>
      )}
    </button>
  );
}
