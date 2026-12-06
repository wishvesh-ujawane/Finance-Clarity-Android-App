---
id: decision-0012
title: ADR-0012 — Needs, wants, commitments, and savings; take-home budget plans; card bill matching
date: 2026-12-06
updated: 2026-12-06
status: accepted
scope: [financial-clarity, transactions, categories, dashboard, budgets, analysis, month-end, card, csv, backup]
related:
  - ./0008-savings-reconciliation.md
  - ./0010-card-dues-budget-summary-trends.md
  - ../features/money-groups-and-plans.md
source-of-truth-files:
  - docs/PRD.md
  - artifacts/financial-clarity/src/lib/domain/finance-metrics.ts
  - artifacts/financial-clarity/src/lib/domain/money-groups.ts
  - artifacts/financial-clarity/src/lib/domain/budget-plan.ts
  - artifacts/financial-clarity/src/lib/domain/budgets.ts
  - artifacts/financial-clarity/src/context/FinanceContext.tsx
  - artifacts/financial-clarity/src/components/BudgetPlanPanel.tsx
  - artifacts/financial-clarity/src/components/card/CardDuesSheet.tsx
  - artifacts/financial-clarity/src/components/TodayCard.tsx
  - artifacts/financial-clarity/src/lib/backup.ts
  - artifacts/financial-clarity/src/lib/csv.ts
---

# ADR-0012 — Needs, wants, commitments, and savings; take-home budget plans; card bill matching

## Context

On 2026-12-06 the owner reviewed six months of real use (CSV export) and asked
for (decision D12, approved "everything in one go"):

1. Budgets used money already saved. The Budgets strip treated
   "carry-forward + this month's income" as available. Carry-forward keeps
   every savings contribution (PRD §6), so savings looked spendable.
2. Every category should be needs, wants, or savings. Commitments and savings
   must show as money going out but must not count as expenses.
3. Preset chips that budget the month from take-home pay, from most saving to
   most spending, spread automatically over the categories in each group.
4. One uniform way to enter card dues, card bill payments, and transactions,
   and to manage the day at its start.
5. A card bill larger than the logged card purchases (for example ₹1 L paid
   when ₹50 K was logged) must ask which entries were paid by card, with
   checkboxes. Today the app refuses such a payment, so bills were logged as
   "Other" spending.
6. Take-home asked in the monthly review, and a way to redo a monthly review
   from Settings.

The CSV also showed: SIP and investment categories counted as spending (users
could not create savings categories); ₹1.5 L moved back from the Emergency Fund
logged as income; paybacks logged as income; reconciliation amounts stored
with float noise (`372180.52999999985`).

## Decision

1. **Category kinds.** `CategoryKinds` (`finance-metrics.ts`) is built from the
   category list: savings = categories of type `savings` (reserved pair plus
   user ones), outflow = `expense` and `commitment`, commitments =
   `commitment`. Every total takes it through `MetricOptions.kinds`; without
   it only the reserved savings pair counts (old behaviour, kept for tests).
2. **Users may create savings categories.** `addCategory`, `updateCategory`,
   and CSV import no longer turn `savings` into `expense`.
3. **Needs and wants.** `Category.group?: 'needs' | 'wants'` for `expense` and
   `both`. Absent means a built-in default (`money-groups.ts`): groceries,
   rent, transport, health → needs; leisure, dining, other → wants; anything
   else → needs. Categories screen kinds: Needs, Wants, Commitment, Savings,
   Income.
4. **Spending is needs + wants.** Dashboard "Spending", Navigation,
   Transactions, Analysis, Trends, and the month-end look-back use
   `totalDayToDay` (consumption outside commitments). Commitments and savings
   are shown as outflows. Monthly net, carry-forward, lifetime balance, and the
   expected bank balance are unchanged in meaning.
5. **Refunds and money moved back from savings.** No new field: an income
   entry in an outflow category is a refund (lowers that category's spending,
   adds to balances); in a savings category it is a withdrawal (lowers net
   savings, not income, no change to lifetime balance, raises the expected
   bank balance). The entry sheet offers Income / Refund / From savings.
6. **Take-home plans.** New key `financial-clarity:budget-plans`
   (`BudgetPlan { month, takeHome, presetId? }`). Budgets shows what is
   budgeted against the saved take-home; carry-forward and held savings are
   never "available". The monthly review's plan step asks the next month's
   take-home first (suggested from the last plan or last month's income).
7. **Presets.** Five presets (Max saver 40/75 … More spending 10/50: savings %
   of take-home / needs % of spendable). Commitments come first (active
   recurring amounts, else the 3-month average), then savings, then needs and
   wants. Each group is shared over its active categories by the last 3
   months' amounts (equally with no history), rounded to ₹100. Applying shows
   created and replaced limits and saves budgets and the plan in one write.
8. **Card bill matching.** `recordCardBill({ date, amount, markAsCard,
   untracked })` marks ticked entries (`cardMatchCandidates`: unmarked
   spending within 60 days up to the payment date) as card purchases, adds any
   rest as an "Untracked card spending" card purchase in a chosen spending
   category, then saves the payment — all in one write, refused if it still
   exceeds the card amount. The month-end Card bill step keeps its limit.
9. **Uniform entry.** The card sheet is global (`openCardSheet`); the FAB,
   the entry sheet's "Card bill" tab, the Dashboard chip, and the new Today
   card open it. The Today card (daily check-in key
   `financial-clarity:daily-check-in`, a date only) shows yesterday's entries,
   recurring entries added today, and the card amount.
10. **Bulk move.** `recategorizeTransactions(ids, categoryId)` moves entries in
    one write; expenses never move to income categories, card purchases never
    to savings, bill payments and corrections never move.
11. **Redo review.** `MonthEndReviewContext.openFor(month)`; Settings →
    Monthly review lists recent months.
12. **Backup v7.** Adds `data.budgetPlans` (v6 → v7 adds `[]`). Older apps
    refuse v7 so they never count refunds or withdrawals as income.
13. **CSV.** Adds a `Payment method` column; income rows named after a
    spending or savings category import as refunds or withdrawals.
14. **Rounding bug.** Reconciliation and card amounts are rounded to paise
    (`roundMoney`).

## Alternatives considered

- A third reserved "Investments" category instead of user savings categories:
  less code, but the owner's SIP/Invest categories would need moving and the
  Categories kinds would be inconsistent. Rejected.
- A new `kind` field on transactions for refunds/withdrawals: explicit, but a
  schema migration for every entry. Rejected; the category already says it.
- Opening card due as a separate non-spending entry: needs special rules in
  every balance. Replaced by "untracked card spending" in a chosen category.
- Classic 50/30/20 with commitments inside needs: for the owner it leaves
  about ₹7 K for groceries and bills. Offered as presets on top of
  commitments-first instead.

## Consequences

- Positive: budgets can no longer spend savings; SIPs and emergency-fund moves
  stop distorting spending and income; card bills reconcile with the entries
  behind them; one entry point for every money movement.
- Negative: "Spending" changes meaning on existing screens (it was
  consumption including commitments). An income entry in a category whose
  type was later changed to `expense` becomes a refund. Presets round each
  category to ₹100, so totals can differ from the group amount by a few
  hundred rupees.
- Follow-ups: device check of the Today card, card match list, and preset
  chips at 130% font size; CSV clean-up of the owner's history in a separate
  session (bulk move helps).

## Supersedes / superseded by

Amends [ADR-0010](./0010-card-dues-budget-summary-trends.md) decisions 2–4
(card payments above the logged amount; budget summary groups) and
[ADR-0008](./0008-savings-reconciliation.md) (withdrawals from savings can now
be entered directly, in addition to month-end corrections).
