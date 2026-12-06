# Fiscal Focus

Fiscal Focus is an offline, single-user personal-finance tracker for Android, built for people in India. It records income, spending, and savings in Indian rupees (INR), plans monthly budgets, tracks recurring expenses, and explains where the money goes. All data stays on the phone. Google Drive backup is optional.

The app records and analyzes your own entries. It does not make payments, link to bank accounts, or give financial advice.

| | |
|---|---|
| App name | Fiscal Focus |
| Android package | `com.bytetobrain.fiscalfocus` |
| App version | `1.0.0` |
| Platform | Android (min SDK 24, target SDK 36) |
| Stack | Vite + React 19 + TypeScript + Tailwind CSS, packaged with Capacitor 8 |
| Backend | None. Data lives in on-device storage |
| Currency | INR only |

> The repository and workspace folder still use the earlier working name "Financial Clarity" (`artifacts/financial-clarity`, `@workspace/financial-clarity`, the `financial-clarity:` storage prefix). These names are frozen on purpose so that stored data and backups keep working. The user-facing name is **Fiscal Focus**.

---

## Contents

- [Screenshots](#screenshots)
- [Features](#features)
- [How the money is counted](#how-the-money-is-counted)
- [Privacy and security](#privacy-and-security)
- [Repository layout](#repository-layout)
- [App architecture](#app-architecture)
- [Getting started](#getting-started)
- [Scripts and checks](#scripts-and-checks)
- [Building the Android app](#building-the-android-app)
- [Testing](#testing)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Out of scope](#out-of-scope)

---

## Screenshots

| Dashboard | Entry sheet | Transactions |
|---|---|---|
| ![Dashboard](docs/Screenshots/2026-12-06-01-dashboard.png) | ![Entry sheet with a refund](docs/Screenshots/2026-12-06-02-entry-sheet-refund.png) | ![Transactions](docs/Screenshots/2026-12-06-04-transactions.png) |

| Budgets | Analysis | Month-end review |
|---|---|---|
| ![Budgets](docs/Screenshots/2026-12-06-09-budgets.png) | ![Analysis overview](docs/Screenshots/2026-12-06-10-analysis-overview.png) | ![Month-end look back](docs/Screenshots/2026-12-06-16-month-end-look-back.png) |

More screenshots are in [docs/Screenshots/](docs/Screenshots/). All screenshots use synthetic data.

---

## Features

### Screens

| Route | Screen | What it does |
|---|---|---|
| `/` | Dashboard | Today card, period selector, balance with the "On your card" amount, pace strip (days left), "Needs attention" cards for budgets and the next recurring payments, outflow ring (needs / wants / commitments / savings), spending budget and yearly savings target tiles, latest five entries |
| `/transactions` | Transactions | Search and filter history; add or edit entries (Expense, Income with Refund and From savings, Save, Card bill) with a built-in calculator and Indian comma grouping; "Paid with credit card"; select several entries and move them to another category; delete with confirmation |
| `/budgets` | Budgets | Take-home pay plan with preset chips, monthly limit per category, shared budget summary, "Copy to next month" with a list of every limit that will be overwritten |
| `/analysis` | Analysis | Overview, Planning (safe-to-spend, projections that say "Insufficient history" when data is thin), and Trends (category changes, top-5 category trend); drill-downs; share as image |
| `/settings` | Settings | Hub for the pages below, plus Monthly review for any recent month |
| `/settings/profile` | Profile | Google name, email, and photo (read-only), sign in, Disconnect, link to Security |
| `/settings/security` | Security | Optional PIN (stored only as a salted hash) and biometric unlock, escalating cooldown, screenshots blocked while the lock is on |
| `/settings/categories` | Categories | Category kinds Needs, Wants, Commitment, Savings, and Income; active/inactive status; used categories cannot be deleted |
| `/settings/recurring` | Recurring expenses | Monthly rules with pause and resume; due entries are created once, with short-month handling |
| `/settings/savings` | Savings goals | Goal Savings and Emergency Fund targets and progress |
| `/settings/backup` | Backup & restore | Google Drive backup and restore with a preview, CSV import and export |
| `/settings/sms-import` | SMS import | Read-only import of bank SMS. Nothing is added until you approve it; entries you already added are matched, and duplicates are skipped |
| `/settings/changelog` | What's New | Dated release notes inside the app |

Also included: onboarding (start locally or restore from Drive), a lock screen, the Month-End Review flow (look back, card bill, reconcile, plan ahead), a speed-dial add button, storage error screens, and a Not Found page.

### Highlights

- **Works offline.** Entry, history, budgets, and analysis need no sign-in and no network.
- **Persist first.** A change is shown as saved only after it is written to storage. Failed writes roll back and keep what you typed.
- **One source for every number.** Each financial metric has exactly one implementation, so the same total matches on every screen.
- **Safe recurring entries.** Each occurrence has a stable key, so repeated runs never create duplicates.
- **Credit card aware.** Card purchases count as spending once; paying the card bill does not count them again.
- **Recoverable.** Corrupt stored data is quarantined, not silently dropped. Backups from older app versions (v1–v6) still restore; newer backups are refused.

---

## How the money is counted

These definitions come from [PRD §6](docs/PRD.md). The app uses the same words on every screen.

| Term | Meaning |
|---|---|
| Income | Income entries in income categories. Refunds and money taken back from savings are not income |
| Spending | Consumption in needs and wants categories, after refunds |
| Commitments | Consumption in commitment categories (for example rent or loan EMIs). An outflow, but not spending |
| Savings contributions | Entries in savings categories, minus money moved back out of savings |
| Monthly net | Income minus consumption minus savings |
| Carry-forward | Running balance from all months before the selected month |
| Lifetime balance | Running balance through today |
| Available to budget | The month's take-home pay. Carry-forward and savings are never counted as available |
| Outstanding card amount | Card purchases minus card bill payments, never below zero |

Amounts are positive rupee values; the entry type gives the direction. Dates are local `YYYY-MM-DD` dates and months are `YYYY-MM`.

---

## Privacy and security

- **No server.** There is no backend, account system, analytics, or crash reporting. The app sends no diagnostics.
- **Limited network use.** The only remote service is Google (sign-in, profile photo, and Drive). Drive access uses the `drive.file` scope, so the app sees only the files it created.
- **Android permissions:** `INTERNET`, `USE_BIOMETRIC`, `USE_FINGERPRINT` (Android 9 and below), and `READ_SMS` for the optional SMS import. SMS are read on the phone only and are never sent anywhere except inside your own Drive backup.
- **Android system backup is off** (`android:allowBackup="false"`).
- **App lock.** While locked, financial content is not rendered at all.
- **Safe imports.** Backup and CSV files are size-checked, validated, previewed, and need confirmation before anything changes. CSV export escapes cells that start with `=`, `+`, `-`, or `@`.
- **No secrets in the repository.** Keystores, `keystore.properties`, `google-services.json`, and real `.env` values are never committed. Anything prefixed `VITE_` ends up in the public bundle, so the client holds no secrets.

> **Google Play note:** Google Play restricts the `READ_SMS` permission. A Play release may need a Permissions Declaration Form and may be rejected. See [ADR-0013](docs/knowledge-base/decisions/0013-sms-transaction-import.md).

---

## Repository layout

```text
.
├── AGENTS.md                      Rules for coding agents (process, code, change discipline)
├── package.json                   Workspace root (pnpm only)
├── pnpm-workspace.yaml            Workspace packages, version catalog, supply-chain policy
├── tsconfig.base.json             Shared TypeScript settings
├── .github/workflows/ci.yml       CI on pull requests
├── artifacts/
│   └── financial-clarity/         The app (the only workspace package)
│       ├── src/                   React source (see "App architecture")
│       ├── e2e/                   Playwright end-to-end tests
│       ├── public/                Static assets
│       ├── android/               Capacitor Android project (Gradle)
│       ├── capacitor.config.ts    App ID, name, Google Auth plugin settings
│       ├── vite.config.ts         Vite and Vitest configuration
│       └── playwright.config.ts   Playwright configuration
├── docs/                          Product, design, architecture, API, data docs and guides
│   ├── knowledge-base/            Decisions (ADRs), features, bugs, history
│   ├── audits/                    Dated audit reports
│   ├── manuals/                   Feature manuals
│   └── Screenshots/               App screenshots (synthetic data)
└── scripts/                       Android build helpers (PowerShell)
```

---

## App architecture

The app source is in [artifacts/financial-clarity/src](artifacts/financial-clarity/src). Layers depend **downward only**:

| Layer | Location | Role |
|---|---|---|
| App shell | `main.tsx`, `App.tsx` | Start-up, routing (`wouter`), providers |
| Pages | `pages/` | One file per route |
| Components | `components/` | Feature folders and `ui/` primitives (Radix-based) |
| State | `context/` | `FinanceContext`, `SecurityContext`, `BackupContext`, `MonthEndReviewContext`, `FabContext`, `SmsImportContext` |
| Domain | `lib/domain/` | Pure logic: `finance-metrics.ts`, `periods.ts`, `budgets.ts`, `recurring.ts`, `analysis.ts`, `sms/` |
| Storage | `lib/storage/` | The only code that touches `localStorage`: key catalogue, type-guard validators, persist-first writes with rollback, migrations, start-up checks and quarantine |
| Platform | `lib/platform/` | The only code that calls Capacitor plugins or Google APIs |

Key rules (full detail in [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [AGENTS.md](AGENTS.md)):

- Pages and components never import `localStorage`, `@capacitor/*`, or Google modules.
- Only `FinanceContext` writes finance entities.
- Money formatting goes through `lib/format.ts`; date and month math through `lib/domain/periods.ts`.
- Untrusted data (storage reads, backups, CSV rows, plugin results, Drive responses) is validated at the boundary with shared type guards.
- Storage and platform calls return typed results instead of throwing.

**Data versions:** local storage version 3 (forward-only, idempotent migrations) and backup schema v7. See [DATABASE.md](docs/DATABASE.md).

---

## Getting started

### Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 24+ | Everything |
| pnpm | 10 (pinned in `packageManager`) | Everything. npm and yarn are blocked |
| JDK | 21 | Android builds (Capacitor 8 needs 21; Gradle 8.14 cannot run on 25+) |
| Android SDK | Platform 36, build tools, platform-tools | Android builds |

Enable pnpm through Corepack:

```powershell
corepack enable
corepack prepare pnpm@latest --activate
```

### Install and run in the browser

```powershell
git clone https://github.com/wishvesh-ujawane/Finance-Clarity-Android-App.git
cd Finance-Clarity-Android-App
pnpm install
pnpm --filter @workspace/financial-clarity run dev
```

Open the address that Vite prints (port 5173 by default). Use the browser's device toolbar to view a phone layout. Native features (biometrics, file sharing, SMS import, Google sign-in) report "unsupported" in the browser; the rest of the app works.

> **Supply-chain policy:** `pnpm-workspace.yaml` sets `minimumReleaseAge: 1440`, so pnpm refuses package versions published less than one day ago. Do not disable it.

---

## Scripts and checks

Run from the repository root.

| Command | What it does |
|---|---|
| `pnpm --filter @workspace/financial-clarity run dev` | Start the Vite dev server |
| `pnpm --filter @workspace/financial-clarity run test:run` | Run the Vitest unit and component tests once |
| `pnpm --filter @workspace/financial-clarity run test` | Run Vitest in watch mode |
| `pnpm --filter @workspace/financial-clarity run lint` | ESLint (0 errors required) |
| `pnpm --filter @workspace/financial-clarity run test:e2e` | Playwright end-to-end tests, including axe accessibility checks |
| `pnpm run typecheck` | Type-check the whole workspace (required before any change is done) |
| `pnpm run build` | Type-check, then build the web assets into `artifacts/financial-clarity/dist/public` |

**CI:** [.github/workflows/ci.yml](.github/workflows/ci.yml) runs on every pull request: frozen-lockfile install, typecheck, Vitest, and the web build. It does not build the APK or run Playwright.

---

## Building the Android app

Quick path for a debug APK, installed on a connected phone if one is found:

```powershell
.\scripts\build-debug-apk.ps1
```

Manual steps:

```powershell
pnpm --filter @workspace/financial-clarity run build
cd artifacts\financial-clarity
npx cap sync android
cd android
.\gradlew assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

| Output | Path (under `artifacts/financial-clarity/android/app/build/outputs/`) |
|---|---|
| Debug APK | `apk/debug/app-debug.apk` |
| Release APK | `apk/release/app-release.apk` |
| Release AAB (Google Play) | `bundle/release/app-release.aab` |

If the build breaks, run `.\scripts\clean-build.ps1` to clear Gradle caches and rebuild.

Full guides:

- [BUILD_AND_DEPLOY.md](docs/BUILD_AND_DEPLOY.md): environment setup, debug and release builds, signing, troubleshooting.
- [BUILD_ON_HOME_PC.md](docs/BUILD_ON_HOME_PC.md): step-by-step build on a fresh PC, Google Drive setup for your own signing key, moving data between differently signed builds, and a phone checklist.

> Keep the release keystore and its passwords outside the repository. Before giving an APK or AAB to anyone, check that every app change since the last release has a line on the What's New screen.

---

## Testing

| Level | Tool | Location |
|---|---|---|
| Unit and component | Vitest + React Testing Library (jsdom) | `__tests__/` folders next to the code |
| End-to-end and accessibility | Playwright + axe (WCAG 2.1 AA), layout checks at 320, 360, and 412 px | [artifacts/financial-clarity/e2e](artifacts/financial-clarity/e2e) |
| On device | Manual checklist | [docs/testing.md](docs/testing.md) ("Release verification") |

Tests cover every PRD §6 metric, period boundaries, recurring rules (short months, leap years, pause and resume, catch-up, no duplicates), category rules, budget copying, storage failures, quarantine, migrations, and restoring older backups. Tests use synthetic data only.

---

## Documentation

| Document | Covers |
|---|---|
| [docs/PROGRESS.md](docs/PROGRESS.md) | Current state, versions, open items. Start here |
| [docs/PRD.md](docs/PRD.md) | Product scope, requirements, financial definitions, owner decisions |
| [docs/DESIGN.md](docs/DESIGN.md) | UX, design tokens, components, accessibility, terminology |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, data flow, security, error handling, testing, deployment |
| [docs/API.md](docs/API.md) | Internal contracts, Google Sign-In and Drive, backup and CSV formats, allowed network destinations |
| [docs/DATABASE.md](docs/DATABASE.md) | On-device data model, storage keys, migrations, sensitive data |
| [AGENTS.md](AGENTS.md) | Working rules for coding agents and contributors |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | Proposed implementation order (guidance only) |
| [docs/testing.md](docs/testing.md) | Test register and release verification |
| [docs/knowledge-base/](docs/knowledge-base/) | Decisions (ADRs), feature records, bugs, history |
| [docs/AI_PRD.md](docs/AI_PRD.md) | Draft proposal for an AI assistant. Pending review, not approved |

When documents disagree, the order of authority is PRD → DESIGN → ARCHITECTURE → API → DATABASE.

---

## Contributing

Read [AGENTS.md](AGENTS.md) before changing anything. In short:

- Branch from an up-to-date `main`: `feature/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`, or `refactor/<slug>`. Never commit directly to `main`.
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Use pnpm only, and commit `pnpm-lock.yaml` with any manifest change. New dependencies, permissions, network destinations, or OAuth scopes need owner approval.
- Add or update tests for every behavior change; a bug fix includes a test that fails without it.
- Every change a user can notice adds a line to the What's New screen (`src/lib/changelog.ts`).
- Update the related documents in the same change.
- Never commit secrets, and use synthetic data in tests and screenshots.

---

## Out of scope

The following are deliberately not part of this app (see [PRD §13](docs/PRD.md)): a backend or cloud sync, bank linking or payments, multiple currencies or separate account ledgers, shared households, investment trading, tax filing, financial advice, AI assistants, widgets, iOS, and a public web release.
