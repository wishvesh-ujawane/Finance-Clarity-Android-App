---
id: feature-sms-import
title: SMS import (bank SMS to entries, with approval)
date: 2026-12-06
updated: 2026-12-06
status: current
scope: [financial-clarity]
related:
  - ../decisions/0013-sms-transaction-import.md
  - ./transactions.md
  - ./settings.md
  - ./dashboard.md
  - ./backup-restore.md
source-of-truth-files:
  - artifacts/financial-clarity/src/pages/SmsImport.tsx
  - artifacts/financial-clarity/src/context/SmsImportContext.tsx
  - artifacts/financial-clarity/src/context/FinanceContext.tsx
  - artifacts/financial-clarity/src/components/TransactionSheet.tsx
  - artifacts/financial-clarity/src/lib/domain/sms/parse.ts
  - artifacts/financial-clarity/src/lib/domain/sms/reconcile.ts
  - artifacts/financial-clarity/src/lib/domain/sms/banks.ts
  - artifacts/financial-clarity/src/lib/domain/sms/category-hints.ts
  - artifacts/financial-clarity/src/lib/platform/sms-inbox.ts
  - artifacts/financial-clarity/android/app/src/main/java/com/bytetobrain/fiscalfocus/SmsInboxPlugin.java
---

# SMS import (bank SMS to entries, with approval)

Approved 2026-12-06 (PRD FR-10, D13, [ADR-0013](../decisions/0013-sms-transaction-import.md)).
It replaces the SMS removal of 2026-11-11.

## User-visible behavior
The SMS import page (Settings → SMS import) reads bank SMS on the phone and
lists them for review. Nothing becomes an entry until the user approves it.

Top to bottom:

1. **Access card** — "Add transactions from bank SMS". States: checking;
   unsupported (browser: works only in the Android app); prompt (**Allow SMS
   access**, syncs once granted); denied (steps and **Open Android
   settings**); granted (**Sync now**, "Syncing…", "Last synced …. Syncs on
   its own each time you open the app.").
2. **Notice** — success or error after an action, with Dismiss.
3. **To review (N)** — one row per SMS: checkbox, payee or kind, amount,
   sender and date, kind and suggested category. **Review & edit** and
   **Ignore** (with confirmation). **Select all** picks rows without a
   possible match. Empty state: "Nothing to review".
4. **Possible match** box (warning tint) — "Looks like … that you already
   added" with **Same entry** and **Add as new**.
5. **Matched to entries you added (N)** — collapsible, each with **Undo**.
6. **Sticky bar** while rows are selected: **Ignore N** (with confirmation)
   and **Add N selected**. The page adds bottom space so the bar never covers
   the last row.

## Trigger / entry points
- Route `/settings/sms-import`; Settings row "SMS import" (subtitle "N bank
  SMS to review" or "Add transactions from bank SMS after you approve them.").
- Transactions info banner "N bank SMS wait(s) for your review." with Review.
- Toast "N bank SMS to review" (Review action) after an automatic sync finds
  new SMS.
- Automatic sync after unlock and on every return to the foreground, at most
  once per 5 minutes, only while unlocked and only if access was already
  granted. It never asks for permission.

## State & data sources
- `useSmsImport()` ([SmsImportContext](../../../artifacts/financial-clarity/src/context/SmsImportContext.tsx)):
  `permission`, `isSyncing`, `lastError`, `refreshPermission`,
  `allowSmsAccess`, `openAppSettings`, `syncNow`, `autoSync`.
- `useFinance()`: `pendingSms`, `linkedSms`, `smsLastScan`, `smsDraft`,
  `applySmsSync`, `approveSms`, `approveSmsWithEdits`, `ignoreSms`,
  `linkSmsToTransaction`, `unlinkSms`, `openSmsReviewSheet`.
- Storage keys (existing names and shapes, DATABASE §4.11):
  `financial-clarity:sms-pending`, `sms-linked`, `sms-dismissed`,
  `sms-last-scan`. Approved and matched entries carry
  `sourceSmsFingerprint` (never shown in the UI or CSV).
- Platform: [sms-inbox.ts](../../../artifacts/financial-clarity/src/lib/platform/sms-inbox.ts)
  → native `SmsInbox` plugin (read-only, `READ_SMS`).

## Interactions
- **Sync now** — reads SMS since 2 days before the last saved sync (first
  sync: 30 days), parses them, skips duplicates, links sure matches, and saves
  the rest as pending in one write. No entry is created.
- **Add N selected** — `approveSms`: one entry per SMS with the suggested
  category (fallback `other` / `other-income`).
- **Review & edit** — opens the entry sheet in "Review bank SMS" mode
  (shows the SMS text; button "Approve and add"); normal validation applies.
- **Ignore** — the SMS is never offered again.
- **Ignore N** (sticky bar) — after confirmation, `ignoreSms` drops every
  selected SMS at once; none are added and none come back in later syncs.
- **Same entry / Add as new** — link to the entry already added, or add a new
  one.
- **Undo** — unlinks a match; the SMS returns to To review. SMS added as new
  entries cannot be undone here (edit or delete the entry instead).

## Edge cases & empty states
- Duplicates are skipped on their own and never shown: same SMS, same
  reference, same sender and text within 30 minutes, and both SMS about one
  card bill payment (for example a CRED payment and the card issuer's
  thank-you, within 2 days).
- OTPs, declined or failed payments, future debits, money requests, offers,
  and bill-due reminders are ignored.
- SMS from unlisted business headers are read only when they name a masked
  account or card; SMS from phone numbers are never read.
- A card bill payment SMS above the unpaid card amount is refused: "A card
  bill payment is more than the unpaid card amount. Add the card purchases
  first, or record the payment from Card dues. Nothing was saved."
- Failed saves change nothing. Manual sync errors show on the page ("Last
  sync didn't finish. …"); an automatic sync save failure shows a destructive
  toast.
- Browser: the page shows "unsupported"; SMS already synced can still be
  reviewed.

## Cross-feature dependencies
- [transactions.md](./transactions.md) — entry sheet "Review bank SMS" mode;
  pending-SMS banner.
- [dashboard.md](./dashboard.md) — card purchases and card bill payments from
  SMS change "On your card" (D11, D12).
- [backup-restore.md](./backup-restore.md) — the `data.sms` block carries the
  SMS state, including the text of pending SMS, to the user's Drive.
- [security.md](./security.md) — no sync while the app is locked.

## Related changes
- [ADR-0013](../decisions/0013-sms-transaction-import.md) (D13).
- Open: Google Play `READ_SMS` policy risk; sender headers of the owner's
  banks assumed; on-device checks SMS-002–SMS-016 in
  [testing.md](../../testing.md) not yet run.
