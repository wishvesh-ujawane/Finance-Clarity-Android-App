import { describe, expect, it } from 'vitest';
import { bankForSender, normalizeSender } from '../banks';
import { parseBankSms, smsFingerprintSource } from '../parse';

// Synthetic SMS modelled on common Indian bank formats. No real data.
const AT = new Date(2026, 11, 6, 10, 30).getTime();
const sms = (sender: string, body: string, timestamp = AT) => ({ id: 'id-1', sender, body, timestamp });

describe('bank sender registry', () => {
  it('strips DLT prefixes and category suffixes', () => {
    expect(normalizeSender('jd-hdfcbk-s')).toBe('HDFCBK');
    expect(normalizeSender('VM-SBIUPI')).toBe('SBIUPI');
  });

  it('recognises the top banks and ignores other senders', () => {
    expect(bankForSender('AX-HDFCBK')?.name).toBe('HDFC Bank');
    expect(bankForSender('VM-SBIINB')?.name).toBe('SBI');
    expect(bankForSender('SCBANK')?.name).toBe('Standard Chartered');
    expect(bankForSender('AD-ICICIT-S')?.name).toBe('ICICI Bank');
    expect(bankForSender('VK-BKOFMH')?.name).toBe('Bank of Maharashtra');
    expect(bankForSender('AXISBK')?.name).toBe('Axis Bank');
    expect(bankForSender('+919876543210')).toBeNull();
    expect(bankForSender('VM-SWIGGY')).toBeNull();
  });
});

describe('parseBankSms', () => {
  it('reads an HDFC UPI payment', () => {
    const parsed = parseBankSms(sms('AD-HDFCBK-S',
      'Sent Rs.500.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 06/12/26\nRef 434512345678\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808'));
    expect(parsed).toMatchObject({
      senderId: 'HDFCBK', amount: 500, direction: 'debit', merchant: 'SWIGGY', accountTail: '1234',
      paymentMethod: 'bank', txnRef: '434512345678', reason: 'purchase', dateISO: '2026-12-06', suggestedCategoryId: 'dining',
    });
  });

  it('reads an HDFC credit card purchase', () => {
    expect(parseBankSms(sms('HDFCBK', 'Spent Rs.1,499.00 On HDFC Bank Card 5678 At AMAZON PAY On 2026-12-06:10:30:00 Not You? Call 18002586161')))
      .toMatchObject({ amount: 1499, merchant: 'AMAZON PAY', accountTail: '5678', paymentMethod: 'credit-card', suggestedCategoryId: 'leisure' });
  });

  it('reads an SBI UPI debit without a currency sign', () => {
    expect(parseBankSms(sms('VM-SBIUPI',
      'Dear UPI user A/C X4321 debited by 250.0 on date 06Dec26 trf to RAMESH KUMAR Refno 634512345678. If not u? call 1800111109. -SBI')))
      .toMatchObject({ amount: 250, direction: 'debit', merchant: 'RAMESH KUMAR', accountTail: '4321', txnRef: '634512345678', paymentMethod: 'bank' });
  });

  it('reads an ICICI UPI debit with the payee before "credited"', () => {
    expect(parseBankSms(sms('JM-ICICIT-S',
      'ICICI Bank Acct XX123 debited for Rs 820.00 on 06-Dec-26; Zepto Marketplace credited. UPI:534512345678. Call 18002662 for dispute. SMS BLOCK 123 to 9215676766.')))
      .toMatchObject({ amount: 820, direction: 'debit', merchant: 'Zepto Marketplace', accountTail: '123', txnRef: '534512345678', suggestedCategoryId: 'groceries' });
  });

  it('reads an ICICI card spend and skips the available limit', () => {
    expect(parseBankSms(sms('ICICIB',
      'INR 2,350.00 spent using ICICI Bank Card XX9001 on 06-Dec-26 on IRCTC. Avl Limit: INR 1,20,000.00. If not you, call 1800 2662/SMS BLOCK 9001 to 9215676766')))
      .toMatchObject({ amount: 2350, merchant: 'IRCTC', paymentMethod: 'credit-card', accountTail: '9001', suggestedCategoryId: 'transport' });
  });

  it('reads an Axis UPI path and a Kotak VPA', () => {
    expect(parseBankSms(sms('AXISBK',
      'INR 120.00 debited A/c no. XX7788 06-12-26, 10:30:00 UPI/P2M/434599999999/Uber India Not you? SMS BLOCKUPI Cust ID to 919951860002 Axis Bank')))
      .toMatchObject({ amount: 120, merchant: 'Uber India', accountTail: '7788', txnRef: '434599999999', suggestedCategoryId: 'transport' });
    expect(parseBankSms(sms('KOTAKB',
      'Sent Rs.300.00 from Kotak Bank AC X5566 to blinkit@hdfcbank on 06-12-26.UPI Ref 634500000001. Not you, https://kotak.com/KBANKT/Fraud')))
      .toMatchObject({ amount: 300, merchant: 'blinkit', accountTail: '5566', txnRef: '634500000001', suggestedCategoryId: 'groceries' });
  });

  it('reads a salary credit with the payer name', () => {
    expect(parseBankSms(sms('CBSSBI',
      'Dear Customer, INR 85,000.00 credited to your A/c No XX4321 on 01-Dec-2026 by NEFT from ACME TECH PVT LTD (SALARY). Avl Bal INR 1,02,000.00')))
      .toMatchObject({ amount: 85000, direction: 'credit', reason: 'salary', merchant: 'ACME TECH PVT LTD', paymentMethod: 'bank', suggestedCategoryId: 'salary' });
  });

  it('reads a card refund as a refund, not income', () => {
    expect(parseBankSms(sms('HDFCBK', 'Rs.799.00 refund credited to your HDFC Bank Credit Card XX5678 from MYNTRA on 05-12-26')))
      .toMatchObject({ amount: 799, direction: 'credit', reason: 'refund', merchant: 'MYNTRA', paymentMethod: 'bank', suggestedCategoryId: 'leisure' });
  });

  it('reads both sides of a card bill payment as card payments', () => {
    const fromCard = parseBankSms(sms('SBICRD', 'Payment of Rs 15,000.00 received towards your SBI Credit Card ending 4455 on 06/12/26. Thank you.'));
    const fromBank = parseBankSms(sms('SBIINB', 'Rs 15,000.00 debited from A/c XX1234 towards SBI Card payment on 06-12-26. Avl Bal Rs 20,000'));
    for (const parsed of [fromCard, fromBank]) {
      expect(parsed).toMatchObject({ amount: 15000, direction: 'debit', paymentMethod: 'credit-card-payment', reason: 'card-payment', merchant: 'Card bill payment' });
    }
  });

  it('reads an ATM withdrawal and a Bank of Maharashtra debit', () => {
    expect(parseBankSms(sms('BOBTXN', 'Rs.2000 withdrawn from A/c XX5544 at ATM BKC MUMBAI on 06-12-26. Avl bal Rs.10000')))
      .toMatchObject({ amount: 2000, merchant: 'ATM withdrawal', reason: 'transfer', paymentMethod: 'bank' });
    expect(parseBankSms(sms('VK-MAHABK', 'Your A/c XXXXX6789 debited INR 640.00 on 06-12-26 at DMART PUNE using Debit Card. Avl Bal INR 9,360.00')))
      .toMatchObject({ amount: 640, merchant: 'DMART PUNE', accountTail: '6789', paymentMethod: 'bank', suggestedCategoryId: 'groceries' });
  });

  it('takes the transaction amount, not a balance shown first', () => {
    expect(parseBankSms(sms('SCBANK', 'Your A/c XX12 Avl Bal: Rs 45,000.00 after Rs 500.00 debited on 06-12-26 to RAVI')))
      .toMatchObject({ amount: 500, merchant: 'RAVI' });
  });

  // Formats from real owner-shared SMS (2026-12-06), with names, numbers, and references replaced.
  describe('owner-shared formats', () => {
    it('reads an ICICI credit card UPI spend with the payee after the reference', () => {
      expect(parseBankSms(sms('AX-ICICIT-S',
        'ICICI Bank Credit Card XX1111 debited for INR 1,207.00 on 06-Dec-26 for UPI-111122223333-Blinkit. To dispute call 18001080/SMS BLOCK 1111 to 9215676766')))
        .toMatchObject({ amount: 1207, merchant: 'Blinkit', txnRef: '111122223333', accountTail: '1111', paymentMethod: 'credit-card', suggestedCategoryId: 'groceries' });
      expect(parseBankSms(sms('AX-ICICIT-S',
        'ICICI Bank Credit Card XX1111 debited for INR 48.00 on 04-Dec-26 for UPI-111122224444-Test med. To dispute call 18001080/SMS BLOCK 1111 to 9215676766')))
        .toMatchObject({ merchant: 'Test med', suggestedCategoryId: 'health' });
    });

    it('reads Bank of Baroda Dr./Cr. debits and names payment-app merchants', () => {
      expect(parseBankSms(sms('VM-BOBTXN-S',
        'Rs.1875.00 Dr. from A/C XXXXXX2222 and Cr. to 9000000001-2@ibl. Ref:222233334444. AvlBal:Rs917.74(2026:09:11 11:38:38). Not you? Call 18005700/5000-BOB')))
        .toMatchObject({ amount: 1875, direction: 'debit', merchant: null, accountTail: '2222', txnRef: '222233334444', paymentMethod: 'bank' });
      expect(parseBankSms(sms('VM-BOBTXN-S',
        'Rs.230.00 Dr. from A/C XXXXXX2222 and Cr. to paytm.q1w2e3r@pty. Ref:222233335555. AvlBal:Rs12169.01(2026:11:26 09:56:11). Not you? Call 18005700/5000-BOB')))
        .toMatchObject({ amount: 230, merchant: 'Paytm' });
    });

    it('reads a Bank of Baroda UPI credit', () => {
      expect(parseBankSms(sms('VM-BOBTXN-S',
        'Dear BOB UPI User: Your account is credited with INR 1650.00 on 2026-11-18 11:49:29 AM by UPI Ref No 333344445555; AvlBal: Rs12506.01 - BOB')))
        .toMatchObject({ amount: 1650, direction: 'credit', merchant: null, txnRef: '333344445555' });
    });

    it('reads "Your a/c is debited … and credited to a/c" from a header not in the list', () => {
      expect(parseBankSms(sms('VM-ABCBNK-S',
        'Your a/c XX3333 is debited for Rs. 6009.95 on 10-11-2026 22:31 and credited to a/c XX4444 (UPI Ref no 444455556666).Plz call 18000000000 if not done by you.')))
        .toMatchObject({ amount: 6009.95, direction: 'debit', accountTail: '3333', txnRef: '444455556666', paymentMethod: 'bank' });
      expect(parseBankSms(sms('VM-MAHABK-S',
        'Your a/c no. XXXXXXX3333 is credited for Rs. 800.00 on 15-11-2026 14:58 and debited from a/c no. XXXXXXXXXXX5555 (UPI Ref no 444455557777)')))
        .toMatchObject({ amount: 800, direction: 'credit', accountTail: '3333' });
    });

    it('reads an IndusInd card spend, dropping the aggregator prefix', () => {
      expect(parseBankSms(sms('VM-INDUSB-S',
        'INR 1,709.15 spent on IndusInd Card XX6666 on 14-08-2026 11:19:07 pm at PAY*TEST LIFESTYLES. Avl Lmt: INR 98,291.52. To dispute, call 18602677777/SMS BLOCK 6666 to 5676757')))
        .toMatchObject({ amount: 1709.15, merchant: 'TEST LIFESTYLES', accountTail: '6666', paymentMethod: 'credit-card' });
    });

    it('reads card bill payments: issuer thank-you, HSBC receipt, and UPI to CRED', () => {
      const cardBill = { direction: 'debit', paymentMethod: 'credit-card-payment', reason: 'card-payment' };
      expect(parseBankSms(sms('VM-INDUSB-S', 'Dear Customer, thank you for your Payment of INR 430.48 towards your IndusInd Bank Credit Card on 03/12/2026 - IndusInd Bank')))
        .toMatchObject({ ...cardBill, amount: 430.48 });
      expect(parseBankSms(sms('VM-HSBCIN-S', 'Dear Customer, we have received a payment of INR 1733.25 for credit card ending 7777 on 03-MAR-26. Thank you for using HSBC credit card.')))
        .toMatchObject({ ...cardBill, amount: 1733.25, accountTail: '7777' });
      expect(parseBankSms(sms('AX-HDFCBK-S', 'Sent Rs.555.40\nFrom HDFC Bank A/C *8888\nTo CRED\nOn 21/11/26\nRef 555566667777\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808')))
        .toMatchObject({ ...cardBill, amount: 555.4 });
    });

    it('reads a Standard Chartered autopay debit', () => {
      expect(parseBankSms(sms('VM-SCBANK-S',
        'Your account has been successfully debited with INR 149.00 on 22-Nov-2026 towards Google Play Store for GOOGLE AutoPay, RRN 666677778888 - StanChart')))
        .toMatchObject({ amount: 149, merchant: 'Google Play Store', txnRef: '666677778888', suggestedCategoryId: 'leisure' });
    });

    it('ignores a new bill alert', () => {
      expect(parseBankSms(sms('AX-HDFCBK-S',
        'New Bill Alert:\nYour MSEDCL Bill 999900001111 of Rs.130.00 is due on 12-Nov-2026. To pay, login to HDFC Bank Net/Mobile Banking>BillPay\nT&C. Ignore if paid'))).toBeNull();
    });
  });

  it.each([
    ['an OTP', 'HDFCBK', 'Your OTP is 482956 for txn of Rs 500.00 at AMAZON. Do not share.'],
    ['a declined payment', 'ICICIB', 'Txn of Rs 500.00 at AMAZON on card XX1234 declined due to insufficient balance.'],
    ['a future debit', 'HDFCBK', 'Rs 999.00 will be debited from your A/c XX1234 on 10-12-26 for NETFLIX autopay.'],
    ['an offer', 'ICICIB', 'Get cashback up to Rs 500 on your next UPI payment with ICICI Bank. T&C apply.'],
    ['a statement reminder', 'SBICRD', 'Statement for SBI Card XX4455: Total amount due Rs 5,000. Minimum due Rs 250. Pay by 15-12-26.'],
    ['a money request', 'AXISBK', 'RAVI has requested money Rs 500 from you on UPI. Approve in your UPI app.'],
    ['a card payment reminder', 'ICICIB', 'Your ICICI Bank Credit Card XX1234 payment of Rs 5,000 is due on 15-12-26. Pay now to avoid charges.'],
    ['a non-bank sender', 'VM-SWIGGY', 'Rs 500 paid for your order. Enjoy your meal!'],
    ['a personal number', '+919000000001', 'Sent Rs 500 from A/c XX1234 to RAVI'],
  ])('ignores %s', (_label, sender, body) => {
    expect(parseBankSms(sms(sender, body))).toBeNull();
  });
});

describe('smsFingerprintSource', () => {
  it('matches the fingerprint text used by earlier releases', () => {
    // Earlier releases kept the space before a stripped "-HDFC Bank" tag; fingerprints must stay identical.
    expect(smsFingerprintSource({ id: '1', sender: 'AX-HDFCBK', body: '  Paid  Rs 10 -HDFC Bank', timestamp: 120_500 }))
      .toBe('HDFCBK|Paid Rs 10 |120000');
  });
});
