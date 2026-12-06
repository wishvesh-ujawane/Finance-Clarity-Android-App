import { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useFinance } from '@/context/FinanceContext';
import { useMonthEndReview } from '@/context/MonthEndReviewContext';
import { formatMonthLabel } from '@/lib/format';
import { addMonths, currentMonth } from '@/lib/domain/periods';
import { getReviewState, isLastDayOfMonth, type ReviewState } from '@/lib/month-end-review';

const MAX_MONTHS = 12;

const STATE_LABEL: Record<ReviewState, string> = {
  completed: 'Done',
  skipped: 'Skipped',
  dismissed: 'Not finished',
  pending: 'Not done',
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Lists recent months with entries so any month-end review can be done
 * again from Settings (PRD FR-09, D12). Redoing a review re-asks the
 * take-home and next month's plan; a reconcile adjusts only the gap left
 * after earlier adjustments.
 */
export function MonthlyReviewPicker({ open, onOpenChange }: Props) {
  const { transactions, getReconciliationFor } = useFinance();
  const { openFor } = useMonthEndReview();

  const months = useMemo(() => {
    if (!open) return [];
    const withEntries = new Set(transactions.map(t => t.date.slice(0, 7)));
    let month = isLastDayOfMonth() ? currentMonth() : addMonths(currentMonth(), -1);
    const list: string[] = [];
    for (let i = 0; i < 36 && list.length < MAX_MONTHS; i++) {
      if (withEntries.has(month)) list.push(month);
      month = addMonths(month, -1);
    }
    return list;
  }, [open, transactions]);

  const start = (month: string) => {
    onOpenChange(false);
    // Let the sheet close before the review dialog takes focus.
    window.setTimeout(() => openFor(month), 200);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[80vh] overflow-y-auto rounded-t-2xl p-5" data-testid="monthly-review-picker">
        <SheetHeader className="text-left pr-8">
          <SheetTitle className="text-base" style={{ fontFamily: 'var(--font-display)' }}>Monthly review</SheetTitle>
          <SheetDescription>
            Pick a month to review again. You can set next month&rsquo;s take-home and budgets, and reconcile your bank
            balance. Earlier entries are not changed.
          </SheetDescription>
        </SheetHeader>
        {months.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground" data-testid="monthly-review-empty">
            No finished months with entries yet.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border">
            {months.map(month => {
              const state = getReviewState(month);
              const reconciled = getReconciliationFor(month) !== null;
              return (
                <li key={month}>
                  <button
                    type="button"
                    onClick={() => start(month)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
                    data-testid={`monthly-review-${month}`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground">{formatMonthLabel(month)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {STATE_LABEL[state]}{reconciled ? ' · Reconciled' : ''}
                      </span>
                    </span>
                    <span className="flex items-center gap-1 text-xs font-semibold text-accent">
                      {state === 'completed' ? 'Redo' : 'Start'}
                      <ChevronRight size={14} aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );
}
