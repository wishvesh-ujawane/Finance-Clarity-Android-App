import { CategoryIcon } from '@/components/CategoryIcon';
import { CardPurchaseBadge } from '@/components/card/CardPurchaseBadge';
import { cn } from '@/lib/utils';
import { formatAmount, formatDateLabel } from '@/lib/format';
import {
  isCardBillPayment, isRefund, isSavingsContribution, isSavingsWithdrawal, type CategoryKinds,
} from '@/lib/domain/finance-metrics';
import type { Category, Transaction } from '@/lib/types';

interface Props {
  /** Latest entries of the month, newest first. */
  transactions: Transaction[];
  /** Number of entries in the month. */
  totalCount: number;
  monthLabel: string;
  categories: Category[];
  kinds: CategoryKinds;
  onEdit: (t: Transaction) => void;
  onViewAll: () => void;
}

function amountStyle(t: Transaction, kinds: CategoryKinds) {
  const isSavings = isSavingsContribution(t, kinds);
  const isPayment = isCardBillPayment(t);
  const isMovedBack = isSavingsWithdrawal(t, kinds);
  const colorClass = isMovedBack || isSavings
    ? 'text-savings'
    : t.type === 'income'
      ? 'text-income'
      : isPayment
        ? 'text-foreground'
        : 'text-spending';
  const prefix = t.type === 'income' ? '+' : isSavings ? '↗' : isPayment ? '' : '−';
  const suffix = isRefund(t, kinds) ? ' refund' : isMovedBack ? ' from savings' : '';
  return { colorClass, prefix, suffix };
}

/**
 * The month's latest entries as one flat list (DESIGN §5.7, §13.3). Each row
 * shows "note · date" under the category and opens the edit sheet on tap.
 */
export function RecentActivityCard({ transactions, totalCount, monthLabel, categories, kinds, onEdit, onViewAll }: Props) {
  const categoryById = new Map(categories.map(c => [c.id, c] as const));
  const incomeCategoryIds = new Set(categories.filter(c => c.type === 'income').map(c => c.id));

  return (
    <section className="rounded-2xl border border-border bg-card p-5" aria-labelledby="recent-activity-title" data-testid="recent-activity">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="recent-activity-title" className="text-sm font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
            Recent activity
          </h2>
          <p className="text-xs text-muted-foreground">
            {totalCount} {totalCount === 1 ? 'transaction' : 'transactions'} in {monthLabel}
          </p>
        </div>
        {transactions.length > 0 && (
          <span className="flex-shrink-0 rounded-lg bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
            Latest {transactions.length}
          </span>
        )}
      </div>

      {transactions.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
          <p className="text-sm font-medium">No transactions this month</p>
          <p className="mt-1 text-xs">Tap the + button to add your first transaction</p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {transactions.map(t => {
              const cat = categoryById.get(t.categoryId);
              const isIncome = t.type === 'income' || incomeCategoryIds.has(t.categoryId);
              const editable = !t.savingsCorrection;
              const { colorClass, prefix, suffix } = amountStyle(t, kinds);
              const subtitle = [t.note, formatDateLabel(t.date, { day: 'numeric', month: 'short' })].filter(Boolean).join(' · ');
              return (
                <li key={t.id}>
                  <div
                    role={editable ? 'button' : undefined}
                    tabIndex={editable ? 0 : undefined}
                    onClick={() => { if (editable) onEdit(t); }}
                    onKeyDown={e => {
                      if (editable && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onEdit(t);
                      }
                    }}
                    className={cn(
                      'my-1 flex min-h-12 items-center gap-3 rounded-xl px-3 py-2.5',
                      editable && 'cursor-pointer transition-colors hover:bg-muted/60',
                      isIncome && 'border-l-[3px] border-income bg-income/5',
                    )}
                    data-testid={`transaction-${t.id}`}
                  >
                    <div
                      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: (cat?.color || '#6366F1') + '22' }}
                    >
                      <CategoryIcon icon={cat?.icon || 'DollarSign'} color={cat?.color || '#6366F1'} size={16} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {isCardBillPayment(t) ? 'Card payment' : cat?.name || 'Unknown category'}
                        <CardPurchaseBadge tx={t} />
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
                    </div>
                    <span className={cn('amount flex-shrink-0 whitespace-nowrap text-sm font-bold', colorClass)}>
                      {prefix}{formatAmount(t.amount)}{suffix && <span className="text-[11px] font-medium">{suffix}</span>}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {totalCount > transactions.length && (
            <button
              type="button"
              onClick={onViewAll}
              className="tap-target mx-auto mt-3 block text-sm font-medium text-accent hover:underline"
              data-testid="view-all-transactions"
            >
              View all {totalCount} transactions →
            </button>
          )}
        </>
      )}
    </section>
  );
}
