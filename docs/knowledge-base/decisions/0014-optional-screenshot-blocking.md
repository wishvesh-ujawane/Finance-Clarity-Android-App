---
id: decision-0014
title: ADR-0014 — Make screenshot blocking (FLAG_SECURE) an opt-in setting
date: 2026-12-06
updated: 2026-12-06
status: accepted
scope: [financial-clarity, security, privacy, database]
related:
  - ../features/security.md
  - ../bugs/20261106-app-lock-exposure.md
source-of-truth-files:
  - artifacts/financial-clarity/src/lib/security.ts
  - artifacts/financial-clarity/src/context/SecurityContext.tsx
  - artifacts/financial-clarity/src/pages/Security.tsx
  - artifacts/financial-clarity/src/lib/screen-security.ts
---

# ADR-0014 — Make screenshot blocking (FLAG_SECURE) an opt-in setting

## Context
On 2026-11-06 the owner decided that Android `FLAG_SECURE` is set whenever the
app lock is enabled (audit F-13, see
[20261106-app-lock-exposure.md](../bugs/20261106-app-lock-exposure.md)). This
blocks screenshots and screen recording, and shows the app blank in the
recent-apps screen. Android sets both with the same flag, so they cannot be
separated. On 2026-12-06 the owner asked to stop blocking screenshots.

## Decision
The owner approved on 2026-12-06 that screenshot blocking becomes an opt-in
setting, **off by default**:

- `security_settings` gets an optional `blockScreenshots` field. Only `true`
  turns it on. A missing or invalid value means off and never disables the lock.
- The Security screen shows a **Block screenshots** switch while the app lock
  is on. `SecurityContext.setBlockScreenshots` saves first and updates state
  only if the save worked.
- `FLAG_SECURE` is set only while the lock is enabled **and**
  `blockScreenshots` is `true`. The native plugin and adapter are unchanged.
- No local migration: the field is optional and a missing value means the
  default (DATABASE §10). No backup schema change: security settings are not
  backed up.

This replaces the 2026-11-06 owner decision in ARCHITECTURE §15.3 and API §3.3.

## Alternatives considered
- **Remove `FLAG_SECURE` entirely.** Smallest change, but no way to get the
  protection back.
- **Opt-in switch, on by default.** Keeps today's behavior for current users,
  but does not meet the request to allow screenshots.
- **Block screenshots but keep Recents hidden.** Not possible with
  `FLAG_SECURE`; Android uses one flag for both.

## Consequences
- Positive: users can take screenshots and recordings of the app again (for
  example to share or keep a record), and can still turn the protection on.
- Negative: by default, balances show in the recent-apps thumbnail, in
  screenshots, and in screen recordings. Existing users with a PIN lose the
  protection on update until they turn the switch on; the What's New line
  says so. The lock screen still keeps content hidden while the app is locked.
- Follow-ups: manual device check in BUILD_ON_HOME_PC.md §9.

## Supersedes / superseded by
Replaces the 2026-11-06 owner decision on Recents/screenshot privacy (recorded
in ARCHITECTURE §15.3 and the 2026-11-06 bug record, not in an ADR).
