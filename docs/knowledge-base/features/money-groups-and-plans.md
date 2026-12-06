---
id: feature-money-groups-and-plans
title: Needs, wants, commitments, savings; take-home plans; card bill matching; Today card
date: 2026-12-06
updated: 2026-12-06
status: current
scope: [financial-clarity]
related:
  - ../decisions/0012-money-groups-take-home-card-matching.md
  - ./budgets.md
  - ./dashboard.md
  - ./transactions.md
  - ./categories.md
  - ./month-end-review.md
source-of-truth-files:
  - artifacts/financial-clarity/src/lib/domain/finance-metrics.ts
  - artifacts/financial-clarity/src/lib/domain/money-groups.ts
  - artifacts/financial-clarity/src/lib/domain/budget-plan.ts
  - artifacts/financial-clarity/src/context/FinanceContext.tsx
  - artifacts/financial-clarity/src/components/BudgetPlanPanel.tsx
  - artifacts/financial-clarity/src/components/TodayCard.tsx
  - artifacts/financial-clarity/src/components/card/CardDuesSheet.tsx
  - artifacts/financial-clarity/src/components/RecategorizeSheet.tsx
  - artifacts/financial-clarity/src/components/month-end/MonthlyReviewPicker.tsx
---

# Needs, wants, commitments, savings; take-home plans; card bill matching

Owner decision D12 (2026-12-06), [ADR-0012](../decisions/0012-money-groups-take-home-card-matching.md).

## User-visible behavior

- **Category kinds.** Settings → Categories groups categories as Needs, Wants,
  Commitments, Savings & investments, and Income. Users can create savings
  categories (SIP, investments).
- **Spending = needs + wants.** Dashboard, Navigation, Transactions,
  Analysis, Trends, and the month-end look-back call this "Spending".
  Commitments and savings are shown as outflows ("Where did your money go?").
- **Refunds and money from savings.** Income in the entry sheet has three
  kinds: Income, Refund / payback, From savings. Neither of the last two is
  income.
- **Take-home plans.** Budgets and the month-end Plan ahead step show the
  budget plan panel: take-home, budgeted-by-group strip, preset chips (Max
  saver → More spending), preview, apply with confirmation.
- **Card bill matching.** A bill bigger than the logged card purchases lists
  recent spending with checkboxes; the rest becomes "Untracked card spending".
- **One entry point.** FAB, entry sheet "Card bill" tab, Dashboard chip, and
  the Today card all open the same card sheet.
- **Today card** on the Dashboard (current month): yesterday's entries, today's
  recurring entries, card amount, four quick actions, "Done for today".
- **Bulk move** on Transactions (Select → Change category).
- **Redo review** from Settings → Monthly review.

## State & data sources

- `CategoryKinds` from `categoryKinds(categories)`; exposed as
  `FinanceContext.categoryKinds`.
- `financial-clarity:budget-plans` (`BudgetPlan[]`, in backup v7) and
  `financial-clarity:daily-check-in` (date only, not backed up).
- Context actions: `setTakeHome`, `applyBudgetPlan`, `recordCardBill`,
  `recategorizeTransactions`, `openCardSheet`; selectors `getGroupTotals`,
  `getTakeHome`, `suggestTakeHome`.

## Edge cases

- Commitments above take-home: the preview shows a shortfall; savings,
  needs, and wants are zero.
- A group with no active categories: its amount stays unbudgeted and a hint
  points to Categories.
- A card bill above the logged amount with nothing to tick: the whole gap is
  saved as untracked card spending.
- Mixed money-in and money-out selection can't be moved together.

## Known gotchas

- An income entry in a category whose type was changed to `expense` now reads
  as a refund.
- Pages that call `lib/domain` directly must pass `categoryKinds`; without it
  user savings categories count as spending.
