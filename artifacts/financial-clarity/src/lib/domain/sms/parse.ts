/**
 * Reads a bank SMS as a proposed transaction (PRD FR-10). Pure: no storage,
 * no logging. Anything that is not clearly a completed debit or credit
 * (OTPs, offers, declines, reminders, requests) returns `null`.
 */
import type { ParsedSms, SmsMessage } from '@/lib/types';
import { localDateStr } from '@/lib/domain/periods';
import { bankForSender, normalizeSender } from './banks';
import { suggestSmsCategory } from './category-hints';

export type ParsedSmsFields = Omit<ParsedSms, 'fingerprint' | 'linkKind'>;

const NEVER_A_TRANSACTION: readonly RegExp[] = [
  /\b(otp|one[\s-]?time\s+password|verification\s+code|security\s+code)\b/i,
  /\b(declined|failed|unsuccessful|rejected|could\s+not\s+be\s+processed)\b/i,
  /\bwill\s+be\s+(debited|deducted|charged|credited)\b/i,
  /\b(has\s+requested|requested\s+(money|rs|inr)|collect\s+request|payment\s+request)\b/i,
  /\b(pre[\s-]?approved|apply\s+now|eligible\s+for|exclusive\s+offer|limited\s+period|upgrade\s+your)\b/i,
  /\bt\s*&\s*c\b|\bcashback\s+(of\s+)?up\s*to\b|\b(get|win|earn)\s+(up\s*to\s+)?(rs\.?|inr|₹|\d+\s*%)/i,
  // Bills and statements that are due, not money that moved.
  /\b(bill\s+alert|is\s+due\s+(on|by)|due\s+date|pay\s+by|minimum\s+(amount\s+)?due\s+(of|is|rs|inr)|payment\s+reminder)\b/i,
];

// `Dr.` / `Cr.` are short forms used by Bank of Baroda and others.
const DEBIT_WORDS = /\b(debited|spent|withdrawn|sent|paid|deducted|charged|purchase|used\s+(?:for|at)|transaction\s+of|txn\s+of|trf\s+to|transferred\s+to|dr(?=\.?\s))\b/i;
const CREDIT_WORDS = /\b(credited|received|deposited|refund(?:ed)?|reversed|reversal|cashback|cr(?=\.?\s))\b/i;
// Card bill payments made through these apps from a bank account.
const CARD_BILL_APPS = /^(cred|cred\s*club|cheq)$/i;
const UPI_APP_HANDLE = /^(paytm|phonepe|gpay|googlepay|bharatpe|razorpay|mobikwik|amazonpay)\b/i;
const REFUND_WORDS = /\b(refund(?:ed)?|reversed|reversal|cashback)\b/i;

const CARD_WORD = /credit\s*card|\bcc\b|\bcard\b/i;
const PAYMENT_WORD = /\b(payment|paid\s+towards|bill\s*pay|billpay|repayment)\b/i;
const SPEND_WORD = /\b(spent|used\s+(?:for|at)|purchase|transaction\s+of|txn\s+of)\b/i;
const DEBIT_CARD = /debit\s*card/i;
const CREDIT_CARD_HINT = /credit\s*card|\bcc\b|av(?:ai)?l(?:able)?\.?\s*(?:credit\s+)?(?:lim(?:it)?|lmt)|card\s+limit/i;
const ACCOUNT_HINT = /\ba\/c|\b(?:ac|acct)\b|account|av(?:ai)?l(?:able)?\.?\s*bal|balance/i;

const AMOUNT = /(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/gi;
const AMOUNT_AFTER_VERB = /\b(?:debited|credited|withdrawn|sent|paid|spent)\s+(?:by|with|for|of)?\s*(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)\b/i;
// Balances, limits, and dues are never the transaction amount.
const NOT_THE_AMOUNT = /(bal(?:ance)?|limit|lmt|avl|available|due|outstanding|o\/s)[\s.:a-z]*$/i;

const ACCOUNT_TAIL: readonly RegExp[] = [
  /(?:a\/c|\b(?:ac|acct)\b|account|card)(?:\s*(?:no\.?|number))?(?:\s*ending(?:\s*with)?)?\s*[:-]?\s*[x*.]*\s*(\d{3,6})\b/i,
  /[x*]{2,}\s*(\d{3,6})\b/i,
  /ending\s*(?:with\s*)?(\d{4})\b/i,
];

const TXN_REF: readonly RegExp[] = [
  /\bUPI-(\d{6,})-/i,
  /\b(?:upi\s*(?:ref(?:erence)?)?\s*(?:no\.?|number|id)?|ref(?:erence)?\s*(?:no\.?|number|id)?|refno|rrn|utr(?:\s*no\.?)?|txn\s*(?:id|no\.?|ref))\s*[:.#-]?\s*([A-Z0-9][A-Z0-9-]{5,})/i,
  /\bUPI\/(?:P2[AM]|CR|DR|[A-Z]{2,4})\/(\d{6,})/i,
];

const STOP_WORDS = 'on|using|via|by|for|ref|refno|txn|with|from|to|dated|avl|info|upi|credited|debited|is|has|was|not';

/** Lookahead that ends a name at a joining word, punctuation, a date or time, or the end. */
const STOP = `(?=\\s+(?:${STOP_WORDS})\\b|\\s*[.;,(]|\\s+\\d{1,2}[-/:]|\\s*$)`;

const NAME = '([A-Za-z0-9][^;,\\n(]*?)';
const UPI_PATH = /\bUPI\/(?:P2[AM]|CR|DR|[A-Z]{2,4})\/\d{6,}\/([^/\n]+?)(?:\/|\s+(?:Not|Avl|Bal|If)\b|$)/gi;
// ICICI card format: "for UPI-<reference>-<payee>."
const UPI_DASH = /\bUPI-\d{6,}-([^\n]+?)(?=\.\s|\.$|\s+to\s+dispute\b|$)/gi;
const SEMI_CREDITED = /;\s*([A-Za-z][^;.\n]*?)\s+credited\b/gi;
const AT = new RegExp(`\\b(?:at|@)\\s+([A-Za-z0-9][^.;,\\n(]*?)${STOP}`, 'gi');
const DATE_THEN_ON = /\bon\s+\d{1,2}[-/ ]?[A-Za-z0-9]{2,3}[-/ ]?\d{2,4}\s+(?:on|at)\s+([A-Za-z0-9][^.;\n]*?)(?=\s*[.;]|\s*$|\s+(?:avl|ref)\b)/gi;
const TO = new RegExp(`\\b(?:to|towards)\\s+(?:vpa\\s+)?${NAME}${STOP}`, 'gi');
const FROM_BY = new RegExp(`\\b(?:from|by)\\s+(?:vpa\\s+)?${NAME}${STOP}`, 'gi');
const NOTE = /\b(?:info|narration|remarks?)\s*[:-]?\s*([^.;\n]+)/gi;
const PAREN = /\(([^)]+)\)/g;
const FOR = new RegExp(`\\bfor\\s+([A-Za-z][^.;,\\n(]*?)${STOP}`, 'gi');

const DEBIT_NAMES = [UPI_DASH, UPI_PATH, SEMI_CREDITED, AT, DATE_THEN_ON, TO, NOTE, PAREN, FOR];
const CREDIT_NAMES = [UPI_DASH, UPI_PATH, FROM_BY, NOTE, PAREN, AT, DATE_THEN_ON];

const NOT_A_NAME = /^(your|ur|a\/?c|ac|acct|account|vpa|you|the|rs\.?|inr|be|report|block|call|dispute|beneficiary|bank|customer|xx|card|credit card|debit card|mobile|ref|upi|on|in|a|an|any|help|more|details|neft|imps|rtgs|sms)\b/i;

function firstIndex(pattern: RegExp, text: string): number {
  const match = pattern.exec(text);
  return match ? match.index : -1;
}

function toAmount(raw: string): number | null {
  const value = Number(raw.replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

function extractAmount(body: string): number | null {
  for (const match of body.matchAll(AMOUNT)) {
    const start = match.index ?? 0;
    if (NOT_THE_AMOUNT.test(body.slice(Math.max(0, start - 30), start))) continue;
    const amount = toAmount(match[1]);
    if (amount !== null) return amount;
  }
  const verbAmount = AMOUNT_AFTER_VERB.exec(body);
  return verbAmount ? toAmount(verbAmount[1]) : null;
}

function extractAccountTail(body: string): string | null {
  for (const pattern of ACCOUNT_TAIL) {
    const match = pattern.exec(body);
    if (match) return match[1].slice(-4);
  }
  return null;
}

function extractTxnRef(body: string): string | null {
  for (const pattern of TXN_REF) {
    const match = pattern.exec(body);
    if (match && /\d/.test(match[1])) return match[1].toUpperCase();
  }
  return null;
}

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function cleanName(raw: string): string | null {
  let name = raw.replace(/\s+/g, ' ').trim().replace(/[\s.:;,-]+$/, '');
  if (name.includes('@')) name = name.split('@')[0].trim();
  // Merchant VPAs on payment apps (paytm.s4abc@pty) name the app, not the shop.
  const app = UPI_APP_HANDLE.exec(name);
  if (app) return titleCase(app[1]);
  // Card aggregator prefixes such as "PAY*SHOP NAME".
  name = name.replace(/^[A-Z]{2,8}\s?\*\s*/i, '');
  if (name.length < 2 || !/[a-z]/i.test(name) || NOT_A_NAME.test(name)) return null;
  if (/^[x*]+\d+$/i.test(name) || /\b(ref|rrn|a\/c|acct|account)\b/i.test(name)) return null;
  return name.length > 40 ? name.slice(0, 40).trim() : name;
}

function firstName(body: string, patterns: readonly RegExp[]): string | null {
  for (const pattern of patterns) {
    for (const match of body.matchAll(pattern)) {
      const name = cleanName(match[1]);
      if (name) return name;
    }
  }
  return null;
}

const MASKED_ACCOUNT = /(?:a\/c|\b(?:ac|acct)\b|account|card)[^.;]{0,25}?(?:[x*]{2,}\s*\d{3,6}|\*\d{3,6}|ending\s*(?:with\s*)?\d{4})/i;
const COMPLETED_PAYMENT = /\b(thank\s+you|successful(?:ly)?|has\s+been|have\s+received|is\s+received|was\s+received)\b/i;

/**
 * Banks use many sender headers, and new ones appear. An SMS from a header
 * that is not in the registry is still read when the sender is a business
 * header (not a phone number) and the text names a masked account or card.
 */
function isUnlistedBankSms(sender: string, body: string): boolean {
  const header = normalizeSender(sender);
  return /^[A-Z0-9]{5,9}$/.test(header) && (header.match(/[A-Z]/g)?.length ?? 0) >= 3 && MASKED_ACCOUNT.test(body);
}

/** Proposed transaction fields for a bank SMS, or `null` when it is not a completed transaction. */
export function parseBankSms(msg: SmsMessage): ParsedSmsFields | null {
  const body = msg.body.replace(/\s+/g, ' ').trim();
  const bank = bankForSender(msg.sender);
  if (!body || (!bank && !isUnlistedBankSms(msg.sender, body))) return null;
  if (NEVER_A_TRANSACTION.some(pattern => pattern.test(body))) return null;

  const isCardPayment = CARD_WORD.test(body) && PAYMENT_WORD.test(body) && !SPEND_WORD.test(body) && !DEBIT_CARD.test(body);
  const debitAt = firstIndex(DEBIT_WORDS, body);
  const creditAt = firstIndex(CREDIT_WORDS, body);
  // "Thank you for your payment towards your credit card" has no debit or credit word.
  if (debitAt < 0 && creditAt < 0 && !(isCardPayment && COMPLETED_PAYMENT.test(body))) return null;

  const amount = extractAmount(body);
  if (amount === null) return null;

  const cardBill = { direction: 'debit', merchant: 'Card bill payment', paymentMethod: 'credit-card-payment', reason: 'card-payment' } as const;
  let fields: Pick<ParsedSms, 'direction' | 'merchant' | 'paymentMethod' | 'reason'>;
  if (isCardPayment) {
    fields = cardBill;
  } else if (creditAt >= 0 && (debitAt < 0 || creditAt < debitAt)) {
    const isRefund = REFUND_WORDS.test(body);
    const isSalary = !isRefund && /\b(salary|sal|payroll)\b/i.test(body);
    fields = {
      direction: 'credit',
      merchant: firstName(body, CREDIT_NAMES) ?? (isSalary ? 'Salary' : null),
      paymentMethod: 'bank',
      reason: isRefund ? 'refund' : isSalary ? 'salary' : 'transfer',
    };
  } else {
    const isAtm = /\b(atm|cash\s+withdrawal|withdrawn)\b/i.test(body);
    const isCreditCard = bank?.cardOnly === true ||
      (!DEBIT_CARD.test(body) && (CREDIT_CARD_HINT.test(body) || (/\bcard\b/i.test(body) && !ACCOUNT_HINT.test(body))));
    const merchant = isAtm ? 'ATM withdrawal' : firstName(body, DEBIT_NAMES);
    fields = merchant && CARD_BILL_APPS.test(merchant) && !isCreditCard
      ? cardBill
      : {
        direction: 'debit',
        merchant,
        paymentMethod: isCreditCard && !isAtm ? 'credit-card' : 'bank',
        reason: isAtm ? 'transfer' : 'purchase',
      };
  }

  return {
    smsId: msg.id,
    senderId: normalizeSender(msg.sender),
    amount,
    accountTail: extractAccountTail(body),
    txnRef: extractTxnRef(body),
    timestamp: msg.timestamp,
    dateISO: localDateStr(new Date(msg.timestamp)),
    rawBody: msg.body,
    ...fields,
    suggestedCategoryId: suggestSmsCategory(fields, body),
  };
}

/**
 * Text hashed into the SMS fingerprint: sender, normalised body, and the
 * minute received. Same algorithm as earlier releases, so fingerprints kept
 * in older backups still match.
 */
export function smsFingerprintSource(msg: SmsMessage): string {
  const sender = msg.sender.replace(/^[A-Z]{2}-/i, '').toUpperCase().trim();
  const body = msg.body.replace(/\s+/g, ' ').trim().replace(/-[A-Za-z\s]+Bank$/i, '');
  return `${sender}|${body}|${Math.floor(msg.timestamp / 60000) * 60000}`;
}
