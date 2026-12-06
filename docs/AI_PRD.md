# Fiscal Focus AI Assistant — Product Requirements Document (Draft)

**Version:** 0.1 (draft)  
**Created:** 2026-12-06  
**Status:** **Pending review.** Owner requested this draft. Nothing in it is approved.  
**Parent document:** [PRD.md](./PRD.md)  
**Audience, currency, platform:** Same as the parent PRD (individuals in India, INR only, Android)

## 1. Purpose and Authority

This document proposes an optional AI assistant for Fiscal Focus. It collects the scope, rules, risks, and open decisions in one place so the owner can approve, change, or reject them.

- The parent PRD §13 lists "AI assistants" and "financial advice" as **out of scope**. That stays true until the owner records a decision in PRD §15.
- This draft is **not** a source of truth. It is not registered in [AGENTS.md](../AGENTS.md) §1.1, and it does not authorize code, dependencies, network destinations, plugins, permissions, or storage changes.
- If this draft conflicts with the parent PRD, DESIGN, ARCHITECTURE, API, or DATABASE, those documents win.
- On approval, register this document in AGENTS.md §1.1 and §1.3, and update the documents listed in §15.

Labels follow the parent PRD. Every requirement here is **Proposed** unless it is marked as an open decision.

## 2. Problem and Goals

### Problem

Recording and reviewing money takes several taps across several screens. Users can see their numbers, but they do not always know what the numbers mean or what to change. Typing "spent 450 on groceries yesterday" is faster than filling in a form.

### Goals

1. Let the user create, edit, delete, and review transactions in plain language.
2. Help the user set monthly budgets from take-home pay.
3. Explain where money went and suggest practical ways to spend less and save more.
4. Give a clear, short review of any month.
5. Keep every number correct, every change confirmed, and every privacy promise kept.

### Non-goals

- Investment, tax, insurance, loan, or credit product advice or recommendations.
- Bank linking, payments, SMS reading, voice capture, or any feature the parent PRD §13 excludes.
- Replacing existing screens. Every assistant action must also be possible without the assistant.
- A backend, sync, or user accounts (parent PRD §10).

## 3. Guiding Principles

These come from [ARCHITECTURE.md §12](./ARCHITECTURE.md) and are not negotiable in any option.

| # | Principle |
|---|---|
| AI-P1 | **Opt-in.** The assistant is off by default. The app works fully with it off. |
| AI-P2 | **Numbers come from the app, not the model.** Every total, limit, and percentage comes from the shared domain calculations (`lib/domain/`). The model may only explain or summarize them. |
| AI-P3 | **Confirm before any change.** The model proposes; the user confirms; the existing `FinanceContext` action saves. The model never writes to storage. |
| AI-P4 | **Send the least data needed.** Only what a request needs leaves the app, and only with consent. |
| AI-P5 | **Local first.** Prefer an on-device model where it is good enough. |
| AI-P6 | **Offline still works.** Without a network or model, the assistant says so and the rest of the app is unaffected. |
| AI-P7 | **Same rules as the forms.** Assistant proposals pass the same validators and business rules as manual entry. |
| AI-P8 | **Locked means silent.** Nothing is sent or shown while the app is locked. |

## 4. User Stories

| Journey | User story | Expected outcome |
|---|---|---|
| Quick entry | As a user, I want to type "paid 1,200 for electricity today" and have it recorded. | A filled-in entry card appears; I check it and tap Save. |
| Fix entries | As a user, I want to say "move last week's Swiggy entries to Eating out". | A list of matching entries and the new category appears; I confirm. |
| Remove entries | As a user, I want to delete a wrong entry by describing it. | The matching entry is shown with a delete warning; I confirm. |
| Review entries | As a user, I want to ask "what did I spend on fuel in November?" | A short answer with the total from the app and the entries behind it. |
| Spot problems | As a user, I want to know about possible duplicates or odd entries. | A list of flagged entries with the reason; I decide what to do. |
| Budget a month | As a user, I want help setting next month's budget from my take-home pay. | Proposed limits by category, compared with my history; I confirm before anything is saved. |
| Improve finances | As a user, I want to know how to save more. | Two to five specific suggestions, each based on my own numbers. |
| Cut spending | As a user, I want to know where I can spend less. | Categories ranked by how much they grew or exceeded budget, with suggested limits. |
| Review a month | As a user, I want a plain summary of my month. | Income, spending, savings, budget results, card amount, and top changes, in a few short paragraphs. |

## 5. Functional Requirements

### AI-FR-01: Turning the Assistant On

- Off by default. Turned on from Settings.
- Before first use, a consent screen states, in plain language:
  - where the model runs (on the phone or a named cloud provider);
  - exactly which data is sent for each kind of request (§8);
  - that answers can be wrong and are not financial advice;
  - how to turn it off.
- Turning it off stops all model calls at once. Deleting any saved assistant data is a separate, confirmed action.
- If the consent text changes, ask again.

### AI-FR-02: Assistant Screen

- One assistant screen, opened from a clear entry point (location is an open decision, see AI-D8).
- Text input only. Voice capture stays out of scope.
- Suggested starter prompts: "Add an expense", "Review this month", "Help me budget", "Where can I cut back?".
- Answers show which month or date range they cover.
- Every number in an answer is shown with the canonical formatters (`formatAmount`, DESIGN §4.6) from the app's own calculation, not from model text.
- A visible note says that answers may be wrong and that suggestions are not financial advice.

### AI-FR-03: Create Transactions

- The user describes one or more entries in plain language (English first; see AI-D7 for Hindi and Hinglish).
- The assistant fills in type (expense, income, savings, refund, withdrawal), amount, category, date, note, and payment method (including "paid with credit card").
- Missing or unclear fields are asked about, not guessed. Unknown category → ask, offering active categories only (parent D6).
- Each entry is shown as a card that the user can edit, then confirm with Save. Several entries can be confirmed together; the save is all-or-nothing.
- Same validation as the entry sheet: a positive amount rounded to paise, a valid date, an active category of the right kind.

### AI-FR-04: Edit, Recategorize, and Delete Transactions

- The assistant finds entries by description, date, amount, or category, and shows the matches before any change.
- Edits show a before-and-after view.
- Category moves use the existing bulk move rules (D12): no card bill payments, no reconciliation entries, no expense into an income category.
- Deletes use a destructive confirmation that lists every entry to be deleted. If more than one entry matches, the user picks which ones.
- The assistant cannot change anything the UI refuses to change (for example, moving a reconciliation entry or card bill payment to another category).

### AI-FR-05: Review Transactions

- Answer questions such as "how much on food this month?" using the shared selectors, never by re-summing in the model.
- Flag entries for the user to review, using local, rule-based checks:
  - possible duplicates (same amount, category, and date or close dates);
  - unusually large entries compared with that category's history;
  - card purchases that may match a card bill payment;
  - spending in categories with no budget.
- Flags are suggestions only. Nothing changes without AI-FR-04 confirmation.

### AI-FR-06: Set Budgets

- Ask for, or suggest, take-home pay using the existing `suggestTakeHome` helper.
- Propose limits using the existing budget presets and the user's own history (existing helpers such as `suggestBudgetForCategory`).
- Show the proposed limit next to the current limit and recent spending for each category.
- Confirm before overwriting existing limits (parent FR-08). Save through `applyBudgetPlan` or `setTakeHome`.
- Never use carry-forward or savings already held as money available to budget (parent §6, D12).

### AI-FR-07: Improve Finances and Reduce Spending

- Suggestions come from local, rule-based findings first. The model only turns the findings into plain language. Examples of findings:
  - categories over budget, or rising compared with recent months;
  - wants spending growing faster than income;
  - savings contributions below the monthly target;
  - recurring commitments that grew;
  - an outstanding card amount that keeps growing.
- Each suggestion states the numbers it is based on and the period, for example "Eating out was ₹6,200 in November, up from ₹4,100 in October."
- Suggestions are about the user's own spending, budgets, and savings habits only. No investment, tax, insurance, loan, or credit products, and no named third-party products or services.
- No promises of savings. Use "could" and "about", never "will".
- Show "insufficient history" instead of a suggestion when there is not enough data (AGENTS.md §8).
- A suggestion that would change data (for example "lower the Eating out budget to ₹5,000") turns into an AI-FR-06 proposal that needs confirmation.

### AI-FR-08: Monthly Review

- For any month, give a short summary built from the shared metrics: income, spending, commitments, savings contributions, monthly net, budget results by group, top category changes, outstanding card amount, and savings progress.
- Point to the existing Month-End Review for reconciliation and planning. The assistant does not reconcile and does not record adjustments.
- Do not change the Month-End Review flow. Its redesign is a separate pending decision (parent FR-09).

### AI-FR-09: Actions the Assistant May Propose

Only these actions are allowed. Each one runs the existing context action after the user confirms.

| Assistant proposal | App action (API §5.2) | Confirmation |
|---|---|---|
| Add one or more entries | `addTransaction` (or `importTransactions` for a batch, all-or-nothing) | Entry cards with Save |
| Change an entry | `updateTransaction` | Before-and-after view |
| Delete entries | `deleteTransaction` | Destructive confirmation listing each entry |
| Move entries to another category | `recategorizeTransactions` | List of entries and the new category |
| Set take-home pay | `setTakeHome` | Amount and month |
| Set or change budget limits | `applyBudgetPlan`, `addBudget`, `updateBudget` | Old and new limit per category, with an overwrite warning |
| Copy budgets to another month | `transferBudgetsToMonth` | Month pair and an overwrite warning |

**Never allowed through the assistant:** categories (create, edit, delete, activate), recurring rules, savings targets, card bill payments, reconciliation, month-end completion, backup, restore, CSV import or export, Google sign-in, PIN or biometric settings, and Reset all data. These may be added later only by a new owner decision.

### AI-FR-10: Errors, Limits, and States

- **Offline or model unavailable:** say so, keep the typed text, and offer to open the matching screen instead.
- **Failed save:** show the existing context error message; the proposal stays on screen (persist first, AGENTS.md §8).
- **Unclear request:** ask one short follow-up question.
- **Proposal fails validation:** show the reason; never save part of it.
- **User cancels:** return to idle with no error message.
- **Busy:** one request at a time; the Send button goes busy and ignores repeated taps.
- **Usage limits:** if a cloud model limits requests, say when the user can try again.

## 6. Where the Model Runs (Open decision AI-D2)

| Option | What it means | Pros | Cons |
|---|---|---|---|
| **A. On the phone** | Gemini Nano through Android's on-device AI services, or a small open model (for example Gemma) run on the phone | Data stays on the phone; no running cost; fits ARCHITECTURE §12 | Only recent supported phones; weaker understanding and planning; may need a large model download; needs a custom native plugin |
| **B. Cloud model, user's own key** | The app calls a cloud model directly with an API key the user enters | Strongest model; no backend | Financial data leaves the phone; key must be kept in Android Keystore-backed storage; needs internet; the user pays per use |
| **C. Cloud model through a Fiscal Focus server** | A small server holds the key and calls the model | No key on the phone | Breaks "no backend" (parent §10); hosting, cost, and security work for the owner |
| **D. Mixed** | On-phone for summaries and simple entry; cloud (B) only if the user also opts in | Best balance | Two systems to build and test |

**Hard rule for every option:** a developer-owned API key must never be shipped in the app. Anything in the APK or a `VITE_` variable is public (API §10).

**Draft recommendation:** start with the rule-based insights in Phase 0 (§13), then option A or D. Choose option C only if the owner accepts a backend.

## 7. How the Assistant Works (Overview)

1. The user sends a message.
2. The app builds a small context: today's date, the month, active categories, and the totals that the request needs, all from the shared selectors.
3. The model answers with either text or a structured action proposal (AI-FR-09).
4. The app checks every proposal with the shared entity validators and business rules. Anything invalid is refused.
5. The user sees a confirmation card and confirms or cancels.
6. The existing context action saves. React state updates only if the save succeeded.

Model replies are untrusted input, exactly like CSV rows or backup files.

## 8. Data Sent to the Model (Open decision AI-D3)

| Level | Includes | Used for |
|---|---|---|
| **1. Totals only** | Category names, budget limits, and totals by category, group, and month | Monthly review, suggestions, budgeting |
| **2. Entries without text** | Level 1 plus individual entries for the requested period: amount, date, type, category, payment method | Finding, editing, deleting, and reviewing entries |
| **3. Entries with text** | Level 2 plus notes and merchant names | Searching by note or merchant |

- Level 3 needs its own switch, off by default.
- **Never sent:** PIN or PIN hash, Google name, email, photo or tokens, backup files, reconciliation notes, device identifiers, or any data from other apps.
- For on-device models (option A), the same levels apply so that the behavior does not change if a cloud option is added later.

## 9. Privacy, Security, and Compliance

- **Prompt injection.** Notes, merchant names, and imported CSV text can contain text written to look like instructions. Treat them as data only. Because of AI-P3 and AI-FR-09, the model cannot act on them without the user's confirmation.
- **No logging** of prompts, replies, amounts, notes, or keys (AGENTS.md §9). Diagnostics, if ever added, carry error codes only.
- **API key (option B):** stored only in Android Keystore-backed secure storage, never in `localStorage`, backups, CSV, or logs. It can be removed in Settings.
- **Lock:** no requests while locked; the assistant screen is not mounted while locked.
- **Chat history:** not stored by default (AI-D5). If it is stored later, it is sensitive financial data and follows DATABASE §9.
- **Google Play:** update the Data safety form and privacy policy before release. Check Google Play's policy for AI-generated content, including any requirement for a way to report harmful answers (**Pending review**).
- **Financial advice:** India regulates investment advice. The assistant stays within spending, budgeting, and savings habits (AI-FR-07). The exact disclaimer wording needs owner review (AI-D6).

## 10. Data Requirements

| Item | Proposal | Notes |
|---|---|---|
| Assistant settings | On or off, consent version and date, chosen option (§6), data level (§8) | New storage keys. Need DATABASE.md entries, a migration if needed, and a decision on whether backups include them |
| API key (option B only) | Held in secure native storage | Never in app storage or backups |
| Chat history | Not stored (draft default) | See AI-D5 |
| Finance entities | **No change** | The assistant reuses existing entities and actions; no new money model, no schema change |

## 11. Loading, Empty, and Error States

| Context | Loading | Empty | Error and recovery |
|---|---|---|---|
| Turning on | Model check or download progress (option A) | Phone not supported: explain and keep the assistant off | Download failed: retry later; the app is unaffected |
| Sending a request | "Thinking" state; Send button busy | Starter prompts | Offline or timeout: keep the text; offer the matching screen |
| Proposal | Confirmation card | Nothing matched: say so and suggest filters | Validation failed: show the reason; nothing saved |
| Suggestions | Stable layout | Insufficient history | Never show `NaN`, `Infinity`, or a percentage of a zero base |

## 12. Non-Functional Requirements

- **Correctness:** assistant totals always equal the totals shown on Dashboard, Transactions, Budgets, and Analysis for the same period.
- **Responsiveness:** the rest of the app stays usable while a request runs. Target answer times are an open decision (AI-D9).
- **Cost:** no running cost to the owner unless option C is chosen.
- **Accessibility:** the chat and confirmation cards meet DESIGN accessibility rules, including screen-reader labels and large text.
- **Maintainability:** one platform adapter for the model, one context for assistant state, and pure domain helpers for findings, following the layer rules in AGENTS.md §3.2.
- **Testability:** a fake model adapter for unit and component tests. Test with synthetic data only.

## 13. Proposed Phases

| Phase | Scope | Uses a model? |
|---|---|---|
| **0. Rule-based insights** | Local findings for AI-FR-05 and AI-FR-07 shown on Analysis and in the monthly review (related backlog item 2.3, "Smart insights") | No |
| **1. Read-only assistant** | Questions, monthly review, suggestions in plain language (AI-FR-05, -07, -08). No changes to data | Yes |
| **2. Assisted entry** | Create transactions (AI-FR-03) with confirmation | Yes |
| **3. Assisted changes** | Edit, recategorize, delete, and budgets (AI-FR-04, -06) with confirmation | Yes |

Each phase needs its own owner approval. Phase 0 delivers value without any AI decision.

## 14. Success Criteria

- Every number in an answer matches the app's own selectors for the same data (automated tests).
- No data changes without a confirmed action (automated tests).
- Invalid or injected proposals are refused (automated tests with hostile notes and CSV text).
- With the assistant off, or offline, no network calls are made and the app behaves exactly as before.
- A fixed set of sample requests (for example 50, covering each user story) is answered acceptably. The pass threshold is an open decision (AI-D9).
- Manual device checks on at least one supported and one unsupported phone (option A).

## 15. Documents to Update on Approval

| Document | Change |
|---|---|
| [PRD.md](./PRD.md) | §13 scope change and a new §15 decision; §3 and §10 wording about AI and integrations |
| [AGENTS.md](../AGENTS.md) | Register this document in §1.1 and §1.3; update §2 rule 8 |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | §12 AI architecture; the "AI or LLM SDKs" row in §2.3; §18 Future table; §20 governance |
| [API.md](./API.md) | §1.1 allowed destinations (if cloud); §5 new assistant context and model adapter; §10 configuration; §11 data leaving the device |
| [DESIGN.md](./DESIGN.md) | Assistant screen, confirmation cards, consent screen, disclaimer, and new tokens if any |
| [DATABASE.md](./DATABASE.md) | Assistant settings keys and backup inclusion rules |
| Knowledge base | ADRs for the model option, any new dependency or plugin, and any new network destination |
| Release | Privacy policy, Google Play Data safety form, and What's New lines |

## 16. Open Decisions

| ID | Question | Draft default |
|---|---|---|
| AI-D1 | Bring AI into scope at all (parent PRD §13 and §15)? | Undecided |
| AI-D2 | Where the model runs (§6) | Phase 0 first, then A or D |
| AI-D3 | Highest data level allowed (§8) | Level 2; Level 3 behind its own switch |
| AI-D4 | Undo after a confirmed change, given that IDs are never reused (DATABASE) | Confirmation only; no undo in the first release |
| AI-D5 | Store chat history? | No |
| AI-D6 | Wording and placement of the "not financial advice" note | Draft wording in AI-FR-02, to be reviewed |
| AI-D7 | Languages: English only, or also Hindi and Hinglish | English first |
| AI-D8 | Entry point: tab, Dashboard card, FAB option, or Settings | Undecided |
| AI-D9 | Response time targets and the sample-request pass threshold | Undecided |
| AI-D10 | Include assistant settings in Drive backups? | No; consent is asked again after a restore |

## 17. References

- [PRD.md](./PRD.md): §3, §10, §13, §15
- [ARCHITECTURE.md](./ARCHITECTURE.md): §12 AI Architecture
- [API.md](./API.md): §1.1, §5.2, §10, §11
- [AGENTS.md](../AGENTS.md): §1, §8, §9, §10
- [Feature Backlog](./knowledge-base/requirements/20260705-feature-backlog.md): item 2.3
