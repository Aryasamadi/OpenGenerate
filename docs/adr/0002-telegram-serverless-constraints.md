# ADR 0002: Designing Around Verified Telegram Serverless Constraints

## Context

Verified against `https://core.telegram.org/bots/serverless` (Dec 8, 2026 revision, CLI 0.3.0) and `@grammyjs/tgcloud` runtime declarations.

## Constraints & Mitigations

| Constraint                                                                                   | Design Decision                                                                                                            |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Only ES modules + `sdk` imports; no npm at runtime                                           | `packages/tgcloud` bundles `core` + adapter via `esbuild` into `tgcloud/lib/adapter.js` and validates imports in CI.       |
| Missing globals (`setTimeout`, `URL`, `Buffer`, `process`, `AbortController`, `atob`/`btoa`) | `tsconfig.json` strips Node/DOM types in `core`; CI runs the real bundle inside a stripped `node:vm` context.              |
| SQLite with `PRAGMA foreign_keys` OFF (`.references()` throws)                               | No FKs in the portable schema; referential integrity enforced in repositories + periodic cleanup jobs.                     |
| No documented SQL transaction API                                                            | Every critical invariant (update dedupe, job claiming, future wallet ledger) is designed as a single atomic SQL statement. |
| `tasks.enqueue` is at-most-once, max 24h delay, no cancel/list, no retries                   | Durable `jobs` table is the source of truth; `tgcloud` tasks & a 1-minute cron schedule are only a wake-up pump.           |
| No secrets/env API yet                                                                       | Build-time generated `tgcloud/lib/runtime.js` (git-ignored). Documented honestly as an operator trade-off.                 |
| Undocumented CPU/DB limits & no DB export tool                                               | Keep each job step small and resumable; recommend Docker/VPS + PostgreSQL for large multi-tenant deployments.              |
