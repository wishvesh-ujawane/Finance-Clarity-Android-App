import { useMemo } from 'react';
import { useLocation } from 'wouter';
import { motion } from 'framer-motion';
import {
  ArrowUp, ArrowDown, ArrowUpDown, ArrowRightLeft, CreditCard, ChevronRight,
  AlertOctagon, AlertTriangle, CheckCircle2, CircleDashed,
} from 'lucide-react';
import { useFinance } from '@/context/FinanceContext';
import { useDefaultFabMenu } from '@/hooks/useDefaultFabMenu';
import { CategoryIcon } from '@/components/CategoryIcon';
import { ConnectDriveBanner } from '@/components/ConnectDriveBanner';
import { MonthEndReviewBanner } from '@/components/MonthEndReviewBanner';
import { CardPurchaseBadge } from '@/components/card/CardPurchaseBadge';
import { PeriodSelector } from '@/components/PeriodSelector';
import { TodayCard } from '@/components/TodayCard';
import { cn } from '@/lib/utils';
import {
  addMonths, formatAmount, formatDateLabel, formatMonthLabel, localDateStr,
} from '@/lib/finance-utils';
import { cardBillPaymentsIn, isCardBillPayment, isCardPurchase, isRefund, isSavingsContribution, isSavingsWithdrawal } from '@/lib/domain/finance-metrics';
import { spendingBetween } from '@/lib/domain/money-groups';

function prevMonth(month: string): string {
  return addMonths(month, -1);
}

const container = { hidden: {}, show: { transition: { staggerChildren: 0.05 } } };
const item = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };

export default function Dashboard() {
  const {
    transactions, categories, budgets, selectedMonth,
    getTotalIncome, getTotalExpenses, getBalance, getCarryForward, getNetBalanceToDate, getOutstandingCardBalance, getSpentForCategory,
    getGroupTotals, categoryKinds: kinds,
    openEditSheet, openCardSheet,
  } = useFinance();

  useDefaultFabMenu();

  const [, setLocation] = useLocation();

  // Pocket cash through today — month-agnostic, identical on every month tab.
  const netBalance = getNetBalanceToDate();
  // Outstanding credit-card balance — never month-scoped. The chip shows
  // once any card entry exists, so the details stay reachable at ₹0.
  const cardDebt = getOutstandingCardBalance();
  const hasCardActivity = useMemo(
    () => transactions.some(t => isCardPurchase(t) || isCardBillPayment(t)),
    [transactions]
  );
  // Per-month figures (these DO change with the month picker).
  const balance = getBalance(selectedMonth);
  const income = getTotalIncome(selectedMonth);
  // Spending is needs + wants; commitments and savings are outflows (PRD §6, D12).
  const expenses = getTotalExpenses(selectedMonth);
  const carryForward = getCarryForward(selectedMonth);

  const todayKey = localDateStr(new Date());
  const isCurrentMonth = selectedMonth === todayKey.slice(0, 7);

  const monthTransactions = useMemo(
    () => transactions.filter(t => t.date.startsWith(selectedMonth)),
    [transactions, selectedMonth]
  );

  // Today's spend + avg per day (current month: through today; past months: through last day of month)
  // Spending only (PRD §6): commitments, savings, and card bill payments are not spend.
  const { todaySpend, avgPerDay } = useMemo(() => {
    const today = isCurrentMonth ? Math.max(0, spendingBetween(monthTransactions, categories, todayKey, todayKey, { kinds })) : 0;
    const [yStr, mStr] = selectedMonth.split('-').map(Number);
    const monthLastDay = new Date(yStr, mStr, 0).getDate();
    const days = isCurrentMonth ? Math.max(1, new Date().getDate()) : monthLastDay;
    return { todaySpend: today, avgPerDay: expenses / days };
  }, [monthTransactions, categories, kinds, isCurrentMonth, todayKey, selectedMonth, expenses]);

  // Income category ids (used for transaction styling + skipping in budget alerts)
  const incomeCategoryIds = useMemo(
    () => new Set(categories.filter(c => c.type === 'income').map(c => c.id)),
    [categories]
  );

  // Every rupee out by group for the "Where did your money go?" card.
  const groups = getGroupTotals(selectedMonth);
  const cardBillsPaid = cardBillPaymentsIn(transactions, selectedMonth);
  const bucketTotal = groups.needs + groups.wants + groups.commitments + groups.savings;
  const bucketRows = useMemo(() => {
    const safePct = (v: number) => (bucketTotal > 0 ? (Math.max(0, v) / bucketTotal) * 100 : 0);
    return [
      {
        key: 'needs' as const,
        label: 'Needs',
        value: groups.needs,
        pct: safePct(groups.needs),
        href: '/transactions',
        barClass: 'bg-warning-fill',
        dotClass: 'bg-warning-fill',
        amountClass: 'text-foreground',
      },
      {
        key: 'wants' as const,
        label: 'Wants',
        value: groups.wants,
        pct: safePct(groups.wants),
        href: '/transactions',
        barClass: 'bg-spending',
        dotClass: 'bg-spending',
        amountClass: 'text-foreground',
      },
      {
        key: 'commitments' as const,
        label: 'Commitments',
        value: groups.commitments,
        pct: safePct(groups.commitments),
        href: '/transactions',
        barClass: 'bg-accent',
        dotClass: 'bg-accent',
        amountClass: 'text-accent',
      },
      {
        key: 'savings' as const,
        label: 'Savings',
        value: groups.savings,
        pct: safePct(groups.savings),
        href: '/transactions',
        barClass: 'bg-savings',
        dotClass: 'bg-savings',
        amountClass: 'text-savings',
      },
    ];
  }, [groups.needs, groups.wants, groups.commitments, groups.savings, bucketTotal]);

  // Budget alert chips: per-budget pct > 75. For commitment and savings
  // categories, hitting 100% is GOOD (fully paid / fully funded) so those
  // chips render green instead of amber/red.
  const budgetAlerts = useMemo(() => {
    return budgets
      .filter(b => b.month === selectedMonth)
      .map(b => {
        const cat = categories.find(c => c.id === b.categoryId);
        const spent = getSpentForCategory(b.categoryId, selectedMonth);
        const pct = b.limit > 0 ? (spent / b.limit) * 100 : 0;
        return {
          categoryId: b.categoryId,
          name: cat?.name || 'Unknown',
          categoryType: cat?.type,
          pct,
          overspend: spent - b.limit,
        };
      })
      .filter(a => a.pct > 75)
      .sort((a, b) => b.pct - a.pct);
  }, [budgets, selectedMonth, categories, getSpentForCategory]);

  // Group recent transactions by date (last 5 dates)
  const groupedRecent = useMemo(() => {
    const sorted = [...monthTransactions].sort((a, b) => b.date.localeCompare(a.date));
    const dateMap: Record<string, typeof sorted> = {};
    sorted.forEach(t => {
      if (!dateMap[t.date]) dateMap[t.date] = [];
      dateMap[t.date].push(t);
    });
    const dates = Object.keys(dateMap).sort((a, b) => b.localeCompare(a)).slice(0, 5);
    return dates.map(date => ({ date, transactions: dateMap[date] }));
  }, [monthTransactions]);

  const shownTxnCount = useMemo(
    () => groupedRecent.reduce((s, g) => s + g.transactions.length, 0),
    [groupedRecent]
  );

  const getCategoryById = (id: string) => categories.find(c => c.id === id);

  return (
    <div className="p-4 md:p-6 pb-40 md:pb-8">
      <MonthEndReviewBanner />
      <ConnectDriveBanner />
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Overview</p>
          <h1 className="text-2xl font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>Dashboard</h1>
        </div>
        <PeriodSelector />
      </div>

      <motion.div variants={container} initial="hidden" animate="show" className="space-y-4">
        {isCurrentMonth && <TodayCard />}

        {/* Balance Hero */}
        <motion.div variants={item} className="rounded-2xl bg-hero text-hero-foreground p-5 relative overflow-hidden" data-testid="balance-card">
          <div className="absolute -right-8 -top-8 w-40 h-40 rounded-full bg-hero-foreground/5 pointer-events-none" />
          <div className="absolute -right-4 -bottom-12 w-48 h-48 rounded-full bg-hero-foreground/5 pointer-events-none" />

          <p className="text-xs text-hero-foreground/60 font-medium uppercase tracking-wider mb-1">Lifetime balance</p>
          <p
            className={cn(
              'amount font-bold mb-1 leading-tight',
              Math.abs(netBalance) >= 10000000 ? 'text-2xl' : Math.abs(netBalance) >= 100000 ? 'text-3xl' : 'text-4xl',
              netBalance >= 0 ? 'text-income-on-hero' : 'text-spending-on-hero'
            )}
            style={{ fontFamily: 'var(--font-display)' }}
            data-testid="balance-amount"
          >
            {formatAmount(netBalance)}
          </p>

          {(cardDebt > 0 || hasCardActivity) && (
            <button
              type="button"
              onClick={openCardSheet}
              className="tap-target inline-flex items-center gap-1.5 bg-hero-foreground/10 hover:bg-hero-foreground/15 rounded-full px-3 py-1 mb-2 transition-colors"
              data-testid="card-debt-chip"
              aria-label={`${formatAmount(cardDebt)} on your card. Open card details to record a bill payment.`}
            >
              <CreditCard size={11} className="text-hero-foreground/70" aria-hidden="true" />
              <span className="amount text-[11px] font-semibold text-hero-foreground/90">
                {formatAmount(cardDebt)} on your card
              </span>
              <ChevronRight size={11} className="text-hero-foreground/70" aria-hidden="true" />
            </button>
          )}

          {/* Today's spend + avg/day */}
          <p className="amount text-[12px] text-hero-foreground/70 mb-3 leading-tight">
            Spent {formatAmount(todaySpend)} today · avg {formatAmount(Math.round(avgPerDay))}/day
          </p>

          {/* 2×2 stats grid: Income / Spending / Carry-forward / {Month} Balance */}
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-hero-foreground/10">
            <div>
              <div className="flex items-center gap-1 mb-0.5">
                <ArrowUp size={10} className="text-income-on-hero" />
                <p className="text-[11px] text-hero-foreground/60">Income</p>
              </div>
              <p className="amount text-sm font-bold text-income-on-hero truncate" data-testid="income-amount">{formatAmount(income)}</p>
            </div>
            <div>
              <div className="flex items-center gap-1 mb-0.5">
                <ArrowDown size={10} className="text-spending-on-hero" />
                <p className="text-[11px] text-hero-foreground/60">Spending</p>
              </div>
              <p className="amount text-sm font-bold text-spending-on-hero truncate" data-testid="expenses-amount">{formatAmount(expenses)}</p>
              <p className="text-[11px] text-hero-foreground/60 mt-0.5 truncate">needs + wants</p>
            </div>
            <div>
              <div className="flex items-center gap-1 mb-0.5">
                <ArrowRightLeft size={10} className="text-hero-foreground/60" />
                <p className="text-[11px] text-hero-foreground/60">Carry-forward</p>
              </div>
              <p className={cn('amount text-sm font-bold truncate', carryForward > 0 ? 'text-income-on-hero' : carryForward < 0 ? 'text-spending-on-hero' : 'text-hero-foreground/70')}>
                {formatAmount(carryForward)}
              </p>
              <p className="text-[11px] text-hero-foreground/60 mt-0.5 truncate">from {formatMonthLabel(prevMonth(selectedMonth))}</p>
            </div>
            <div className={cn('transition-colors', balance < 0 && 'bg-spending-on-hero/15 rounded-lg px-2 py-1 -mx-2 -my-1')}>
              <div className="flex items-center gap-1 mb-0.5">
                {balance > 0
                  ? <ArrowUp size={10} className="text-income-on-hero" />
                  : balance < 0
                    ? <ArrowDown size={10} className="text-spending-on-hero" />
                    : <ArrowUpDown size={10} className="text-hero-foreground/60" />}
                <p className="text-[11px] text-hero-foreground/60 truncate">{formatMonthLabel(selectedMonth)} balance</p>
              </div>
              <p
                className={cn('amount text-sm font-bold truncate', balance > 0 ? 'text-income-on-hero' : balance < 0 ? 'text-spending-on-hero' : 'text-hero-foreground')}
                data-testid="month-net-balance-amount"
              >
                {formatAmount(balance)}
              </p>
            </div>
          </div>
        </motion.div>

        {/* Budget Alert Strip (only if any chip) */}
        {budgetAlerts.length > 0 && (
          <motion.div variants={item} className="-mx-4 px-4 md:mx-0 md:px-0" data-testid="budget-alerts-strip">
            <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
              {budgetAlerts.map(alert => {
                const over = alert.pct > 100;
                const isGoalBucket = alert.categoryType === 'commitment' || alert.categoryType === 'savings';
                // Commitments/savings at 100% = "fully paid" / "fully funded"
                // = green. At >100% they're still a goal met (never red). For
                // 75–99%, show a neutral "almost there" chip.
                const chipClass = isGoalBucket
                  ? (alert.pct >= 100 ? 'bg-success-tint text-success' : 'bg-info-tint text-info')
                  : (over ? 'bg-danger-tint text-danger' : 'bg-warning-tint text-warning');
                // Status = icon + words, never color or emoji alone (DESIGN §5.10).
                const [StatusIcon, label] = isGoalBucket
                  ? (alert.pct >= 100
                      ? [CheckCircle2, `${alert.name} ${alert.categoryType === 'savings' ? 'funded' : 'paid'}`] as const
                      : [CircleDashed, `${alert.name} ${Math.round(alert.pct)}% ${alert.categoryType === 'savings' ? 'funded' : 'paid'}`] as const)
                  : (over
                      ? [AlertOctagon, `${alert.name} over by ${formatAmount(alert.overspend)}`] as const
                      : [AlertTriangle, `${alert.name} ${Math.round(alert.pct)}% used`] as const);
                return (
                  <button
                    key={alert.categoryId}
                    type="button"
                    onClick={() => setLocation(`/budgets?highlight=${encodeURIComponent(alert.categoryId)}`)}
                    className={cn(
                      'tap-target flex-shrink-0 inline-flex items-center gap-1 min-h-9 px-3 py-2 rounded-full text-xs font-semibold whitespace-nowrap hover:opacity-90 transition-opacity',
                      chipClass,
                    )}
                    data-testid={`budget-alert-${alert.categoryId}`}
                  >
                    <StatusIcon size={13} aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}

        {/* Where did your money go? — every rupee out by group (needs / wants /
            commitments / savings). Spending is needs + wants; commitments and
            savings are outflows, not spending (PRD §6, D12). Card bill
            payments are listed but not added, because their purchases were
            already counted. */}
        <motion.div variants={item} className="bg-card border border-border rounded-2xl p-5" data-testid="bucket-breakdown">
          <h2 className="text-sm font-bold text-foreground mb-3" style={{ fontFamily: 'var(--font-display)' }}>
            Where did your money go?
          </h2>
          {bucketTotal === 0 && cardBillsPaid === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
              <p className="text-sm font-medium">No outflow recorded this month</p>
              <p className="text-xs mt-1">Add a transaction to see your breakdown</p>
            </div>
          ) : (
            <div className="space-y-3">
              {bucketRows.map(row => (
                <button
                  key={row.key}
                  type="button"
                  onClick={() => setLocation(row.href)}
                  className="w-full min-h-12 text-left group rounded-xl px-2 -mx-2 py-2 hover:bg-muted/40 transition-colors"
                  data-testid={`bucket-row-${row.key}`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={cn('inline-block w-2 h-2 rounded-full flex-shrink-0', row.dotClass)} aria-hidden />
                      <span className="text-sm font-medium text-foreground truncate">{row.label}</span>
                      <span className="text-[11px] text-muted-foreground flex-shrink-0">{Math.round(row.pct)}%</span>
                    </div>
                    <span className={cn('amount text-sm font-bold flex-shrink-0 whitespace-nowrap', row.amountClass)}>
                      {formatAmount(row.value)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                    <div
                      className={cn('h-full rounded-full transition-all', row.barClass)}
                      style={{ width: `${Math.max(2, Math.min(100, row.pct))}%` }}
                    />
                  </div>
                </button>
              ))}
              <div className="pt-2 border-t border-border flex items-center justify-between">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Total outflow</span>
                <span className="amount text-sm font-bold text-foreground whitespace-nowrap" data-testid="bucket-total">{formatAmount(bucketTotal)}</span>
              </div>
              {cardBillsPaid > 0 && (
                <button
                  type="button"
                  onClick={openCardSheet}
                  className="w-full min-h-12 flex items-center justify-between gap-3 rounded-xl px-2 -mx-2 py-2 text-left hover:bg-muted/40 transition-colors"
                  data-testid="bucket-card-bills"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <CreditCard size={14} className="text-muted-foreground flex-shrink-0" aria-hidden="true" />
                    <span className="text-xs text-muted-foreground">Card bills paid (already counted when you spent)</span>
                  </span>
                  <span className="amount text-sm font-semibold text-foreground whitespace-nowrap">{formatAmount(cardBillsPaid)}</span>
                </button>
              )}
            </div>
          )}
        </motion.div>

        {/* Recent Transactions — grouped by date */}
        <motion.div variants={item} className="bg-card border border-border rounded-2xl p-5">
          <h2 className="text-sm font-bold text-foreground mb-4" style={{ fontFamily: 'var(--font-display)' }}>
            Recent Transactions ({monthTransactions.length} this month)
          </h2>
          {groupedRecent.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <p className="text-sm font-medium">No transactions this month</p>
              <p className="text-xs mt-1">Tap the + button to add your first transaction</p>
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {groupedRecent.map(({ date, transactions: dayTxns }) => (
                  <div key={date}>
                    <p className="text-xs font-semibold text-muted-foreground mb-2">{formatDateLabel(date)}</p>
                    <div className="space-y-1">
                      {dayTxns.map(t => {
                        const cat = getCategoryById(t.categoryId);
                        const isIncome = t.type === 'income' || incomeCategoryIds.has(t.categoryId);
                        return (
                          <div
                            key={t.id}
                            role={t.savingsCorrection ? undefined : 'button'}
                            tabIndex={t.savingsCorrection ? undefined : 0}
                            onClick={() => { if (!t.savingsCorrection) openEditSheet(t); }}
                            onKeyDown={e => {
                              if (!t.savingsCorrection && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault();
                                openEditSheet(t);
                              }
                            }}
                            className={cn(
                              'group flex items-center gap-3 py-3 px-3 rounded-xl',
                              !t.savingsCorrection && 'hover:bg-muted/60 transition-colors cursor-pointer',
                              isIncome && 'border-l-[3px] border-income bg-income/5',
                            )}
                            data-testid={`transaction-${t.id}`}
                          >
                            <div
                              className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                              style={{ backgroundColor: (cat?.color || '#6366F1') + '22' }}
                            >
                              <CategoryIcon icon={cat?.icon || 'DollarSign'} color={cat?.color || '#6366F1'} size={16} />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-foreground truncate">
                                {isCardBillPayment(t) ? 'Card payment' : cat?.name || 'Unknown'}
                                <CardPurchaseBadge tx={t} />
                              </p>
                              {t.note && <p className="text-xs text-muted-foreground truncate">{t.note}</p>}
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              {(() => {
                                const isSavings = isSavingsContribution(t, kinds);
                                const isPayment = isCardBillPayment(t);
                                const isMovedBack = isSavingsWithdrawal(t, kinds);
                                const colorClass = isMovedBack
                                  ? 'text-savings'
                                  : t.type === 'income'
                                    ? 'text-income'
                                    : isSavings
                                      ? 'text-savings'
                                      : isPayment
                                        ? 'text-foreground'
                                        : 'text-spending';
                                const prefix = t.type === 'income' ? '+' : isSavings ? '↗' : isPayment ? '' : '−';
                                const suffix = isRefund(t, kinds) ? ' refund' : isMovedBack ? ' from savings' : '';
                                return (
                                  <span className={cn('amount text-sm font-bold whitespace-nowrap', colorClass)}>
                                    {prefix}{formatAmount(t.amount)}{suffix && <span className="text-[11px] font-medium">{suffix}</span>}
                                  </span>
                                );
                              })()}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {monthTransactions.length > shownTxnCount && (
                <button
                  type="button"
                  onClick={() => setLocation('/transactions')}
                  className="tap-target block mx-auto mt-4 text-sm font-medium text-accent hover:underline"
                  data-testid="view-all-transactions"
                >
                  View all {monthTransactions.length} transactions →
                </button>
              )}
            </>
          )}
        </motion.div>
      </motion.div>
    </div>
  );
}
