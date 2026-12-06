import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { CalendarPlus, Check, CreditCard, Minus, PiggyBank, Plus, Repeat, Sun } from 'lucide-react';
import { useFinance } from '@/context/FinanceContext';
import { cn } from '@/lib/utils';
import { formatAmount } from '@/lib/format';
import { addDays } from '@/lib/analysis-utils';
import { localDateStr } from '@/lib/domain/periods';
import { spendingBetween } from '@/lib/domain/money-groups';
import { getLastCheckIn, markCheckedIn } from '@/lib/daily-check-in';

const QUICK_ACTIONS = [
  { key: 'expense', label: 'Spend', Icon: Minus, className: 'bg-spending text-hero-foreground' },
  { key: 'income', label: 'Money in', Icon: Plus, className: 'bg-income text-hero-foreground' },
  { key: 'save', label: 'Save', Icon: PiggyBank, className: 'bg-savings text-hero-foreground' },
  { key: 'card', label: 'Card bill', Icon: CreditCard, className: 'bg-accent text-accent-foreground' },
] as const;

/**
 * Start-of-day check-in on the Dashboard (DESIGN §5.23, PRD D12): what was
 * logged yesterday, recurring entries added today, what is on the card, and
 * one row of the same entry actions used everywhere else. "Done for today"
 * folds it until tomorrow.
 */
export function TodayCard() {
  const {
    transactions, categories, categoryKinds: kinds,
    getOutstandingCardBalance, openSheet, openCardSheet,
  } = useFinance();

  const today = localDateStr(new Date());
  const yesterday = localDateStr(addDays(new Date(), -1));
  const [checkedIn, setCheckedIn] = useState(() => getLastCheckIn() === today);
  const [saveError, setSaveError] = useState('');

  const summary = useMemo(() => {
    const yesterdayEntries = transactions.filter(t => t.date === yesterday && !t.savingsCorrection);
    const recurringToday = transactions.filter(t => t.date === today && t.recurringRuleId);
    return {
      yesterdayCount: yesterdayEntries.length,
      yesterdaySpend: Math.max(0, spendingBetween(transactions, categories, yesterday, yesterday, { kinds })),
      todayCount: transactions.filter(t => t.date === today).length,
      recurringCount: recurringToday.length,
      recurringTotal: recurringToday.reduce((s, t) => s + t.amount, 0),
    };
  }, [transactions, categories, kinds, today, yesterday]);

  const cardDue = getOutstandingCardBalance();

  const runAction = (key: (typeof QUICK_ACTIONS)[number]['key']) => {
    if (key === 'card') openCardSheet();
    else openSheet(key);
  };

  const handleDone = () => {
    if (!markCheckedIn(today)) {
      setSaveError('Couldn\u2019t save your check-in. Your entries are safe. Try again.');
      return;
    }
    setSaveError('');
    setCheckedIn(true);
  };

  if (checkedIn) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-2"
        data-testid="today-card-done"
      >
        <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Check size={14} className="text-success" aria-hidden="true" />
          Checked in for today · {summary.todayCount} {summary.todayCount === 1 ? 'entry' : 'entries'} so far
        </span>
        <button
          type="button"
          onClick={() => setCheckedIn(false)}
          className="tap-target min-h-9 rounded-lg px-3 text-xs font-semibold text-accent hover:underline"
          data-testid="today-card-reopen"
        >
          Open
        </button>
      </motion.div>
    );
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-border bg-card p-4"
      aria-labelledby="today-card-title"
      data-testid="today-card"
    >
      <div className="flex items-center gap-2">
        <Sun size={16} className="text-warning" aria-hidden="true" />
        <h2 id="today-card-title" className="text-sm font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
          Today · {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
        </h2>
      </div>

      <ul className="mt-3 space-y-2 text-sm">
        <li className="flex items-center justify-between gap-3" data-testid="today-yesterday">
          <span className="min-w-0 text-foreground">
            {summary.yesterdayCount === 0
              ? 'Nothing logged yesterday.'
              : `Yesterday: ${summary.yesterdayCount} ${summary.yesterdayCount === 1 ? 'entry' : 'entries'} · ${formatAmount(summary.yesterdaySpend)} spent`}
          </span>
          <button
            type="button"
            onClick={() => openSheet('expense', { date: yesterday })}
            className="tap-target inline-flex min-h-9 flex-shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-semibold text-foreground hover:bg-muted"
            data-testid="today-add-yesterday"
          >
            <CalendarPlus size={12} aria-hidden="true" /> Add missed
          </button>
        </li>
        {summary.recurringCount > 0 && (
          <li className="flex items-center gap-2 text-foreground" data-testid="today-recurring">
            <Repeat size={14} className="text-muted-foreground" aria-hidden="true" />
            {summary.recurringCount} recurring {summary.recurringCount === 1 ? 'entry' : 'entries'} added today · {formatAmount(summary.recurringTotal)}
          </li>
        )}
        <li className="flex items-center justify-between gap-3" data-testid="today-card-due">
          <span className="flex min-w-0 items-center gap-2 text-foreground">
            <CreditCard size={14} className="text-muted-foreground" aria-hidden="true" />
            {cardDue > 0 ? `${formatAmount(cardDue)} on your card` : 'Nothing on your card'}
          </span>
          <button
            type="button"
            onClick={openCardSheet}
            className="tap-target inline-flex min-h-9 flex-shrink-0 items-center rounded-lg border border-border px-2.5 text-xs font-semibold text-foreground hover:bg-muted"
            data-testid="today-pay-card"
          >
            Pay bill
          </button>
        </li>
      </ul>

      <div className="mt-3 grid grid-cols-4 gap-2" data-testid="today-quick-actions">
        {QUICK_ACTIONS.map(({ key, label, Icon, className }) => (
          <button
            key={key}
            type="button"
            onClick={() => runAction(key)}
            className={cn('tap-target flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold', className)}
            data-testid={`today-quick-${key}`}
          >
            <Icon size={14} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {saveError && <p className="mt-2 text-xs font-medium text-destructive" role="alert">{saveError}</p>}
      <button
        type="button"
        onClick={handleDone}
        className="tap-target mt-3 w-full min-h-10 rounded-xl bg-muted text-xs font-semibold text-foreground hover:bg-muted/80"
        data-testid="today-done"
      >
        <Check size={12} className="mr-1 inline" aria-hidden="true" /> Done for today
      </button>
    </motion.section>
  );
}
