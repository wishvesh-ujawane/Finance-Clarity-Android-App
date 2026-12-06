import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Wallet } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFinance } from '@/context/FinanceContext';
import { cn } from '@/lib/utils';
import { formatAmount, formatAmountFull, formatMonthLabel } from '@/lib/format';
import { parseCurrencyInput } from '@/lib/currency-utils';
import {
  BUDGET_PRESETS,
  DEFAULT_PRESET_ID,
  findPreset,
  planAutoBudget,
  planBudgetLinesApply,
  plannableCategories,
  plannedByGroup,
} from '@/lib/domain/budget-plan';
import { MONEY_GROUP_LABEL, moneyGroupOf, type MoneyGroup } from '@/lib/domain/money-groups';

interface Props {
  /** Month to plan (`YYYY-MM`). */
  month: string;
  /** Called after a preset was applied, with the number of limits set. */
  onApplied?: (count: number) => void;
  className?: string;
}

const GROUP_ORDER: MoneyGroup[] = ['commitments', 'savings', 'needs', 'wants'];
const GROUP_BAR: Record<MoneyGroup, string> = {
  commitments: 'bg-accent',
  savings: 'bg-savings',
  needs: 'bg-warning-fill',
  wants: 'bg-spending',
};

/**
 * Take-home budget plan (PRD FR-05, D12; DESIGN §5.22). Shows how much of the
 * month's take-home pay the budgets already use, by group, and offers preset
 * chips from most saving to most spending. Applying a preset sets limits for
 * every planned category in one save, after confirming any overwrites.
 * Carry-forward and savings already held are never counted as available.
 */
export function BudgetPlanPanel({ month, onApplied, className }: Props) {
  const {
    transactions, categories, budgets, recurringExpenses, budgetPlans,
    getTakeHome, suggestTakeHome, setTakeHome, applyBudgetPlan,
  } = useFinance();

  const savedTakeHome = getTakeHome(month);
  const savedPresetId = budgetPlans.find(p => p.month === month)?.presetId;
  const [takeHomeInput, setTakeHomeInput] = useState('');
  const [presetId, setPresetId] = useState(savedPresetId ?? DEFAULT_PRESET_ID);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [changingPlan, setChangingPlan] = useState(false);
  const applyingRef = useRef(false);

  // Seed the inputs when the month changes; later saves don't reset typing.
  useEffect(() => {
    const seed = getTakeHome(month) ?? suggestTakeHome(month);
    setTakeHomeInput(seed !== null ? String(Math.round(seed)) : '');
    setPresetId(budgetPlans.find(p => p.month === month)?.presetId ?? DEFAULT_PRESET_ID);
    setMessage('');
    setError('');
    setChangingPlan(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  const parsedTakeHome = parseCurrencyInput(takeHomeInput);
  const hasTakeHome = Number.isFinite(parsedTakeHome) && parsedTakeHome > 0;
  const preset = findPreset(presetId) ?? BUDGET_PRESETS[2];

  const plan = useMemo(
    () => (hasTakeHome
      ? planAutoBudget({ takeHome: parsedTakeHome, preset, month, transactions, categories, recurringExpenses })
      : null),
    [hasTakeHome, parsedTakeHome, preset, month, transactions, categories, recurringExpenses],
  );
  const applyPlan = useMemo(
    () => (plan ? planBudgetLinesApply(budgets, plan.lines, month) : null),
    [plan, budgets, month],
  );

  const planned = useMemo(() => plannedByGroup(budgets, categories, month), [budgets, categories, month]);
  const plannedTotal = GROUP_ORDER.reduce((s, g) => s + planned[g], 0);
  const base = savedTakeHome ?? 0;
  const notPlanned = base - plannedTotal;
  // Once the month has budget limits, the whole planner folds to one row until asked for.
  const collapsed = plannedTotal > 0 && !changingPlan;
  const savedPreset = savedPresetId ? findPreset(savedPresetId) : undefined;

  const groupsWithoutCategories = useMemo(() => {
    const present = new Set(plannableCategories(categories).map(c => moneyGroupOf(c)));
    return (['needs', 'wants', 'savings'] as MoneyGroup[]).filter(g => !present.has(g));
  }, [categories]);

  const categoryName = (id: string) => categories.find(c => c.id === id)?.name ?? 'Unknown category';

  const handleSaveTakeHome = () => {
    if (!hasTakeHome) {
      setError('Enter your take-home pay for the month.');
      return;
    }
    const result = setTakeHome(month, parsedTakeHome);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError('');
    setMessage(`Saved ${formatAmountFull(parsedTakeHome)} as take-home for ${formatMonthLabel(month)}.`);
  };

  const handleApply = () => {
    if (!plan || applyingRef.current) return;
    applyingRef.current = true;
    const result = applyBudgetPlan({ month, takeHome: parsedTakeHome, presetId: preset.id, lines: plan.lines });
    applyingRef.current = false;
    setConfirmOpen(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError('');
    setChangingPlan(false);
    setMessage(`Set ${result.count} budget limit${result.count === 1 ? '' : 's'} for ${formatMonthLabel(month)} with ${preset.label}.`);
    onApplied?.(result.count);
  };

  if (collapsed) {
    return (
      <section
        className={cn('flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-3', className)}
        aria-label={`Budget plan for ${formatMonthLabel(month)}`}
        data-testid="budget-plan-panel"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Wallet size={16} className="flex-shrink-0 text-accent" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground" data-testid="budget-plan-summary">
              {savedPreset ? `Budgets set with ${savedPreset.label}` : `Budgets set for ${formatMonthLabel(month)}`}
            </p>
            {message && <p className="text-xs font-medium text-success" role="status" data-testid="budget-plan-message">{message}</p>}
          </div>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="flex-shrink-0"
          onClick={() => { setChangingPlan(true); setMessage(''); }}
          data-testid="budget-plan-change"
        >
          Change plan
        </Button>
      </section>
    );
  }

  return (
    <section
      className={cn('rounded-2xl border border-border bg-card p-5', className)}
      aria-labelledby={`budget-plan-title-${month}`}
      data-testid="budget-plan-panel"
    >
      <div className="flex items-center gap-2">
        <Wallet size={16} className="text-accent" aria-hidden="true" />
        <h2 id={`budget-plan-title-${month}`} className="text-base font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
          Plan {formatMonthLabel(month)} from your take-home
        </h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Commitments come off first, then savings. The rest is yours to spend on needs and wants.
        Money already saved and carry-forward are never used.
      </p>

      {/* Allocation strip: budgets already set against the saved take-home. */}
      <div className="mt-4 rounded-xl bg-hero px-4 py-3 text-hero-foreground" data-testid="budget-surplus-bar">
        {savedTakeHome === null ? (
          <p className="text-[11px] text-hero-foreground/70" data-testid="budget-plan-no-take-home">
            No take-home saved for {formatMonthLabel(month)} yet. Budgeted so far: {formatAmount(plannedTotal)}.
          </p>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className={cn('text-[11px] amount', notPlanned < 0 ? 'text-spending-on-hero' : 'text-hero-foreground/70')}>
                {notPlanned < 0
                  ? `Budgeted ${formatAmount(-notPlanned)} more than your take-home (${formatAmount(base)})`
                  : `Not yet budgeted · ${formatAmount(notPlanned)} of ${formatAmount(base)} take-home`}
              </span>
              <span className="text-[11px] font-semibold text-hero-foreground/80 amount">
                {base > 0 ? Math.round((plannedTotal / base) * 100) : 0}% budgeted
              </span>
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-hero-foreground/10" aria-hidden="true">
              {GROUP_ORDER.map(g => (
                <div
                  key={g}
                  className={GROUP_BAR[g]}
                  style={{ width: `${base > 0 ? Math.min(100, (planned[g] / base) * 100) : 0}%` }}
                />
              ))}
            </div>
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-hero-foreground/70">
              {GROUP_ORDER.map(g => (
                <span key={g} data-testid={`budget-plan-planned-${g}`}>{MONEY_GROUP_LABEL[g]} {formatAmount(planned[g])}</span>
              ))}
            </p>
          </>
        )}
      </div>

      <div className="mt-4">
        <label htmlFor={`take-home-${month}`} className="mb-1 block text-xs font-semibold text-muted-foreground">
          Take-home pay for {formatMonthLabel(month)}
        </label>
        <div className="flex gap-2">
          <Input
            id={`take-home-${month}`}
            type="text"
            inputMode="decimal"
            placeholder="e.g. 185000"
            value={takeHomeInput}
            onChange={e => { setTakeHomeInput(e.target.value); setMessage(''); setError(''); }}
            className="min-w-0 text-base"
            data-testid="take-home-input"
          />
          <Button type="button" variant="secondary" onClick={handleSaveTakeHome} disabled={!hasTakeHome} data-testid="take-home-save">
            Save
          </Button>
        </div>
        {savedTakeHome === null && hasTakeHome && (
          <p className="mt-1 text-xs text-muted-foreground">Suggested from your last plan or last month&rsquo;s income. Change it if needed.</p>
        )}
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold text-muted-foreground" id={`preset-label-${month}`}>
          Pick a plan · more saving → more spending
        </p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-labelledby={`preset-label-${month}`} data-testid="budget-presets">
          {BUDGET_PRESETS.map(p => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={presetId === p.id}
              onClick={() => { setPresetId(p.id); setMessage(''); }}
              className={cn(
                'tap-target flex min-h-12 min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition-colors',
                presetId === p.id ? 'border-accent bg-accent/10' : 'border-border bg-card hover:bg-muted/40',
              )}
              data-testid={`budget-preset-${p.id}`}
            >
              <span className="text-xs font-semibold text-foreground">{p.label}</span>
              <span className="text-[11px] text-muted-foreground">Save {p.savingsPct}% · needs {p.needsPct}%</span>
            </button>
          ))}
        </div>
      </div>

      {plan && (
        <div className="mt-3 rounded-xl border border-border bg-muted/30 p-3" data-testid="budget-plan-preview">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
            {GROUP_ORDER.map(g => (
              <div key={g} className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <span className={cn('inline-block h-2 w-2 rounded-full', GROUP_BAR[g])} aria-hidden="true" />
                  {MONEY_GROUP_LABEL[g]}
                </dt>
                <dd className="font-semibold text-foreground amount" data-testid={`budget-plan-${g}`}>{formatAmount(plan[g])}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Commitments use your active recurring amounts, or your 3-month average. Each group is shared across its
            categories by what you spent in the last 3 months.
          </p>
          {plan.shortfall > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-destructive" role="alert" data-testid="budget-plan-shortfall">
              <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
              Commitments are {formatAmountFull(plan.shortfall)} more than your take-home. Nothing is left for savings or spending.
            </p>
          )}
          {groupsWithoutCategories.length > 0 && (
            <p className="mt-2 text-[11px] text-muted-foreground" data-testid="budget-plan-missing-groups">
              No active categories are marked {groupsWithoutCategories.map(g => MONEY_GROUP_LABEL[g]).join(' or ')}, so that
              amount stays unbudgeted. Mark categories in Settings → Categories.
            </p>
          )}
          <Button
            type="button"
            className="mt-3 h-auto min-h-10 w-full whitespace-normal"
            onClick={() => setConfirmOpen(true)}
            disabled={plan.lines.length === 0}
            data-testid="budget-plan-apply"
          >
            <Check className="mr-1 h-4 w-4" aria-hidden="true" />
            Set budgets with {preset.label}
          </Button>
        </div>
      )}

      {error && <p className="mt-3 text-xs font-medium text-destructive" role="alert" data-testid="budget-plan-error">{error}</p>}
      {message && <p className="mt-3 text-xs font-medium text-success" role="status" data-testid="budget-plan-message">{message}</p>}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent data-testid="budget-plan-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Set budgets with {preset.label}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>
                  Take-home {formatAmountFull(parsedTakeHome)} for {formatMonthLabel(month)}. This sets limits only;
                  no money is moved and no entries change.
                </p>
                {applyPlan && applyPlan.created.length > 0 && (
                  <p data-testid="budget-plan-created">
                    New: {applyPlan.created.map(c => `${categoryName(c.categoryId)} ${formatAmountFull(c.limit)}`).join(', ')}.
                  </p>
                )}
                {applyPlan && applyPlan.overwritten.length > 0 && (
                  <p className="font-medium text-foreground" data-testid="budget-plan-overwritten">
                    Replaces: {applyPlan.overwritten.map(o => `${categoryName(o.categoryId)} ${formatAmountFull(o.previousLimit)} \u2192 ${formatAmountFull(o.limit)}`).join(', ')}.
                  </p>
                )}
                <p>Budgets for other categories stay as they are.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleApply} data-testid="budget-plan-confirm">Set budgets</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
