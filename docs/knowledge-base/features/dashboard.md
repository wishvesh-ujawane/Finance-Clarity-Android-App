---
id: feature-dashboard
title: Dashboard screen
date: 2026-06-28
updated: 2026-12-06
status: current
scope: [financial-clarity]
related:
  - ../architecture/financial-clarity.md
  - ./fab.md
  - ./transactions.md
  - ./money-groups-and-plans.md
source-of-truth-files:
  - artifacts/financial-clarity/src/pages/Dashboard.tsx
  - artifacts/financial-clarity/src/components/dashboard/
  - artifacts/financial-clarity/src/context/FinanceContext.tsx
---

# Dashboard screen

## User-visible behavior
Top-level landing screen (layout redesigned 2026-12-06; DESIGN §13.3, §5.25).
Top to bottom: banners, header with month selector, Today card (current month),
balance hero, **Needs attention** cards, **Where did your money go?** ring,
**Spending budget** and **Savings targets** tiles, and **Recent activity**
(latest five entries of the month).

## Entry points
- Route: `/` (default).
- File: [pages/Dashboard.tsx](../../../artifacts/financial-clarity/src/pages/Dashboard.tsx).
- Sections: [components/dashboard/](../../../artifacts/financial-clarity/src/components/dashboard/)
  (`NeedsAttentionStrip`, `OutflowDonutCard`, `SpendingBudgetTile`,
  `SavingsTargetTile`, `RecentActivityCard`). They are presentational; the
  page computes their data from `useFinance()`.

## State & data sources
Reads from [FinanceContext](../../../artifacts/financial-clarity/src/context/FinanceContext.tsx):
`transactions`, `categories`, `budgets`, `recurringExpenses`, `savingsGoal`,
`selectedMonth`, `getTotalIncome`, `getTotalExpenses`, `getBalance`,
`getCarryForward`, `getNetBalanceToDate`, `getOutstandingCardBalance`,
`getSpentForCategory`, `getGroupTotals`, `getBudgetBreakdown`,
`categoryKinds`. Pure helpers: `upcomingRecurring` (`lib/domain/recurring.ts`,
also used by Analysis → Planning), `savingsContributionsBetween` and
`annualSavingsTarget` (`lib/domain/finance-metrics.ts`), `daysBetween`
(`lib/domain/periods.ts`), `spendingBetween` (`lib/domain/money-groups.ts`).

## Interactions
- **Month selector** — changes `selectedMonth` on the context; the rest of the
  app re-reads from it.
- **Balance hero** — lifetime balance, "On your card" chip, a pace strip
  ("Spent ₹X today", "Avg ₹Y/day · N days left"; other months show only the
  average), and four stat tiles (Income, Spending, Carry-forward, {Month}
  balance).
- **Needs attention** — budgets above 75% of their limit (over budget, % used,
  paid, or funded; tap → Budgets with the category highlighted), then the next
  two recurring payments due after today in the current month (tap → Recurring
  expenses). Payments due today are left out; they are already added and shown
  on the Today card.
- **Where did your money go?** — SVG ring plus a legend for Needs, Wants,
  Commitments, and Savings with each share and amount (rows open
  Transactions), total outflow, and card bills paid (opens the card sheet).
  A "% of spending budget" badge appears only when needs or wants budgets exist.
- **Spending budget tile** — needs + wants spent in budgeted categories against
  their limits (same numbers as the Budgets summary), plus spending without a
  budget. Opens Budgets.
- **Savings targets tile** — for Goal Savings and Emergency Fund with a target:
  contributions from 1 January of the selected month's year through the end of
  that month (never past today), net of money moved back, against the yearly
  target (annual, else 12 × monthly). Opens Savings goals.
- **Recent activity** — latest five entries of the month, newest first, each
  with "note · date"; taps open the edit sheet. "View all N transactions"
  opens Transactions.
- **"On your card" chip** (since 2026-11-14, ADR-0010) — shown in the balance
  hero once any card purchase or bill payment exists. Tapping it opens
  [`CardDuesSheet`](../../../artifacts/financial-clarity/src/components/card/CardDuesSheet.tsx):
  "Still to pay" (`getOutstandingCardBalance`), a "Record a bill payment"
  form (`recordCardBillPaymentOn(date, amount)`; amount up to
  `getCardBillPaymentLimit(date)`, date not in the future, busy guard, inline
  and save errors keep the entered values), and the newest 50 card entries
  (tap to edit). Empty state when there are no card entries.
- **FAB** — menu mode via `useDefaultFabMenu`. See [fab.md](./fab.md).

## Edge cases & empty states
- No outflow in the month: the ring card shows "No outflow recorded this month".
- No needs or wants budget: no badge; the tile says "No spending budget for
  {Month}" and links to Budgets.
- No savings target: the tile says "No savings target yet".
- A future year: savings show ₹0 "in {year}".
- No entries: Recent activity shows an empty placeholder.
- Needs attention is hidden when it has no cards.
- Savings progress on Analysis → Planning counts from the target's creation
  date, so it can differ from the Dashboard's calendar-year figure (open
  follow-up).

## Cross-feature dependencies
- [budgets.md](./budgets.md) — surplus / carry-forward logic shared via
  `finance-utils.ts`.
- [categories.md](./categories.md) — donut and recent list rely on category
  colors and icons.
- [month-end-review.md](./month-end-review.md) — Dashboard hosts the
  `MonthEndReviewBanner` above `ConnectDriveBanner`. Banner is visible
  whenever a review is pending and hidden once the user completes it.

## Related changes
- 2026-12-06 — Dashboard redesign (owner request): Needs attention cards, outflow ring, spending budget and savings target tiles, pace strip, flat recent activity. Analysis → Planning now uses the shared `upcomingRecurring`.
