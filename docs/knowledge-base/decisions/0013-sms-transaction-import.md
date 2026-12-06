---
id: decision-0013
title: ADR-0013 — Read-only SMS transaction import with approval, reconciliation, and duplicate handling
date: 2026-12-06
updated: 2026-12-06
status: accepted
scope: [financial-clarity, sms, transactions, settings, android, storage, backup, privacy]
related:
  - ./0012-money-groups-take-home-card-matching.md
  - ./0010-card-dues-budget-summary-trends.md
  - ../features/sms-import.md
source-of-truth-files:
  - docs/PRD.md
  - artifacts/financial-clarity/android/app/src/main/AndroidManifest.xml
  - artifacts/financial-clarity/android/app/src/main/java/com/bytetobrain/fiscalfocus/SmsInboxPlugin.java
  - artifacts/financial-clarity/android/app/src/main/java/com/bytetobrain/fiscalfocus/MainActivity.java
  - artifacts/financial-clarity/src/lib/platform/sms-inbox.ts
  - artifacts/financial-clarity/src/lib/domain/sms/banks.ts
  - artifacts/financial-clarity/src/lib/domain/sms/parse.ts
  - artifacts/financial-clarity/src/lib/domain/sms/category-hints.ts
  - artifacts/financial-clarity/src/lib/domain/sms/reconcile.ts
  - artifacts/financial-clarity/src/context/FinanceContext.tsx
  - artifacts/financial-clarity/src/context/SmsImportContext.tsx
  - artifacts/financial-clarity/src/pages/SmsImport.tsx
  - artifacts/financial-clarity/src/lib/storage/schemas.ts
  - artifacts/financial-clarity/src/lib/storage/finance-storage.ts
---

# ADR-0013 — Read-only SMS transaction import with approval, reconciliation, and duplicate handling

**Status:** Accepted (owner override, 2026-12-06). Supersedes the SMS removal
part of PRD decision D5 and the old FR-10 "SMS Removal". Recorded in the PRD as
**D13**.

## Context

D5 and FR-10 (2026-11-11) removed SMS reading, the SMS screens, the native
reader, and `READ_SMS`, mainly to make a Google Play release easier. The
legacy SMS keys stayed readable for backups.

On 2026-12-06 the owner overrode that decision. The owner's input was the
chosen option "I'm overriding D5 and FR-10 now. Update the docs and ADR, add
READ_SMS, and implement the whole feature", with the note "Banks such as HDFC,
SBI, Standard Chartered, ICICI, Bank of Maharashtra and all the top banks, I
will share the SMS formats as well". The owner asked for:

1. sync on tap, and automatic sync when the app opens;
2. correction of an entry before it is saved;
3. reconciliation with entries the user already added;
4. approval before any entry is made;
5. automatic handling of duplicate SMS.

The owner later shared real SMS samples: HDFC UPI ("Sent Rs… From HDFC Bank
A/C *… To … On … Ref …"), ICICI credit card ("… debited for INR … for
UPI-<ref>-<payee>"), Bank of Baroda ("Rs… Dr. from A/C XX… and Cr. to <vpa>.
Ref:…") and a BOB UPI credit, IndusInd card spend ("INR … spent on IndusInd
Card XX… at <merchant>. Avl Lmt…") and "thank you for your Payment …
towards your IndusInd Bank Credit Card", an HSBC card payment receipt, a
Standard Chartered autopay ("successfully debited … towards Google Play Store
… RRN …"), a bank whose SMS reads "Your a/c XX… is debited for Rs. … and
credited to a/c XX… (UPI Ref no …)", and an HDFC "New Bill Alert … is due on"
reminder. The parser was tuned to these formats. Tests use synthetic copies
only. The sender headers of the owner's SMS were not shared, so they are
assumed.

Constraints: no backend, no network service for SMS, no new npm dependency,
persist-first writes, frozen storage keys, and a backup format that older
backups and older app versions can still read.

## Decision

Re-introduce SMS transaction entry as a **read-only, on-device import that
never creates an entry without the user's approval**.

1. **Permission and plugin.** Add `READ_SMS` to the manifest (the only new
   permission; `allowBackup="false"` stays). A local Capacitor plugin
   `SmsInbox` (`SmsInboxPlugin.java`, registered in `MainActivity`) reads
   `Telephony.Sms.Inbox` for messages at or after `sinceMs`, newest first, at
   most 5000 per read, on a background thread. It never sends, deletes, or
   changes SMS and never logs content. Methods: `checkPermissions` /
   `requestPermissions` (alias `sms`), `readInbox({ sinceMs, limit })`,
   `openAppSettings()`.
2. **Layers.** `lib/platform/sms-inbox.ts` is the only caller of the plugin
   and returns typed results (`unsupported` in the browser).
   `lib/domain/sms/` is pure: the bank sender registry, the parser, category
   hints, and the duplicate and match rules. `SmsImportContext` runs syncs;
   `FinanceContext` stays the only writer.
3. **Which SMS are read.** SMS from listed bank and card headers (HDFC, SBI,
   SBI Card, ICICI, Axis, Kotak, Standard Chartered, Bank of Maharashtra, Bank
   of Baroda, PNB, Canara, Union, Bank of India, IDFC FIRST, Yes, IndusInd,
   IDBI, Federal, Indian Bank, Central Bank, IOB, AU, RBL, HSBC, Amex, OneCard;
   DLT prefix and suffix removed). SMS from an **unlisted business header**
   (5–9 letters or digits, at least 3 letters, never a phone number) are read
   only when the text names a masked account or card. OTPs, declined or
   failed payments, future debits, money requests, offers, and due notices
   are ignored.
4. **Sync.** "Sync now" on Settings → SMS import, and an automatic sync after
   unlock and on every return to the foreground (at most once per 5 minutes),
   only while unlocked and only if access was already granted. Auto sync never
   asks for permission. The first sync reads 30 days; later syncs read from 2
   days before the last saved sync. Single-flight.
5. **Approval.** A sync only fills the review list, links sure matches, and
   skips duplicates. Entries are created only by **Add N selected** (suggested
   category, with `other` / `other-income` fallback) or by **Review & edit**
   in the entry sheet ("Approve and add"). **Ignore** drops an SMS for good.
   Refund SMS become refunds (D12). Card bill payment SMS become
   `credit-card-payment` entries and may not exceed the outstanding card
   amount.
6. **Duplicates** (automatic, never shown): same fingerprint; same reference
   and direction; same sender and identical text within 30 minutes; both
   sides of one card bill payment (two card-payment SMS with the same amount
   within 2 days, for example the bank or CRED debit and the issuer's
   thank-you). Duplicate fingerprints go to the ignored list.
7. **Matching entries already added.** An SMS is linked (no new entry) when
   amount (to the paisa), direction, and payment method fit (cash never; card
   bill payment only with card bill payment; card purchase not with `bank`;
   bank SMS not with `credit-card`), the date is within 1 day (3 for card bill
   payments), the entry is not already tied to an SMS and is not a savings
   correction or `_adjustment-*` entry, **and** exactly one candidate shares a
   payee word or exactly one candidate is on the same date. Other candidates
   make a **possible match**: the SMS stays pending and the review offers
   **Same entry** or **Add as new**. One entry ↔ one SMS. Matches can be
   undone.
8. **Storage.** Reuse the legacy keys with the same names and shapes:
   `sms-pending`, `sms-linked` (new optional `linkKind: 'added' | 'matched'`),
   `sms-dismissed` (last 3000), `sms-last-scan`. Handled SMS older than 90
   days are dropped on sync. `transactions.sourceSmsFingerprint` is written for
   approved and matched entries. No new key, no rename, no local migration,
   no backup schema bump. Every SMS action is one `writeFinanceData` call with
   rollback; the scan time is saved only with a successful sync.

## Alternatives considered

- **Keep SMS removed (D5).** Simplest and best for Play approval, but the
  owner explicitly overrode it: manual entry misses many transactions.
- **Paste or share SMS text into the app, without a permission.** No Play
  policy risk, but it needs a tap per SMS, cannot sync on open, and cannot
  reconcile or de-duplicate across the inbox. Does not meet the owner's
  "sync when the app opens" requirement. Rejected for now; a possible fallback
  for a Play build.
- **NotificationListenerService.** Reads SMS notifications without
  `READ_SMS`, but it is a broad, sensitive access of its own, misses SMS that
  arrived while the app was not listening, cannot read history, and is also
  policy-reviewed. Rejected.
- **`READ_SMS` with a local read-only plugin (chosen).** Reads history and new
  SMS on demand, needs no third-party package, keeps all parsing on the
  device, and fits the existing platform-adapter pattern.

## Consequences

- Positive: bank SMS become entries with little typing; the user approves
  everything; entries already added are not doubled; duplicate SMS (including
  a CRED payment and the issuer's thank-you) are skipped automatically.
- Negative — **Play policy:** Google Play restricts `READ_SMS` (SMS and Call
  Log permissions policy) to default SMS handlers and a few exceptions. A
  personal finance app usually does not qualify, so a Play release with
  `READ_SMS` may be rejected and needs a Permissions Declaration Form. The
  owner accepted this risk. Later options, not implemented: sideload
  distribution, or a Play build without `READ_SMS`.
- Negative — **Data safety and privacy:** the Data safety form must declare
  SMS access. SMS text is stored on the device and the full text of pending
  and matched SMS is included in the user's own Drive backup (`data.sms`).
  Text is cleared once an SMS is added as an entry.
- Negative — **Parser coverage:** sender headers for the owner's banks are
  assumed. Unlisted headers are covered only by the masked-account rule, so
  some bank SMS may be missed and some non-bank SMS with masked accounts may
  be read (they still need approval).
- Neutral — **Keys reused:** reactivating the legacy keys means old backups
  restore their SMS block as active data. Older app versions read the same
  shapes and ignore `linkKind`.
- Follow-ups: on-device testing (testing.md SMS-002–SMS-016); merged release
  manifest check confirming `READ_SMS` is the only SMS permission; privacy
  policy and Data safety update; Play Permissions Declaration Form; more bank
  formats as the owner shares them.

## Supersedes / superseded by

Supersedes the SMS removal in PRD D5 and the former FR-10 "SMS Removal"
(2026-11-11, ARCHITECTURE A1). Recorded as PRD D13.
