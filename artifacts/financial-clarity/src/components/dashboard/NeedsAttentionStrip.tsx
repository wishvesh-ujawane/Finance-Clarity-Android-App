import { AlertOctagon, AlertTriangle, CalendarClock, CheckCircle2, ChevronRight, CircleDashed, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatAmount, formatDateLabel } from '@/lib/format';
import type { Category } from '@/lib/types';

export interface BudgetAttention {
  kind: 'budget';
  categoryId: string;
  name: string;
  categoryType?: Category['type'];
  /** Percent of the limit used. */
  pct: number;
  spent: number;
  limit: number;
}

export interface UpcomingAttention {
  kind: 'upcoming';
  ruleId: string;
  description: string;
  amount: number;
  date: string;
  dueInDays: number;
}

export type AttentionItem = BudgetAttention | UpcomingAttention;

interface Props {
  items: AttentionItem[];
  onOpenBudget: (categoryId: string) => void;
  onOpenRecurring: () => void;
}

interface CardContent {
  Icon: LucideIcon;
  pill: string;
  pillClass: string;
  title: string;
  detail: string;
  detailClass: string;
}

function budgetContent(item: BudgetAttention): CardContent {
  const left = item.limit - item.spent;
  const base = { title: item.name, detailClass: 'text-muted-foreground' };
  if (item.categoryType === 'commitment' || item.categoryType === 'savings') {
    const verb = item.categoryType === 'savings' ? 'funded' : 'paid';
    // Reaching a commitment or savings limit is good news, never an error (DESIGN §5.9).
    return item.pct >= 100
      ? { ...base, Icon: CheckCircle2, pill: verb === 'funded' ? 'Funded' : 'Paid', pillClass: 'bg-success-tint text-success', detail: `${formatAmount(item.spent)} of ${formatAmount(item.limit)}` }
      : { ...base, Icon: CircleDashed, pill: `${Math.round(item.pct)}% ${verb}`, pillClass: 'bg-info-tint text-info', detail: `${formatAmount(left)} to go` };
  }
  return item.pct > 100
    ? { ...base, Icon: AlertOctagon, pill: 'Over budget', pillClass: 'bg-danger-tint text-danger', detail: `Spent ${formatAmount(item.spent)} · over by ${formatAmount(-left)}`, detailClass: 'text-danger' }
    : { ...base, Icon: AlertTriangle, pill: `${Math.round(item.pct)}% used`, pillClass: 'bg-warning-tint text-warning', detail: `${formatAmount(left)} left of ${formatAmount(item.limit)}` };
}

function upcomingContent(item: UpcomingAttention): CardContent {
  return {
    Icon: CalendarClock,
    pill: item.dueInDays === 1 ? 'Due tomorrow' : `Due ${formatDateLabel(item.date, { day: 'numeric', month: 'short' })}`,
    pillClass: 'bg-info-tint text-info',
    title: item.description,
    detail: `${formatAmount(item.amount)} in ${item.dueInDays} ${item.dueInDays === 1 ? 'day' : 'days'}`,
    detailClass: 'text-muted-foreground',
  };
}

/**
 * Horizontally scrolling cards for budgets near or over their limit and the
 * next recurring payments (DESIGN §13.3). Status is always an icon plus words.
 */
export function NeedsAttentionStrip({ items, onOpenBudget, onOpenRecurring }: Props) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="needs-attention-title" data-testid="needs-attention">
      <h2 id="needs-attention-title" className="mb-2 text-sm font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
        Needs attention
      </h2>
      <div className="-mx-4 px-4 md:mx-0 md:px-0">
        <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }} data-testid="budget-alerts-strip">
          {items.map(item => {
            const { Icon, pill, pillClass, title, detail, detailClass } =
              item.kind === 'budget' ? budgetContent(item) : upcomingContent(item);
            return (
              <button
                key={item.kind === 'budget' ? `budget-${item.categoryId}` : `upcoming-${item.ruleId}`}
                type="button"
                onClick={() => (item.kind === 'budget' ? onOpenBudget(item.categoryId) : onOpenRecurring())}
                className="flex w-56 min-h-12 flex-shrink-0 flex-col justify-between gap-2 rounded-2xl border border-border bg-card p-3 text-left transition-colors hover:bg-muted/40"
                data-testid={item.kind === 'budget' ? `budget-alert-${item.categoryId}` : `upcoming-${item.ruleId}`}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className={cn('inline-flex min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold', pillClass)}>
                    <Icon size={13} className="flex-shrink-0" aria-hidden="true" />
                    <span className="truncate">{pill}</span>
                  </span>
                  <ChevronRight size={14} className="flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
                <span className="block w-full min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground">{title}</span>
                  <span className={cn('amount block text-xs font-medium', detailClass)}>{detail}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
