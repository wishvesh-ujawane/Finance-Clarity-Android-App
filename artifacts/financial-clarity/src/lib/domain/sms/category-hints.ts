/**
 * First-guess category for a bank SMS (PRD FR-10). Only a suggestion: the
 * user sees it before approving and can change it. IDs refer to the default
 * categories; callers fall back when a suggested category is missing or
 * inactive (`smsToTransaction`).
 */
import type { ParsedSms } from '@/lib/types';

const SPENDING_HINTS: Array<{ pattern: RegExp; categoryId: string }> = [
  { pattern: /swiggy|zomato|domino|pizza|\bkfc\b|mcdonald|burger|starbucks|\bcafe\b|restaurant|eatsure|faasos|box8|haldiram/i, categoryId: 'dining' },
  { pattern: /bigbasket|blinkit|zepto|instamart|grofers|d-?mart|reliance\s*(fresh|smart|retail)|jiomart|more\s*retail|spencer|nature'?s\s*basket|big\s*bazaar|supermarket|kirana|\bmilk\b|dairy/i, categoryId: 'groceries' },
  { pattern: /\buber\b|\bola\b|rapido|irctc|\bmetro\b|petrol|\bfuel\b|hpcl|iocl|indian\s*oil|bpcl|bharat\s*petroleum|fastag|redbus|parking/i, categoryId: 'transport' },
  { pattern: /apollo|pharma|medplus|\b1mg\b|netmeds|hospital|clinic|diagnostic|practo|\blab(s)?\b|\bmed(s|ical|icals)?\b|chemist/i, categoryId: 'health' },
  { pattern: /amazon|flipkart|myntra|ajio|meesho|nykaa|bookmyshow|netflix|hotstar|spotify|\bpvr\b|inox|makemytrip|goibibo|cleartrip|google\s*play|play\s*store|youtube|prime\s*video/i, categoryId: 'leisure' },
  { pattern: /\brent\b|nobroker/i, categoryId: 'rent' },
];

export function suggestSmsCategory(
  sms: Pick<ParsedSms, 'merchant' | 'direction' | 'reason'>,
  body: string,
): string | null {
  if (sms.reason === 'card-payment') return 'other';
  if (sms.direction === 'credit' && sms.reason !== 'refund') {
    if (sms.reason === 'salary') return 'salary';
    return null;
  }
  const text = `${sms.merchant ?? ''} ${sms.reason === 'refund' ? body : ''}`;
  for (const { pattern, categoryId } of SPENDING_HINTS) {
    if (pattern.test(text)) return categoryId;
  }
  return null;
}
