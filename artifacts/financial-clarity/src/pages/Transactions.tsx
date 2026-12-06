import { useState, useMemo, useCallback } from 'react';
import { Link } from 'wouter';
import { motion } from 'framer-motion';
import { Calendar, CheckSquare, Download, FileText, MessageSquareText, Search, X } from 'lucide-react';
import { useFinance } from '@/context/FinanceContext';
import { useDefaultFabMenu } from '@/hooks/useDefaultFabMenu';
import { CategoryIcon } from '@/components/CategoryIcon';
import { RecategorizeSheet } from '@/components/RecategorizeSheet';
import { cn } from '@/lib/utils';
import { formatDateLabel, formatAmount, localDateStr } from '@/lib/finance-utils';
import { buildTransactionsCsv, exportCsvFile } from '@/lib/csv';
import { isCategoryActive } from '@/lib/category-rules';
import { isCardBillPayment, isRefund, isSavingsWithdrawal, sumConsumption, sumIncome } from '@/lib/domain/finance-metrics';
import { SYSTEM_ADJUSTMENT_CATEGORY_IDS, type Transaction } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { CardPurchaseBadge } from '@/components/card/CardPurchaseBadge';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';

const SYSTEM_ID_SET: ReadonlySet<string> = new Set(SYSTEM_ADJUSTMENT_CATEGORY_IDS);

/** Entries that can be moved to another category in bulk. */
function isMovable(t: Transaction): boolean {
  return !t.savingsCorrection && !isCardBillPayment(t) && !SYSTEM_ID_SET.has(t.categoryId);
}

type RangePreset = 'current' | 'last1' | 'last3' | 'custom';

function getPresetRange(preset: RangePreset, customFrom: string, customTo: string): { from: string; to: string } {
  const now = new Date();
  if (preset === 'current') {
    // Current month: 1st of this month through today
    const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: localDateStr(firstOfMonth), to: localDateStr(now) };
  }
  if (preset === 'last1') {
    // Previous full calendar month only (e.g. May → April 1–30)
    const firstOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDayOfPrevMonth = new Date(firstOfCurrentMonth.getTime() - 1);
    const firstDayOfPrevMonth = new Date(lastDayOfPrevMonth.getFullYear(), lastDayOfPrevMonth.getMonth(), 1);
    return {
      from: localDateStr(firstDayOfPrevMonth),
      to: localDateStr(lastDayOfPrevMonth),
    };
  }
  if (preset === 'last3') {
    // From 1st of 3 calendar months ago to today
    const d = new Date(now.getFullYear(), now.getMonth() - 3, 1);
    return { from: localDateStr(d), to: localDateStr(now) };
  }
  return { from: customFrom, to: customTo };
}

function formatPeriodLabel(preset: RangePreset, from: string, to: string): string {
  if (preset === 'current') {
    const d = new Date(from + 'T00:00:00');
    return `${d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} (so far)`;
  }
  if (preset === 'last1') {
    const d = new Date(from + 'T00:00:00');
    return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  }
  if (preset === 'last3') return 'Last 3 Months';
  return `${from} to ${to}`;
}

export default function Transactions() {
  const { transactions, categories, openEditSheet, deleteTransaction, recategorizeTransactions, categoryKinds: kinds, pendingSms } = useFinance();

  useDefaultFabMenu();

  const [preset, setPreset] = useState<RangePreset>('current');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 3);
    d.setDate(1);
    return localDateStr(d);
  });
  const [customTo, setCustomTo] = useState(() => localDateStr(new Date()));
  const [filterType, setFilterType] = useState<'all' | 'income' | 'expense'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [exportError, setExportError] = useState('');
  const [correctionToDelete, setCorrectionToDelete] = useState<Transaction | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [recategorizeOpen, setRecategorizeOpen] = useState(false);
  const [moveMessage, setMoveMessage] = useState('');
  const [moveError, setMoveError] = useState('');

  const { from: effectiveFrom, to: effectiveTo } = useMemo(
    () => getPresetRange(preset, customFrom, customTo),
    [preset, customFrom, customTo]
  );

  const categoryById = useMemo(
    () => new Map(categories.map(c => [c.id, c])),
    [categories]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions
      .filter(t => {
        if (t.date < effectiveFrom || t.date > effectiveTo) return false;
        if (filterType !== 'all' && t.type !== filterType) return false;
        if (q) {
          const cat = categoryById.get(t.categoryId);
          const haystack = [
            cat?.name || '',
            t.note || '',
            String(t.amount),
            t.amount.toFixed(2),
          ].join(' ').toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, effectiveFrom, effectiveTo, filterType, searchQuery, categoryById]);

  const grouped = useMemo(() => {
    const map: Record<string, typeof filtered> = {};
    filtered.forEach(t => {
      if (!map[t.date]) map[t.date] = [];
      map[t.date].push(t);
    });
    return Object.keys(map).sort((a, b) => b.localeCompare(a)).map(date => ({ date, txns: map[date] }));
  }, [filtered]);

  // PRD §6, D12: "Spending" is needs + wants — commitments, savings
  // contributions, and card bill payments are listed but not counted. Refunds
  // lower it.
  const totalIncome = sumIncome(filtered, { kinds });
  const totalSpending = sumConsumption(filtered.filter(t => !kinds.commitments.has(t.categoryId)), { kinds });

  const getCategoryById = (id: string) => categoryById.get(id);

  const selected = useMemo(
    () => transactions.filter(t => selectedIds.has(t.id)),
    [transactions, selectedIds],
  );
  const mixedSelection = selected.some(t => t.type === 'income') && selected.some(t => t.type === 'expense');

  const toggleSelected = (t: Transaction) => {
    if (!isMovable(t)) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(t.id)) next.delete(t.id);
      else next.add(t.id);
      return next;
    });
    setMoveMessage('');
    setMoveError('');
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setMoveError('');
  };

  const moveSelected = (categoryId: string) => {
    const result = recategorizeTransactions([...selectedIds], categoryId);
    setRecategorizeOpen(false);
    if (!result.ok) {
      setMoveError(result.message);
      return;
    }
    const name = categoryById.get(categoryId)?.name ?? 'the category';
    setMoveMessage(`Moved ${selectedIds.size} ${selectedIds.size === 1 ? 'entry' : 'entries'} to ${name}.`);
    exitSelectMode();
  };

  const downloadCSV = useCallback(async () => {
    setExportError('');
    const allForExport = transactions
      .filter(t => t.date >= effectiveFrom && t.date <= effectiveTo)
      .sort((a, b) => b.date.localeCompare(a.date));

    const period = formatPeriodLabel(preset, effectiveFrom, effectiveTo).replace(/\s+/g, '-').toLowerCase();
    try {
      await exportCsvFile(`financial-clarity-${period}.csv`, buildTransactionsCsv(allForExport, categories));
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    }
  }, [transactions, categories, effectiveFrom, effectiveTo, preset]);

  const removeCorrection = () => {
    if (!correctionToDelete) return;
    const result = deleteTransaction(correctionToDelete.id);
    if (!result.ok) {
      setDeleteError(result.message);
      return;
    }
    setDeleteError('');
    setCorrectionToDelete(null);
  };

  return (
    <div className={cn('p-4 md:p-6', selectMode ? 'pb-72 md:pb-40' : 'pb-40 md:pb-8')}>
      <AlertDialog open={correctionToDelete !== null} onOpenChange={open => { if (!open) { setCorrectionToDelete(null); setDeleteError(''); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove savings correction?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove {correctionToDelete ? formatAmount(correctionToDelete.amount) : ''} of savings correction?
              Savings, bank, and lifetime calculations will change. Earlier reconciliation records and bank adjustments stay unchanged.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={removeCorrection} data-testid="confirm-delete-savings-correction">Remove correction</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">History</p>
          <h1 className="text-2xl font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>Transactions</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="select-transactions"
            onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            aria-pressed={selectMode}
            className={cn(
              'tap-target flex min-h-10 items-center gap-2 px-3 rounded-xl border text-sm font-semibold',
              selectMode ? 'bg-accent text-accent-foreground border-accent' : 'bg-card border-border text-foreground hover:bg-muted/60',
            )}
          >
            <CheckSquare size={14} />
            {selectMode ? 'Done' : 'Select'}
          </button>
          <button
            data-testid="download-csv"
            onClick={downloadCSV}
            disabled={transactions.length === 0}
            className="tap-target flex min-h-10 items-center gap-2 px-4 rounded-xl bg-card border border-border text-foreground hover:bg-muted/60 text-sm font-semibold disabled:opacity-40"
          >
            <Download size={14} />
            Export CSV
          </button>
        </div>
      </div>
      {exportError && <p className="text-xs font-medium text-destructive mb-3">{exportError}</p>}
      {pendingSms.length > 0 && (
        <Link
          href="/settings/sms-import"
          data-testid="sms-review-banner"
          className="mb-4 flex min-h-12 items-center gap-3 rounded-xl border border-info/20 bg-info-tint px-4 py-3 text-sm text-foreground hover:bg-info/10"
        >
          <MessageSquareText size={16} className="flex-shrink-0 text-info" aria-hidden="true" />
          <span className="flex-1">
            {pendingSms.length === 1 ? '1 bank SMS waits' : `${pendingSms.length} bank SMS wait`} for your review.
          </span>
          <span className="font-semibold text-info">Review</span>
        </Link>
      )}
      {moveMessage && <p className="text-xs font-medium text-success mb-3" role="status" data-testid="move-message">{moveMessage}</p>}
      {selectMode && (
        <p className="text-xs text-muted-foreground mb-3" data-testid="select-hint">
          Tap entries to select them, then choose a new category. Card bill payments and review entries can&rsquo;t be moved.
        </p>
      )}

      {/* Search */}
      <div className="relative mb-4">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          data-testid="transactions-search"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="Search by category, note, or amount"
          className="w-full pl-9 pr-9 py-3 text-sm bg-card border border-border rounded-xl outline-none focus:ring-2 focus:ring-accent text-foreground placeholder:text-muted-foreground"
        />
        {searchQuery && (
          <button
            type="button"
            data-testid="transactions-search-clear"
            onClick={() => setSearchQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center tap-target"
            aria-label="Clear search"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {/* Range Filters */}
      <div className="bg-card border border-border rounded-2xl p-4 mb-4 space-y-3">
        <div className="flex gap-2">
          {([
            { key: 'current', label: 'This Month' },
            { key: 'last1', label: 'Last Month' },
            { key: 'last3', label: 'Last 3 Months' },
            { key: 'custom', label: 'Custom' },
          ] as { key: RangePreset; label: string }[]).map(({ key, label }) => (
            <button
              key={key}
              data-testid={`range-${key}`}
              onClick={() => setPreset(key)}
              className={cn(
                'flex-1 min-h-9 py-2 rounded-xl text-[11px] font-semibold transition-all tap-target',
                preset === key ? 'bg-accent text-accent-foreground shadow' : 'bg-muted text-muted-foreground hover:text-foreground'
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex gap-2 items-center">
            <div className="flex-1">
              <label htmlFor="from-date" className="text-[11px] text-muted-foreground font-medium block mb-1">From</label>
              <input id="from-date"
                data-testid="from-date"
                type="date"
                value={customFrom}
                onChange={e => setCustomFrom(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-muted rounded-xl border-0 outline-none focus:ring-2 focus:ring-accent text-foreground"
              />
            </div>
            <Calendar size={14} className="text-muted-foreground mt-4 flex-shrink-0" />
            <div className="flex-1">
              <label htmlFor="to-date" className="text-[11px] text-muted-foreground font-medium block mb-1">To</label>
              <input id="to-date"
                data-testid="to-date"
                type="date"
                value={customTo}
                onChange={e => setCustomTo(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-muted rounded-xl border-0 outline-none focus:ring-2 focus:ring-accent text-foreground"
              />
            </div>
          </div>
        )}

        {/* Active range label */}
        <p className="text-[11px] text-muted-foreground">
          Showing: <span className="font-semibold text-foreground">{formatPeriodLabel(preset, effectiveFrom, effectiveTo)}</span>
          {preset !== 'custom' && (
            <span className="ml-1">({effectiveFrom} — {effectiveTo})</span>
          )}
        </p>

        {/* Type filter */}
        <div className="flex gap-2">
          {(['all', 'income', 'expense'] as const).map(t => (
            <button
              key={t}
              data-testid={`filter-${t}`}
              onClick={() => setFilterType(t)}
              className={cn(
                'flex-1 min-h-9 py-2 rounded-lg text-xs font-semibold capitalize transition-all tap-target',
                filterType === t
                  ? t === 'all' ? 'bg-hero text-hero-foreground' : t === 'income' ? 'bg-income text-hero-foreground' : 'bg-spending text-hero-foreground'
                  : 'bg-muted text-muted-foreground'
              )}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        <div className="bg-card border border-border rounded-xl p-3 text-center">
          <p className="text-[11px] text-muted-foreground">Transactions</p>
          <p className="text-base font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>{filtered.length}</p>
        </div>
        <div className="bg-card border border-border rounded-xl p-3 text-center">
          <p className="text-[11px] text-muted-foreground">Income</p>
          <p className="text-xs font-bold text-income whitespace-nowrap amount">{formatAmount(totalIncome)}</p>
        </div>
        <div className="bg-card border border-border rounded-xl p-3 text-center">
          <p className="text-[11px] text-muted-foreground">Spending</p>
          <p className="text-xs font-bold text-spending whitespace-nowrap amount" data-testid="transactions-spending-total">{formatAmount(totalSpending)}</p>
        </div>
      </div>

      {/* Transaction List grouped by date */}
      {grouped.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
          <div className="w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mb-4">
            <FileText size={24} />
          </div>
          <p className="text-sm font-semibold mb-1">No transactions found</p>
          <p className="text-xs text-center max-w-xs">
            {preset === 'current'
              ? `No transactions yet for ${formatPeriodLabel(preset, effectiveFrom, effectiveTo)}`
              : preset === 'last1'
              ? `No transactions recorded for ${formatPeriodLabel(preset, effectiveFrom, effectiveTo)}`
              : preset === 'last3'
                ? 'No transactions in the last 3 months'
                : `No transactions between ${effectiveFrom} and ${effectiveTo}`}
          </p>
          <p className="text-xs mt-1 text-muted-foreground/60">Try a different date range or add some transactions</p>
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map(({ date, txns }, gi) => {
            const dayIncome = sumIncome(txns, { kinds });
            const dayExpense = sumConsumption(txns, { kinds });

            return (
              <motion.div
                key={date}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: gi * 0.04 }}
              >
                {/* Date header */}
                <div className="flex items-center justify-between mb-2 px-1">
                  <p className="min-w-0 truncate text-xs font-bold text-foreground">
                    {formatDateLabel(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  </p>
                  <div className="flex flex-shrink-0 items-center gap-3 whitespace-nowrap text-[11px] font-semibold amount">
                    {dayIncome > 0 && <span className="text-income">+{formatAmount(dayIncome)}</span>}
                    {dayExpense > 0 && <span className="text-spending">-{formatAmount(dayExpense)}</span>}
                  </div>
                </div>

                <div className="bg-card border border-border rounded-2xl overflow-hidden divide-y divide-border">
                  {txns.map(t => {
                    const cat = getCategoryById(t.categoryId);
                    const movable = isMovable(t);
                    const isSelected = selectedIds.has(t.id);
                    const interactive = selectMode ? movable : !t.savingsCorrection;
                    const activate = () => {
                      if (selectMode) toggleSelected(t);
                      else if (!t.savingsCorrection) openEditSheet(t);
                    };
                    return (
                      <div
                        key={t.id}
                        role={interactive ? (selectMode ? 'checkbox' : 'button') : undefined}
                        aria-checked={selectMode && movable ? isSelected : undefined}
                        tabIndex={interactive ? 0 : undefined}
                        onClick={activate}
                        onKeyDown={e => {
                          if (interactive && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            activate();
                          }
                        }}
                        className={cn(
                          'group flex items-center gap-3 px-4 py-3',
                          interactive && 'hover:bg-muted/40 transition-colors cursor-pointer',
                          isSelected && 'bg-accent/10',
                          selectMode && !movable && 'opacity-50',
                        )}
                        data-testid={`txn-${t.id}`}
                      >
                        {selectMode && (
                          <input
                            type="checkbox"
                            tabIndex={-1}
                            aria-hidden="true"
                            readOnly
                            checked={isSelected}
                            disabled={!movable}
                            className="h-5 w-5 flex-shrink-0 accent-accent pointer-events-none"
                            data-testid={`select-${t.id}`}
                          />
                        )}
                        <div
                          className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                          style={{ backgroundColor: (cat?.color || '#6366F1') + '22' }}
                        >
                          <CategoryIcon icon={cat?.icon || 'DollarSign'} color={cat?.color || '#6366F1'} size={16} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="truncate text-sm font-medium text-foreground">
                            {isCardBillPayment(t) ? 'Card payment' : cat?.name || 'Unknown'}
                            {cat && !isCardBillPayment(t) && !isCategoryActive(cat) && (
                              <span className="ml-1.5 rounded-lg bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground align-middle">Inactive</span>
                            )}
                            <CardPurchaseBadge tx={t} />
                          </p>
                          {t.note && <p className="text-xs text-muted-foreground truncate">{t.note}</p>}
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className={cn('flex-shrink-0 whitespace-nowrap amount text-sm font-bold', isSavingsWithdrawal(t, kinds) ? 'text-savings' : t.type === 'income' ? 'text-income' : isCardBillPayment(t) ? 'text-foreground' : cat?.type === 'savings' ? 'text-savings' : 'text-spending')}>
                            {t.type === 'income' ? '+' : isCardBillPayment(t) ? '' : '-'}{formatAmount(t.amount)}
                            {isRefund(t, kinds) && <span className="text-[11px] font-medium"> refund</span>}
                            {isSavingsWithdrawal(t, kinds) && <span className="text-[11px] font-medium"> from savings</span>}
                          </span>
                          {t.savingsCorrection && !selectMode && (
                            <Button variant="ghost" size="sm" onClick={() => { setDeleteError(''); setCorrectionToDelete(t); }}
                              aria-label="Remove savings correction" data-testid={`delete-savings-correction-${t.id}`}>
                              Remove
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {selectMode && (
        <div
          className="fixed inset-x-0 z-40 mx-auto w-full max-w-[560px] px-4"
          style={{ bottom: 'calc(10rem + env(safe-area-inset-bottom))' }}
          data-testid="select-bar"
        >
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3 shadow-lg">
            <span className="text-sm font-semibold text-foreground" data-testid="select-count">
              {selectedIds.size} selected
            </span>
            <Button
              type="button"
              onClick={() => setRecategorizeOpen(true)}
              disabled={selectedIds.size === 0 || mixedSelection}
              data-testid="change-category"
            >
              Change category
            </Button>
          </div>
          {mixedSelection && (
            <p className="mt-1 rounded-lg bg-card px-3 py-1 text-xs text-muted-foreground" role="status">
              Select only money out or only money in to move them together.
            </p>
          )}
          {moveError && <p className="mt-1 rounded-lg bg-card px-3 py-1 text-xs font-medium text-destructive" role="alert" data-testid="move-error">{moveError}</p>}
        </div>
      )}
      <RecategorizeSheet
        open={recategorizeOpen}
        onOpenChange={setRecategorizeOpen}
        selected={selected}
        onPick={moveSelected}
      />
    </div>
  );
}
