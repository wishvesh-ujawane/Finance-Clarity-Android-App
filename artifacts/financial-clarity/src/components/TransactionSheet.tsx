import { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Check, ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useFinance } from '@/context/FinanceContext';
import { CategoryIcon, ICON_OPTIONS } from '@/components/CategoryIcon';
import { cn } from '@/lib/utils';
import { localDateStr, formatAmountExpression } from '@/lib/finance-utils';
import { formatAmountFull, formatDateLabel } from '@/lib/format';
import { SYSTEM_ADJUSTMENT_CATEGORY_IDS, type Category, type PaymentMethod } from '@/lib/types';
import { isCategoryActive, selectableCategories } from '@/lib/category-rules';
import { bankNameForSender } from '@/lib/domain/sms/banks';
import { smsToTransaction } from '@/lib/domain/sms/reconcile';

const SYSTEM_ADJUSTMENT_ID_SET: ReadonlySet<string> = new Set(SYSTEM_ADJUSTMENT_CATEGORY_IDS);

/** What an income-mode entry is (PRD §6, D12): income, a refund, or money moved back from savings. */
type IncomeKind = 'income' | 'refund' | 'withdrawal';

const INCOME_KINDS: Array<{ key: IncomeKind; label: string; hint: string }> = [
  { key: 'income', label: 'Income', hint: 'Salary, interest, or other money you earned.' },
  { key: 'refund', label: 'Refund / payback', hint: 'Lowers spending in the category you pick. Not counted as income.' },
  { key: 'withdrawal', label: 'From savings', hint: 'Money moved back from savings to your bank. Not counted as income.' },
];

function incomeKindOf(category: Pick<Category, 'type'> | undefined): IncomeKind {
  if (category?.type === 'savings') return 'withdrawal';
  if (category?.type === 'expense' || category?.type === 'commitment') return 'refund';
  return 'income';
}

const COLOR_SWATCHES = [
  '#10B981', '#6366F1', '#F59E0B', '#3B82F6', '#EF4444',
  '#F97316', '#8B5CF6', '#EC4899', '#14B8A6', '#06B6D4',
  '#84CC16', '#D946EF', '#0EA5E9', '#F43F5E', '#A3E635',
];

const CALCULATOR_KEYS = ['+', '-', 'x', '/', '='] as const;
const OPERATORS = ['+', '-', 'x', '/'];

function isOperator(value: string) {
  return OPERATORS.includes(value);
}

function formatAmountResult(value: number) {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function evaluateAmountExpression(expression: string): number | null {
  const source = expression.replace(/\s/g, '').replace(/×/g, 'x').replace(/\*/g, 'x');
  if (!source) return null;

  const tokens: Array<number | string> = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    const prev = tokens[tokens.length - 1];
    const isSignedNumber = (char === '+' || char === '-') && (tokens.length === 0 || typeof prev === 'string');

    if (/\d|\./.test(char) || isSignedNumber) {
      let numberText = char;
      index += 1;
      while (index < source.length && /[\d.]/.test(source[index])) {
        numberText += source[index];
        index += 1;
      }
      // Expression evaluator context: parseFloat is safe here as we validate isFinite
      const value = Number.parseFloat(numberText);
      if (!Number.isFinite(value)) return null;
      tokens.push(value);
      continue;
    }

    if (isOperator(char)) {
      if (tokens.length === 0 || typeof prev === 'string') return null;
      tokens.push(char);
      index += 1;
      continue;
    }

    return null;
  }

  if (tokens.length === 0 || typeof tokens[tokens.length - 1] === 'string') return null;

  const collapsed: Array<number | string> = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token !== 'x' && token !== '/') {
      collapsed.push(token);
      continue;
    }

    const left = collapsed.pop();
    const right = tokens[i + 1];
    if (typeof left !== 'number' || typeof right !== 'number') return null;
    if (token === '/' && right === 0) return null;
    collapsed.push(token === 'x' ? left * right : left / right);
    i += 1;
  }

  let total = collapsed[0];
  if (typeof total !== 'number') return null;
  for (let i = 1; i < collapsed.length; i += 2) {
    const operator = collapsed[i];
    const right = collapsed[i + 1];
    if (typeof operator !== 'string' || typeof right !== 'number') return null;
    total = operator === '+' ? total + right : total - right;
  }

  return Number.isFinite(total) ? total : null;
}

export function TransactionSheet() {
  const {
    isSheetOpen, closeSheet, categories,
    addTransaction, updateTransaction, deleteTransaction, addCategory,
    editingTransaction, sheetInitialMode, sheetInitialDate, openCardSheet,
    smsDraft, approveSmsWithEdits,
  } = useFinance();

  const isEditing = !!editingTransaction;
  // An SMS being reviewed opens as a prefilled new entry; saving approves it.
  const smsEntry = smsDraft ? smsToTransaction(smsDraft, categories) : null;
  const baseEntry = editingTransaction ?? smsEntry;

  const [mode, setMode] = useState<'expense' | 'income' | 'save'>('expense');
  const [incomeKind, setIncomeKind] = useState<IncomeKind>('income');
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(localDateStr(new Date()));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | undefined>(undefined);
  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatIcon, setNewCatIcon] = useState('DollarSign');
  const [newCatColor, setNewCatColor] = useState('#10B981');
  const [newCatType, setNewCatType] = useState<'income' | 'expense'>('expense');
  const [saveError, setSaveError] = useState('');

  // Amount input: `amount` state stays raw (no commas); the input shows a
  // formatted display with Indian-style grouping. Cursor position must be
  // restored after re-render so commas don't cause it to jump.
  const amountInputRef = useRef<HTMLInputElement>(null);
  const pendingCursorRef = useRef<number | null>(null);
  // Ignores repeated taps while a save is in progress (DESIGN §7.3).
  const submittingRef = useRef(false);
  const displayAmount = formatAmountExpression(amount);

  const handleAmountChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value;
    const selectionStart = e.target.selectionStart ?? rawValue.length;
    // Count non-comma chars before cursor to preserve caret position across
    // reformat.
    const digitsBefore = rawValue.slice(0, selectionStart).replace(/,/g, '').length;
    const stripped = rawValue.replace(/,/g, '');
    setAmount(stripped);
    // Walk the formatted display, counting non-comma chars until we reach the
    // same digit count — that's where the cursor should land.
    const formatted = formatAmountExpression(stripped);
    if (digitsBefore === 0) {
      pendingCursorRef.current = 0;
      return;
    }
    let count = 0;
    let newCursor = formatted.length;
    for (let i = 0; i < formatted.length; i += 1) {
      if (formatted[i] !== ',') count += 1;
      if (count === digitsBefore) {
        newCursor = i + 1;
        break;
      }
    }
    pendingCursorRef.current = newCursor;
  }, []);

  useLayoutEffect(() => {
    if (pendingCursorRef.current !== null && amountInputRef.current) {
      const pos = pendingCursorRef.current;
      amountInputRef.current.setSelectionRange(pos, pos);
      pendingCursorRef.current = null;
    }
  });

  // Pre-fill form when editing
  useEffect(() => {
    if (isSheetOpen) {
      submittingRef.current = false;
      const prefill = editingTransaction ?? (smsDraft ? smsToTransaction(smsDraft, categories) : null);
      if (prefill) {
        const category = categories.find(c => c.id === prefill.categoryId);
        const isSavingsTx = prefill.type === 'expense' && category?.type === 'savings';
        setMode(isSavingsTx ? 'save' : prefill.type);
        setIncomeKind(prefill.type === 'income' ? incomeKindOf(category) : 'income');
        setAmount(String(prefill.amount));
        setCategoryId(prefill.categoryId);
        setNote(prefill.note);
        setDate(prefill.date);
        setPaymentMethod(prefill.paymentMethod);
      } else {
        const initial = sheetInitialMode ?? 'expense';
        setMode(initial === 'refund' || initial === 'withdrawal' ? 'income' : initial);
        setIncomeKind(initial === 'refund' ? 'refund' : initial === 'withdrawal' ? 'withdrawal' : 'income');
        setAmount('');
        setCategoryId('');
        setNote('');
        setDate(sheetInitialDate ?? localDateStr(new Date()));
        setPaymentMethod(undefined);
      }
      setShowNewCat(false);
      setSaveError('');
    }
    // Categories are read when the sheet opens; later edits don't reset the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSheetOpen, editingTransaction, smsDraft, sheetInitialMode, sheetInitialDate]);

  // New entries only offer active categories; an edited entry keeps its own.
  const pickableCategories = selectableCategories(categories, editingTransaction?.categoryId)
    .filter(c => !SYSTEM_ADJUSTMENT_ID_SET.has(c.id));
  const filteredCategories = (mode === 'save'
    ? pickableCategories.filter(c => c.type === 'savings')
    : mode === 'expense'
      ? pickableCategories.filter(c => c.type === 'expense' || c.type === 'commitment' || c.type === 'both')
      : incomeKind === 'refund'
        ? pickableCategories.filter(c => c.type === 'expense' || c.type === 'commitment')
        : incomeKind === 'withdrawal'
          ? pickableCategories.filter(c => c.type === 'savings')
          : pickableCategories.filter(c => c.type === 'income' || c.type === 'both')
  ).slice().sort((a, b) => a.name.localeCompare(b.name));
  const canCreateCategory = mode === 'expense' || (mode === 'income' && incomeKind === 'income');

  const calculatedAmount = evaluateAmountExpression(amount);

  const isBillPayment = baseEntry?.paymentMethod === 'credit-card-payment';
  const paidWithCard = paymentMethod === 'credit-card';
  const nonCardPaymentMethod = baseEntry?.paymentMethod === 'credit-card' ? undefined : baseEntry?.paymentMethod;

  const handleSubmit = useCallback(() => {
    const parsed = evaluateAmountExpression(amount);
    if (!parsed || parsed <= 0 || !categoryId || submittingRef.current) return;
    submittingRef.current = true;

    // 'save' is a UI mode; underlying transaction is an expense whose category is a savings one.
    const storedType: 'expense' | 'income' = mode === 'income' ? 'income' : 'expense';
    // Only ordinary expenses can be card purchases.
    const storedPaymentMethod = paymentMethod === 'credit-card' && mode !== 'expense' ? nonCardPaymentMethod : paymentMethod;
    const payload = {
      type: storedType, 
      amount: parsed, 
      categoryId, 
      note, 
      date,
      paymentMethod: storedPaymentMethod || undefined,
      merchant: isEditing ? editingTransaction?.merchant : smsDraft?.merchant ?? undefined,
      sourceSmsFingerprint: isEditing ? editingTransaction?.sourceSmsFingerprint : smsDraft?.fingerprint,
    };

    const result = smsDraft
      ? approveSmsWithEdits(smsDraft.fingerprint, payload)
      : isEditing && editingTransaction
        ? updateTransaction(editingTransaction.id, payload)
        : addTransaction(payload);

    // Keep the sheet open with the entered values when the save fails.
    if (!result.ok) {
      submittingRef.current = false;
      setSaveError(result.message);
      return;
    }
    closeSheet();
  }, [amount, categoryId, mode, note, date, paymentMethod, nonCardPaymentMethod, isEditing, editingTransaction, smsDraft, addTransaction, updateTransaction, approveSmsWithEdits, closeSheet]);

  const handleCalculatorKey = useCallback((key: typeof CALCULATOR_KEYS[number]) => {
    if (key === '=') {
      const result = evaluateAmountExpression(amount);
      if (result !== null && result > 0) {
        const next = formatAmountResult(result);
        setAmount(next);
        pendingCursorRef.current = formatAmountExpression(next).length;
      }
      return;
    }

    setAmount(prev => {
      const trimmed = prev.trim();
      if (!trimmed && key !== '-') return prev;
      const next = trimmed && isOperator(trimmed.slice(-1))
        ? `${trimmed.slice(0, -1)}${key}`
        : `${trimmed}${key}`;
      pendingCursorRef.current = formatAmountExpression(next).length;
      return next;
    });
  }, [amount]);

  const handleCreateCategory = useCallback(() => {
    if (!newCatName.trim()) return;
    const result = addCategory({
      name: newCatName.trim(),
      icon: newCatIcon,
      color: newCatColor,
      type: newCatType,
    });
    if (!result.ok) {
      setSaveError(result.message);
      return;
    }
    setSaveError('');
    setCategoryId(result.category.id);
    setShowNewCat(false);
    setNewCatName('');
    setNewCatIcon('DollarSign');
    setNewCatColor('#10B981');
    setNewCatType('expense');
  }, [newCatName, newCatIcon, newCatColor, newCatType, addCategory]);

  const handleClose = () => {
    closeSheet();
    setShowNewCat(false);
  };

  // DESIGN §5.14 / §12.4: the sheet is a modal dialog. Focus moves in on
  // open, Tab stays inside, Escape closes it (unless a confirmation dialog is
  // open above it), and focus returns to the trigger on close.
  const sheetRef = useRef<HTMLDivElement>(null);
  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;
  useEffect(() => {
    if (!isSheetOpen) return;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => sheetRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent) => {
      const sheet = sheetRef.current;
      if (!sheet || document.querySelector('[role="alertdialog"]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = Array.from(sheet.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      )).filter(el => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === sheet)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !sheet.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      if (returnTo && document.contains(returnTo)) returnTo.focus();
    };
  }, [isSheetOpen]);

  const handleDelete = () => {
    if (!editingTransaction) return;
    const result = deleteTransaction(editingTransaction.id);
    if (!result.ok) {
      setSaveError(result.message);
      return;
    }
    handleClose();
  };

  return (
    <AnimatePresence>
      {isSheetOpen && (
        <>
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className="fixed inset-0 bg-scrim/50 backdrop-blur-sm z-50"
            data-testid="sheet-backdrop"
          />
          <motion.div
            key="sheet"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="fixed bottom-0 left-0 right-0 z-50 mx-auto w-full max-w-[560px] bg-card rounded-t-3xl shadow-2xl max-h-[92vh] overflow-y-auto focus:outline-none"
            data-testid="transaction-sheet"
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="transaction-sheet-title"
            tabIndex={-1}
          >
            <div className="sticky top-0 bg-card z-10 px-6 pt-4 pb-2">
              <div className="flex items-center justify-between mb-4">
                <h2 id="transaction-sheet-title" className="text-lg font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
                  {isEditing ? 'Edit Transaction' : smsDraft ? 'Review bank SMS' : 'Add Transaction'}
                </h2>
                <div className="flex items-center gap-2">
                  {isEditing && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button
                          data-testid="delete-transaction-in-sheet"
                          aria-label="Delete transaction"
                          className="w-8 h-8 rounded-full bg-destructive/10 text-destructive flex items-center justify-center hover:bg-destructive/15 transition-colors tap-target"
                        >
                          <Trash2 size={15} />
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete Transaction?</AlertDialogTitle>
                          <AlertDialogDescription data-testid="delete-transaction-details">
                            {editingTransaction && (
                              <>
                                Delete {formatAmountFull(editingTransaction.amount)}{' '}
                                {categories.find(c => c.id === editingTransaction.categoryId)?.name ?? 'Unknown category'} on{' '}
                                {formatDateLabel(editingTransaction.date, { day: 'numeric', month: 'short', year: 'numeric' })}?
                                Balances, budgets, and totals will update. This can&rsquo;t be undone.
                                {editingTransaction.recurringRuleId && ' It was added by a recurring expense and will not be added again.'}
                              </>
                            )}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={handleDelete}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          >
                            Delete
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                  <button
                    data-testid="sheet-close"
                    aria-label="Close transaction sheet"
                    onClick={handleClose}
                    className="w-8 h-8 rounded-full bg-muted flex items-center justify-center hover:bg-muted/80 transition-colors tap-target"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Type Toggle — one entry point for every money movement (PRD D12). */}
              <div className="flex rounded-xl bg-muted p-1 mb-2" data-testid="type-toggle">
                {(['expense', 'income', 'save'] as const).map(t => {
                  const label = t === 'save' ? 'Save' : t;
                  const activeBg = t === 'expense'
                    ? 'bg-spending text-hero-foreground shadow'
                    : t === 'income'
                      ? 'bg-income text-hero-foreground shadow'
                      : 'bg-savings text-hero-foreground shadow';
                  return (
                    <button
                      key={t}
                      data-testid={`type-${t}`}
                      onClick={() => { setMode(t); setCategoryId(''); }}
                      className={cn(
                        'tap-target flex-1 min-h-10 rounded-lg text-sm font-semibold capitalize',
                        mode === t ? activeBg : 'text-muted-foreground'
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
                {!isEditing && !smsDraft && (
                  <button
                    type="button"
                    data-testid="type-card-bill"
                    onClick={() => { closeSheet(); openCardSheet(); }}
                    className="tap-target flex-1 min-h-10 rounded-lg text-sm font-semibold text-muted-foreground"
                  >
                    Card bill
                  </button>
                )}
              </div>
              {mode === 'income' && (
                <div className="flex flex-wrap gap-1.5 mb-2" role="radiogroup" aria-label="Kind of money in" data-testid="income-kind">
                  {INCOME_KINDS.map(k => (
                    <button
                      key={k.key}
                      type="button"
                      role="radio"
                      aria-checked={incomeKind === k.key}
                      data-testid={`income-kind-${k.key}`}
                      onClick={() => { setIncomeKind(k.key); setCategoryId(''); }}
                      className={cn(
                        'tap-target min-h-9 rounded-full px-3 text-xs font-semibold border transition-colors',
                        incomeKind === k.key ? 'border-income bg-income/10 text-foreground' : 'border-border text-muted-foreground',
                      )}
                    >
                      {k.label}
                    </button>
                  ))}
                  <p className="w-full text-xs text-muted-foreground" data-testid="income-kind-hint">
                    {INCOME_KINDS.find(k => k.key === incomeKind)?.hint}
                  </p>
                </div>
              )}
            </div>

            <div className="px-6 pb-8 space-y-6">
              {smsDraft && (
                <div className="rounded-xl bg-muted px-4 py-3" data-testid="sms-draft-source">
                  <p className="text-xs font-semibold text-muted-foreground">
                    From {bankNameForSender(smsDraft.senderId)} SMS &middot; {formatDateLabel(smsDraft.dateISO, { day: 'numeric', month: 'short', year: 'numeric' })}
                  </p>
                  <p className="mt-1 text-xs text-foreground whitespace-pre-wrap break-words">{smsDraft.rawBody}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Check the details below. Nothing is added until you approve.</p>
                </div>
              )}
              {/* Amount */}
              <div>
                <label htmlFor="amount-input" className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">
                  Amount
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-muted-foreground">₹</span>
                  <input id="amount-input"
                    ref={amountInputRef}
                    data-testid="amount-input"
                    type="text"
                    inputMode="decimal"
                    placeholder="0 or 250+75"
                    value={displayAmount}
                    onChange={handleAmountChange}
                    className="w-full pl-10 pr-4 py-4 text-3xl font-bold bg-muted rounded-2xl border-0 outline-none focus:ring-2 focus:ring-accent text-foreground placeholder:text-muted-foreground/40"
                  />
                </div>
                <div className="grid grid-cols-5 gap-2 mt-2" data-testid="amount-calculator">
                  {CALCULATOR_KEYS.map(key => (
                    <button
                      key={key}
                      type="button"
                      data-testid={`calculator-${key === '=' ? 'equals' : key}`}
                      // Prevent the button from stealing focus from the amount input on
                      // pointer/mouse/touch down. This keeps the on-screen keypad open
                      // on Android WebView / mobile browsers while the user chains
                      // operators like 250+75.
                      onPointerDown={e => e.preventDefault()}
                      onMouseDown={e => e.preventDefault()}
                      onTouchStart={e => e.preventDefault()}
                      onClick={() => handleCalculatorKey(key)}
                      className={cn(
                        'min-h-12 rounded-xl text-sm font-bold transition-colors',
                        key === '='
                          ? 'bg-accent text-accent-foreground hover:bg-accent/90'
                          : 'bg-muted text-foreground hover:bg-muted/80'
                      )}
                    >
                      {key}
                    </button>
                  ))}
                </div>
              </div>

              {/* Category */}
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">
                  Category
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {filteredCategories.map(cat => (
                    <button
                      key={cat.id}
                      data-testid={`category-${cat.id}`}
                      onClick={() => setCategoryId(cat.id)}
                      className={cn(
                        'flex flex-col items-center gap-2 p-3 rounded-xl border transition-all text-xs font-medium',
                        categoryId === cat.id
                          ? 'border-accent bg-accent/10 text-foreground'
                          : 'border-border bg-muted/30 text-muted-foreground hover:border-accent/50'
                      )}
                    >
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center"
                        style={{ backgroundColor: cat.color + '22' }}
                      >
                        <CategoryIcon icon={cat.icon} color={cat.color} size={16} />
                      </div>
                      <span className="text-center leading-tight">{cat.name}</span>
                      {!isCategoryActive(cat) && (
                        <span className="rounded-lg bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">Inactive</span>
                      )}
                    </button>
                  ))}

                  {/* Add new category — not offered for savings, refunds, or money from savings */}
                  {canCreateCategory && (
                    <button
                      data-testid="add-new-category"
                      onClick={() => setShowNewCat(v => !v)}
                      className={cn(
                        'flex flex-col items-center gap-2 p-3 rounded-xl border-2 border-dashed transition-all text-xs font-medium',
                        showNewCat
                          ? 'border-accent text-accent'
                          : 'border-border text-muted-foreground hover:border-accent/50'
                      )}
                    >
                      <div className="w-9 h-9 rounded-full flex items-center justify-center bg-muted">
                        {showNewCat ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </div>
                      <span>New</span>
                    </button>
                  )}
                </div>

                {/* New Category Form */}
                <AnimatePresence>
                  {showNewCat && canCreateCategory && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden"
                    >
                      <div className="mt-3 p-4 bg-muted/50 rounded-xl space-y-3 border border-border">
                        <p className="text-xs font-bold text-foreground">New Category</p>
                        <input
                          data-testid="new-cat-name"
                          type="text"
                          placeholder="Category name"
                          value={newCatName}
                          onChange={e => setNewCatName(e.target.value)}
                          className="w-full px-3 py-2 text-sm bg-card rounded-xl border border-border outline-none focus:ring-2 focus:ring-accent"
                        />

                        <div>
                          <p className="text-[11px] text-muted-foreground mb-2 font-medium">Type</p>
                          <div className="flex gap-2">
                            {(['expense', 'income'] as const).map(t => (
                              <button
                                key={t}
                                onClick={() => setNewCatType(t)}
                                className={cn(
                                  'flex-1 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors',
                                  newCatType === t ? 'bg-accent text-accent-foreground' : 'bg-card text-muted-foreground border border-border'
                                )}
                              >
                                {t}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <p className="text-[11px] text-muted-foreground mb-2 font-medium">Color</p>
                          <div className="flex flex-wrap gap-2">
                            {COLOR_SWATCHES.map(c => (
                              <button
                                key={c}
                                aria-label={`Choose colour ${c}`}
                                onClick={() => setNewCatColor(c)}
                                className="w-7 h-7 rounded-full relative transition-transform hover:scale-110"
                                style={{ backgroundColor: c }}
                              >
                                {newCatColor === c && (
                                  <Check size={12} className="absolute inset-0 m-auto text-hero-foreground" strokeWidth={3} />
                                )}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <p className="text-[11px] text-muted-foreground mb-2 font-medium">Icon</p>
                          <div className="grid grid-cols-6 gap-2">
                            {ICON_OPTIONS.slice(0, 18).map(ico => (
                              <button
                                key={ico}
                                aria-label={`Choose icon ${ico}`}
                                onClick={() => setNewCatIcon(ico)}
                                className={cn(
                                  'w-9 h-9 rounded-lg flex items-center justify-center transition-colors',
                                  newCatIcon === ico
                                    ? 'bg-accent text-accent-foreground'
                                    : 'bg-card text-muted-foreground border border-border hover:border-accent/50'
                                )}
                              >
                                <CategoryIcon icon={ico} size={14} />
                              </button>
                            ))}
                          </div>
                        </div>

                        <button
                          data-testid="create-category-submit"
                          onClick={handleCreateCategory}
                          className="w-full py-2 rounded-xl bg-accent text-accent-foreground text-sm font-semibold hover:bg-accent/90 transition-colors"
                        >
                          Create Category
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Date */}
              <div>
                <label htmlFor="date-input" className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">
                  Date
                </label>
                <input id="date-input"
                  data-testid="date-input"
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  className="w-full px-4 py-3 text-sm bg-muted rounded-xl border-0 outline-none focus:ring-2 focus:ring-accent text-foreground"
                />
              </div>

              {/* Note */}
              <div>
                <label htmlFor="note-input" className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">
                  Note (optional)
                </label>
                <input id="note-input"
                  data-testid="note-input"
                  type="text"
                  placeholder="Add a note..."
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  className="w-full px-4 py-3 text-sm bg-muted rounded-xl border-0 outline-none focus:ring-2 focus:ring-accent text-foreground placeholder:text-muted-foreground/50"
                />
              </div>

              {/* Paid with credit card: expense entries only. Unticking restores
                  any earlier cash/bank value so edits never lose it. */}
              {mode === 'expense' && !isBillPayment && (
                <label
                  className="flex items-start gap-3 rounded-xl bg-muted px-4 py-3 cursor-pointer min-h-12"
                  data-testid="paid-with-card"
                >
                  <input
                    type="checkbox"
                    data-testid="paid-with-card-checkbox"
                    checked={paidWithCard}
                    onChange={e => setPaymentMethod(e.target.checked ? 'credit-card' : nonCardPaymentMethod)}
                    className="mt-0.5 h-5 w-5 accent-accent flex-shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-foreground">Paid with credit card</span>
                    <span className="block text-xs text-muted-foreground">
                      Counts as spending now and adds to &ldquo;On your card&rdquo; until you record the bill payment.
                    </span>
                  </span>
                </label>
              )}
              {isBillPayment && (
                <p className="rounded-xl bg-muted px-4 py-3 text-xs text-muted-foreground" data-testid="bill-payment-note">
                  This is a card bill payment. It lowers what is on your card and is not counted as spending.
                </p>
              )}

              {/* Submit */}
              {saveError && (
                <p className="text-xs font-medium text-destructive" role="alert" data-testid="transaction-save-error">
                  {saveError}
                </p>
              )}
              <motion.button
                data-testid="submit-transaction"
                onClick={handleSubmit}
                disabled={!calculatedAmount || calculatedAmount <= 0 || !categoryId}
                className={cn(
                  'w-full py-4 rounded-2xl text-base font-bold transition-all',
                  !calculatedAmount || calculatedAmount <= 0 || !categoryId
                    ? 'bg-muted text-muted-foreground cursor-not-allowed'
                    : mode === 'income'
                      ? 'bg-income text-hero-foreground shadow-lg hover:bg-income/90'
                      : mode === 'save'
                        ? 'bg-savings text-hero-foreground shadow-lg hover:bg-savings/90'
                        : 'bg-spending text-hero-foreground shadow-lg hover:bg-spending/90'
                )}
                whileTap={{ scale: 0.97 }}
              >
                {isEditing
                  ? 'Save Changes'
                  : smsDraft
                    ? 'Approve and add'
                    : mode === 'income'
                      ? incomeKind === 'refund' ? 'Add Refund' : incomeKind === 'withdrawal' ? 'Move from Savings' : 'Add Income'
                      : mode === 'save' ? 'Add Savings' : 'Add Expense'}
              </motion.button>
              {(!calculatedAmount || calculatedAmount <= 0 || !categoryId) && (
                <p className="text-xs text-muted-foreground text-center" data-testid="submit-hint">
                  {!calculatedAmount || calculatedAmount <= 0
                    ? (categoryId ? 'Enter an amount above \u20b90 to save.' : 'Enter an amount above \u20b90 and choose a category to save.')
                    : 'Choose a category to save.'}
                </p>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
