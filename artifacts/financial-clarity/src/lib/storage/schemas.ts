/**
 * Entity validators (DATABASE §6.1): one type guard per entity, shared by
 * storage reads, backup restore, and platform results.
 */
import type {
  Budget,
  BudgetPlan,
  Category,
  MonthReconciliation,
  ParsedSms,
  RecurringExpense,
  SavingsGoal,
  SmsMessage,
  Transaction,
} from '@/lib/types';

type SavingsGoalEntry = SavingsGoal['goal'];

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const VALID_PAYMENT_METHODS = new Set(['cash', 'bank', 'credit-card', 'credit-card-payment']);
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidTransaction(value: unknown): value is Transaction {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    (value.type === 'income' || value.type === 'expense') &&
    typeof value.amount === 'number' &&
    Number.isFinite(value.amount) &&
    typeof value.categoryId === 'string' &&
    value.categoryId.length > 0 &&
    (value.note === undefined || typeof value.note === 'string') &&
    typeof value.date === 'string' &&
    value.date.length > 0 &&
    (value.paymentMethod === undefined ||
      (typeof value.paymentMethod === 'string' && VALID_PAYMENT_METHODS.has(value.paymentMethod))) &&
    ((value.recurringRuleId === undefined && value.recurringMonth === undefined) ||
      (value.type === 'expense' && typeof value.recurringRuleId === 'string' && value.recurringRuleId.length > 0 &&
        typeof value.recurringMonth === 'string' && MONTH_PATTERN.test(value.recurringMonth))) &&
    (value.sourceSmsFingerprint === undefined || typeof value.sourceSmsFingerprint === 'string') &&
    (value.merchant === undefined || typeof value.merchant === 'string') &&
    (value.savingsCorrection === undefined ||
      (value.categoryId === '_adjustment-savings' && value.amount > 0 &&
        value.paymentMethod === undefined && value.recurringRuleId === undefined &&
        ((value.savingsCorrection === 'increase' && value.type === 'income') ||
          ((value.savingsCorrection === 'spent' || value.savingsCorrection === 'transfer') && value.type === 'expense')))) &&
    (value.categoryId !== '_adjustment-savings' || value.savingsCorrection !== undefined)
  );
}

export function isValidCategory(value: unknown): value is Category {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    typeof value.icon === 'string' &&
    typeof value.color === 'string' &&
    (value.type === 'income' || value.type === 'expense' || value.type === 'commitment' || value.type === 'savings' || value.type === 'both') &&
    (value.active === undefined || typeof value.active === 'boolean') &&
    (value.group === undefined || value.group === 'needs' || value.group === 'wants')
  );
}

export function isValidBudgetPlan(value: unknown): value is BudgetPlan {
  return (
    isObject(value) &&
    typeof value.month === 'string' &&
    MONTH_PATTERN.test(value.month) &&
    typeof value.takeHome === 'number' &&
    Number.isFinite(value.takeHome) &&
    value.takeHome > 0 &&
    (value.presetId === undefined || typeof value.presetId === 'string')
  );
}

export function isValidBudget(value: unknown): value is Budget {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.categoryId === 'string' &&
    value.categoryId.length > 0 &&
    typeof value.limit === 'number' &&
    Number.isFinite(value.limit) &&
    (value.month === undefined || typeof value.month === 'string')
  );
}

export function isValidRecurring(value: unknown): value is RecurringExpense {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.description === 'string' &&
    typeof value.amount === 'number' &&
    Number.isFinite(value.amount) &&
    typeof value.categoryId === 'string' &&
    value.categoryId.length > 0 &&
    typeof value.dayOfMonth === 'number' &&
    value.dayOfMonth >= 1 &&
    value.dayOfMonth <= 31 &&
    typeof value.active === 'boolean' &&
    typeof value.startMonth === 'string' &&
    (value.lastGeneratedMonth === undefined || typeof value.lastGeneratedMonth === 'string')
  );
}

export function isValidReconciliation(value: unknown): value is MonthReconciliation {
  return (
    isObject(value) &&
    typeof value.month === 'string' &&
    /^\d{4}-\d{2}$/.test(value.month) &&
    typeof value.actualBalance === 'number' &&
    Number.isFinite(value.actualBalance) &&
    typeof value.expectedBalance === 'number' &&
    Number.isFinite(value.expectedBalance) &&
    (value.adjustmentTxnId === undefined || typeof value.adjustmentTxnId === 'string') &&
    typeof value.reconciledAt === 'number' &&
    Number.isFinite(value.reconciledAt)
  );
}

export function isValidSavingsGoalEntry(value: unknown): value is SavingsGoalEntry {
  return (
    isObject(value) &&
    typeof value.monthly === 'number' &&
    Number.isFinite(value.monthly) &&
    typeof value.annual === 'number' &&
    Number.isFinite(value.annual) &&
    (value.createdAt === undefined || typeof value.createdAt === 'string')
  );
}

const SMS_PAYMENT_METHODS = new Set(['bank', 'credit-card', 'credit-card-payment']);
const SMS_REASONS = new Set(['purchase', 'refund', 'salary', 'card-payment', 'transfer', 'unknown']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

/** A stored SMS item (pending or handled). Same shape as earlier releases, plus optional `linkKind`. */
export function isValidParsedSms(value: unknown): value is ParsedSms {
  return (
    isObject(value) &&
    typeof value.smsId === 'string' &&
    typeof value.fingerprint === 'string' &&
    value.fingerprint.length > 0 &&
    typeof value.senderId === 'string' &&
    typeof value.amount === 'number' &&
    Number.isFinite(value.amount) &&
    value.amount > 0 &&
    (value.direction === 'debit' || value.direction === 'credit') &&
    isNullableString(value.merchant) &&
    isNullableString(value.accountTail) &&
    typeof value.paymentMethod === 'string' &&
    SMS_PAYMENT_METHODS.has(value.paymentMethod) &&
    isNullableString(value.txnRef) &&
    typeof value.timestamp === 'number' &&
    Number.isFinite(value.timestamp) &&
    typeof value.dateISO === 'string' &&
    DATE_PATTERN.test(value.dateISO) &&
    isNullableString(value.suggestedCategoryId) &&
    typeof value.reason === 'string' &&
    SMS_REASONS.has(value.reason) &&
    typeof value.rawBody === 'string' &&
    (value.linkKind === undefined || value.linkKind === 'added' || value.linkKind === 'matched')
  );
}

/** One SMS from the native inbox reader (platform boundary). */
export function isValidSmsMessage(value: unknown): value is SmsMessage {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.sender === 'string' &&
    typeof value.body === 'string' &&
    typeof value.timestamp === 'number' &&
    Number.isFinite(value.timestamp)
  );
}

export function isValidSavingsGoal(value: unknown): value is SavingsGoal {
  return isObject(value) && isValidSavingsGoalEntry(value.goal) && isValidSavingsGoalEntry(value.emergency);
}
