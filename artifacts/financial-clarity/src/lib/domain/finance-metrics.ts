/**
 * The approved financial baseline (PRD §6). Every screen-level total comes
 * from these functions; pages and contexts must not re-sum transactions.
 * Pure: no React, no storage. Money stays a positive rupee number whose
 * direction comes from the transaction type and the category (DATABASE §2).
 */
import {
  SAVINGS_CATEGORY_IDS,
  SYSTEM_ADJUSTMENT_CATEGORY_IDS,
  type Category,
  type Transaction,
} from '@/lib/types';
import { isBeforeMonth, isInMonth, monthOf } from './periods';

export type MetricTransaction = Pick<Transaction, 'type' | 'amount' | 'categoryId' | 'date'> & {
  paymentMethod?: string;
  savingsCorrection?: Transaction['savingsCorrection'];
};

type Classifiable = Pick<MetricTransaction, 'type' | 'categoryId' | 'paymentMethod' | 'savingsCorrection'>;

/**
 * What each category means for the totals, built once from the category list
 * with `categoryKinds`. Without it only the two reserved savings categories
 * are savings, and no income entry is a refund.
 */
export interface CategoryKinds {
  /** Categories whose expenses are savings contributions (type `savings`). */
  savings: ReadonlySet<string>;
  /** Spending and commitment categories. An income entry in one is a refund. */
  outflow: ReadonlySet<string>;
  /** Commitment categories (type `commitment`). */
  commitments: ReadonlySet<string>;
}

export const RESERVED_KINDS: CategoryKinds = {
  savings: new Set(SAVINGS_CATEGORY_IDS),
  outflow: new Set(),
  commitments: new Set(),
};

const SYSTEM_ADJUSTMENT_ID_SET: ReadonlySet<string> = new Set(SYSTEM_ADJUSTMENT_CATEGORY_IDS);

export function categoryKinds(categories: ReadonlyArray<Pick<Category, 'id' | 'type'>>): CategoryKinds {
  const savings = new Set<string>(SAVINGS_CATEGORY_IDS);
  const outflow = new Set<string>();
  const commitments = new Set<string>();
  for (const c of categories) {
    if (SYSTEM_ADJUSTMENT_ID_SET.has(c.id)) continue;
    if (c.type === 'savings') savings.add(c.id);
    else if (c.type === 'expense' || c.type === 'commitment') outflow.add(c.id);
    if (c.type === 'commitment') commitments.add(c.id);
  }
  return { savings, outflow, commitments };
}

/**
 * Options shared by the totals. `through` limits a month total to entries
 * dated on or before it (`YYYY-MM-DD`, inclusive); `kinds` classifies
 * categories (defaults to `RESERVED_KINDS`).
 */
export interface MetricOptions {
  through?: string;
  kinds?: CategoryKinds;
}

/** Kept for callers that only limit a month total by date. */
export type MonthScope = MetricOptions;

function kindsOf(opts?: MetricOptions): CategoryKinds {
  return opts?.kinds ?? RESERVED_KINDS;
}

/** Rounds a rupee amount to whole paise. */
export function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export function isSavingsCategory(categoryId: string, kinds: CategoryKinds = RESERVED_KINDS): boolean {
  return kinds.savings.has(categoryId);
}

/** Income: an income entry that is not a savings correction, refund, or savings withdrawal. */
export function isIncome(
  tx: Pick<MetricTransaction, 'type' | 'savingsCorrection' | 'categoryId'>,
  kinds: CategoryKinds = RESERVED_KINDS,
): boolean {
  return tx.type === 'income' && tx.savingsCorrection === undefined &&
    !kinds.outflow.has(tx.categoryId) && !kinds.savings.has(tx.categoryId);
}

/** Refund or payback: an income entry in a spending or commitment category. It lowers that category's spending. */
export function isRefund(tx: Classifiable, kinds: CategoryKinds = RESERVED_KINDS): boolean {
  return tx.type === 'income' && tx.savingsCorrection === undefined && kinds.outflow.has(tx.categoryId);
}

/** Money moved back from savings: an income entry in a savings category. It is not income. */
export function isSavingsWithdrawal(tx: Classifiable, kinds: CategoryKinds = RESERVED_KINDS): boolean {
  return tx.type === 'income' && tx.savingsCorrection === undefined && kinds.savings.has(tx.categoryId);
}

/**
 * Consumption: an expense that is neither a savings contribution nor a
 * credit-card bill payment. The bill payment is a transfer; the card
 * purchases it pays for were already counted, so counting it would double
 * count. Legacy rows without `paymentMethod` count as consumption.
 */
export function isConsumptionExpense(tx: Classifiable, kinds: CategoryKinds = RESERVED_KINDS): boolean {
  if (tx.type !== 'expense') return false;
  if (tx.savingsCorrection !== undefined) return false;
  if (tx.paymentMethod === 'credit-card-payment') return false;
  return !kinds.savings.has(tx.categoryId);
}

/** Savings contribution: an expense entry in a savings category. */
export function isSavingsContribution(tx: Classifiable, kinds: CategoryKinds = RESERVED_KINDS): boolean {
  return tx.type === 'expense' && tx.savingsCorrection === undefined && kinds.savings.has(tx.categoryId);
}

/** Signed consumption: + for consumption, − for a refund, 0 otherwise. */
export function consumptionAmount(tx: MetricTransaction, kinds: CategoryKinds = RESERVED_KINDS): number {
  if (isConsumptionExpense(tx, kinds)) return tx.amount;
  if (isRefund(tx, kinds)) return -tx.amount;
  return 0;
}

/** Signed savings: + for a contribution, − for money moved back from savings, 0 otherwise. */
export function savingsAmount(tx: MetricTransaction, kinds: CategoryKinds = RESERVED_KINDS): number {
  if (isSavingsContribution(tx, kinds)) return tx.amount;
  if (isSavingsWithdrawal(tx, kinds)) return -tx.amount;
  return 0;
}

export function commitmentCategoryIds(categories: ReadonlyArray<Pick<Category, 'id' | 'type'>>): Set<string> {
  return new Set(categories.filter(c => c.type === 'commitment').map(c => c.id));
}

function sumBy<T extends MetricTransaction>(transactions: readonly T[], value: (tx: T) => number): number {
  let total = 0;
  for (const tx of transactions) total += value(tx);
  return total;
}

function sumWhere<T extends MetricTransaction>(transactions: readonly T[], include: (tx: T) => boolean): number {
  return sumBy(transactions, tx => (include(tx) ? tx.amount : 0));
}

/** Income in an already-filtered list (for example the Transactions search results). */
export function sumIncome(transactions: readonly MetricTransaction[], opts?: MetricOptions): number {
  const kinds = kindsOf(opts);
  return sumWhere(transactions, tx => isIncome(tx, kinds));
}

/** Consumption, net of refunds, in an already-filtered list. */
export function sumConsumption(transactions: readonly MetricTransaction[], opts?: MetricOptions): number {
  const kinds = kindsOf(opts);
  return sumBy(transactions, tx => consumptionAmount(tx, kinds));
}

function inMonthScope(tx: MetricTransaction, month: string, opts?: MetricOptions): boolean {
  return isInMonth(tx.date, month) && (opts?.through === undefined || tx.date <= opts.through);
}

export function totalIncome(transactions: readonly MetricTransaction[], month: string, opts?: MetricOptions): number {
  const kinds = kindsOf(opts);
  return sumWhere(transactions, tx => isIncome(tx, kinds) && inMonthScope(tx, month, opts));
}

/** Consumption in `month`, net of refunds: spending (needs and wants) plus commitments. */
export function totalConsumption(transactions: readonly MetricTransaction[], month: string, opts?: MetricOptions): number {
  const kinds = kindsOf(opts);
  return sumBy(transactions, tx => (inMonthScope(tx, month, opts) ? consumptionAmount(tx, kinds) : 0));
}

/** Savings contributions in `month`, net of money moved back from savings. */
export function totalSavingsContributions(
  transactions: readonly MetricTransaction[],
  month: string,
  opts?: MetricOptions,
): number {
  const kinds = kindsOf(opts);
  return sumBy(transactions, tx => (inMonthScope(tx, month, opts) ? savingsAmount(tx, kinds) : 0));
}

/** Commitments: consumption in commitment-type categories. */
export function totalCommitments(
  transactions: readonly MetricTransaction[],
  categories: ReadonlyArray<Pick<Category, 'id' | 'type'>>,
  month: string,
  opts?: MetricOptions,
): number {
  const ids = commitmentCategoryIds(categories);
  const kinds = opts?.kinds ?? categoryKinds(categories);
  return sumBy(transactions, tx =>
    (ids.has(tx.categoryId) && inMonthScope(tx, month, opts) ? consumptionAmount(tx, kinds) : 0));
}

/** Spending (needs and wants): consumption outside commitment categories. */
export function totalDayToDay(
  transactions: readonly MetricTransaction[],
  categories: ReadonlyArray<Pick<Category, 'id' | 'type'>>,
  month: string,
  opts?: MetricOptions,
): number {
  const kinds = opts?.kinds ?? categoryKinds(categories);
  const withKinds = { ...opts, kinds };
  return totalConsumption(transactions, month, withKinds) - totalCommitments(transactions, categories, month, withKinds);
}

/** Monthly net: income minus consumption minus savings contributions. */
export function monthlyNet(transactions: readonly MetricTransaction[], month: string, opts?: MetricOptions): number {
  return (
    totalIncome(transactions, month, opts) -
    totalConsumption(transactions, month, opts) -
    totalSavingsContributions(transactions, month, opts)
  );
}

/**
 * Income minus consumption, adjusted by confirmed changes to held savings.
 * Savings contributions and withdrawals move money between the bank and
 * savings, so they do not change this balance.
 */
function cumulativeBalance(
  transactions: readonly MetricTransaction[],
  include: (tx: MetricTransaction) => boolean,
  kinds: CategoryKinds,
): number {
  let balance = 0;
  for (const tx of transactions) {
    if (!include(tx)) continue;
    if (tx.savingsCorrection === 'increase') balance += tx.amount;
    else if (tx.savingsCorrection === 'spent') balance -= tx.amount;
    else if (isIncome(tx, kinds)) balance += tx.amount;
    else balance -= consumptionAmount(tx, kinds);
  }
  return balance;
}

/** Carry-forward: lifetime-style balance before `month`. */
export function carryForward(transactions: readonly MetricTransaction[], month: string, opts?: MetricOptions): number {
  return cumulativeBalance(transactions, tx => isBeforeMonth(tx.date, month), kindsOf(opts));
}

/** Lifetime balance through `today` (future-dated entries excluded). */
export function lifetimeBalance(transactions: readonly MetricTransaction[], today: string, opts?: MetricOptions): number {
  return cumulativeBalance(transactions, tx => tx.date <= today, kindsOf(opts));
}

/** Lifetime-style balance through the last day of `month` (month-end review). */
export function balanceThroughEndOf(transactions: readonly MetricTransaction[], month: string, opts?: MetricOptions): number {
  return cumulativeBalance(transactions, tx => monthOf(tx.date) <= month, kindsOf(opts));
}

/** Savings held outside the bank, including explicitly confirmed corrections. */
export function savingsBalanceThroughEndOf(
  transactions: readonly MetricTransaction[],
  month: string,
  opts?: MetricOptions,
): number {
  const kinds = kindsOf(opts);
  let total = 0;
  for (const tx of transactions) {
    if (monthOf(tx.date) > month) continue;
    if (tx.savingsCorrection === 'increase') total += tx.amount;
    else if (tx.savingsCorrection === 'spent' || tx.savingsCorrection === 'transfer') total -= tx.amount;
    else total += savingsAmount(tx, kinds);
  }
  return total;
}

/** Outstanding card amount: all card purchases minus all bill payments, floored at zero. */
export function outstandingCardAmount(transactions: readonly MetricTransaction[]): number {
  return cardOutstanding(transactions, () => true);
}

/** Outstanding card amount counting only entries dated on or before the last day of `month`. */
export function outstandingCardAmountThroughEndOf(transactions: readonly MetricTransaction[], month: string): number {
  return cardOutstanding(transactions, tx => monthOf(tx.date) <= month);
}

/** Outstanding card amount counting only entries dated on or before `date` (`YYYY-MM-DD`). */
export function outstandingCardAmountThrough(transactions: readonly MetricTransaction[], date: string): number {
  return cardOutstanding(transactions, tx => tx.date <= date);
}

function cardOutstanding(
  transactions: readonly MetricTransaction[],
  include: (tx: MetricTransaction) => boolean,
): number {
  let purchases = 0;
  let payments = 0;
  for (const tx of transactions) {
    if (!include(tx)) continue;
    if (isCardPurchase(tx)) purchases += tx.amount;
    else if (isCardBillPayment(tx)) payments += tx.amount;
  }
  return Math.max(0, roundMoney(purchases - payments));
}

/** An expense paid with the credit card. It is consumption when made; the bank pays later. */
export function isCardPurchase(tx: Pick<MetricTransaction, 'type' | 'paymentMethod'>): boolean {
  return tx.type === 'expense' && tx.paymentMethod === 'credit-card';
}

export function isCardBillPayment(tx: Pick<MetricTransaction, 'type' | 'paymentMethod'>): boolean {
  return tx.type === 'expense' && tx.paymentMethod === 'credit-card-payment';
}

/** Card bill payments dated in `month`. */
export function cardBillPaymentsIn(transactions: readonly MetricTransaction[], month: string): number {
  return sumWhere(transactions, tx => isCardBillPayment(tx) && isInMonth(tx.date, month));
}

/** Card bill payments dated after `date` (`YYYY-MM-DD`). */
export function cardBillPaymentsAfter(transactions: readonly MetricTransaction[], date: string): number {
  return sumWhere(transactions, tx => isCardBillPayment(tx) && tx.date > date);
}

/**
 * Largest bill payment that can be recorded on `date`: what was unpaid on
 * that date, but never more than is unpaid overall. The second cap stops a
 * month-end payment from repeating one already recorded on a later date.
 */
export function cardBillPaymentLimit(transactions: readonly MetricTransaction[], date: string): number {
  return Math.min(outstandingCardAmountThrough(transactions, date), outstandingCardAmount(transactions));
}

/** Card purchases and bill payments, newest first. */
export function cardActivity<T extends MetricTransaction>(transactions: readonly T[]): T[] {
  return transactions
    .filter(tx => isCardPurchase(tx) || isCardBillPayment(tx))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** How far back the card bill match looks for entries that may have been paid by card. */
export const CARD_MATCH_LOOKBACK_DAYS = 60;

/**
 * Entries a card bill may have paid for: expenses not yet marked as card
 * purchases, dated on or before `date` and within the lookback window,
 * newest first. Savings, bill payments, corrections, and reconciliation
 * adjustments are never offered.
 */
export function cardMatchCandidates<T extends MetricTransaction & { id: string }>(
  transactions: readonly T[],
  date: string,
  kinds: CategoryKinds = RESERVED_KINDS,
  lookbackDays: number = CARD_MATCH_LOOKBACK_DAYS,
): T[] {
  const [y, m, d] = date.split('-').map(Number);
  const start = new Date(y, m - 1, d - lookbackDays);
  const startStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
  return transactions
    .filter(tx =>
      isConsumptionExpense(tx, kinds) &&
      tx.paymentMethod !== 'credit-card' &&
      !SYSTEM_ADJUSTMENT_ID_SET.has(tx.categoryId) &&
      tx.date <= date && tx.date >= startStr)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Bank balance the app expects at the end of `month` (month-end reconcile).
 * Savings are held separately. Card purchases reduce lifetime balance when
 * made, but the bank pays only when the bill is paid.
 */
export function expectedBankBalanceAtEndOf(
  transactions: readonly MetricTransaction[],
  month: string,
  opts?: MetricOptions,
): number {
  return balanceThroughEndOf(transactions, month, opts) - savingsBalanceThroughEndOf(transactions, month, opts) +
    outstandingCardAmountThroughEndOf(transactions, month);
}

/**
 * Amount counted against a category's budget in `month`: net savings for a
 * savings category, consumption net of refunds for any other.
 */
export function categorySpent(
  transactions: readonly MetricTransaction[],
  categoryId: string,
  month: string,
  opts?: MetricOptions,
): number {
  const kinds = kindsOf(opts);
  const amount = kinds.savings.has(categoryId) ? savingsAmount : consumptionAmount;
  return sumBy(transactions, tx =>
    (tx.categoryId === categoryId && inMonthScope(tx, month, opts) ? amount(tx, kinds) : 0));
}

/** Consumption per category in `month`, net of refunds. */
export function consumptionByCategory(
  transactions: readonly MetricTransaction[],
  month: string,
  opts?: MetricOptions,
): Record<string, number> {
  return groupConsumption(transactions, tx => isInMonth(tx.date, month), kindsOf(opts));
}

/** Consumption per category dated from `startDate` to `endDate` inclusive (`YYYY-MM-DD`). */
export function consumptionByCategoryBetween(
  transactions: readonly MetricTransaction[],
  startDate: string,
  endDate: string,
  opts?: MetricOptions,
): Record<string, number> {
  return groupConsumption(transactions, tx => tx.date >= startDate && tx.date <= endDate, kindsOf(opts));
}

function groupConsumption(
  transactions: readonly MetricTransaction[],
  include: (tx: MetricTransaction) => boolean,
  kinds: CategoryKinds,
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const tx of transactions) {
    if (!include(tx)) continue;
    const amount = consumptionAmount(tx, kinds);
    if (amount === 0) continue;
    totals[tx.categoryId] = (totals[tx.categoryId] ?? 0) + amount;
  }
  return totals;
}

/** Consumption dated from `startDate` to `endDate` inclusive (`YYYY-MM-DD`), net of refunds. */
export function consumptionBetween(
  transactions: readonly MetricTransaction[],
  startDate: string,
  endDate: string,
  opts?: MetricOptions,
): number {
  const kinds = kindsOf(opts);
  return sumBy(transactions, tx => (tx.date >= startDate && tx.date <= endDate ? consumptionAmount(tx, kinds) : 0));
}

/** A savings target as a yearly amount: the annual target, else 12 × the monthly one. */
export function annualSavingsTarget(target: { monthly: number; annual: number }): number {
  return target.annual > 0 ? target.annual : target.monthly * 12;
}

/**
 * Savings contributions to one savings category dated from `startDate` to
 * `endDate` inclusive, net of money moved back from it. Corrections are not
 * contributions.
 */
export function savingsContributionsBetween(
  transactions: readonly MetricTransaction[],
  categoryId: string,
  startDate: string,
  endDate: string,
  opts?: MetricOptions,
): number {
  const kinds = kindsOf(opts);
  return sumBy(transactions, tx =>
    (tx.categoryId === categoryId && tx.date >= startDate && tx.date <= endDate ? savingsAmount(tx, kinds) : 0));
}

/**
 * Per-month summary for screen-level totals.
 * - totalExpenses is spending: consumption outside commitment categories.
 * - totalCommitments is consumption in commitment categories.
 * - totalSavings is savings contributions net of withdrawals.
 * - netFlow is the monthly net (income − spending − commitments − savings).
 * - savingsRate is totalSavings / totalIncome * 100, or 0 when income is 0.
 */
export interface MonthSummary {
  totalIncome: number;
  totalExpenses: number;
  totalCommitments: number;
  totalSavings: number;
  netFlow: number;
  savingsRate: number;
  transactionCount: number;
  hasData: boolean;
}

export function monthSummary(transactions: readonly MetricTransaction[], month: string, opts?: MetricOptions): MonthSummary {
  const kinds = kindsOf(opts);
  const income = totalIncome(transactions, month, opts);
  const consumption = totalConsumption(transactions, month, opts);
  const commitments = sumBy(transactions, tx =>
    (kinds.commitments.has(tx.categoryId) && isInMonth(tx.date, month) ? consumptionAmount(tx, kinds) : 0));
  const savings = totalSavingsContributions(transactions, month, opts);
  const transactionCount = transactions.filter(tx => isInMonth(tx.date, month)).length;
  return {
    totalIncome: income,
    totalExpenses: consumption - commitments,
    totalCommitments: commitments,
    totalSavings: savings,
    netFlow: income - consumption - savings,
    savingsRate: income > 0 ? (savings / income) * 100 : 0,
    transactionCount,
    hasData: transactionCount > 0,
  };
}
