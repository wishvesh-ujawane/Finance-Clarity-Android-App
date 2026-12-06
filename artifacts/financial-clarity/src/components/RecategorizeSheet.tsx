import { useMemo } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { CategoryIcon } from '@/components/CategoryIcon';
import { useFinance } from '@/context/FinanceContext';
import { isCategoryActive } from '@/lib/category-rules';
import { spendingGroupOf } from '@/lib/domain/money-groups';
import { SYSTEM_ADJUSTMENT_CATEGORY_IDS, type Category, type Transaction } from '@/lib/types';

const SYSTEM_ID_SET: ReadonlySet<string> = new Set(SYSTEM_ADJUSTMENT_CATEGORY_IDS);

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selected: Transaction[];
  onPick: (categoryId: string) => void;
}

/**
 * Category picker for moving several entries at once (PRD D12). Money out can
 * move to needs, wants, commitment, or savings categories. Money in can move
 * to an income category, to a spending category (it becomes a refund), or to
 * a savings category (it becomes money moved back from savings).
 */
export function RecategorizeSheet({ open, onOpenChange, selected, onPick }: Props) {
  const { categories } = useFinance();
  const isIncome = selected.length > 0 && selected[0].type === 'income';
  const hasCardPurchase = selected.some(t => t.paymentMethod === 'credit-card');

  const sections = useMemo(() => {
    const usable = categories
      .filter(c => isCategoryActive(c) && !SYSTEM_ID_SET.has(c.id))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    const spending = (group: 'needs' | 'wants') =>
      usable.filter(c => (c.type === 'expense' || c.type === 'both') && spendingGroupOf(c) === group);
    const out: Array<{ key: string; title: string; items: Category[] }> = isIncome
      ? [
          { key: 'income', title: 'Income', items: usable.filter(c => c.type === 'income' || c.type === 'both') },
          { key: 'refund', title: 'Refund to (lowers that category\u2019s spending)', items: usable.filter(c => c.type === 'expense' || c.type === 'commitment') },
          { key: 'withdrawal', title: 'From savings (not income)', items: usable.filter(c => c.type === 'savings') },
        ]
      : [
          { key: 'needs', title: 'Needs', items: spending('needs') },
          { key: 'wants', title: 'Wants', items: spending('wants') },
          { key: 'commitments', title: 'Commitments', items: usable.filter(c => c.type === 'commitment') },
          { key: 'savings', title: 'Savings', items: hasCardPurchase ? [] : usable.filter(c => c.type === 'savings') },
        ];
    return out.filter(s => s.items.length > 0);
  }, [categories, isIncome, hasCardPurchase]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto rounded-t-2xl p-5" data-testid="recategorize-sheet">
        <SheetHeader className="text-left pr-8">
          <SheetTitle className="text-base" style={{ fontFamily: 'var(--font-display)' }}>
            Move {selected.length} {selected.length === 1 ? 'entry' : 'entries'} to
          </SheetTitle>
          <SheetDescription>
            Amounts, dates, notes, and card status stay the same. Totals and budgets update.
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-4">
          {sections.map(section => (
            <section key={section.key} aria-label={section.title}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{section.title}</p>
              <div className="grid grid-cols-2 gap-2">
                {section.items.map(cat => (
                  <button
                    key={`${section.key}-${cat.id}`}
                    type="button"
                    onClick={() => onPick(cat.id)}
                    className="flex min-h-12 items-center gap-2 rounded-xl border border-border px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-muted/40"
                    data-testid={`recategorize-${cat.id}`}
                  >
                    <CategoryIcon icon={cat.icon} color={cat.color} size={14} />
                    <span className="truncate">{cat.name}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
