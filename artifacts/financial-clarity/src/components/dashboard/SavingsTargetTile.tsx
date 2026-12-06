import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatAmount } from '@/lib/format';

export interface SavingsTargetRow {
  id: string;
  name: string;
  saved: number;
  /** Yearly target; rows are only passed when it is above zero. */
  target: number;
}

interface Props {
  rows: SavingsTargetRow[];
  /** For example "Jan–Nov 2026". */
  periodLabel: string;
  onOpen: () => void;
}

/**
 * Savings saved this calendar year against each yearly savings target
 * (PRD FR-06). Reaching a target is shown as met, never as an error.
 */
export function SavingsTargetTile({ rows, periodLabel, onOpen }: Props) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-full min-h-12 w-full flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:bg-muted/40"
      data-testid="savings-target-tile"
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted-foreground">Savings targets</span>
        <ChevronRight size={14} className="flex-shrink-0 text-muted-foreground" aria-hidden="true" />
      </span>
      {rows.length === 0 ? (
        <>
          <span className="text-sm text-foreground">No savings target yet</span>
          <span className="mt-auto text-xs font-semibold text-accent">Set a target</span>
        </>
      ) : (
        <>
          {rows.map(row => {
            const pct = (Math.max(0, row.saved) / row.target) * 100;
            const met = pct >= 100;
            return (
              <span key={row.id} className="block w-full" data-testid={`savings-target-${row.id}`}>
                <span className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-medium text-foreground">{row.name}</span>
                  <span className={cn('amount flex-shrink-0 text-sm font-bold', met ? 'text-success' : 'text-foreground')}>
                    {met ? 'Target met' : `${Math.floor(pct)}%`}
                  </span>
                </span>
                <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <span
                    className={cn('block h-full rounded-full', met ? 'bg-success-fill' : 'bg-savings')}
                    style={{ width: `${row.saved > 0 ? Math.max(2, Math.min(100, pct)) : 0}%` }}
                  />
                </span>
                <span className="amount mt-0.5 block text-[11px] text-muted-foreground">
                  {formatAmount(row.saved)} of {formatAmount(row.target)}
                </span>
              </span>
            );
          })}
          <span className="mt-auto text-[11px] text-muted-foreground">Saved {periodLabel}</span>
        </>
      )}
    </button>
  );
}
