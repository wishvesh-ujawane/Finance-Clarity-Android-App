import { useMemo } from 'react';
import { useLocation } from 'wouter';
import { motion } from 'framer-motion';
import { ArrowUp, ArrowDown, ArrowUpDown, ArrowRightLeft, CreditCard, ChevronRight } from 'lucide-react';
import { useFinance } from '@/context/FinanceContext';
import { useDefaultFabMenu } from '@/hooks/useDefaultFabMenu';
import { ConnectDriveBanner } from '@/components/ConnectDriveBanner';
import { MonthEndReviewBanner } from '@/components/MonthEndReviewBanner';
import { PeriodSelector } from '@/components/PeriodSelector';
import { TodayCard } from '@/components/TodayCard';
import { NeedsAttentionStrip, type AttentionItem } from '@/components/dashboard/NeedsAttentionStrip';
import { OutflowDonutCard } from '@/components/dashboard/OutflowDonutCard';
import { SpendingBudgetTile } from '@/components/dashboard/SpendingBudgetTile';
import { SavingsTargetTile, type SavingsTargetRow } from '@/components/dashboard/SavingsTargetTile';
import { RecentActivityCard } from '@/components/dashboard/RecentActivityCard';
import { cn } from '@/lib/utils';
import { formatAmount, formatMonthLabel, formatMonthShort } from '@/lib/format';
import { addMonths, daysBetween, lastDateOfMonth, localDateStr, monthOf } from '@/lib/domain/periods';
import {
  annualSavingsTarget, cardBillPaymentsIn, isCardBillPayment, isCardPurchase, savingsContributionsBetween,
} from '@/lib/domain/finance-metrics';
import { spendingBetween } from '@/lib/domain/money-groups';
import { upcomingRecurring } from '@/lib/domain/recurring';

const RECENT_LIMIT = 5;
const UPCOMING_LIMIT = 2;

const container = { hidden: {}, show: { transition: { staggerChildren: 0.05 } } };
const item = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };

export default function Dashboard() {
  const {
    transactions, categories, budgets, selectedMonth, recurringExpenses, savingsGoal,
    getTotalIncome, getTotalExpenses, getBalance, getCarryForward, getNetBalanceToDate, getOutstandingCardBalance, getSpentForCategory,
    getGroupTotals, getBudgetBreakdown, categoryKinds: kinds,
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
  const monthLabel = formatMonthLabel(selectedMonth);

  const todayKey = localDateStr(new Date());
  const isCurrentMonth = selectedMonth === monthOf(todayKey);
  const monthEnd = lastDateOfMonth(selectedMonth);

  const monthTransactions = useMemo(
    () => transactions.filter(t => t.date.startsWith(selectedMonth)),
    [transactions, selectedMonth]
  );

  // Daily pace. Current month: through today; other months: over the whole month.
  // Spending only (PRD §6): commitments, savings, and card bill payments are not spend.
  const { todaySpend, avgPerDay, daysLeft } = useMemo(() => {
    const days = isCurrentMonth ? Math.max(1, Number(todayKey.slice(8))) : Number(monthEnd.slice(8));
    return {
      todaySpend: isCurrentMonth ? Math.max(0, spendingBetween(monthTransactions, categories, todayKey, todayKey, { kinds })) : 0,
      avgPerDay: expenses / days,
      daysLeft: isCurrentMonth ? daysBetween(todayKey, monthEnd) : null,
    };
  }, [monthTransactions, categories, kinds, isCurrentMonth, todayKey, monthEnd, expenses]);

  const groups = getGroupTotals(selectedMonth);
  const cardBillsPaid = cardBillPaymentsIn(transactions, selectedMonth);
  const breakdown = getBudgetBreakdown(selectedMonth);
  const spendingBudget = {
    limit: breakdown.needs.limit + breakdown.wants.limit,
    spent: breakdown.needs.spent + breakdown.wants.spent,
    unbudgeted: breakdown.needs.unbudgeted + breakdown.wants.unbudgeted,
  };

  // Budgets above 75% of their limit, then the next recurring payments. Today's
  // payments are left out: they are already added and shown on the Today card.
  const attentionItems = useMemo<AttentionItem[]>(() => {
    const alerts: AttentionItem[] = budgets
      .filter(b => b.month === selectedMonth)
      .map(b => {
        const cat = categories.find(c => c.id === b.categoryId);
        const spent = getSpentForCategory(b.categoryId, selectedMonth);
        return {
          kind: 'budget' as const,
          categoryId: b.categoryId,
          name: cat?.name || 'Unknown category',
          categoryType: cat?.type,
          pct: b.limit > 0 ? (spent / b.limit) * 100 : 0,
          spent,
          limit: b.limit,
        };
      })
      .filter(a => a.pct > 75)
      .sort((a, b) => b.pct - a.pct);
    const upcoming: AttentionItem[] = isCurrentMonth
      ? upcomingRecurring(recurringExpenses, todayKey)
        .filter(u => u.dueInDays > 0)
        .slice(0, UPCOMING_LIMIT)
        .map(u => ({
          kind: 'upcoming' as const,
          ruleId: u.rule.id,
          description: u.rule.description,
          amount: u.rule.amount,
          date: u.date,
          dueInDays: u.dueInDays,
        }))
      : [];
    return [...alerts, ...upcoming];
  }, [budgets, selectedMonth, categories, getSpentForCategory, isCurrentMonth, recurringExpenses, todayKey]);

  // Calendar-year savings against each yearly target, through the end of the
  // selected month (never past today).
  const { savingsRows, savingsPeriodLabel } = useMemo(() => {
    const year = selectedMonth.slice(0, 4);
    const start = `${year}-01-01`;
    const end = monthEnd < todayKey ? monthEnd : todayKey;
    const endMonth = monthOf(end);
    const label = end < start
      ? `in ${year}`
      : endMonth === `${year}-01` ? `in Jan ${year}` : `Jan–${formatMonthShort(endMonth)} ${year}`;
    const targets = [
      { id: 'savings-goal', name: 'Goal Savings', target: annualSavingsTarget(savingsGoal.goal) },
      { id: 'savings-emergency', name: 'Emergency Fund', target: annualSavingsTarget(savingsGoal.emergency) },
    ];
    const rows: SavingsTargetRow[] = targets
      .filter(t => t.target > 0)
      .map(t => ({
        ...t,
        name: categories.find(c => c.id === t.id)?.name || t.name,
        saved: end < start ? 0 : savingsContributionsBetween(transactions, t.id, start, end, { kinds }),
      }));
    return { savingsRows: rows, savingsPeriodLabel: label };
  }, [selectedMonth, monthEnd, todayKey, savingsGoal, categories, transactions, kinds]);

  const recentTransactions = useMemo(
    () => [...monthTransactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, RECENT_LIMIT),
    [monthTransactions]
  );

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

          <div className="relative flex flex-wrap items-start justify-between gap-x-2 gap-y-2 mb-2">
            <div className="min-w-0">
              <p className="text-xs text-hero-foreground/60 font-medium uppercase tracking-wider mb-1">Lifetime balance</p>
              <p
                className={cn(
                  'amount font-bold leading-tight',
                  Math.abs(netBalance) >= 10000000 ? 'text-2xl' : Math.abs(netBalance) >= 100000 ? 'text-3xl' : 'text-4xl',
                  netBalance >= 0 ? 'text-income-on-hero' : 'text-spending-on-hero'
                )}
                style={{ fontFamily: 'var(--font-display)' }}
                data-testid="balance-amount"
              >
                {formatAmount(netBalance)}
              </p>
            </div>

            {(cardDebt > 0 || hasCardActivity) && (
              <button
                type="button"
                onClick={openCardSheet}
                className="tap-target inline-flex flex-shrink-0 items-center gap-1.5 bg-hero-foreground/10 hover:bg-hero-foreground/15 rounded-full px-2.5 min-[400px]:px-3 py-1 transition-colors"
                data-testid="card-debt-chip"
                aria-label={`${formatAmount(cardDebt)} on your card. Open card details to record a bill payment.`}
              >
                <CreditCard size={11} className="text-hero-foreground/70" aria-hidden="true" />
                <span className="amount text-[11px] font-semibold text-hero-foreground/90">
                  {formatAmount(cardDebt)}<span className="hidden min-[400px]:inline"> on your card</span>
                </span>
                <ChevronRight size={11} className="text-hero-foreground/70" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Daily pace: today's spending, average per day, and days left */}
          <div
            className="relative mt-1 mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-xl bg-hero-foreground/10 px-3 py-2"
            data-testid="pace-strip"
          >
            {isCurrentMonth && (
              <span className="amount text-[12px] text-hero-foreground/80">Spent {formatAmount(todaySpend)} today</span>
            )}
            <span className="amount text-[12px] text-hero-foreground/80">
              Avg {formatAmount(Math.round(avgPerDay))}/day
              {daysLeft !== null && ` · ${daysLeft === 0 ? 'last day' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`}`}
            </span>
          </div>

          {/* 2×2 stats grid: Income / Spending / Carry-forward / {Month} Balance */}
          <div className="relative grid grid-cols-2 gap-2 pt-3 border-t border-hero-foreground/10">
            <div className="rounded-xl bg-hero-foreground/5 px-3 py-2 min-w-0">
              <div className="flex items-center gap-1 mb-0.5">
                <ArrowUp size={10} className="text-income-on-hero" />
                <p className="text-[11px] text-hero-foreground/60">Income</p>
              </div>
              <p className="amount text-sm font-bold text-income-on-hero" data-testid="income-amount">{formatAmount(income)}</p>
            </div>
            <div className="rounded-xl bg-hero-foreground/5 px-3 py-2 min-w-0">
              <div className="flex items-center gap-1 mb-0.5">
                <ArrowDown size={10} className="text-spending-on-hero" />
                <p className="text-[11px] text-hero-foreground/60">Spending</p>
              </div>
              <p className="amount text-sm font-bold text-spending-on-hero" data-testid="expenses-amount">{formatAmount(expenses)}</p>
              <p className="text-[11px] text-hero-foreground/60 mt-0.5 truncate">needs + wants</p>
            </div>
            <div className="rounded-xl bg-hero-foreground/5 px-3 py-2 min-w-0">
              <div className="flex items-center gap-1 mb-0.5">
                <ArrowRightLeft size={10} className="text-hero-foreground/60" />
                <p className="text-[11px] text-hero-foreground/60">Carry-forward</p>
              </div>
              <p className={cn('amount text-sm font-bold', carryForward > 0 ? 'text-income-on-hero' : carryForward < 0 ? 'text-spending-on-hero' : 'text-hero-foreground/70')}>
                {formatAmount(carryForward)}
              </p>
              <p className="text-[11px] text-hero-foreground/60 mt-0.5 truncate">from {formatMonthLabel(addMonths(selectedMonth, -1))}</p>
            </div>
            <div className={cn('rounded-xl px-3 py-2 min-w-0 transition-colors', balance < 0 ? 'bg-spending-on-hero/15' : 'bg-hero-foreground/5')}>
              <div className="flex items-center gap-1 mb-0.5">
                {balance > 0
                  ? <ArrowUp size={10} className="text-income-on-hero" />
                  : balance < 0
                    ? <ArrowDown size={10} className="text-spending-on-hero" />
                    : <ArrowUpDown size={10} className="text-hero-foreground/60" />}
                <p className="text-[11px] text-hero-foreground/60 truncate">{monthLabel} balance</p>
              </div>
              <p
                className={cn('amount text-sm font-bold', balance > 0 ? 'text-income-on-hero' : balance < 0 ? 'text-spending-on-hero' : 'text-hero-foreground')}
                data-testid="month-net-balance-amount"
              >
                {formatAmount(balance)}
              </p>
            </div>
          </div>
        </motion.div>

        {attentionItems.length > 0 && (
          <motion.div variants={item}>
            <NeedsAttentionStrip
              items={attentionItems}
              onOpenBudget={categoryId => setLocation(`/budgets?highlight=${encodeURIComponent(categoryId)}`)}
              onOpenRecurring={() => setLocation('/settings/recurring')}
            />
          </motion.div>
        )}

        <motion.div variants={item}>
          <OutflowDonutCard
            groups={groups}
            cardBillsPaid={cardBillsPaid}
            monthLabel={monthLabel}
            spendingBudget={spendingBudget.limit > 0 ? spendingBudget : undefined}
            onOpenGroup={() => setLocation('/transactions')}
            onOpenCard={openCardSheet}
          />
        </motion.div>

        <motion.div variants={item} className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
          <SpendingBudgetTile
            spent={spendingBudget.spent}
            limit={spendingBudget.limit}
            unbudgeted={spendingBudget.unbudgeted}
            monthLabel={monthLabel}
            onOpen={() => setLocation('/budgets')}
          />
          <SavingsTargetTile rows={savingsRows} periodLabel={savingsPeriodLabel} onOpen={() => setLocation('/settings/savings')} />
        </motion.div>

        <motion.div variants={item}>
          <RecentActivityCard
            transactions={recentTransactions}
            totalCount={monthTransactions.length}
            monthLabel={monthLabel}
            categories={categories}
            kinds={kinds}
            onEdit={openEditSheet}
            onViewAll={() => setLocation('/transactions')}
          />
        </motion.div>
      </motion.div>
    </div>
  );
}
