# OpenGenerate

An open-source, AI-powered Telegram content automation and publishing platform built from a single, runtime-agnostic TypeScript core.

> **Status:** **`v1.1.0` Production Release** — Portable TypeScript core (`@opengenerate/core`), dialect-neutral storage & incremental migrations (`0001`–`0010`), durable lease-based job queue with DLQ recovery, SHA-256 integrity-verified portable data export/import (`SQLite ↔ PostgreSQL 16`), 3-role RBAC, streamlined bilingual (`en`/`fa`) edit-in-place Telegram UI centered on `My Channels`, deep-link full-article reader with exact-post return (`بازگشت به کانال`), zero-preset AI provider setup & searchable Model Explorer, independent 5-stage AI & channel diagnostics, fully configurable Free Plan & Telegram Stars (`XTR`) billing, multi-channel verification & ownership recovery, zero-dependency content ingestion (RSS/Atom/API/Sitemap/HTML) with SSRF guard, automated content processing & quiet-hours publishing, linked discussion-group AI Q&A, Super-Admin flood-safe broadcasts & health/executive dashboards, hardened Docker/VPS runtime, and Telegram Serverless (`tgcloud`) bundler verified in a stripped V8 sandbox.

---

## Architecture

```
packages/
  core/      Runtime-agnostic domain, schema/DDL, portability, job queue, i18n, edit-in-place bot router, WebCrypto SecretBox
  node/      Self-hosted Node.js 22 runtime: SQLite (node:sqlite) & PostgreSQL drivers, HTTP/webhook/polling, worker loop, ops CLI
  tgcloud/   Telegram Serverless adapter & esbuild bundler → ready-to-push tgcloud/ + tgcloud.jsonc
```

`packages/core` is type-checked **without** Node.js or DOM globals (`tsconfig.json` exposes only ES2023 + `crypto.subtle`, `TextEncoder`, `TextDecoder`, `Intl`, `console`) and verified in CI inside a stripped V8 sandbox. That guarantees every feature added to core runs on both self-hosted servers and Telegram Serverless.

---

## Quick Start (Docker / VPS)

```bash
cp .env.example .env
# Generate a 256-bit encryption key and fill BOT_TOKEN + SUPER_ADMIN_IDS in .env
docker compose up -d --build
```

- **Default database:** zero-ops SQLite stored on the `bot-data` volume (WAL mode, online `VACUUM INTO` backups).
- **Scale-out database:** start with the bundled PostgreSQL 16 profile:

  ```bash
  DATABASE_URL=postgres://opengenerate:changeme@postgres:5432/opengenerate \
    docker compose --profile postgres up -d --build
  ```
- **Health endpoint:** `GET http://127.0.0.1:3000/healthz`

## Local Development & Operations CLI

Requirements: Node.js ≥ 22.13, `pnpm` 10+.

```bash
pnpm install
cp .env.example .env        # set BOT_TOKEN and SUPER_ADMIN_IDS
pnpm --filter @opengenerate/node exec tsx src/cli.ts keygen   # paste into ENCRYPTION_KEY
pnpm doctor                 # pre-flight environment, security & DB readiness checks
pnpm dev
```

Useful commands:

- `pnpm typecheck` — runs isolate-strict core check + Node/test check
- `pnpm test` — runs unit, integration, concurrency/load, cross-dialect portability, and stripped-isolate tests
- `pnpm lint` — Biome lint + format check
- `pnpm build` — builds both `packages/node/dist/cli.js` and `packages/tgcloud/tgcloud-out/`
- `node packages/node/dist/cli.js doctor` — pre-flight environment, key, webhook & DB check
- `node packages/node/dist/cli.js backup [path]` — online SQLite backup (`VACUUM INTO`) or portable snapshot
- `node packages/node/dist/cli.js restore <backup.db>` — integrity-checked SQLite restore
- `node packages/node/dist/cli.js export [path] [--redact-secrets]` — SHA-256 verified portable JSON export
- `node packages/node/dist/cli.js import <path> [--replace]` — verify SHA-256 & import into SQLite or PostgreSQL (auto-syncs PG sequences)

## Documentation & Runbooks

- [UX Redesign, Menu Architecture & Legacy Reference Audit](docs/UX_REDESIGN_AND_AUDIT.md)
- [Operations, Deployment, Backup & Upgrade Runbook](docs/OPERATIONS.md)
- [v1.0.0 Security Audit & Threat Model](docs/SECURITY_AUDIT.md)
- [Changelog](CHANGELOG.md)
- [Security Reporting Policy](SECURITY.md)
- [Contributing Guide](CONTRIBUTING.md)
- Architecture Decision Records: [ADR-0001](docs/adr/0001-architecture-and-runtime.md), [ADR-0002](docs/adr/0002-telegram-serverless-constraints.md), [ADR-0003](docs/adr/0003-data-integrity-without-transactions.md)

## Deploying to Telegram Serverless (`tgcloud`)

1. Enable Serverless for your bot in `@BotFather` (note: Telegram Serverless is currently in gated early access).
2. Build the `tgcloud` bundle:

   ```bash
   SUPER_ADMIN_IDS=123456789 ENCRYPTION_KEY="<your-key>" pnpm build:tgcloud
   ```
3. Deploy from `packages/tgcloud/tgcloud-out/`:

   ```bash
   cd packages/tgcloud/tgcloud-out
   npx tgcloud login
   npx tgcloud push
   npx tgcloud migrate
   ```

### Honest Platform Limitations on Telegram Serverless

Because Telegram Serverless runs in a restricted V8 isolate (verified against `core.telegram.org/bots/serverless`, CLI 0.3.0), deployments there carry genuine trade-offs documented in [ADR-0002](docs/adr/0002-telegram-serverless-constraints.md):

- **Undocumented resource ceilings:** Telegram has not published CPU, wall-clock, or SQLite size limits; treat Serverless as suitable for small-to-medium deployments and use Docker/VPS + PostgreSQL for large multi-tenant installs.
- **No runtime secrets/env API yet:** build-time config is emitted into `tgcloud/lib/runtime.js` (git-ignored). Anyone holding the bot's `tgcloud` CLI token can inspect deployed modules.
- **No `AbortController`:** slow outbound HTTP/AI requests cannot be cancelled from user code; recovery relies on platform timeouts and job lease expiry.
- **No incoming public webhooks:** all ingress is Telegram updates (and Mini App endpoints).

---

## Completed Roadmap (`v1.0.0`)

- **Phase 0 (Done):** Monorepo, OSS governance, dialect-neutral schema & migrator, durable lease-based job queue, WebCrypto `SecretBox`, edit-in-place panel UI (`en`/`fa`), Node/Docker runtime, Telegram Serverless bundler, CI & portability guard.
- **Phase 1 (Done):** Identity & RBAC (`user` / `channel_admin` / `super_admin`), user search/filter/pagination, ban/unban with self & bootstrap-admin protection, support ticket threads with localized admin replies, language-scoped mandatory channel membership with KV caching & invalidation, live Persian/English UI text editor with Telegram HTML validation, global automation switch, and paginated audit log viewer.
- **Phase 2 (Done):** Subscription plans & entitlements, atomic daily quota counters, single-statement race-safe wallet ledger, Telegram Stars (`XTR`) checkout / `pre_checkout_query` / `/paysupport` / `refundStarPayment`, internal wallet purchases & refunds, promo codes with atomic usage caps, abuse-resistant referral deep links & first-purchase rewards, and optional manual-receipt review module (off by default with policy notice).
- **Phase 3 (Done):** Multi-channel registration (by `@username`, chat ID, or forwarded post including private channels), live owner/admin & bot-permission verification, real-time `my_chat_member` rights-loss detection and localized owner alerts, per-channel publishing & content/AI settings (timezone, quiet hours, auto/manual mode, topics, language, style, word limits, hashtags, ad-filter, HTML signature, linked discussion-group Q&A toggle), and SHA-256 hashed single-use ownership transfer & creator/admin recovery tokens.
- **Phase 4 (Done):** Zero-dependency pure-JS content ingestion engine supporting RSS 2.0 / Atom 1.0, JSON APIs (configurable path expressions), XML Sitemaps & Sitemap Indexes, and configurable HTML extraction (CSS-subset selectors, OpenGraph, JSON-LD, full-article enrichment); DNS-resolving SSRF-hardened HTTP client with redirect & size guards; AES-256-GCM channel-AAD encrypted credentials with auto-deleting Telegram input; live dry-run Test Run; conditional HTTP `304` caching & exponential failure backoff; two-tier single-statement atomic deduplication (`ON CONFLICT DO NOTHING` + cross-source content fingerprint); and due-source background scheduling on both Node and Telegram Serverless.
- **Phase 5 (Done):** Multi-provider AI infrastructure with full custom `baseUrl` support across OpenAI-compatible, Anthropic, and Google Gemini adapters; optional initial model on API setup with automatic live `/models` discovery, KV-cached paginated & multi-token searchable Model Explorer with auto-detected family filter chips and one-tap enable/disable; AES-256-GCM scoped-AAD encrypted API keys with auto-deleting chat messages; public & private BYOK provider routing; circuit breakers with temporary exclusion & half-open recovery; automatic fallback & malformed JSON repair retry; live ping testing; and 24h/7d health, token & cost telemetry.
- **Phase 6 (Done):** End-to-end content processing & Telegram publishing pipeline: pre-AI blocked keyword filter, channel-aware AI summarization/rewriting/classification/relevance scoring/ad detection, Telegram HTML sanitization & caption/text limit guards, edit-in-place Review Queue (approve, publish now, edit HTML body, reject, soft-delete, recover, retry), auto-publish with IANA timezone & quiet-hours scheduling (including half-hour offsets like `Asia/Tehran`), atomic single-statement publish claim, daily post quota deferral, `429` retry-after rescheduling, `uncertain` delivery state for ambiguous transport failures, and live End-to-End dry-run testing.
- **Phase 7 (Done):** Linked discussion-group AI Q&A: automatic channel-forward indexing & post + full-article context grounding, multi-turn thread follow-ups when replying to bot answers, configurable trigger modes (`reply` vs `mention` / `/ask` / `?` / `؟`), per-user cooldown & per-channel burst protection, channel-owner plan entitlement & atomic daily quota enforcement, prompt-injection boundaries & Telegram HTML sanitization, zero-rebill `429 retry_after` recovery (persisting generated answer before Telegram delivery), live discussion-group permission diagnostics, paginated Q&A history, and private dry-run testing.
- **Phase 8 (Done):** Super-Admin Operations: flood-safe keyset-cursor batched platform announcements (audience segmentation for all users, channel admins, Persian/English locales, or active subscribers; HTML validation & preview before launch; `429 retry_after` cursor checkpointing with zero duplicate messages; mid-flight cancellation; clean blocked/unreachable separation), real-time System Health dashboard (transparent `healthy`/`degraded`/`critical` verdict, overdue queue & expired lease alerts, failing sources, AI circuits, and Dead-Letter Queue inspection/retry/purge + on-demand maintenance), and comprehensive multi-domain Platform Statistics & Executive Report.
- **Phase 9 (Done):** Production hardening & `v1.0.0` release: SHA-256 verified portable JSON export/import engine (`SQLite ↔ PostgreSQL 16` with automatic identity sequence sync & optional secret redaction), `doctor` pre-flight check & integrity-verified SQLite `restore` CLI commands, load/concurrency/priority stress test suite, full security & dependency license audit (`docs/SECURITY_AUDIT.md`), and production operations & upgrade runbook (`docs/OPERATIONS.md`).

---

## License

Licensed under the **GNU Affero General Public License v3.0** (`AGPL-3.0-only`). See [LICENSE](LICENSE).
