import { AlertOctagon, AlertTriangle, CreditCard } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatAmount } from '@/lib/format';
import type { GroupTotals, MoneyGroup } from '@/lib/domain/money-groups';

interface Props {
  groups: GroupTotals;
  /** Card bill payments in the month; listed but not added (already counted at purchase). */
  cardBillsPaid: number;
  monthLabel: string;
  /** Needs + wants spent against their limits; omitted when no spending budget exists. */
  spendingBudget?: { spent: number; limit: number };
  onOpenGroup: (group: MoneyGroup) => void;
  onOpenCard: () => void;
}

const ROWS: Array<{ key: MoneyGroup; label: string; stroke: string; dot: string; amount: string }> = [
  { key: 'needs', label: 'Needs', stroke: 'stroke-warning-fill', dot: 'bg-warning-fill', amount: 'text-foreground' },
  { key: 'wants', label: 'Wants', stroke: 'stroke-spending', dot: 'bg-spending', amount: 'text-foreground' },
  { key: 'commitments', label: 'Commitments', stroke: 'stroke-accent', dot: 'bg-accent', amount: 'text-accent' },
  { key: 'savings', label: 'Savings', stroke: 'stroke-savings', dot: 'bg-savings', amount: 'text-savings' },
];

const RADIUS = 46;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function BudgetBadge({ spent, limit }: { spent: number; limit: number }) {
  const pct = Math.round((spent / limit) * 100);
  const [Icon, tone] = pct >= 100
    ? [AlertOctagon, 'bg-danger-tint text-danger'] as const
    : pct >= 75
      ? [AlertTriangle, 'bg-warning-tint text-warning'] as const
      : [null, 'bg-muted text-foreground'] as const;
  return (
    <span className={cn('inline-flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', tone)} data-testid="spending-budget-badge">
      {Icon && <Icon size={13} aria-hidden="true" />}
      {pct}% of spending budget
    </span>
  );
}

/**
 * "Where did your money go?" (DESIGN §13.3): every rupee out by group as a
 * ring plus a legend with name, share, and amount. Spending is needs plus
 * wants; commitments and savings are outflows, not spending (PRD §6, D12).
 */
export function OutflowDonutCard({ groups, cardBillsPaid, monthLabel, spendingBudget, onOpenGroup, onOpenCard }: Props) {
  const total = groups.needs + groups.wants + groups.commitments + groups.savings;
  const ringTotal = ROWS.reduce((s, r) => s + Math.max(0, groups[r.key]), 0);
  const share = (v: number) => (ringTotal > 0 ? (Math.max(0, v) / ringTotal) * 100 : 0);

  let offset = 0;
  const segments = ROWS.map(row => {
    const length = (share(groups[row.key]) / 100) * CIRCUMFERENCE;
    const segment = { key: row.key, stroke: row.stroke, length, offset };
    offset += length;
    return segment;
  }).filter(s => s.length > 0);

  return (
    <section className="rounded-2xl border border-border bg-card p-5" aria-labelledby="outflow-title" data-testid="bucket-breakdown">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="outflow-title" className="text-sm font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
            Where did your money go?
          </h2>
          <p className="text-xs text-muted-foreground">{monthLabel} outflow</p>
        </div>
        {spendingBudget && spendingBudget.limit > 0 && <BudgetBadge {...spendingBudget} />}
      </div>

      {total === 0 && cardBillsPaid === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
          <p className="text-sm font-medium">No outflow recorded this month</p>
          <p className="mt-1 text-xs">Add a transaction to see your breakdown</p>
        </div>
      ) : (
        <>
          <div className="flex flex-col items-center gap-3 min-[360px]:flex-row min-[360px]:gap-4">
            <div className="relative h-28 w-28 flex-shrink-0" aria-hidden="true">
              <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
                <circle cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="14" className="stroke-muted" />
                {segments.map(s => (
                  <circle
                    key={s.key}
                    cx="60"
                    cy="60"
                    r={RADIUS}
                    fill="none"
                    strokeWidth="14"
                    strokeDasharray={`${s.length} ${CIRCUMFERENCE}`}
                    strokeDashoffset={-s.offset}
                    className={s.stroke}
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[11px] font-medium text-muted-foreground">Outflow</span>
                <span className="amount text-xs font-bold text-foreground">{formatAmount(total)}</span>
              </div>
            </div>

            <div className="w-full min-w-0 space-y-0.5 min-[360px]:flex-1">
              {ROWS.map(row => (
                <button
                  key={row.key}
                  type="button"
                  onClick={() => onOpenGroup(row.key)}
                  className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl px-2 -mx-2 text-left transition-colors hover:bg-muted/40"
                  data-testid={`bucket-row-${row.key}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={cn('h-2.5 w-2.5 flex-shrink-0 rounded-full', row.dot)} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-foreground">{row.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{Math.round(share(groups[row.key]))}% share</span>
                    </span>
                  </span>
                  <span className={cn('amount flex-shrink-0 whitespace-nowrap text-sm font-bold', row.amount)}>
                    {formatAmount(groups[row.key])}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-border pt-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Total outflow</span>
            <span className="amount whitespace-nowrap text-sm font-bold text-foreground" data-testid="bucket-total">{formatAmount(total)}</span>
          </div>
          {cardBillsPaid > 0 && (
            <button
              type="button"
              onClick={onOpenCard}
              className="mt-1 flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-2 -mx-2 py-2 text-left transition-colors hover:bg-muted/40"
              data-testid="bucket-card-bills"
            >
              <span className="flex min-w-0 items-center gap-2">
                <CreditCard size={14} className="flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="text-xs text-muted-foreground">Card bills paid (already counted when you spent)</span>
              </span>
              <span className="amount whitespace-nowrap text-sm font-semibold text-foreground">{formatAmount(cardBillsPaid)}</span>
            </button>
          )}
        </>
      )}
    </section>
  );
}
