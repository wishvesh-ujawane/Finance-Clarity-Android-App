# Fiscal Focus — Database Design

**Version:** 1.0
**Updated:** 2026-11-05
**Inputs:** [PRD.md](./PRD.md) v1.1 (product scope, §6 financial baseline, §9 data requirements), [ARCHITECTURE.md](./ARCHITECTURE.md) v1.0 (§6 data flow, §8 on-device persistence, §9 security), current source in `artifacts/financial-clarity/src/`
**Status:** Target data model. Items marked **MVP-cleanup** or **Approved change** describe how existing storage must converge on this design. They are not authorized for implementation by this document alone (PRD §15, "Execution").

Labels used in this document:

| Label | Meaning |
|---|---|
| **Existing** | Present in current source today |
| **Approved change** | Owner-approved in the PRD; may not be implemented yet |
| **MVP-cleanup** | Required by ARCHITECTURE.md before release; not yet implemented |
| **Owner-approved** | Approved by the owner during the database design review on 2026-11-05; not yet recorded in the PRD |
| **Future** | Direction only; needs an ADR and owner approval |

---

## 1. Database Technology

### 1.1 Decision

| Aspect | Choice |
|---|---|
| Engine | Android WebView **`localStorage`**, private to the app sandbox |
| Model | Key-value store. Each key holds one JSON document. Each finance collection is a JSON array stored under one key |
| Access | Synchronous reads and writes, only through the storage layer (`src/lib/storage/`, ARCHITECTURE §4.1) |
| Atomicity | One key write is atomic. Multi-key writes use snapshot-and-rollback (§7.3) |
| Capacity | About 5 MB per origin, treated as a hard limit (ARCHITECTURE §8.1) |
| Encryption at rest | **None.** The app discloses this (PRD FR-12) |
| Namespace | Every key starts with `financial-clarity:`. This prefix is **frozen** and is not renamed for the Fiscal Focus brand (PRD FR-01) |

This document describes the store **as a logical relational model**: "tables", "columns", "primary keys", and "foreign keys". The rules are enforced by TypeScript type guards (one validator per entity) and domain-layer mutations, not by a database engine. Each logical table maps to exactly one storage key or key pattern.

### 1.2 Why not a different database

| Option | Decision | Reason |
|---|---|---|
| PostgreSQL or any server database | **Not used** | PRD §10: no finance backend or server database. The former `lib/db` scaffold was deleted on 2026-11-06 |
| SQLite (Capacitor plugin) | **Future** | Not needed at current data sizes. It would add a native dependency and a migration. See §11 for triggers |
| IndexedDB | Not used | Asynchronous writes weaken "saved means saved" (ARCHITECTURE §8.6). It offers no benefit at current data sizes |

### 1.3 Scope of data

There is **one local user per device dataset**. There are no accounts, no household members, no server identities, and no multi-device sync (PRD §2, §8). The schema therefore has **no user, tenant, or owner tables or columns**. Ownership comes from the device sandbox (§8).

---

## 2. Conventions and Logical Types

| Logical type | Stored as | Rule |
|---|---|---|
| `id` | JSON string | Opaque, non-empty, generated on the device. **Never reused or rewritten.** Seeded categories use fixed slug IDs, such as `groceries` or `savings-goal` |
| `money` | JSON number | Positive, finite **rupees** (INR). Direction comes from the transaction type, not the sign. Round **only** in the formatter. **No new monetary model** (PRD §6, D3) |
| `signed_money` | JSON number | Finite rupee value that may be negative. Used only for reconciliation balances |
| `date` | `"YYYY-MM-DD"` | Local calendar date. Must be a valid calendar date. Used for financial entries |
| `month` | `"YYYY-MM"` | Local calendar month. Boundaries come from one shared domain helper |
| `epoch_ms` | JSON number | UTC instant in milliseconds. Used for event timestamps in existing local keys |
| `iso_ts` | `"…Z"` string | ISO-8601 UTC instant. Used in the backup file envelope |
| `enum<…>` | JSON string | Must be one of the listed values |
| `bool` | JSON boolean | — |
| `int` | JSON number | Must be an integer |

General rules:

- A missing optional column is stored as an **absent key**, not as `null`. The only exceptions are columns marked as nullable below.
- Text fields are trimmed when saved. Validation failures keep the entered form values (PRD FR-02).
- An event timestamp keeps the representation already used by its key: `epoch_ms` locally and `iso_ts` in backups. Do not convert existing values.

---

## 3. Storage Key Catalogue

All key names live in **one module**, `src/lib/storage/keys.ts`. No other file contains key strings (ARCHITECTURE §8.2); a unit test enforces this. Moved there on 2026-11-11 from `FinanceContext`, `backup.ts`, `security.ts`, `onboarding.ts`, `googleAuth.ts`, `month-end-review.ts`, and `BackupContext`.

| Logical table | Storage key | Shape | In Drive backup? |
|---|---|---|---|
| `transactions` | `financial-clarity:transactions` | Array | Yes |
| `categories` | `financial-clarity:categories` | Array | Yes |
| `budgets` | `financial-clarity:budgets` | Array | Yes |
| `recurring_rules` | `financial-clarity:recurring` | Array | Yes |
| `savings_targets` | `financial-clarity:savings-goal` | Object `{ goal, emergency }` | Yes |
| `budget_plans` | `financial-clarity:budget-plans` | Array of `{ month, takeHome, presetId? }` (D12) | Yes (backup v7+) |
| `daily_check_in` | `financial-clarity:daily-check-in` | `YYYY-MM-DD` string, the last "Done for today" (D12). No financial data | No (disclosed exclusion) |
| `reconciliations` | `financial-clarity:reconciliations` | Array | No (disclosed exclusion) |
| `month_reviews` | `financial-clarity:month-end-review:<YYYY-MM>` | One string per month | No (disclosed exclusion) |
| `security_settings` | `financial-clarity:security` | Object, singleton | No (disclosed exclusion) |
| `backup_preferences` | `financial-clarity:backup-prefs` | Object, singleton | No (disclosed exclusion) |
| `drive_folder_cache` | `financial-clarity:backup-folder-id` | String | No |
| `google_profile_cache` | `financial-clarity:google-user` | Object, singleton | No (disclosed exclusion) |
| `app_flags` | `financial-clarity:onboarding-complete`, `financial-clarity:first-run-done` (legacy, read-only), `financial-clarity:connect-drive-banner-dismissed` | String values | No (disclosed exclusion) |
| `storage_meta` | `financial-clarity:storage-version` | Integer. Written by the migration runner | No |
| `sms_import` | `financial-clarity:sms-pending`, `sms-dismissed`, `sms-linked`, `sms-last-scan` | Array, array, object, number (§4.11). Active again since D13; names and shapes unchanged | Yes (`data.sms` block) |
| `quarantine` | `financial-clarity:backup:<key>:<epoch_ms>` | Raw original text | No |

---

## 4. Tables and Columns

### 4.1 `transactions` — financial entries

This table records income, spending, and savings contributions. A **savings contribution** is an `expense` row in a savings category (reserved or user-created, PRD FR-02, §6). It is not a separate type. Since D12, an `income` row in an `expense` or `commitment` category is a **refund** and an `income` row in a `savings` category is **money moved back from savings**; neither is income. No column records this; the category type decides it.

| Column | Type | Null | Description |
|---|---|---|---|
| `id` | `id` | No | **PK** |
| `type` | `enum<income, expense>` | No | Direction of money |
| `amount` | `money` | No | Positive rupees |
| `categoryId` | `id` | No | **FK → `categories.id`** |
| `date` | `date` | No | Financial date (date-only) |
| `note` | string | No (may be `""`) | Free text. Searchable |
| `paymentMethod` | `enum<cash, bank, credit-card, credit-card-payment>` | Yes | If absent, the entry is treated as consumption (legacy rows). `credit-card-payment` is a bill payment and is **excluded** from consumption (PRD §6). Rules about which payment methods are allowed with which transaction type are **deferred** for later planning |
| `merchant` | string | Yes | Optional payee (PRD §9). Set from the SMS payee when an SMS is approved (D13); older values came from the earlier SMS import |
| `savingsCorrection` | `enum<increase, spent, transfer>` | Yes | Confirmed combined-savings correction. Reserved for `_adjustment-savings`; `increase` uses income direction, `spent` and `transfer` use expense direction. Not ordinary income, consumption, or contribution |
| `recurringRuleId` | `id` | Yes | Provenance link to `recurring_rules.id`. Set only by recurring generation |
| `recurringMonth` | `month` | Yes | The occurrence month this generated entry represents. Both occurrence fields are present together or absent together |
| `sourceSmsFingerprint` | string | Yes | Soft link to `sms_import` (§4.11). Written when an SMS is approved as this entry or matched to it (D13), and cleared when a match is undone. One entry holds at most one fingerprint. Never shown in the UI, never exported to CSV |

### 4.2 `categories` — classification and display

| Column | Type | Null | Description |
|---|---|---|---|
| `id` | `id` | No | **PK** |
| `name` | string | No | Display name. Must not be empty |
| `icon` | string | No | Name of a lucide icon in the app's icon set |
| `color` | string | No | `#RRGGBB` category color |
| `type` | `enum<income, expense, commitment, savings, both>` | No | Classification. `commitment` feeds the Commitments metric (PRD §6). Users may create `savings` categories (D12) |
| `group` | `enum<needs, wants>` | Yes | **D12.** Only for `expense` and `both`. Absent means the built-in default: `groceries`, `rent`, `transport`, `health` → needs; `leisure`, `dining`, `other` → wants; any other → needs (`lib/domain/money-groups.ts`). Removed when the type changes to anything else |
| `active` | `bool` | No | **Approved change** (PRD FR-03, D6). If `false`, the category is hidden from new-entry pickers but stays readable on existing records |

**Reserved categories** are recognized by fixed ID. Reserved status is **not stored** as a column, because that would duplicate the fixed ID list.

| Reserved ID | Type | Role |
|---|---|---|
| `savings-goal`, `savings-emergency` | `savings` | Savings contribution buckets (PRD FR-06) |
| `other`, `other-income` | `expense`, `income` | Neutral catch-all categories |
| `_adjustment-missed-spend`, `_adjustment-overlogged` | `expense`, `income` | Month-end reconciliation adjustments. Hidden from every picker |
| `_adjustment-savings` | `both` | Combined savings correction. Hidden from pickers and not attributed to either savings bucket |

### 4.3 `budgets` — monthly category limits

| Column | Type | Null | Description |
|---|---|---|---|
| `id` | `id` | No | **PK** |
| `categoryId` | `id` | No | **FK → `categories.id`** |
| `month` | `month` | No | **MVP-cleanup:** made required. Some legacy rows have no month (§10.2) |
| `limit` | `money` | No | Monthly limit in rupees |

Savings budgets are budgets on reserved savings categories. They are separate from the global savings targets (PRD FR-05, FR-06). **Spent** and **remaining** are always derived and never stored.

### 4.4 `recurring_rules` — scheduled expenses

| Column | Type | Null | Description |
|---|---|---|---|
| `id` | `id` | No | **PK** |
| `description` | string | No | Becomes the `note` of each generated transaction. Must not be empty |
| `amount` | `money` | No | Amount used for each generated transaction |
| `categoryId` | `id` | No | **FK → `categories.id`**. Must be an eligible category (§6.2) |
| `dayOfMonth` | `int` 1–31 | No | Scheduled day. Months without that day use their last calendar day (Approved change, D4) |
| `startMonth` | `month` | No | No occurrence is generated before this month |
| `active` | `bool` | No | `false` means the rule is paused |
| `lastGeneratedMonth` | `month` | Yes | **Generation cursor.** The last month whose occurrence has been *resolved*: generated, skipped because the rule was paused, or already handled. The column name is kept for backup compatibility |

There is no paused-period history table and no suppression list. The cursor and the occurrence key on `transactions` are enough to meet every approved rule (§6.3).

### 4.5 `savings_targets` — two fixed buckets

This is stored as one object (`{ goal: {...}, emergency: {...} }`). Logically, it is a table with exactly two rows.

| Column | Type | Null | Description |
|---|---|---|---|
| `bucket` | `enum<goal, emergency>` | No | **PK**. Implicitly maps to category `savings-goal` or `savings-emergency` |
| `monthly` | `money` or `0` | No | Monthly target. `0` means not set |
| `annual` | `money` or `0` | No | Annual target. `0` means not set |
| `createdAt` | string | Yes | Optional creation date (PRD §9) |

Arbitrary named goals, withdrawals, independent balances, and target dates are **not** modeled (PRD FR-06). Progress is derived from savings-category transactions.

### 4.6 `reconciliations` — month-end balance checks

| Column | Type | Null | Description |
|---|---|---|---|
| `month` | `month` | No | **PK**. The month being reconciled |
| `actualBalance` | `signed_money` | No | Balance the user entered |
| `expectedBalance` | `signed_money` | No | Balance the app computed when the user confirmed |
| `adjustmentTxnId` | `id` | Yes | **Soft FK → `transactions.id`**. The adjustment entry, if one was logged |
| `reconciledAt` | `epoch_ms` | No | When the user confirmed |

`expectedBalance` is a deliberate **point-in-time snapshot**, not duplicated derived data. It records what the user saw when they reconciled. The expected **bank** balance is lifetime-style balance through month end minus tracked combined savings plus the card amount still unpaid. The savings estimate includes contributions and confirmed savings corrections through the month. Older records and their adjustment transactions keep their saved values. A repeated savings reconciliation records only a newly confirmed difference; the existing bank-adjustment repeat behavior remains pending review (D8).

The actual savings balance is not stored separately. A confirmed difference is stored as a dated `_adjustment-savings` transaction. An increase raises tracked savings and lifetime balance; spent or lost reduces both; a transfer to bank reduces savings and raises expected bank cash without changing lifetime balance. These entries are backed up as transactions, are not attributed to either savings bucket, and are not edited as ordinary transactions. They can be removed from Transactions after an explicit warning; existing reconciliation snapshots and bank adjustments remain unchanged. If the bank gap is not confirmed, it remains unresolved.

A month-end **card bill payment** is an ordinary `transactions` row: `type = expense`, `paymentMethod = credit-card-payment`, `categoryId = other`, note "Card bill payment", dated the reviewed month's last day. No new field, key, or schema version is needed; it is excluded from consumption (PRD §6) and lowers the outstanding card amount. Since 2026-11-14 (D11) the same row can be created from the Dashboard card sheet with the date the bill was paid (not in the future). The "Paid with credit card" checkbox writes the existing `paymentMethod = credit-card` value on expenses. Neither change adds a field, key, or schema version.

### 4.7 `month_reviews` — per-month review state

This table uses one key per row: `financial-clarity:month-end-review:<YYYY-MM>`. The value is `"<state>:<epoch_ms>"`.

| Column | Type | Null | Description |
|---|---|---|---|
| `month` | `month` | No | **PK**. Encoded in the key |
| `state` | `enum<completed, skipped, dismissed>` | No | A missing key means `pending` |
| `at` | `epoch_ms` | No | When the state was set |

A completed review does **not** make a month immutable (PRD FR-09).

### 4.8 `security_settings` — app lock (singleton)

The key exists only while a PIN is enabled.

| Column | Type | Null | Description |
|---|---|---|---|
| `pinHash` | hex string | No | SHA-256 of `salt:pin`. **The PIN itself is never stored** |
| `pinSalt` | hex string | No | 16 random bytes from WebCrypto |
| `biometricEnabled` | `bool` | No | Allows biometric unlock. The PIN is always the fallback |
| `lockTimeoutMs` | `int` ≥ 0 | No | How long the app can stay in the background before it locks. Default 30 000 |
| `updatedAt` | `epoch_ms` | No | Last change |
| `failedAttempts` | `int` ≥ 0 | Yes | **MVP-cleanup; implemented 2026-11-06.** Persisted so restarting the app does not reset the cooldown (ARCHITECTURE §9.2). Absent means `0`. Invalid values are ignored, never treated as "lock disabled" |
| `cooldownUntil` | `epoch_ms` | Yes | **MVP-cleanup; implemented 2026-11-06.** Absent means no active cooldown |
| `blockScreenshots` | `bool` | Yes | **Owner decision 2026-12-06 (ADR-0014).** `true` turns on Android `FLAG_SECURE` (screenshots blocked, app hidden in Recents). Absent or any value other than `true` means off. Invalid values are ignored, never treated as "lock disabled" |

### 4.9 `backup_preferences` — Drive backup state (singleton)

| Column | Type | Null | Description |
|---|---|---|---|
| `autoBackupEnabled` | `bool` | No | Default `true` |
| `lastBackupAt` | `epoch_ms` | Nullable | Last successful backup |
| `lastBackupHash` | hex string | Nullable | SHA-256 of the last uploaded data block. Auto-backup skips the upload when this hash is unchanged |
| `lastAutoBackupFailedAt` | `epoch_ms` | Nullable | Last automatic backup failure |
| `lastAutoBackupError` | string | Nullable | Error **category** only. It must not contain tokens, emails, or financial content |
| `signedInEmail` | string | Nullable | **MVP-cleanup: deprecate.** This duplicates `google_profile_cache.email`. Read the email from the profile cache, stop writing this field, and ignore it when reading |

### 4.10 Other app state

| Table | Columns | Notes |
|---|---|---|
| `google_profile_cache` | `id`, `email`, `name`, `imageUrl?` | Display-only cache. **OAuth tokens are never stored** (the plugin manages them). Cleared when Google is disconnected |
| `drive_folder_cache` | Drive folder ID string | Avoids looking up the backup folder again. It is a cache and can be safely dropped. Cleared on disconnect and when a different Google account signs in |
| `app_flags.onboarding-complete` | `"<reason>:<epoch_ms>"` or `"migrated:<reason>"` | Present means onboarding is complete |
| `app_flags.first-run-done` | Legacy string | Read once to migrate older users, then ignored |
| `app_flags.connect-drive-banner-dismissed` | `epoch_ms` string | Dashboard nudge has been dismissed |
| `storage_meta` | `storage-version`: `int` | Highest local migration that has been applied (§10.1). Currently `3` |
| `sms_import` | See §4.11 | Active again since D13 (2026-12-06). Carried in backups. Never silently deleted |
| `quarantine` | Raw text | Original text of a key or record that failed validation. It is never overwritten by normal writes |

### 4.11 `sms_import` — bank SMS waiting for review and handled SMS

**Approved 2026-12-06 (PRD FR-10, D13, [ADR-0013](knowledge-base/decisions/0013-sms-transaction-import.md)).** The four keys below existed before as legacy, read-only keys. They are active again with the **same names and shapes**, so no key is added or renamed, no local migration runs, and the backup schema version does not change. The only addition is the optional `linkKind` column, which older readers ignore.

| Key | Shape | Description |
|---|---|---|
| `financial-clarity:sms-pending` | Array of `ParsedSms`, newest first | SMS waiting for the user's approval. Keeps the full text (`rawBody`) |
| `financial-clarity:sms-linked` | Object: fingerprint → `ParsedSms` | Handled SMS. `linkKind: 'added'` became a new entry (`rawBody` cleared); `linkKind: 'matched'` was linked to an entry already added (text kept so the match can be undone). Items older than 90 days are dropped on the next saved sync |
| `financial-clarity:sms-dismissed` | Array of fingerprint strings | Ignored SMS and automatic duplicates. Only the last 3000 are kept |
| `financial-clarity:sms-last-scan` | `epoch_ms` | Start time of the last **saved** sync; `0` before the first sync. The next sync reads from 2 days before it |

`ParsedSms` columns:

| Column | Type | Null | Description |
|---|---|---|---|
| `smsId` | string | No | Inbox ID reported by Android |
| `fingerprint` | string | No | **PK.** SHA-256 hex of sender, normalised text, and minute. Same fingerprint text as earlier releases, so old ignored fingerprints still apply |
| `senderId` | string | No | Normalised sender header, for example `HDFCBK` |
| `amount` | `money` | No | Positive rupees |
| `direction` | `enum<debit, credit>` | No | Debit becomes an expense; credit becomes income (a refund when `reason` is `refund`) |
| `merchant` | string | Nullable | Payee read from the SMS |
| `accountTail` | string | Nullable | Last digits of the account or card |
| `paymentMethod` | `enum<bank, credit-card, credit-card-payment>` | No | Bank payment, card purchase, or card bill payment |
| `txnRef` | string | Nullable | UPI reference, Ref, RRN, or UTR |
| `timestamp` | `epoch_ms` | No | When the SMS was received |
| `dateISO` | `date` | No | Local date the SMS was received; becomes the entry date |
| `suggestedCategoryId` | `id` | Nullable | First-guess category. Soft reference; a missing or inactive category falls back to `other` or `other-income` |
| `reason` | `enum<purchase, refund, salary, card-payment, transfer, unknown>` | No | What the SMS describes |
| `rawBody` | string | No (may be `""`) | Full SMS text while pending or matched; `""` once added as an entry |
| `linkKind` | `enum<added, matched>` | Yes | Only on `sms-linked` items |

Rules:

- **Approval first.** A sync never writes `transactions` except to set `sourceSmsFingerprint` on an entry it matches with certainty. New entries are written only when the user approves.
- **One-to-one.** One entry holds at most one fingerprint, and one SMS is tied to at most one entry.
- **Validation.** `isValidParsedSms` (`src/lib/storage/schemas.ts`) checks `sms-pending` items and `sms-linked` values (the object key must equal `fingerprint`). `sms-dismissed` must be non-empty strings and `sms-last-scan` a number. Invalid data is quarantined like other keys (§6.1).
- **Never logged.** SMS text and senders are sensitive (§9).

---

## 5. Relationships and ER Diagram

### 5.1 Diagram

```mermaid
erDiagram
    CATEGORIES ||--o{ TRANSACTIONS : "classifies (categoryId)"
    CATEGORIES ||--o{ BUDGETS : "limited by (categoryId)"
    CATEGORIES ||--o{ RECURRING_RULES : "charged to (categoryId)"
    RECURRING_RULES |o..o{ TRANSACTIONS : "generated (recurringRuleId, recurringMonth)"
    TRANSACTIONS |o..o| RECONCILIATIONS : "adjustment (adjustmentTxnId)"
    CATEGORIES ||..|| SAVINGS_TARGETS : "reserved bucket (fixed id)"

    CATEGORIES {
        id id PK
        string name
        string icon
        string color
        enum type
        bool active
    }
    TRANSACTIONS {
        id id PK
        enum type
        money amount
        id categoryId FK
        date date
        string note
        enum paymentMethod "optional"
        string merchant "optional"
        id recurringRuleId "optional, soft FK"
        month recurringMonth "optional"
    }
    BUDGETS {
        id id PK
        id categoryId FK
        month month
        money limit
    }
    RECURRING_RULES {
        id id PK
        string description
        money amount
        id categoryId FK
        int dayOfMonth
        month startMonth
        bool active
        month lastGeneratedMonth "cursor"
    }
    SAVINGS_TARGETS {
        enum bucket PK
        money monthly
        money annual
        string createdAt "optional"
    }
    RECONCILIATIONS {
        month month PK
        signed_money actualBalance
        signed_money expectedBalance
        id adjustmentTxnId "optional, soft FK"
        epoch_ms reconciledAt
    }
    MONTH_REVIEWS {
        month month PK
        enum state
        epoch_ms at
    }
```

Solid lines are enforced references. Dotted lines are **soft references**: the reader must tolerate a missing target. `security_settings`, `backup_preferences`, the caches, the flags, and `storage_meta` are standalone singletons with no relationships.

### 5.2 Reference rules

| Reference | Kind | On delete of the target | Reason |
|---|---|---|---|
| `transactions.categoryId → categories` | Enforced | **RESTRICT**: a used category cannot be deleted. Make it inactive instead | PRD FR-03, D6 |
| `budgets.categoryId → categories` | Enforced | **RESTRICT** | Counts as "used" (PRD FR-03) |
| `recurring_rules.categoryId → categories` | Enforced | **RESTRICT** | Counts as "used" (PRD FR-03) |
| `transactions.recurringRuleId → recurring_rules` | Soft | **NO ACTION**: generated transactions keep the ID after the rule is deleted | PRD FR-07: preserve generated transactions |
| `reconciliations.adjustmentTxnId → transactions` | Soft | **NO ACTION**: the reconciliation keeps the ID; readers show "adjustment removed" | Month-end behavior is under review (D8). No new cascade is introduced |
| `transactions.sourceSmsFingerprint → sms_import.fingerprint` | Soft | **NO ACTION**: deleting the entry keeps the handled SMS record, so the SMS is not offered again | D13: an SMS never becomes an entry twice |
| `savings_targets.bucket ↔ reserved savings category` | Implicit (fixed ID) | Not applicable: reserved categories cannot be deleted | — |

Restore and legacy data can produce an **orphaned `categoryId`**, meaning it points to a category that does not exist. Orphaned references are tolerated when reading and are displayed as an unknown category. The record is **never dropped** and its money **still counts** in totals.

---

## 6. Constraints and Validation

### 6.1 Enforcement layers

| Layer | Enforces | Location |
|---|---|---|
| Form validation (controlled state + the entity validator) | Field formats and ranges. Entered values are kept on error | Sheets and forms |
| Entity validator (TypeScript type guard) | The same rules for storage reads, backup restore, and CSV import. **One validator per entity** | `src/lib/storage/schemas.ts` |
| Domain mutation | Cross-record invariants: uniqueness, references, delete restrictions, eligibility | `src/lib/domain/` |

Invariants are enforced in the **domain mutation**, not only by hiding UI (PRD FR-03, ARCHITECTURE §8.5). A record that fails its schema when read is **quarantined**, never silently dropped (§9.4).

### 6.2 Column and row constraints

| Table | Constraint |
|---|---|
| All tables with an `id` | `id` is a non-empty string and unique within its table. IDs are never reused |
| `transactions` | `amount` > 0, finite, ≤ 1 000 000 000 (the existing calculator limit) |
| `transactions` | `date` is a valid `YYYY-MM-DD` calendar date. Future-dated entries are allowed and are excluded from "through today" metrics by the existing domain rule. No new future-date rule is introduced (PRD §6) |
| `transactions` | `type` is compatible with the category type: `income` needs `income` or `both`, or (D12) `expense`/`commitment` for a refund and `savings` for money moved back from savings. `expense` needs `expense`, `commitment`, `savings`, or `both`. The adjustment categories are exempt; only reconciliation writes them |
| `transactions` | `recurringRuleId` and `recurringMonth` are **both present or both absent**. If present, `type = expense` |
| `transactions` | **New** entries require `categories.active = true`. Editing an existing entry may keep its current inactive category (PRD FR-03, owner-confirmed 2026-11-12) |
| `categories` | `name` is non-empty after trimming. `color` matches `^#[0-9A-Fa-f]{6}$`. `type` is a valid enum value. `active` is a boolean |
| `categories` | **Delete is allowed only if** the category is not reserved **and** no transaction, budget, or recurring rule references it (Approved change, D6) |
| `categories` | **Owner-approved:** reserved categories (savings buckets, `other`, `other-income`, adjustment categories) cannot be made inactive. They must stay usable for their features |
| `categories` | **Owner-approved:** `name` is unique among active categories, ignoring case |
| `budgets` | `limit` > 0, finite, ≤ 1 000 000 000. `month` is a valid `YYYY-MM` |
| `budgets` | **Unique (`categoryId`, `month`)**: one limit per category per month (PRD FR-05) |
| `budgets` | The category type is one of `expense`, `commitment`, `savings`, or `both`. Adjustment categories are excluded |
| `recurring_rules` | `amount` > 0, ≤ 1 000 000 000. `dayOfMonth` is an integer from 1 to 31. `startMonth` is a valid `YYYY-MM`. `description` is non-empty |
| `recurring_rules` | The category type is one of `expense`, `commitment`, `savings`, or `both`, and the category is not an adjustment category. A **new or edited** rule requires an active category. Whether making a category inactive affects an existing active rule is **pending (PRD FR-03)**. That action must not pause or delete the rule |
| `recurring_rules` | `lastGeneratedMonth` only moves forward. Editing a rule **never moves the cursor back** |
| `savings_targets` | Exactly two buckets. `monthly` and `annual` are ≥ 0 and finite |
| `budget_plans` | **Unique `month`** (`YYYY-MM`). `takeHome` > 0 and finite, rounded to paise. `presetId` optional string (D12) |
| `reconciliations` | **Unique `month`**. Balances are finite. `reconciledAt` is a positive integer |
| `month_reviews` | The key suffix is a valid `YYYY-MM`. `state` is a valid enum value |
| `security_settings` | `pinHash` and `pinSalt` are non-empty hex strings. The PIN input matches `^\d{4}$` before hashing. `lockTimeoutMs` ≥ 0 |

### 6.3 Recurring generation invariants

These rules implement PRD FR-07 and D4 using only the cursor and the occurrence key:

| Rule | How the data model guarantees it |
|---|---|
| Generate each occurrence at most once | **Unique (`recurringRuleId`, `recurringMonth`)** across `transactions`. The processor checks this key before inserting |
| Safe after a crash in the middle of a run | Transactions are written **before** the cursor (§7.3). On a re-run, the occurrence key blocks duplicates |
| Short months | The generated `date` is `min(dayOfMonth, lastDay(month))` |
| Nothing before `startMonth` or before the due date | The processor starts at `max(startMonth, cursor + 1)` and stops at the last occurrence whose date is on or before today |
| Skip paused months | Paused rules are not processed. **On resume**, the domain moves the cursor forward to the last month whose occurrence date is **before the resume date**, so those months are never generated |
| Catch up active missed months once | When the app reopens, every due month after the cursor is generated in one commit |
| Never recreate a transaction the user deleted | The cursor has already passed that month, so it is not regenerated. No separate suppression list is kept; the owner decided against permanent suppression (PRD FR-07, 2026-11-12) |

Transactions generated by older app versions have no occurrence key. Their forward cursor normally covers those months; if a prior interrupted write left a transaction without its cursor, the processor uses an exact scheduled-date legacy match once. New generated transactions always carry the stable key.

---

## 7. Queries, Access Paths, and Indexes

### 7.1 Approach

`localStorage` has **no indexes**. At startup, each collection is read and parsed once and held in memory by its context. **In-memory derived indexes** are built by memoized domain selectors and rebuilt when their source collection changes. Nothing derived is persisted. There are **no stored aggregates or materialized totals**, because they would duplicate data and could drift from the PRD §6 definitions.

### 7.2 Real queries and their access paths

| # | Query (screen) | Access path |
|---|---|---|
| Q1 | Find a category by ID for every row, chip, and chart (all screens) | `categoriesById: Map<id, Category>` |
| Q2 | List transactions newest first, plus recent activity (Transactions, Dashboard) | `transactions` sorted by `date` descending, then insertion order |
| Q3 | Monthly income, consumption, savings, net, and commitments (Dashboard, Budgets, Analysis) | `transactionsByMonth: Map<month, Transaction[]>` → shared domain metric functions |
| Q4 | Carry-forward and lifetime balance (Dashboard) | One ordered pass over `transactionsByMonth` → cumulative totals by month, computed in one domain function |
| Q5 | Budget progress, spent, and remaining for a month (Budgets, Dashboard alerts, Analysis) | `budgetsByMonth: Map<month, Budget[]>` joined with Q3 grouped by `categoryId` |
| Q6 | Upsert a budget and copy budgets to the next month (Budgets, Planning, Month-end) | `budgetByMonthCategory: Map<"month\|categoryId", Budget>`. This also enforces the unique (`categoryId`, `month`) constraint |
| Q7 | Can this category be deleted? (Categories) | `usedCategoryIds: Set<id>`, built from the transactions, budgets, and recurring rules collections |
| Q8 | Has this occurrence already been generated? (Recurring processor) | `occurrenceKeys: Set<"ruleId\|month">`, built from transactions |
| Q9 | Transactions for one category in one month (budget drill-down) | Q3 bucket filtered by `categoryId` |
| Q10 | Search by category, note, or amount, filtered by type and date range (Transactions) | Linear scan with Q1 for category names. This is acceptable for one user at current sizes |
| Q11 | Reconciliation or review state for a month (Month-end) | `reconciliations` by `month`. Review state is read directly by its per-month key |
| Q12 | Savings progress (Savings Targets, Dashboard) | Q3 filtered to the reserved savings category IDs |

### 7.3 Write paths that touch multiple keys

The order of writes is chosen so that an interrupted run can always be retried safely.

| Operation | Keys | Order |
|---|---|---|
| Recurring processing | `transactions`, `recurring` | Transactions first (each has an occurrence key), then the cursor |
| Reconciliation with adjustment | `transactions`, `reconciliations` | Adjustment transaction first, then the reconciliation record. Adjustment amounts are rounded to paise (D12) |
| Apply a budget preset (D12) | `budgets`, `budget-plans` | Budgets first, then the plan. Rolled back together on failure |
| Card bill with matched entries (D12) | `transactions` | One write: entries marked as card purchases, untracked card purchase, and the payment |
| SMS sync, approve, ignore, link, undo (D13) | `categories`, `transactions`, `sms-pending`, `sms-linked`, `sms-dismissed`, `sms-last-scan` (only those that change) | One `writeFinanceData` call. Rolled back together on failure. `sms-last-scan` is written last of the SMS keys and only with a successful sync |
| Restore | Every key covered by backups | Snapshot all of them, write all of them, and roll back if any write fails |
| Local migration | The keys it changes, then `storage-version` | The version is written only after all data writes succeed |

Every write follows the **persist-first** flow (ARCHITECTURE §6.2): validate → apply domain rules → write storage → commit to React state only if the write succeeded. Quota errors are shown to the user, along with whether anything was saved.

`writeFinanceData` writes the keys it is given in this fixed order: categories, transactions, smsPending, smsLinked, smsDismissed, smsLastScan, reconciliations, recurring, budgets, budgetPlans, savingsGoal.

---

## 8. Ownership and Authorization

### 8.1 Ownership model

| Aspect | Design |
|---|---|
| Data owner | The device user. There is one dataset per app install |
| Isolation | The Android app sandbox. Other apps cannot read the WebView storage |
| Owner columns | **None.** An `owner_id` column would always hold the same value and would be duplicated data |
| Cloud copy | The user's **own** Google Drive, in a folder the app created, using the `drive.file` scope. The project never sees or stores it |

### 8.2 Authorization rules

| State | Read access | Write access |
|---|---|---|
| Locked | Data may be loaded in memory, but **no financial content is rendered** (ARCHITECTURE §4.3) | Only `security_settings` changes (failed attempts and cooldown) |
| Unlocked, local only | All finance tables | All finance tables through domain mutations |
| Unlocked, Google connected | Above, plus remote backups | Above, plus backup uploads and confirmed restores |
| Change or disable PIN | — | Requires a matching current PIN hash |
| Forgotten-PIN reset | — | After an explicit warning, deletes **every** `financial-clarity:` key. Remote backups are untouched |
| Disconnect Google | — | Clears `google_profile_cache`, `drive_folder_cache`, and the Drive session, even if Google does not confirm the sign-out. **Does not** delete finance tables or remote backups (PRD FR-11) |

Pages and components never access storage directly. **Only the storage layer reads or writes keys**, and **only `FinanceContext` writes finance entities** (ARCHITECTURE §4.1–4.2). This is the authorization boundary inside the app.

### 8.3 Row-level security

**Not applicable in the MVP.** There is no multi-user database engine and there is only one principal. The equivalent controls are:

1. The Android sandbox provides process isolation.
2. The app lock gates rendering.
3. All mutations go through the domain layer.
4. The `drive.file` scope limits the app to files it created.

**Future precondition:** if multi-device sync is ever approved (ARCHITECTURE §10.4), every server table must carry an owner identity verified from a Google ID token. Every table must also have a row-level security policy that limits reads and writes to that owner, enforced in the database and not only in the API. This requires a separate ADR and is not designed here.

---

## 9. Sensitive-Data Handling

### 9.1 Classification

| Class | Data | Handling |
|---|---|---|
| **Financial (high)** | `transactions` (amount, note, merchant, date), `budgets`, `recurring_rules`, `savings_targets`, `reconciliations`, CSV and PNG exports, backup files | Stored only on the device or in the user's Drive. Never logged. Never sent to any diagnostics service |
| **Credential-derived (high)** | `security_settings.pinHash` and `pinSalt` | The PIN itself is never stored. The hash is never logged or exported. Excluded from backups |
| **Personal (medium)** | `google_profile_cache` (email, name, photo URL) | Display only. Excluded from backups. Cleared when Google is disconnected. The photo URL is used only to load the image from Google's photo host (API.md §1.1); nothing else is sent off the device |
| **SMS (high)** | `sms_import` (SMS text, sender, amount, payee, account or card last digits), `transactions.sourceSmsFingerprint` | Stored only on the device and in the user's Drive backup (`data.sms`, D13). Never logged by the app or the native plugin. Fingerprint not shown in the UI or CSV. SMS text is cleared once an SMS is added as an entry |
| **Operational (low)** | Flags, caches, `backup_preferences`, `storage_meta` | `lastAutoBackupError` holds only an error category |
| **Secrets** | OAuth access and refresh tokens | **Never stored** by the app. The auth plugin manages them |

### 9.2 Rules

- **No encryption at rest** in the MVP (PRD FR-11 defers encryption). The UI says that the app lock does not encrypt storage, and that someone with file-system access can brute-force a 4-digit PIN hash (ARCHITECTURE §9.2).
- `android:allowBackup="false"` stays. Android's own cloud backup does not copy finance data.
- **Diagnostics:** none. Crash reporting was removed (D9, 2026-11-12), so no financial or personal data leaves the device except a backup the user sends to their own Drive or a file they choose to share.
- **SMS:** read on the device only through the read-only `SmsInbox` plugin (D13). SMS text never appears in logs, toasts, or error messages.
- **CSV export:** cells that start with `=`, `+`, `-`, or `@` are escaped. Exports are marked as **not a full backup**.
- **Quarantine** keys hold raw financial text. They have the same sensitivity as the original data and are removed by the forgotten-PIN reset.

---

## 10. Migration and Seed Strategy

### 10.1 Local storage migrations

| Rule | Detail |
|---|---|
| Version marker | `financial-clarity:storage-version` (integer). If absent, the version is `0` |
| Timing | At startup, before any context reads data (ARCHITECTURE §6.1) |
| Properties | Ordered, **forward-only**, **idempotent**, and each step is small |
| Atomicity | Snapshot the affected keys → write → roll back on failure. The version is written **last** |
| Failure | Keep the old data unchanged and show a full-screen explanation. Never overwrite data without confirmation |
| No rollback releases | Google Play cannot downgrade an app. A migration must never leave data that the current code cannot read |
| Implementation | `runLocalMigrations` in `src/lib/storage/migrations.ts`, called by `prepareStorage` at startup (ADR 0005). A stored version higher than the app knows is refused with an "Update the app" screen and left unchanged. Each step writes its data and then the version in one rolled-back unit |

Migrations (registered in `src/lib/storage/local-migrations.ts`, ADR 0006):

| Version | Change | Source |
|---|---|---|
| 1 | Add `active: true` to every category that has no `active` value, so existing categories stay usable | Approved change (PRD FR-03, §9) |
| 2 | Make `budgets.month` required. A legacy budget without a month gets the current month, which matches today's behavior when the data loads. If this creates a duplicate (`categoryId`, `month`), keep the row that already had a month and **quarantine** the other one. Never drop it silently | MVP-cleanup |
| 3 | Reserve the savings correction category and metadata. Refuse migration if an older category or transaction already uses the reserved ID; do not overwrite it | Owner-approved savings reconciliation |

These changes need **no migration**, because the fields are optional and a missing value means the default: `transactions.recurringRuleId` and `recurringMonth`, `security_settings.failedAttempts`, `cooldownUntil`, and `blockScreenshots`, and ignoring `backup_preferences.signedInEmail`.

These existing migrations that run when data loads stay as they are:

- **Onboarding:** the legacy `first-run-done` flag, or existing transactions, marks onboarding as complete.
- **Savings targets:** the legacy single-object shape `{ monthly, annual }` is loaded into the `goal` bucket, and `emergency` gets `0/0`.

### 10.2 Backup file versioning

| Version | Change |
|---|---|
| 1 → 2 | `transactions.paymentMethod` added (Existing) |
| 2 → 3 | SMS block added. Older backups get an empty block (Existing) |
| **3 → 4** | Add optional `transactions.recurringRuleId` and `recurringMonth` as a paired occurrence identity. Existing v3 transactions remain valid without either field |
| **4 → 5** | Add `categories.active`, defaulting missing values to `true`, and normalize month-less budgets as described by local migration 2. Implemented 2026-11-12 (ADR 0006); a month-less budget that collides is left out of the restore, and the Drive file keeps it |
| **5 → 6** | Reserve the savings correction category and optional transaction metadata. Existing transactions remain unchanged; refuse an old backup that already uses the reserved ID (ADR 0008) |
| **6 → 7** | Add `data.budgetPlans` (v6 gets `[]`) and optional `categories.group`. Older apps refuse v7 so they never read refunds or money moved back from savings as income (ADR 0012). No local migration is needed: absent `group` and an absent `budget-plans` key keep their defaults |

- A backup with a **newer** schema version is refused with an "update the app" message.
- Older backups are migrated forward step by step, then validated with the same entity schemas.
- v4 and later backups include the SMS block. Since D13 its contents are active: restoring a backup restores the SMS review list and handled SMS. The block keeps its shape (the optional `linkKind` is the only addition), so the backup schema version did not change.

### 10.3 Seed strategy

| Seed | When | Rule |
|---|---|---|
| Default categories (groceries, rent, leisure, transport, health, dining, salary, freelance, investment, plus the reserved categories) | Only when the `categories` collection is **absent or empty** | Fixed slug IDs, all with `active: true` |
| Required reserved categories | **Every load**, idempotent | Add any missing reserved ID. Correct a wrong `type` in place. Never change `name`, `icon`, or `color`. Keep the user's order |
| Savings targets | When the key is absent | Both buckets start at `monthly: 0, annual: 0` |
| Financial records | **Never** | Production builds contain no sample transactions, budgets, or rules. Test fixtures live only in `__tests__/` |

---

## 11. Capacity and Future Scaling

| Concern | Rule |
|---|---|
| Size estimate | A few hundred bytes per transaction, so tens of thousands of records fit within about 5 MB |
| Monitoring | Measure realistic datasets on the reference devices. These devices are pending (PRD §14) |
| Quota exceeded | The write fails visibly. State is not committed. The user is told nothing was saved |
| **SQLite triggers (Future)** | Stored data above about 2 MB, noticeable startup cost, or a need for indexed queries or multi-entity transactions |
| SQLite path | Keep the storage-layer interface. Do a one-time verified copy from `localStorage`. Keep the old keys until the copy is verified. Turn the Q2–Q9 access paths into indexes on (`date`), (`categoryId`, `date`), unique (`categoryId`, `month`), and unique (`recurringRuleId`, `recurringMonth`) |
| Server database | Only if multi-device sync is approved. Requires an ADR, privacy review, Data safety update, and RLS (§8.3) |

---

## 12. Backup and Recovery

### 12.1 Recovery paths

| Path | Covers | Notes |
|---|---|---|
| **Google Drive backup** (optional) | `transactions`, `categories`, `budgets`, `recurring_rules`, `savings_targets`, `budget_plans` (v7+), and the SMS block (`sms_import`, active since D13) | Manual or automatic. Stored in the user's own Drive |
| CSV export and import | Transactions only, with payment method (D12) | **Not a complete backup.** Savings-correction rows are identified in exports and reported as invalid on import; restore them through a full backup |
| Quarantine keys | Raw text of records that failed validation | Lets the data be recovered by hand. Never overwritten |
| Android system backup | **None** (`allowBackup=false`) | Onboarding and the Backup screen say so |

**Excluded from Drive backups** (disclosed, PRD FR-11): reconciliations, review completion, onboarding, lock settings, Google session, and backup preferences.

### 12.2 Backup procedure (existing)

1. Snapshot the covered keys.
2. Build the envelope: `schemaVersion`, `appVersion`, `exportedAt` (`iso_ts`), device info, record counts, and the data block.
3. Compute SHA-256 of the data block. **Automatic** backup is skipped when the hash equals `lastBackupHash`.
4. Compare with the existing Drive backup's transaction count (from its metadata, or by downloading it). If Drive has more transactions, or the file cannot be read, stop: a manual backup asks for confirmation and then saves the old file as `finance-clarity-backup.pre-overwrite-<timestamp>.json` before replacing it (aborting if that copy fails); an automatic backup never replaces it and records a "paused" message.
5. Upload to the app's Drive folder using the `drive.file` scope. A failed upload is never retried automatically.
6. Update `backup_preferences` only after the upload succeeds.

Automatic backups are attempted at most once every 7 days, and only when the data has changed. **Recovery point:** the last successful backup. No recovery-time target is set.

### 12.3 Restore procedure (existing behavior preserved)

1. List and download the backup, then parse it.
2. Refuse a newer schema version. Migrate an older version forward. Validate with the entity schemas.
3. Show a metadata preview: export time, device, and counts. The user confirms that it will **replace** local data.
4. Snapshot the current values of the covered keys, write the restored data, and **roll back everything** if any write fails.
5. Run the required-category seed (§10.3), reload state, and report the result.

After a restore, local `reconciliations` may refer to `adjustmentTxnId` values that are not in the restored transactions. Readers already tolerate this (§5.2).

### 12.4 Destructive operations

| Operation | Effect | Safeguard |
|---|---|---|
| Restore | Replaces the covered tables | Preview, explicit confirmation, rollback on failure |
| Forgotten-PIN reset | Deletes every `financial-clarity:` key, including quarantine | Explicit warning that local data will be deleted. Remote backups are untouched |
| Disconnect Google | Clears profile cache, Drive folder cache, and session only | Local data and remote backups stay |
| Delete any record | Removes one row | Confirmation dialog. Reference rules in §5.2 apply |

### 12.5 Release verification

Before each release, run a representative recovery check (PRD §14.8):

1. Back up a realistic dataset.
2. Reset the app.
3. Restore the backup.
4. Confirm that record counts and the PRD §6 totals match.
5. Confirm that a v3 backup restores correctly after the v4 change.

Backup coverage, encryption, and recovery redesign are **deferred** (D7). Any concrete data-loss defect must still be reported.
