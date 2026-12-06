/** Payment method metadata; legacy rows without a value are treated as consumption. */
export type PaymentMethod = 'cash' | 'bank' | 'credit-card' | 'credit-card-payment';

export interface Transaction {
  id: string;
  type: 'income' | 'expense';
  amount: number;
  categoryId: string;
  note: string;
  date: string;
  /** Optional payment method metadata retained by backup and restore. */
  paymentMethod?: PaymentMethod;
  /** Rule that generated this recurring expense, when applicable. */
  recurringRuleId?: string;
  /** Month represented by this recurring occurrence (`YYYY-MM`). */
  recurringMonth?: string;
  /** Fingerprint of the bank SMS this entry was added from or matched to (PRD FR-10). */
  sourceSmsFingerprint?: string;
  /** Optional merchant / payee retained with legacy transactions. */
  merchant?: string;
  /** Confirmed change to the combined savings balance during reconciliation. */
  savingsCorrection?: 'increase' | 'spent' | 'transfer';
}

/** Spending categories are needs (essentials) or wants (discretionary). */
export type SpendingGroup = 'needs' | 'wants';

export interface Category {
  id: string;
  name: string;
  icon: string;
  color: string;
  type: 'income' | 'expense' | 'commitment' | 'savings' | 'both';
  /**
   * Needs or wants, for `expense` and `both` categories. An absent value
   * falls back to `spendingGroupOf` defaults (lib/domain/money-groups.ts).
   */
  group?: SpendingGroup;
  /**
   * Inactive categories stay on existing records but can't be picked for new
   * entries (PRD FR-03). Stored as `true` by local migration 1 and for every
   * new category; an absent value from older data means active.
   */
  active?: boolean;
}

export const SAVINGS_CATEGORY_IDS = ['savings-goal', 'savings-emergency'] as const;

/**
 * System categories reserved for the Month-End Review reconciliation step.
 * Hidden from every user-facing category picker (budgets, transaction sheet,
 * analysis chip rows) but still participate in totals so that reconciliation
 * adjustments show up in month balances.
 *
 * - `_adjustment-missed-spend` (expense) — created when the user's actual
 *   bank balance is LOWER than the app's expected balance (they forgot to
 *   log something).
 * - `_adjustment-overlogged` (income) — created when the user's actual
 *   balance is HIGHER than the app's expected balance (an entry was
 *   logged twice or over-counted).
 */
export const SYSTEM_ADJUSTMENT_CATEGORY_IDS = [
  '_adjustment-missed-spend',
  '_adjustment-overlogged',
  '_adjustment-savings',
] as const;

export interface Budget {
  id: string;
  categoryId: string;
  limit: number;
  month?: string;
}

/**
 * Monthly take-home pay used to plan that month's budgets. Asked in the
 * month-end review for the next month; editable on Budgets.
 */
export interface BudgetPlan {
  /** 'YYYY-MM' — the month being planned. */
  month: string;
  /** Positive rupee amount. */
  takeHome: number;
  /** Budget preset last applied for the month (lib/domain/budget-plan.ts). */
  presetId?: string;
}

export interface RecurringExpense {
  id: string;
  description: string;
  amount: number;
  categoryId: string;
  dayOfMonth: number;
  active: boolean;
  startMonth: string;
  lastGeneratedMonth?: string;
}

export interface SavingsGoal {
  goal: { monthly: number; annual: number; createdAt?: string };
  emergency: { monthly: number; annual: number; createdAt?: string };
}

/** One SMS read from the phone inbox (platform boundary). Never stored as is. */
export interface SmsMessage {
  id: string;
  sender: string;
  body: string;
  /** Epoch ms when the SMS was received. */
  timestamp: number;
}

/**
 * A bank SMS read as a proposed transaction (DATABASE §4.11). Pending items wait
 * for the user's approval; nothing becomes a transaction without it.
 */
export interface ParsedSms {
  smsId: string;
  /** SHA-256 of sender, body, and minute. Identity of the SMS across syncs. */
  fingerprint: string;
  /** Normalised sender header, for example `HDFCBK`. */
  senderId: string;
  /** Positive rupees. */
  amount: number;
  direction: 'debit' | 'credit';
  merchant: string | null;
  /** Last digits of the account or card, when the SMS shows them. */
  accountTail: string | null;
  paymentMethod: 'bank' | 'credit-card' | 'credit-card-payment';
  /** UPI reference, RRN, or other bank reference. */
  txnRef: string | null;
  timestamp: number;
  /** Local `YYYY-MM-DD` date the SMS was received. */
  dateISO: string;
  suggestedCategoryId: string | null;
  reason: 'purchase' | 'refund' | 'salary' | 'card-payment' | 'transfer' | 'unknown';
  /** Full SMS text, shown while the item waits for review. Cleared once added. */
  rawBody: string;
  /** Set on handled items: `added` became a new entry, `matched` was linked to an existing one. */
  linkKind?: 'added' | 'matched';
}

/**
 * Reconciliation record created by the Month-End Review flow. Captures
 * the user's actual bank balance at the end of a month and (optionally)
 * the adjustment transaction that was logged to close the gap vs the
 * app's expected balance.
 */
export interface MonthReconciliation {
  /** 'YYYY-MM' — the month this record reconciles. */
  month: string;
  /** User-entered actual bank balance at the end of `month`. */
  actualBalance: number;
  /** App-computed expected bank balance when reconciled (`getExpectedBankBalanceAtEndOf` since 2026-11-12). */
  expectedBalance: number;
  /** If the user chose to log the gap, this is the id of the adjustment txn. */
  adjustmentTxnId?: string;
  /** Epoch ms when the user confirmed the reconciliation. */
  reconciledAt: number;
}
