import { createContext, useContext, useState, useEffect, useRef, ReactNode, useCallback, useMemo } from 'react';
import { Transaction, Category, Budget, BudgetPlan, RecurringExpense, SavingsGoal, SAVINGS_CATEGORY_IDS, SYSTEM_ADJUSTMENT_CATEGORY_IDS, MonthReconciliation, type ParsedSms } from '@/lib/types';
import { currentMonth, isValidDateStr, lastDateOfMonth, localDateStr } from '@/lib/domain/periods';
import {
  balanceThroughEndOf,
  cardBillPaymentLimit,
  cardBillPaymentsAfter,
  cardBillPaymentsIn,
  cardMatchCandidates,
  carryForward,
  categoryKinds,
  categorySpent,
  expectedBankBalanceAtEndOf,
  lifetimeBalance,
  monthlyNet,
  monthSummary,
  outstandingCardAmount,
  outstandingCardAmountThroughEndOf,
  roundMoney,
  savingsBalanceThroughEndOf,
  totalCommitments,
  totalDayToDay,
  totalIncome,
  totalSavingsContributions,
  type CategoryKinds,
  type MonthSummary,
} from '@/lib/domain/finance-metrics';
import { groupTotals, type GroupTotals } from '@/lib/domain/money-groups';
import {
  applyBudgetLines,
  planBudgetLinesApply,
  suggestTakeHome as suggestTakeHomeFor,
  type PlanLine,
} from '@/lib/domain/budget-plan';
import {
  canDeactivateCategory,
  activeRecurringRulesIn,
  activeRecurringBlockMessage,
  canDeleteCategory,
  duplicateNameMessage,
  findActiveNameClash,
  INACTIVE_CATEGORY_MESSAGE,
  isCategoryActive,
  type CategoryDeleteCheck,
} from '@/lib/category-rules';
import { createId } from '@/lib/ids';
import { writeFinanceData, type FinanceStorageKey } from '@/lib/storage/finance-storage';
import { readFinanceData, type StoredFinanceData } from '@/lib/storage/finance-read';
import type { FinanceLoad } from '@/lib/storage/startup';
import { getLastDueMonthBeforeDate, planRecurringGeneration } from '@/lib/domain/recurring';
import { applyBudgetCopy, budgetCopyCount, budgetSummary, planBudgetCopy, type BudgetSummary } from '@/lib/domain/budgets';
import { MAX_DISMISSED_FINGERPRINTS, planSmsSync, smsToTransaction } from '@/lib/domain/sms/reconcile';

const SAVINGS_CATEGORY_ID_SET: ReadonlySet<string> = new Set(SAVINGS_CATEGORY_IDS);
const SYSTEM_ADJUSTMENT_ID_SET: ReadonlySet<string> = new Set(SYSTEM_ADJUSTMENT_CATEGORY_IDS);

/** Result of a finance write: state changes only when the save succeeded. */
export type FinanceWriteResult = { ok: true } | { ok: false; message: string };
export type DeleteCategoryResult = CategoryDeleteCheck | { ok: false; reason: 'storage'; message: string };

/**
 * Initial mode for the entry sheet. `refund` and `withdrawal` are income
 * entries in a spending or savings category (PRD §6, D12).
 */
export type SheetMode = 'expense' | 'income' | 'save' | 'refund' | 'withdrawal';

/** A card bill payment, optionally matched to entries paid by card (PRD FR-04, D12). */
export interface CardBillInput {
  date: string;
  amount: number;
  /** Entries to mark "Paid with credit card" before the payment is saved. */
  markAsCard?: string[];
  /** Card spending that was never logged, added as a card purchase on `date`. */
  untracked?: { categoryId: string; amount: number; note?: string };
}

interface FinanceData {
  transactions: Transaction[];
  categories: Category[];
  budgets: Budget[];
  recurringExpenses: RecurringExpense[];
  reconciliations: MonthReconciliation[];
  savingsGoal: SavingsGoal;
  budgetPlans: BudgetPlan[];
  smsPending: ParsedSms[];
  smsLinked: Record<string, ParsedSms>;
  smsDismissed: string[];
  smsLastScan: number;
}

/** Counts from one SMS sync (PRD FR-10). */
export interface SmsSyncCounts {
  /** New SMS waiting for approval. */
  added: number;
  /** SMS linked to entries the user already added. */
  matched: number;
  /** Second SMS for a movement already seen, ignored automatically. */
  duplicates: number;
}

const STORAGE_KEY_FOR: Record<keyof FinanceData, FinanceStorageKey> = {
  transactions: 'transactions',
  categories: 'categories',
  budgets: 'budgets',
  recurringExpenses: 'recurring',
  reconciliations: 'reconciliations',
  savingsGoal: 'savingsGoal',
  budgetPlans: 'budgetPlans',
  smsPending: 'smsPending',
  smsLinked: 'smsLinked',
  smsDismissed: 'smsDismissed',
  smsLastScan: 'smsLastScan',
};

/** Canonical per-month summary (defined in `lib/domain/finance-metrics`). */
export type { MonthSummary };

const SAVINGS_DEFAULTS: Category[] = [
  { id: 'savings-goal', name: 'Goal Savings', icon: 'PiggyBank', color: '#0EA5E9', type: 'savings' },
  { id: 'savings-emergency', name: 'Emergency Fund', icon: 'ShieldCheck', color: '#14B8A6', type: 'savings' },
];

/** "Other" catch-all categories used as a neutral fallback for imported entries. */
const OTHER_DEFAULTS: Category[] = [
  { id: 'other', name: 'Other', icon: 'Receipt', color: '#94A3B8', type: 'expense' },
  { id: 'other-income', name: 'Other Income', icon: 'Banknote', color: '#22C55E', type: 'income' },
];

/**
 * Hidden system categories used by the Month-End Review reconciliation
 * step. Filtered out of every user-facing category picker (budgets page,
 * transaction sheet grid, analysis chip rows) via
 * `SYSTEM_ADJUSTMENT_CATEGORY_IDS`.
 */
const ADJUSTMENT_DEFAULTS: Category[] = [
  { id: '_adjustment-missed-spend', name: 'Missed Spend', icon: 'HelpCircle', color: '#64748B', type: 'expense' },
  { id: '_adjustment-overlogged', name: 'Over-logged Reversal', icon: 'Undo2', color: '#64748B', type: 'income' },
  { id: '_adjustment-savings', name: 'Savings reconciliation', icon: 'PiggyBank', color: '#64748B', type: 'both' },
];

const DEFAULT_CATEGORIES: Category[] = ([
  { id: 'groceries', name: 'Groceries', icon: 'ShoppingCart', color: '#10B981', type: 'expense' },
  { id: 'rent', name: 'Rent', icon: 'Home', color: '#6366F1', type: 'expense' },
  { id: 'leisure', name: 'Leisure', icon: 'Smile', color: '#F59E0B', type: 'expense' },
  { id: 'transport', name: 'Transport', icon: 'Car', color: '#3B82F6', type: 'expense' },
  { id: 'health', name: 'Health', icon: 'Heart', color: '#EF4444', type: 'expense' },
  { id: 'dining', name: 'Dining', icon: 'Utensils', color: '#F97316', type: 'expense' },
  { id: 'salary', name: 'Salary', icon: 'Briefcase', color: '#10B981', type: 'income' },
  { id: 'freelance', name: 'Freelance', icon: 'Laptop', color: '#8B5CF6', type: 'income' },
  { id: 'investment', name: 'Investment', icon: 'TrendingUp', color: '#2563EB', type: 'income' },
  ...SAVINGS_DEFAULTS,
  ...OTHER_DEFAULTS,
  ...ADJUSTMENT_DEFAULTS,
] as Category[]).map(c => ({ ...c, active: true }));

/**
 * Ensure hardcoded required categories exist in the array with the correct
 * `type`. Covers the two Savings buckets, the two "Other" catch-alls, and
 * the two hidden Adjustment categories used by the
 * Month-End Review reconciliation step. Missing entries are appended;
 * entries with a wrong `type` are corrected in place, and they are always
 * active because their features depend on them. Preserves user ordering.
 */
function ensureRequiredCategories(list: Category[]): Category[] {
  const seeds = [...SAVINGS_DEFAULTS, ...OTHER_DEFAULTS, ...ADJUSTMENT_DEFAULTS];
  const byId = new Map(list.map(c => [c.id, c] as const));
  let mutated = false;
  for (const seed of seeds) {
    const existing = byId.get(seed.id);
    if (!existing) {
      byId.set(seed.id, { ...seed, active: true });
      mutated = true;
    } else if (existing.type !== seed.type || existing.active === false) {
      byId.set(seed.id, { ...existing, type: seed.type, active: existing.active === false ? true : existing.active });
      mutated = true;
    }
  }
  if (!mutated) return list;
  // Preserve original ordering then append any newly added.
  const seen = new Set<string>();
  const ordered: Category[] = [];
  for (const c of list) {
    seen.add(c.id);
    ordered.push(byId.get(c.id) ?? c);
  }
  for (const seed of seeds) {
    if (!seen.has(seed.id)) ordered.push(byId.get(seed.id)!);
  }
  return ordered;
}

interface FinanceContextType {
  transactions: Transaction[];
  categories: Category[];
  budgets: Budget[];
  recurringExpenses: RecurringExpense[];
  savingsGoal: SavingsGoal;
  /** Month-End Review reconciliation records (one per month, at most). */
  reconciliations: MonthReconciliation[];
  addTransaction: (t: Omit<Transaction, 'id'>) => FinanceWriteResult;
  /** Adds transactions and any new categories they use in one all-or-nothing save. */
  importTransactions: (
    items: Omit<Transaction, 'id'>[],
    newCategories?: Category[],
  ) => { ok: true; count: number } | { ok: false; message: string };
  updateTransaction: (id: string, updates: Omit<Transaction, 'id'>) => FinanceWriteResult;
  deleteTransaction: (id: string) => FinanceWriteResult;
  addCategory: (c: Omit<Category, 'id'>) => { ok: true; category: Category } | { ok: false; message: string };
  updateCategory: (id: string, updates: Omit<Category, 'id'>) => FinanceWriteResult;
  /** Makes a category active or inactive. Built-in categories can't be made inactive. */
  setCategoryActive: (id: string, active: boolean) => FinanceWriteResult;
  deleteCategory: (id: string) => DeleteCategoryResult;
  addBudget: (b: Omit<Budget, 'id'>) => FinanceWriteResult;
  updateBudget: (id: string, limit: number) => FinanceWriteResult;
  deleteBudget: (id: string) => FinanceWriteResult;
  transferBudgetsToMonth: (fromMonth: string, toMonth: string) => { ok: true; count: number } | { ok: false; message: string };
  addRecurring: (r: Omit<RecurringExpense, 'id' | 'lastGeneratedMonth'>) => FinanceWriteResult;
  updateRecurring: (id: string, updates: Omit<RecurringExpense, 'id'>) => FinanceWriteResult;
  deleteRecurring: (id: string) => FinanceWriteResult;
  toggleRecurringActive: (id: string) => FinanceWriteResult;
  setSavingsGoal: (goal: SavingsGoal) => FinanceWriteResult;
  /** Take-home plans per month (PRD FR-05, D12). */
  budgetPlans: BudgetPlan[];
  /** Saved take-home for `month`, or null. */
  getTakeHome: (month: string) => number | null;
  /** Take-home to offer for `month`: saved, earlier plan, or last month's income. */
  suggestTakeHome: (month: string) => number | null;
  /** Saves the take-home for `month`. */
  setTakeHome: (month: string, takeHome: number) => FinanceWriteResult;
  /** Sets budget limits for `month` from a plan and saves its take-home, in one save. */
  applyBudgetPlan: (input: { month: string; takeHome: number; presetId: string; lines: PlanLine[] }) =>
    { ok: true; count: number } | { ok: false; message: string };
  /** Moves entries to another category in one save. */
  recategorizeTransactions: (ids: string[], categoryId: string) => FinanceWriteResult;
  /** How categories classify entries (savings, refunds, commitments). */
  categoryKinds: CategoryKinds;
  selectedMonth: string;
  setSelectedMonth: (m: string) => void;
  isSheetOpen: boolean;
  editingTransaction: Transaction | null;
  /** Initial mode to seed the Add Transaction sheet with. Null falls back to 'expense'. */
  sheetInitialMode: SheetMode | null;
  /** Initial date for a new entry (`YYYY-MM-DD`), or null for today. */
  sheetInitialDate: string | null;
  openSheet: (initialMode?: SheetMode, options?: { date?: string }) => void;
  openEditSheet: (t: Transaction) => void;
  closeSheet: () => void;
  /** Global Add Budget sheet state (rendered once in App root). */
  isBudgetSheetOpen: boolean;
  openBudgetSheet: () => void;
  closeBudgetSheet: () => void;
  /** Global "On your card" sheet state (rendered once in App root). */
  isCardSheetOpen: boolean;
  openCardSheet: () => void;
  closeCardSheet: () => void;
  getTotalIncome: (month?: string) => number;
  /** Spending: needs plus wants (commitments and savings are not spending). */
  getTotalExpenses: (month?: string) => number;
  getTotalSavings: (month?: string) => number;
  /** Commitments: consumption expenses in commitment-type categories. */
  getTotalCommitments: (month?: string) => number;
  /** Day-to-day: consumption expenses excluding commitments and savings (same as spending). */
  getTotalDayToDay: (month?: string) => number;
  /** Outflow by group: needs, wants, commitments, savings. */
  getGroupTotals: (month?: string) => GroupTotals;
  /** Per-month budget totals split by group (needs / wants / commitments / savings).
   * Each bucket also reports spending in its categories that have no budget. */
  getBudgetBreakdown: (month?: string) => BudgetSummary;
  getBalance: (month?: string) => number;
  getCarryForward: (month: string) => number;
  /** Lifetime balance through today, including confirmed savings corrections.
   * Future-dated transactions are excluded. This is not bank cash. */
  getNetBalanceToDate: () => number;
  /** Expected cash balance at the END of a given calendar month. Same math
   * as getNetBalanceToDate but with a month-end cutoff. Used by Month-End
   * Review's reconcile step to compare against the user's actual bank
   * balance for that month. */
  getCumulativeNetBalanceThroughEndOf: (month: string) => number;
  /** All-time outstanding credit-card balance = sum of credit-card purchases
   * minus sum of credit-card-payment transfers. Floored at zero. Accuracy
   * depends on the user tagging paymentMethod on applicable transactions. */
  getOutstandingCardBalance: () => number;
  /** Outstanding card amount counting entries dated through the last day of `month`. */
  getOutstandingCardBalanceAtEndOf: (month: string) => number;
  /** Card bill payments dated in `month`. */
  getCardBillPaymentsIn: (month: string) => number;
  /** Card bill payments dated after `date` (`YYYY-MM-DD`). */
  getCardBillPaymentsAfter: (date: string) => number;
  /** Largest card bill payment that can be recorded on `date`. */
  getCardBillPaymentLimit: (date: string) => number;
  /** Month-end reconcile target: balance through the month plus the card amount still unpaid then. */
  getExpectedBankBalanceAtEndOf: (month: string) => number;
  getSavingsBalanceAtEndOf: (month: string) => number;
  /** Records a card bill payment dated the last day of `month`; refuses more than the unpaid amount. */
  recordCardBillPayment: (month: string, amount: number) => FinanceWriteResult;
  /** Records a card bill payment dated `date` (not in the future); refuses more than the unpaid amount. */
  recordCardBillPaymentOn: (date: string, amount: number) => FinanceWriteResult;
  /**
   * Records a card bill payment on `date`, first marking `markAsCard` entries
   * as card purchases and adding any untracked card spending, in one save.
   */
  recordCardBill: (input: CardBillInput) => FinanceWriteResult;
  /** Return the reconciliation record for `month`, or null if the month
   * has not been reconciled yet. */
  getReconciliationFor: (month: string) => MonthReconciliation | null;
  /** Record a Month-End Review reconciliation for `month`. If an adjustment
   * amount is provided, a hidden-category adjustment transaction is created
   * dated the last calendar day of `month` and its id is stored on the
   * record. Returns the saved record. */
  addReconciliation: (input: {
    month: string;
    actualBalance: number;
    expectedBalance: number;
    adjustmentAmount?: number;
    note?: string;
    savings?: { actualBalance: number; decreaseReason?: 'spent' | 'transfer' };
  }) => { ok: true; record: MonthReconciliation } | { ok: false; message: string };
  /** Amount counted against a category budget: savings contributions for a savings category, consumption otherwise. */
  getSpentForCategory: (categoryId: string, month: string) => number;
  /** Canonical per-month summary — use this from all screens. */
  getMonthSummary: (month?: string) => MonthSummary;
  /** Re-reads all entities from localStorage. Used after a Drive restore. */
  reloadFromStorage: () => void;
  /**
   * Adds every due recurring occurrence once and advances rule cursors.
   * Called by the app shell after unlock and on resume (ARCHITECTURE §6.4).
   */
  processRecurring: () => { ok: true; count: number } | { ok: false; message: string };
  /** Monotonic timestamp bumped on every mutation; consumed by auto-backup. */
  lastChangedAt: number;
  /** Set when a background save (for example recurring generation) fails. */
  storageError: string | null;
  clearStorageError: () => void;

  /** Bank SMS waiting for approval, newest first (PRD FR-10). */
  pendingSms: ParsedSms[];
  /** Handled SMS: added as new entries or matched to existing ones. */
  linkedSms: Record<string, ParsedSms>;
  /** Epoch ms when the last completed SMS sync started; `0` before the first. */
  smsLastScan: number;
  /** Saves newly read SMS: duplicates ignored, strong matches linked, the rest pending. */
  applySmsSync: (incoming: ParsedSms[], scanStartedAt: number) => { ok: true; counts: SmsSyncCounts } | { ok: false; message: string };
  /** Adds pending SMS as entries with their suggested categories. */
  approveSms: (fingerprints: string[]) => { ok: true; count: number } | { ok: false; message: string };
  /** Adds one pending SMS with the user's corrections from the entry sheet. */
  approveSmsWithEdits: (fingerprint: string, entry: Omit<Transaction, 'id'>) => FinanceWriteResult;
  /** Drops pending SMS without adding anything; they never come back. */
  ignoreSms: (fingerprints: string[]) => FinanceWriteResult;
  /** Ties a pending SMS to an entry the user already added, instead of adding a new one. */
  linkSmsToTransaction: (fingerprint: string, transactionId: string) => FinanceWriteResult;
  /** Undoes a match: the entry loses the link and the SMS waits for review again. */
  unlinkSms: (fingerprint: string) => FinanceWriteResult;
  /** Pending SMS being reviewed in the entry sheet, if any. */
  smsDraft: ParsedSms | null;
  openSmsReviewSheet: (fingerprint: string) => void;
}

const FinanceContext = createContext<FinanceContextType | null>(null);

const RELOAD_FAILED_MESSAGE =
  'Couldn\u2019t reload your saved data. Close and reopen the app to see the latest saved data.';
const SMS_ALREADY_HANDLED_MESSAGE = 'This SMS was already handled. Nothing was changed.';
const SMS_CARD_LIMIT_MESSAGE =
  'A card bill payment is more than the unpaid card amount. Add the card purchases first, or record the payment from Card dues. Nothing was saved.';

function emptySavingsGoal(): SavingsGoal {
  return { goal: { monthly: 0, annual: 0 }, emergency: { monthly: 0, annual: 0 } };
}

const EMPTY_STORED_DATA: StoredFinanceData = {
  transactions: [],
  categories: [],
  budgets: [],
  recurringExpenses: [],
  reconciliations: [],
  budgetPlans: [],
  savingsGoal: null,
  smsPending: [],
  smsLinked: {},
  smsDismissed: [],
  smsLastScan: 0,
};

/** Applies the load-time defaults to validated stored data (DATABASE §10.3). */
function toFinanceData(stored: StoredFinanceData): FinanceData {
  return {
    transactions: stored.transactions.map(t => ({ ...t, note: t.note || '' })),
    categories: stored.categories.length === 0 ? DEFAULT_CATEGORIES : ensureRequiredCategories(stored.categories),
    budgets: stored.budgets.map(b => ({ ...b, month: b.month || currentMonth() })),
    recurringExpenses: stored.recurringExpenses,
    reconciliations: stored.reconciliations,
    savingsGoal: stored.savingsGoal ?? emptySavingsGoal(),
    budgetPlans: stored.budgetPlans,
    smsPending: stored.smsPending,
    smsLinked: stored.smsLinked,
    smsDismissed: stored.smsDismissed,
    smsLastScan: stored.smsLastScan,
  };
}

interface FinanceProviderProps {
  children: ReactNode;
  /** Data already read by the startup storage check. Read here when absent. */
  initialLoad?: FinanceLoad;
}

export function FinanceProvider({ children, initialLoad }: FinanceProviderProps) {
  const [initial] = useState(() => {
    if (initialLoad) return { data: toFinanceData(initialLoad.data), skipWrite: new Set(initialLoad.quarantined.map(r => r.key)) };
    const read = readFinanceData();
    if (read.ok) return { data: toFinanceData(read.data), skipWrite: new Set(read.quarantined.map(r => r.key)) };
    // Storage could not be read: never write over it from this empty state.
    return { data: toFinanceData(EMPTY_STORED_DATA), skipWrite: new Set<FinanceStorageKey>(['transactions', 'categories']) };
  });
  const [transactions, setTransactions] = useState<Transaction[]>(initial.data.transactions);
  const [categories, setCategories] = useState<Category[]>(initial.data.categories);
  const [budgets, setBudgets] = useState<Budget[]>(initial.data.budgets);
  const [recurringExpenses, setRecurringExpenses] = useState<RecurringExpense[]>(initial.data.recurringExpenses);
  const [reconciliations, setReconciliations] = useState<MonthReconciliation[]>(initial.data.reconciliations);
  const [savingsGoal, setSavingsGoalState] = useState<SavingsGoal>(initial.data.savingsGoal);
  const [budgetPlans, setBudgetPlans] = useState<BudgetPlan[]>(initial.data.budgetPlans);
  const [smsPending, setSmsPending] = useState<ParsedSms[]>(initial.data.smsPending);
  const [smsLinked, setSmsLinked] = useState<Record<string, ParsedSms>>(initial.data.smsLinked);
  const [smsDismissed, setSmsDismissed] = useState<string[]>(initial.data.smsDismissed);
  const [smsLastScan, setSmsLastScan] = useState<number>(initial.data.smsLastScan);
  const [smsDraft, setSmsDraft] = useState<ParsedSms | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [sheetInitialMode, setSheetInitialMode] = useState<SheetMode | null>(null);
  const [sheetInitialDate, setSheetInitialDate] = useState<string | null>(null);
  const [isBudgetSheetOpen, setIsBudgetSheetOpen] = useState(false);
  const [isCardSheetOpen, setIsCardSheetOpen] = useState(false);
  const [lastChangedAt, setLastChangedAt] = useState<number>(0);
  const [storageError, setStorageError] = useState<string | null>(null);

  // Latest committed data, so consecutive writes in one event never build on
  // stale state. Synced from React state on every render.
  const latest = useRef<FinanceData>({ transactions, categories, budgets, recurringExpenses, reconciliations, savingsGoal, budgetPlans, smsPending, smsLinked, smsDismissed, smsLastScan });
  latest.current = { transactions, categories, budgets, recurringExpenses, reconciliations, savingsGoal, budgetPlans, smsPending, smsLinked, smsDismissed, smsLastScan };

  const kinds = useMemo(() => categoryKinds(categories), [categories]);

  // Persist first (ARCHITECTURE §6.2): write storage, then update React state
  // only if every write succeeded. Multi-key writes roll back together.
  const commit = useCallback((changes: Partial<FinanceData>): FinanceWriteResult => {
    const storageChanges: Partial<Record<FinanceStorageKey, unknown>> = {};
    for (const key of Object.keys(changes) as Array<keyof FinanceData>) {
      storageChanges[STORAGE_KEY_FOR[key]] = changes[key];
    }
    const result = writeFinanceData(storageChanges);
    if (!result.ok) return { ok: false, message: result.message };

    latest.current = { ...latest.current, ...changes };
    if (changes.transactions) setTransactions(changes.transactions);
    if (changes.categories) setCategories(changes.categories);
    if (changes.budgets) setBudgets(changes.budgets);
    if (changes.recurringExpenses) setRecurringExpenses(changes.recurringExpenses);
    if (changes.reconciliations) setReconciliations(changes.reconciliations);
    if (changes.savingsGoal) setSavingsGoalState(changes.savingsGoal);
    if (changes.budgetPlans) setBudgetPlans(changes.budgetPlans);
    if (changes.smsPending) setSmsPending(changes.smsPending);
    if (changes.smsLinked) setSmsLinked(changes.smsLinked);
    if (changes.smsDismissed) setSmsDismissed(changes.smsDismissed);
    if (changes.smsLastScan !== undefined) setSmsLastScan(changes.smsLastScan);
    setLastChangedAt(Date.now());
    return { ok: true };
  }, []);

  const clearStorageError = useCallback(() => setStorageError(null), []);

  // On launch, store the normalised data that was just read (unless the key was
  // quarantined). A failure here loses nothing: the same values are rebuilt
  // from storage on the next launch.
  useEffect(() => {
    const writes: Partial<Record<FinanceStorageKey, unknown>> = {};
    for (const key of ['transactions', 'categories'] as const) {
      if (!initial.skipWrite.has(key)) writes[key] = latest.current[key];
    }
    writeFinanceData(writes);
    setLastChangedAt(Date.now());
  }, []);

  // One-time backfill: for legacy SavingsGoal entries with a target but no createdAt,
  // anchor pace at the earliest savings transaction in that category (else today).
  useEffect(() => {
    const today = localDateStr(new Date());
    const needsBackfill = (e: SavingsGoal['goal']) => (e.monthly > 0 || e.annual > 0) && !e.createdAt;
    if (!needsBackfill(savingsGoal.goal) && !needsBackfill(savingsGoal.emergency)) return;
    const earliestFor = (catId: string): string => {
      let earliest: string | null = null;
      for (const t of transactions) {
        if (t.type !== 'expense' || t.categoryId !== catId) continue;
        if (earliest === null || t.date < earliest) earliest = t.date;
      }
      return earliest ?? today;
    };
    const previousSavingsGoal = latest.current.savingsGoal;
    const updatedSavingsGoal: SavingsGoal = {
      goal: needsBackfill(previousSavingsGoal.goal) ? { ...previousSavingsGoal.goal, createdAt: earliestFor('savings-goal') } : previousSavingsGoal.goal,
      emergency: needsBackfill(previousSavingsGoal.emergency) ? { ...previousSavingsGoal.emergency, createdAt: earliestFor('savings-emergency') } : previousSavingsGoal.emergency,
    };
    const result = commit({ savingsGoal: updatedSavingsGoal });
    if (!result.ok) setStorageError(result.message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New entries need an active category (PRD FR-03, DATABASE §6.2).
  const isInactiveCategory = (categoryId: string): boolean => {
    const category = latest.current.categories.find(c => c.id === categoryId);
    return category !== undefined && !isCategoryActive(category);
  };

  const addTransaction = useCallback((t: Omit<Transaction, 'id'>): FinanceWriteResult => {
    if (t.savingsCorrection || t.categoryId === '_adjustment-savings') {
      return { ok: false, message: 'Savings corrections must be recorded in month-end reconciliation. Nothing was saved.' };
    }
    if (isInactiveCategory(t.categoryId)) return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
    return commit({ transactions: [{ ...t, id: createId() }, ...latest.current.transactions] });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  const importTransactions = useCallback((
    items: Omit<Transaction, 'id'>[],
    newCategories: Category[] = [],
  ): { ok: true; count: number } | { ok: false; message: string } => {
    if (items.length === 0 && newCategories.length === 0) return { ok: true, count: 0 };
    if (items.some(t => t.savingsCorrection || t.categoryId === '_adjustment-savings')) {
      return { ok: false, message: 'Savings corrections cannot be imported as ordinary transactions. Nothing was saved.' };
    }
    const changes: Partial<FinanceData> = {
      transactions: [...items.map(t => ({ ...t, id: createId() })), ...latest.current.transactions],
    };
    if (newCategories.length > 0) {
      changes.categories = [...latest.current.categories, ...newCategories.map(c => ({ ...c, active: true }))];
    }
    const result = commit(changes);
    return result.ok ? { ok: true, count: items.length } : result;
  }, [commit]);

  // Editing may keep the entry's current category even if it is now inactive.
  const updateTransaction = useCallback((id: string, updates: Omit<Transaction, 'id'>): FinanceWriteResult => {
    const previous = latest.current.transactions.find(t => t.id === id);
    if (previous?.savingsCorrection || updates.savingsCorrection) {
      return { ok: false, message: 'Remove the savings correction in Transactions and record a new one in a later review. Nothing was changed.' };
    }
    if (previous?.categoryId !== updates.categoryId && isInactiveCategory(updates.categoryId)) {
      return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
    }
    return commit({ transactions: latest.current.transactions.map(t => t.id === id ? { ...updates, id } : t) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  const deleteTransaction = useCallback((id: string): FinanceWriteResult =>
    commit({ transactions: latest.current.transactions.filter(t => t.id !== id) }),
  [commit]);

  const addCategory = useCallback((c: Omit<Category, 'id'>): { ok: true; category: Category } | { ok: false; message: string } => {
    if (findActiveNameClash(latest.current.categories, c.name)) return { ok: false, message: duplicateNameMessage(c.name) };
    const newCat: Category = { ...c, active: true, id: createId() };
    if (newCat.type !== 'expense' && newCat.type !== 'both') delete newCat.group;
    const result = commit({ categories: [...latest.current.categories, newCat] });
    return result.ok ? { ok: true, category: newCat } : result;
  }, [commit]);

  const updateCategory = useCallback((id: string, updates: Omit<Category, 'id'>): FinanceWriteResult => {
    const current = latest.current.categories.find(c => c.id === id);
    if (current && isCategoryActive(current) && findActiveNameClash(latest.current.categories, updates.name, id)) {
      return { ok: false, message: duplicateNameMessage(updates.name) };
    }
    return commit({
      categories: latest.current.categories.map(c => {
        if (c.id !== id) return c;
        // Status changes go through setCategoryActive, so keep the current one.
        const active = c.active;
        // For hardcoded savings categories, force type='savings' to preserve invariant.
        if (SAVINGS_CATEGORY_ID_SET.has(id)) {
          return { ...updates, type: 'savings', active, id, group: undefined };
        }
        const next: Category = { ...updates, active, id };
        if (next.type !== 'expense' && next.type !== 'both') delete next.group;
        return next;
      }),
    });
  }, [commit]);

  const setCategoryActive = useCallback((id: string, active: boolean): FinanceWriteResult => {
    if (!active && !canDeactivateCategory(id)) {
      return { ok: false, message: 'This built-in category is needed by the app, so it can\u2019t be made inactive.' };
    }
    if (!active) {
      const blocking = activeRecurringRulesIn(id, latest.current.recurringExpenses);
      if (blocking.length > 0) return { ok: false, message: activeRecurringBlockMessage(blocking) };
    }
    const category = latest.current.categories.find(c => c.id === id);
    if (active && category && findActiveNameClash(latest.current.categories, category.name, id)) {
      return { ok: false, message: duplicateNameMessage(category.name) };
    }
    return commit({ categories: latest.current.categories.map(c => (c.id === id ? { ...c, active } : c)) });
  }, [commit]);

  const deleteCategory = useCallback((id: string): DeleteCategoryResult => {
    const check = canDeleteCategory(id, latest.current);
    if (!check.ok) return check;
    const result = commit({ categories: latest.current.categories.filter(c => c.id !== id) });
    return result.ok ? check : { ok: false, reason: 'storage', message: result.message };
  }, [commit]);

  const addBudget = useCallback((b: Omit<Budget, 'id'>): FinanceWriteResult => {
    const month = b.month || selectedMonth;
    const currentBudgets = latest.current.budgets;
    const existing = currentBudgets.find(x => x.categoryId === b.categoryId && x.month === month);
    if (!existing && isInactiveCategory(b.categoryId)) return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
    const next = existing
      ? currentBudgets.map(x => x.id === existing.id ? { ...x, limit: b.limit, month } : x)
      : [...currentBudgets, { ...b, month, id: createId() }];
    return commit({ budgets: next });
  }, [selectedMonth, commit]);

  const updateBudget = useCallback((id: string, limit: number): FinanceWriteResult =>
    commit({ budgets: latest.current.budgets.map(b => b.id === id ? { ...b, limit } : b) }),
  [commit]);

  const deleteBudget = useCallback((id: string): FinanceWriteResult =>
    commit({ budgets: latest.current.budgets.filter(b => b.id !== id) }),
  [commit]);

  const transferBudgetsToMonth = useCallback((fromMonth: string, toMonth: string) => {
    const plan = planBudgetCopy(latest.current.budgets, latest.current.categories, fromMonth, toMonth);
    const count = budgetCopyCount(plan);
    if (plan.created.length === 0 && plan.overwritten.length === 0) return { ok: true as const, count };
    const result = commit({ budgets: applyBudgetCopy(latest.current.budgets, plan, toMonth, createId) });
    return result.ok ? { ok: true as const, count } : result;
  }, [commit]);

  const openSheet = useCallback((initialMode?: SheetMode, options?: { date?: string }) => {
    setEditingTransaction(null);
    setSmsDraft(null);
    setSheetInitialMode(initialMode ?? null);
    setSheetInitialDate(options?.date && isValidDateStr(options.date) ? options.date : null);
    setIsSheetOpen(true);
  }, []);

  const openEditSheet = useCallback((t: Transaction) => {
    setEditingTransaction(t);
    setSmsDraft(null);
    setSheetInitialMode(null);
    setSheetInitialDate(null);
    setIsSheetOpen(true);
  }, []);

  const openSmsReviewSheet = useCallback((fingerprint: string) => {
    const sms = latest.current.smsPending.find(item => item.fingerprint === fingerprint);
    if (!sms) return;
    setEditingTransaction(null);
    setSmsDraft(sms);
    setSheetInitialMode(null);
    setSheetInitialDate(null);
    setIsSheetOpen(true);
  }, []);

  const closeSheet = useCallback(() => {
    setIsSheetOpen(false);
    setEditingTransaction(null);
    setSmsDraft(null);
    setSheetInitialMode(null);
    setSheetInitialDate(null);
  }, []);

  const openBudgetSheet = useCallback(() => {
    setIsBudgetSheetOpen(true);
  }, []);

  const closeBudgetSheet = useCallback(() => {
    setIsBudgetSheetOpen(false);
  }, []);

  const openCardSheet = useCallback(() => setIsCardSheetOpen(true), []);
  const closeCardSheet = useCallback(() => setIsCardSheetOpen(false), []);

  const getTakeHome = useCallback(
    (month: string) => budgetPlans.find(p => p.month === month)?.takeHome ?? null,
    [budgetPlans],
  );

  const suggestTakeHome = useCallback(
    (month: string) => suggestTakeHomeFor(budgetPlans, transactions, categories, month),
    [budgetPlans, transactions, categories],
  );

  const withPlan = (plans: BudgetPlan[], month: string, takeHome: number, presetId?: string): BudgetPlan[] => {
    const previous = plans.find(p => p.month === month);
    const next: BudgetPlan = { month, takeHome: roundMoney(takeHome) };
    const keptPreset = presetId ?? previous?.presetId;
    if (keptPreset) next.presetId = keptPreset;
    return [...plans.filter(p => p.month !== month), next].sort((a, b) => a.month.localeCompare(b.month));
  };

  const setTakeHome = useCallback((month: string, takeHome: number): FinanceWriteResult => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, message: 'Choose a valid month. Nothing was saved.' };
    if (!Number.isFinite(takeHome) || takeHome <= 0) {
      return { ok: false, message: 'Enter a take-home amount greater than zero. Nothing was saved.' };
    }
    return commit({ budgetPlans: withPlan(latest.current.budgetPlans, month, takeHome) });
  }, [commit]);

  const applyBudgetPlan = useCallback((input: { month: string; takeHome: number; presetId: string; lines: PlanLine[] }) => {
    const { month, takeHome, presetId, lines } = input;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false as const, message: 'Choose a valid month. Nothing was saved.' };
    if (!Number.isFinite(takeHome) || takeHome <= 0) {
      return { ok: false as const, message: 'Enter a take-home amount greater than zero. Nothing was saved.' };
    }
    const byId = new Map(latest.current.categories.map(c => [c.id, c] as const));
    const valid = lines.filter(l => Number.isFinite(l.limit) && l.limit > 0 && byId.has(l.categoryId));
    if (valid.some(l => !isCategoryActive(byId.get(l.categoryId) as Category) &&
      !latest.current.budgets.some(b => b.month === month && b.categoryId === l.categoryId))) {
      return { ok: false as const, message: INACTIVE_CATEGORY_MESSAGE };
    }
    const plan = planBudgetLinesApply(latest.current.budgets, valid, month);
    const result = commit({
      budgets: applyBudgetLines(latest.current.budgets, plan, month, createId),
      budgetPlans: withPlan(latest.current.budgetPlans, month, takeHome, presetId),
    });
    return result.ok ? { ok: true as const, count: valid.length } : result;
  }, [commit]);

  // Moving entries keeps every other field. Bill payments and savings
  // corrections keep their category; an expense can't move to an income category.
  const recategorizeTransactions = useCallback((ids: string[], categoryId: string): FinanceWriteResult => {
    const target = latest.current.categories.find(c => c.id === categoryId);
    if (!target || SYSTEM_ADJUSTMENT_ID_SET.has(categoryId)) {
      return { ok: false, message: 'Choose a category. Nothing was changed.' };
    }
    if (!isCategoryActive(target)) return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
    const wanted = new Set(ids);
    const selected = latest.current.transactions.filter(t => wanted.has(t.id));
    if (selected.length === 0) return { ok: false, message: 'Select at least one entry. Nothing was changed.' };
    if (selected.some(t => t.savingsCorrection || t.paymentMethod === 'credit-card-payment' || SYSTEM_ADJUSTMENT_ID_SET.has(t.categoryId))) {
      return { ok: false, message: 'Card bill payments and reconciliation entries can\u2019t be moved. Nothing was changed.' };
    }
    if (target.type === 'income' && selected.some(t => t.type === 'expense')) {
      return { ok: false, message: 'Expenses can\u2019t move to an income category. Nothing was changed.' };
    }
    if (target.type === 'savings' && selected.some(t => t.paymentMethod === 'credit-card')) {
      return { ok: false, message: 'Card purchases can\u2019t move to a savings category. Nothing was changed.' };
    }
    return commit({
      transactions: latest.current.transactions.map(t => (wanted.has(t.id) ? { ...t, categoryId } : t)),
    });
  }, [commit]);

  // A new or edited recurring rule needs an active category (DATABASE §6.2).
  const addRecurring = useCallback((r: Omit<RecurringExpense, 'id' | 'lastGeneratedMonth'>): FinanceWriteResult => {
    if (isInactiveCategory(r.categoryId)) return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
    return commit({ recurringExpenses: [...latest.current.recurringExpenses, { ...r, id: createId() }] });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  const updateRecurring = useCallback((id: string, updates: Omit<RecurringExpense, 'id'>): FinanceWriteResult => {
    if (isInactiveCategory(updates.categoryId)) return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
    const previous = latest.current.recurringExpenses.find(r => r.id === id);
    const nextRule: RecurringExpense = { ...updates, id };
    if (previous?.lastGeneratedMonth && (!nextRule.lastGeneratedMonth || nextRule.lastGeneratedMonth < previous.lastGeneratedMonth)) {
      nextRule.lastGeneratedMonth = previous.lastGeneratedMonth;
    }
    if (previous && !previous.active && nextRule.active) {
      const skippedThrough = getLastDueMonthBeforeDate(nextRule, localDateStr(new Date()));
      nextRule.lastGeneratedMonth = previous.lastGeneratedMonth &&
        (!skippedThrough || previous.lastGeneratedMonth > skippedThrough)
        ? previous.lastGeneratedMonth
        : skippedThrough;
    }
    return commit({ recurringExpenses: latest.current.recurringExpenses.map(r => r.id === id ? nextRule : r) });
  }, [commit]);

  const deleteRecurring = useCallback((id: string): FinanceWriteResult =>
    commit({ recurringExpenses: latest.current.recurringExpenses.filter(r => r.id !== id) }),
  [commit]);

  const toggleRecurringActive = useCallback((id: string): FinanceWriteResult => {
    const today = localDateStr(new Date());
    return commit({
      recurringExpenses: latest.current.recurringExpenses.map(r => {
        if (r.id !== id) return r;
        const active = !r.active;
        if (!active) return { ...r, active };
        const skippedThrough = getLastDueMonthBeforeDate(r, today);
        const lastGeneratedMonth = r.lastGeneratedMonth &&
          (!skippedThrough || r.lastGeneratedMonth > skippedThrough)
          ? r.lastGeneratedMonth
          : skippedThrough;
        return { ...r, active, lastGeneratedMonth };
      }),
    });
  }, [commit]);

  const setSavingsGoal = useCallback((goal: SavingsGoal): FinanceWriteResult => {
    // Stamp createdAt on newly-active entries so pace can be anchored from creation.
    const today = localDateStr(new Date());
    const stamp = (next: SavingsGoal['goal'], prev: SavingsGoal['goal']): SavingsGoal['goal'] => {
      const hasTarget = next.monthly > 0 || next.annual > 0;
      const prevHadTarget = prev.monthly > 0 || prev.annual > 0;
      if (hasTarget && !next.createdAt) {
        // First time this entry has a target — anchor pace from today (unless prev already had one).
        return { ...next, createdAt: prev.createdAt ?? (prevHadTarget ? prev.createdAt : today) ?? today };
      }
      return next;
    };
    const previous = latest.current.savingsGoal;
    const next: SavingsGoal = {
      goal: stamp(goal.goal, previous.goal),
      emergency: stamp(goal.emergency, previous.emergency),
    };
    return commit({ savingsGoal: next });
  }, [commit]);

  const reloadFromStorage = useCallback(() => {
    // Re-read every entity from storage. Used after a Drive restore.
    const read = readFinanceData();
    if (!read.ok) {
      setStorageError(RELOAD_FAILED_MESSAGE);
      return;
    }
    const next = toFinanceData(read.data);
    latest.current = next;
    setTransactions(next.transactions);
    setCategories(next.categories);
    setBudgets(next.budgets);
    setRecurringExpenses(next.recurringExpenses);
    setReconciliations(next.reconciliations);
    setSavingsGoalState(next.savingsGoal);
    setBudgetPlans(next.budgetPlans);
    setSmsPending(next.smsPending);
    setSmsLinked(next.smsLinked);
    setSmsDismissed(next.smsDismissed);
    setSmsLastScan(next.smsLastScan);
    setLastChangedAt(Date.now());
  }, []);

  // Recurring generation (ARCHITECTURE §6.4): the app shell calls this after
  // unlock and on every resume; rule changes made while unlocked call it too.
  // Single-flight, and idempotent because occurrence keys block duplicates.
  const processingRecurring = useRef(false);
  const processRecurring = useCallback((): { ok: true; count: number } | { ok: false; message: string } => {
    if (processingRecurring.current) return { ok: true, count: 0 };
    processingRecurring.current = true;
    try {
      const { transactions: currentTransactions, recurringExpenses: currentRules } = latest.current;
      const plan = planRecurringGeneration(currentRules, currentTransactions, localDateStr(new Date()));
      if (Object.keys(plan.cursors).length === 0) return { ok: true, count: 0 };
      const changes: Partial<FinanceData> = {
        recurringExpenses: currentRules.map(r =>
          plan.cursors[r.id] ? { ...r, lastGeneratedMonth: plan.cursors[r.id] } : r),
      };
      if (plan.occurrences.length > 0) {
        changes.transactions = [...plan.occurrences.map(t => ({ ...t, id: createId() })), ...currentTransactions];
      }
      // Transactions and cursors are saved together; on failure nothing changes
      // and generation is retried on the next resume.
      const result = commit(changes);
      if (!result.ok) {
        const message = `Recurring expenses could not be added. ${result.message}`;
        setStorageError(message);
        return { ok: false, message };
      }
      return { ok: true, count: plan.occurrences.length };
    } finally {
      processingRecurring.current = false;
    }
  }, [commit]);

  // Re-run when rules change (add, edit, resume), but not on the first render:
  // the app shell runs the first pass once the app is unlocked.
  const rulesSeen = useRef(false);
  useEffect(() => {
    if (!rulesSeen.current) {
      rulesSeen.current = true;
      return;
    }
    processRecurring();
  }, [recurringExpenses, processRecurring]);

  // SMS import (PRD FR-10). Nothing becomes an entry without the user's
  // approval, and every action saves SMS state and transactions together.
  const handledSms = (sms: ParsedSms, linkKind: 'added' | 'matched'): ParsedSms =>
    ({ ...sms, linkKind, rawBody: linkKind === 'added' ? '' : sms.rawBody });

  // A card bill payment can't be more than the unpaid card amount (PRD FR-04).
  const fitsCardLimit = (next: Transaction[], entry: Omit<Transaction, 'id'>): boolean =>
    entry.paymentMethod !== 'credit-card-payment' || entry.amount <= cardBillPaymentLimit(next, entry.date) + 0.005;

  const applySmsSync = useCallback((incoming: ParsedSms[], scanStartedAt: number):
    { ok: true; counts: SmsSyncCounts } | { ok: false; message: string } => {
    const current = latest.current;
    const plan = planSmsSync(
      incoming,
      { pending: current.smsPending, dismissed: current.smsDismissed, linked: current.smsLinked },
      current.transactions,
      scanStartedAt,
    );
    const changes: Partial<FinanceData> = {
      smsPending: plan.pending,
      smsLinked: plan.linked,
      smsDismissed: plan.dismissed,
      smsLastScan: scanStartedAt,
    };
    if (plan.transactions) changes.transactions = plan.transactions;
    const result = commit(changes);
    if (!result.ok) return result;
    return { ok: true, counts: { added: plan.added, matched: plan.matched, duplicates: plan.duplicates } };
  }, [commit]);

  const approveSms = useCallback((fingerprints: string[]): { ok: true; count: number } | { ok: false; message: string } => {
    const current = latest.current;
    const wanted = new Set(fingerprints);
    const items = current.smsPending.filter(sms => wanted.has(sms.fingerprint));
    if (items.length === 0) return { ok: true, count: 0 };
    let next = current.transactions;
    const linked = { ...current.smsLinked };
    // Oldest first, so card purchases are in before a later bill payment.
    for (const sms of [...items].sort((a, b) => a.timestamp - b.timestamp)) {
      const entry = smsToTransaction(sms, current.categories);
      if (!fitsCardLimit(next, entry)) return { ok: false, message: SMS_CARD_LIMIT_MESSAGE };
      next = [{ ...entry, id: createId() }, ...next];
      linked[sms.fingerprint] = handledSms(sms, 'added');
    }
    const result = commit({
      transactions: next,
      smsPending: current.smsPending.filter(sms => !wanted.has(sms.fingerprint)),
      smsLinked: linked,
    });
    return result.ok ? { ok: true, count: items.length } : result;
  }, [commit]);

  const approveSmsWithEdits = useCallback((fingerprint: string, entry: Omit<Transaction, 'id'>): FinanceWriteResult => {
    const current = latest.current;
    const sms = current.smsPending.find(item => item.fingerprint === fingerprint);
    if (!sms) return { ok: false, message: SMS_ALREADY_HANDLED_MESSAGE };
    if (entry.savingsCorrection || entry.categoryId === '_adjustment-savings') {
      return { ok: false, message: 'Savings corrections must be recorded in month-end reconciliation. Nothing was saved.' };
    }
    if (!Number.isFinite(entry.amount) || entry.amount <= 0 || !isValidDateStr(entry.date)) {
      return { ok: false, message: 'Enter an amount above \u20b90 and a valid date. Nothing was saved.' };
    }
    if (isInactiveCategory(entry.categoryId)) return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
    if (!fitsCardLimit(current.transactions, entry)) return { ok: false, message: SMS_CARD_LIMIT_MESSAGE };
    return commit({
      transactions: [{ ...entry, sourceSmsFingerprint: fingerprint, id: createId() }, ...current.transactions],
      smsPending: current.smsPending.filter(item => item.fingerprint !== fingerprint),
      smsLinked: { ...current.smsLinked, [fingerprint]: handledSms(sms, 'added') },
    });
  }, [commit]);

  const ignoreSms = useCallback((fingerprints: string[]): FinanceWriteResult => {
    const current = latest.current;
    const wanted = new Set(fingerprints.filter(fp => current.smsPending.some(sms => sms.fingerprint === fp)));
    if (wanted.size === 0) return { ok: true };
    const dismissed = [...current.smsDismissed.filter(fp => !wanted.has(fp)), ...wanted];
    return commit({
      smsPending: current.smsPending.filter(sms => !wanted.has(sms.fingerprint)),
      smsDismissed: dismissed.slice(-MAX_DISMISSED_FINGERPRINTS),
    });
  }, [commit]);

  const linkSmsToTransaction = useCallback((fingerprint: string, transactionId: string): FinanceWriteResult => {
    const current = latest.current;
    const sms = current.smsPending.find(item => item.fingerprint === fingerprint);
    if (!sms) return { ok: false, message: SMS_ALREADY_HANDLED_MESSAGE };
    const target = current.transactions.find(tx => tx.id === transactionId);
    if (!target || target.sourceSmsFingerprint) {
      return { ok: false, message: 'That entry is already matched to another SMS, or it was deleted. Nothing was changed.' };
    }
    return commit({
      transactions: current.transactions.map(tx => (tx.id === transactionId ? { ...tx, sourceSmsFingerprint: fingerprint } : tx)),
      smsPending: current.smsPending.filter(item => item.fingerprint !== fingerprint),
      smsLinked: { ...current.smsLinked, [fingerprint]: handledSms(sms, 'matched') },
    });
  }, [commit]);

  const unlinkSms = useCallback((fingerprint: string): FinanceWriteResult => {
    const current = latest.current;
    const entry = current.smsLinked[fingerprint];
    if (!entry || entry.linkKind === 'added') {
      return { ok: false, message: 'This SMS can\u2019t be unmatched. Edit or delete the entry in Transactions instead. Nothing was changed.' };
    }
    const { linkKind: _linkKind, ...sms } = entry;
    const linked = { ...current.smsLinked };
    delete linked[fingerprint];
    return commit({
      transactions: current.transactions.map(tx => {
        if (tx.sourceSmsFingerprint !== fingerprint) return tx;
        const { sourceSmsFingerprint: _source, ...rest } = tx;
        return rest;
      }),
      smsPending: [sms, ...current.smsPending].sort((a, b) => b.timestamp - a.timestamp),
      smsLinked: linked,
    });
  }, [commit]);

  // Every total below comes from lib/domain (PRD §6); the context only
  // supplies the selected month, today's date, and the category kinds.
  const getTotalIncome = useCallback((month?: string) =>
    totalIncome(transactions, month || selectedMonth, { kinds }), [transactions, selectedMonth, kinds]);

  const getTotalExpenses = useCallback((month?: string) =>
    totalDayToDay(transactions, categories, month || selectedMonth, { kinds }), [transactions, categories, selectedMonth, kinds]);

  const getTotalSavings = useCallback((month?: string) =>
    totalSavingsContributions(transactions, month || selectedMonth, { kinds }), [transactions, selectedMonth, kinds]);

  const getTotalCommitments = useCallback((month?: string) =>
    totalCommitments(transactions, categories, month || selectedMonth, { kinds }), [transactions, categories, selectedMonth, kinds]);

  const getTotalDayToDay = useCallback((month?: string) =>
    totalDayToDay(transactions, categories, month || selectedMonth, { kinds }), [transactions, categories, selectedMonth, kinds]);

  const getGroupTotals = useCallback((month?: string) =>
    groupTotals(transactions, categories, month || selectedMonth, { kinds }), [transactions, categories, selectedMonth, kinds]);

  const getBalance = useCallback((month?: string) =>
    monthlyNet(transactions, month || selectedMonth, { kinds }), [transactions, selectedMonth, kinds]);

  const getCarryForward = useCallback((month: string) => carryForward(transactions, month, { kinds }), [transactions, kinds]);

  const getNetBalanceToDate = useCallback(
    () => lifetimeBalance(transactions, localDateStr(new Date()), { kinds }),
    [transactions, kinds],
  );

  const getCumulativeNetBalanceThroughEndOf = useCallback(
    (month: string) => balanceThroughEndOf(transactions, month, { kinds }),
    [transactions, kinds],
  );

  const getOutstandingCardBalance = useCallback(() => outstandingCardAmount(transactions), [transactions]);

  const getOutstandingCardBalanceAtEndOf = useCallback(
    (month: string) => outstandingCardAmountThroughEndOf(transactions, month),
    [transactions],
  );

  const getCardBillPaymentsIn = useCallback((month: string) => cardBillPaymentsIn(transactions, month), [transactions]);

  const getCardBillPaymentsAfter = useCallback(
    (date: string) => cardBillPaymentsAfter(transactions, date),
    [transactions],
  );

  const getCardBillPaymentLimit = useCallback(
    (date: string) => cardBillPaymentLimit(transactions, date),
    [transactions],
  );

  const getExpectedBankBalanceAtEndOf = useCallback(
    (month: string) => expectedBankBalanceAtEndOf(transactions, month, { kinds }),
    [transactions, kinds],
  );

  const getSavingsBalanceAtEndOf = useCallback(
    (month: string) => savingsBalanceThroughEndOf(transactions, month, { kinds }),
    [transactions, kinds],
  );

  // A card bill payment is a transfer, not spending (PRD §6): it lowers the
  // outstanding card amount and the expected bank balance only. When the bill
  // is larger than the logged card purchases, the entries the user ticks are
  // marked as card purchases and any rest is added as untracked card
  // spending, all in the same save (PRD FR-04, D12).
  const saveCardBill = useCallback((input: CardBillInput): FinanceWriteResult => {
    const { date } = input;
    const amount = roundMoney(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, message: 'Enter an amount greater than zero. Nothing was saved.' };
    }
    const current = latest.current.transactions;
    let next = current;
    const marks = new Set(input.markAsCard ?? []);
    if (marks.size > 0) {
      const currentKinds = categoryKinds(latest.current.categories);
      const eligible = new Set(cardMatchCandidates(current, date, currentKinds).map(t => t.id));
      if ([...marks].some(id => !eligible.has(id))) {
        return { ok: false, message: 'Some ticked entries can\u2019t be marked as card purchases. Nothing was saved.' };
      }
      next = next.map(t => (marks.has(t.id) ? { ...t, paymentMethod: 'credit-card' as const } : t));
    }
    if (input.untracked) {
      const untrackedAmount = roundMoney(input.untracked.amount);
      const category = latest.current.categories.find(c => c.id === input.untracked?.categoryId);
      if (!Number.isFinite(untrackedAmount) || untrackedAmount <= 0) {
        return { ok: false, message: 'Enter an untracked amount greater than zero. Nothing was saved.' };
      }
      if (!category || SYSTEM_ADJUSTMENT_ID_SET.has(category.id) ||
        (category.type !== 'expense' && category.type !== 'commitment' && category.type !== 'both')) {
        return { ok: false, message: 'Choose a spending category for the untracked card spending. Nothing was saved.' };
      }
      if (!isCategoryActive(category)) return { ok: false, message: INACTIVE_CATEGORY_MESSAGE };
      next = [{
        id: createId(),
        type: 'expense',
        amount: untrackedAmount,
        categoryId: category.id,
        note: input.untracked.note?.trim() || 'Untracked card spending',
        date,
        paymentMethod: 'credit-card',
      }, ...next];
    }
    const limit = cardBillPaymentLimit(next, date);
    if (amount > limit + 0.005) {
      return { ok: false, message: 'That is more than the unpaid card amount. Nothing was saved.' };
    }
    const payment: Transaction = {
      id: createId(),
      type: 'expense',
      amount,
      categoryId: 'other',
      note: 'Card bill payment',
      date,
      paymentMethod: 'credit-card-payment',
    };
    return commit({ transactions: [payment, ...next] });
  }, [commit]);

  const recordCardBillPayment = useCallback(
    (month: string, amount: number): FinanceWriteResult => saveCardBill({ date: lastDateOfMonth(month), amount }),
    [saveCardBill],
  );

  const recordCardBill = useCallback((input: CardBillInput): FinanceWriteResult => {
    if (!isValidDateStr(input.date)) {
      return { ok: false, message: 'Choose a valid payment date. Nothing was saved.' };
    }
    if (input.date > localDateStr(new Date())) {
      return { ok: false, message: 'The payment date cannot be in the future. Nothing was saved.' };
    }
    return saveCardBill(input);
  }, [saveCardBill]);

  const recordCardBillPaymentOn = useCallback(
    (date: string, amount: number): FinanceWriteResult => recordCardBill({ date, amount }),
    [recordCardBill],
  );

  const getReconciliationFor = useCallback(
    (month: string): MonthReconciliation | null =>
      reconciliations.find(r => r.month === month) ?? null,
    [reconciliations],
  );

  // Create / replace a Month-End Review reconciliation record for `month`.
  // When `adjustmentAmount` is non-zero we also create a hidden-category
  // adjustment transaction dated the last calendar day of `month`, so the
  // next month's carry-forward is already correct. Positive amounts become
  // an expense in `_adjustment-missed-spend`; negative amounts become an
  // income in `_adjustment-overlogged`.
  const addReconciliation = useCallback(
    (input: {
      month: string;
      actualBalance: number;
      expectedBalance: number;
      adjustmentAmount?: number;
      note?: string;
      savings?: { actualBalance: number; decreaseReason?: 'spent' | 'transfer' };
    }): { ok: true; record: MonthReconciliation } | { ok: false; message: string } => {
      const { month, actualBalance, expectedBalance, adjustmentAmount, note, savings } = input;

      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
        !Number.isFinite(actualBalance) || actualBalance < 0 ||
        !Number.isFinite(expectedBalance) ||
        (adjustmentAmount !== undefined && !Number.isFinite(adjustmentAmount))) {
        return { ok: false, message: 'Enter valid balances. Nothing was saved.' };
      }

      let savingsAdjustment: Transaction | undefined;
      const currentKinds = categoryKinds(latest.current.categories);
      if (savings) {
        if (!Number.isFinite(savings.actualBalance) || savings.actualBalance < 0) {
          return { ok: false, message: 'Enter a valid savings balance. Nothing was saved.' };
        }
        const difference = roundMoney(
          savings.actualBalance - savingsBalanceThroughEndOf(latest.current.transactions, month, { kinds: currentKinds }),
        );
        if (!Number.isFinite(difference)) {
          return { ok: false, message: 'These balances are too large to calculate. Nothing was saved.' };
        }
        if (Math.abs(difference) >= 0.005) {
          if (difference < 0 && savings.decreaseReason !== 'spent' && savings.decreaseReason !== 'transfer') {
            return { ok: false, message: 'Choose what happened to the lower savings balance. Nothing was saved.' };
          }
          const correction = difference > 0 ? 'increase' : savings.decreaseReason;
          if (!correction) return { ok: false, message: 'Choose a savings correction. Nothing was saved.' };
          savingsAdjustment = {
            id: createId(),
            type: correction === 'increase' ? 'income' : 'expense',
            amount: Math.abs(difference),
            categoryId: '_adjustment-savings',
            note: correction === 'increase' ? 'Savings balance correction' :
              correction === 'transfer' ? 'Savings transferred to bank' : 'Savings spent or lost',
            date: lastDateOfMonth(month),
            savingsCorrection: correction,
          };
        }
        const withSavings = savingsAdjustment
          ? [savingsAdjustment, ...latest.current.transactions]
          : latest.current.transactions;
        const currentExpected = expectedBankBalanceAtEndOf(withSavings, month, { kinds: currentKinds });
        if (!Number.isFinite(currentExpected) || !Number.isFinite(balanceThroughEndOf(withSavings, month, { kinds: currentKinds }))) {
          return { ok: false, message: 'These balances are too large to calculate. Nothing was saved.' };
        }
        if (Math.abs(currentExpected - expectedBalance) >= 0.005 ||
          (adjustmentAmount !== undefined && Math.abs(adjustmentAmount - (currentExpected - actualBalance)) >= 0.005)) {
          return { ok: false, message: 'Balances changed while reviewing. Check the amounts and try again. Nothing was saved.' };
        }
      }

      let adjustmentTxnId: string | undefined;
      let adjustment: Transaction | undefined;
      if (adjustmentAmount !== undefined && roundMoney(adjustmentAmount) !== 0) {
        // Last calendar day of `month`.
        const [yStr, mStr] = month.split('-').map(Number);
        const lastDay = new Date(yStr, mStr, 0).getDate();
        const dateIso = `${month}-${String(lastDay).padStart(2, '0')}`;
        // Balances are sums of decimals; store whole paise, never float noise.
        const amt = roundMoney(Math.abs(adjustmentAmount));
        const id = createId();
        adjustmentTxnId = id;
        adjustment = adjustmentAmount > 0
          ? {
              id,
              type: 'expense',
              amount: amt,
              categoryId: '_adjustment-missed-spend',
              note: note || 'Missed spend (reconciled)',
              date: dateIso,
            }
          : {
              id,
              type: 'income',
              amount: amt,
              categoryId: '_adjustment-overlogged',
              note: note || 'Over-logged reversal (reconciled)',
              date: dateIso,
            };
      }

      const record: MonthReconciliation = {
        month,
        actualBalance,
        expectedBalance,
        adjustmentTxnId,
        reconciledAt: Date.now(),
      };
      // Replace any existing record for the month (allow re-reconcile). The
      // adjustment transaction is saved before the record (DATABASE §7.3).
      const changes: Partial<FinanceData> = {
        reconciliations: [record, ...latest.current.reconciliations.filter(r => r.month !== month)],
      };
      if (adjustment || savingsAdjustment) {
        changes.transactions = [
          ...(adjustment ? [adjustment] : []),
          ...(savingsAdjustment ? [savingsAdjustment] : []),
          ...latest.current.transactions,
        ];
      }
      const result = commit(changes);
      return result.ok ? { ok: true, record } : result;
    },
    [commit],
  );

  const getSpentForCategory = useCallback(
    (categoryId: string, month: string) => categorySpent(transactions, categoryId, month, { kinds }),
    [transactions, kinds],
  );

  // Budget breakdown by money group (needs, wants, commitments, savings).
  const getBudgetBreakdown = useCallback(
    (month?: string) => budgetSummary(transactions, categories, budgets, month || selectedMonth),
    [transactions, categories, budgets, selectedMonth],
  );

  const getMonthSummary = useCallback(
    (month?: string): MonthSummary => monthSummary(transactions, month || selectedMonth, { kinds }),
    [transactions, selectedMonth, kinds],
  );

  return (
    <FinanceContext.Provider value={{
      transactions, categories, budgets,
      recurringExpenses, savingsGoal,
      reconciliations,
      addTransaction, importTransactions, updateTransaction, deleteTransaction,
      addCategory, updateCategory, setCategoryActive, deleteCategory,
      addBudget, updateBudget, deleteBudget, transferBudgetsToMonth,
      addRecurring, updateRecurring, deleteRecurring, toggleRecurringActive,
      setSavingsGoal,
      budgetPlans, getTakeHome, suggestTakeHome, setTakeHome, applyBudgetPlan,
      recategorizeTransactions, categoryKinds: kinds,
      selectedMonth, setSelectedMonth,
      isSheetOpen, editingTransaction, sheetInitialMode, sheetInitialDate,
      openSheet, openEditSheet, closeSheet,
      isBudgetSheetOpen, openBudgetSheet, closeBudgetSheet,
      isCardSheetOpen, openCardSheet, closeCardSheet,
      getTotalIncome, getTotalExpenses, getTotalSavings, getBalance, getCarryForward, getNetBalanceToDate, getCumulativeNetBalanceThroughEndOf, getOutstandingCardBalance, getOutstandingCardBalanceAtEndOf, getCardBillPaymentsIn, getCardBillPaymentsAfter, getCardBillPaymentLimit, getExpectedBankBalanceAtEndOf, getSavingsBalanceAtEndOf, recordCardBillPayment, recordCardBillPaymentOn, recordCardBill, getReconciliationFor, addReconciliation, getSpentForCategory,
      getTotalCommitments, getTotalDayToDay, getGroupTotals, getBudgetBreakdown,
      getMonthSummary,
      reloadFromStorage, processRecurring, lastChangedAt,
      storageError, clearStorageError,
      pendingSms: smsPending, linkedSms: smsLinked, smsLastScan,
      applySmsSync, approveSms, approveSmsWithEdits, ignoreSms, linkSmsToTransaction, unlinkSms,
      smsDraft, openSmsReviewSheet,
    }}>
      {children}
    </FinanceContext.Provider>
  );
}

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used within FinanceProvider');
  return ctx;
}
