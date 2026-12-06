/**
 * Bank SMS sender registry (PRD FR-10). SMS from these senders are read as
 * transactions. Other business senders are read only when the text names a
 * masked account or card (`parseBankSms`); personal numbers never are.
 *
 * Indian bank SMS come from DLT headers such as `AX-HDFCBK` or `JD-HDFCBK-S`:
 * a two-letter operator prefix, the six-letter header, and an optional
 * one-letter category suffix.
 */

export interface BankInfo {
  id: string;
  name: string;
  /** Matches the normalised header. */
  senders: RegExp;
  /** Card-only issuers: every spend from them is a credit card purchase. */
  cardOnly?: boolean;
}

export const BANKS: readonly BankInfo[] = [
  { id: 'hdfc', name: 'HDFC Bank', senders: /^HDFC(BK|BN|CC|CR|SC)?$/ },
  { id: 'sbicard', name: 'SBI Card', senders: /^(SBICRD|SBICARD|SBMCRD)$/, cardOnly: true },
  { id: 'sbi', name: 'SBI', senders: /^(SBI(INB|UPI|PSG|ATM|BNK|SMS|TXN|YONO)?|CBSSBI|ATMSBI)$/ },
  { id: 'icici', name: 'ICICI Bank', senders: /^ICICI[BTC]?$/ },
  { id: 'axis', name: 'Axis Bank', senders: /^AXIS(BK|MR|CC|BNK)$/ },
  { id: 'kotak', name: 'Kotak Bank', senders: /^(KOTAK[BM]?|KMBL(TX|BK)?)$/ },
  { id: 'scb', name: 'Standard Chartered', senders: /^(SCBANK|STANCB|SCBINB|SCBLIN|SCBCRD)$/ },
  { id: 'bom', name: 'Bank of Maharashtra', senders: /^(MAHABK|MAHAB[A-Z]?|BOMSMS|BKOFMH|BOMBNK)$/ },
  { id: 'bob', name: 'Bank of Baroda', senders: /^(BOB(TXN|SMS|ATM|CRD|NET)|BARODA)$/ },
  { id: 'pnb', name: 'Punjab National Bank', senders: /^(PNBSMS|PNBBNK|PNBTXN)$/ },
  { id: 'canara', name: 'Canara Bank', senders: /^(CANBNK|CANARA|CNRBNK)$/ },
  { id: 'union', name: 'Union Bank of India', senders: /^(UNIONB|UBOIIN|UBINBK)$/ },
  { id: 'boi', name: 'Bank of India', senders: /^(BOIIND|BOISMS|BOITXN)$/ },
  { id: 'idfc', name: 'IDFC FIRST Bank', senders: /^(IDFCFB|IDFCBK|IDFCFS)$/ },
  { id: 'yes', name: 'Yes Bank', senders: /^(YESBNK|YESBK)$/ },
  { id: 'indusind', name: 'IndusInd Bank', senders: /^(INDUSB|INDUSL|IIBLTX)$/ },
  { id: 'idbi', name: 'IDBI Bank', senders: /^(IDBIBK|IDBIBN)$/ },
  { id: 'federal', name: 'Federal Bank', senders: /^(FEDBNK|FEDFIB)$/ },
  { id: 'indian', name: 'Indian Bank', senders: /^(INDBNK|INDBKS)$/ },
  { id: 'central', name: 'Central Bank of India', senders: /^(CENTBK|CBOIBK)$/ },
  { id: 'iob', name: 'Indian Overseas Bank', senders: /^(IOBCHN|IOBBNK|IOBSMS)$/ },
  { id: 'au', name: 'AU Small Finance Bank', senders: /^(AUBANK|AUSFBL)$/ },
  { id: 'rbl', name: 'RBL Bank', senders: /^(RBLBNK|RBLCRD)$/ },
  { id: 'hsbc', name: 'HSBC', senders: /^(HSBCIN|HSBCBK|HSBCCC|HSBCCR)$/ },
  { id: 'amex', name: 'American Express', senders: /^(AMEXIN|AMEXCC)$/, cardOnly: true },
  { id: 'onecard', name: 'OneCard', senders: /^(ONECRD|ONECARD)$/, cardOnly: true },
];

/** Upper-cases the sender and strips the DLT operator prefix and category suffix. */
export function normalizeSender(sender: string): string {
  return sender
    .trim()
    .toUpperCase()
    .replace(/^[A-Z]{2}-/, '')
    .replace(/-[A-Z]$/, '');
}

/** The bank that sent `sender`, or `null` for any other sender. */
export function bankForSender(sender: string): BankInfo | null {
  const header = normalizeSender(sender);
  return BANKS.find(bank => bank.senders.test(header)) ?? null;
}

/** Display name for a stored `senderId`, falling back to the header itself. */
export function bankNameForSender(senderId: string): string {
  return bankForSender(senderId)?.name ?? senderId;
}
