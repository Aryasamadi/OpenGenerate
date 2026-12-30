# OpenGenerate Operations, Deployment & Upgrade Runbook

This guide covers installing, running, backing up, upgrading, migrating databases, and operating OpenGenerate in production across Docker, VPS, PostgreSQL, and Telegram Serverless (`tgcloud`).

---

## 1. Pre-Flight Checklist

Before starting OpenGenerate in production:

1. Generate a persistent 256-bit encryption key and store it safely:

   ```bash
   pnpm --filter @opengenerate/node exec tsx src/cli.ts keygen
   # or with the built CLI:
   node packages/node/dist/cli.js keygen
   ```
2. Configure `.env` from `.env.example` (`BOT_TOKEN`, `SUPER_ADMIN_IDS`, `ENCRYPTION_KEY`).
3. Run the built-in pre-flight diagnostic tool:

   ```bash
   node packages/node/dist/cli.js doctor
   ```

   Confirm every check reports `[OK  ]` (with no `[FAIL]` entries).

---

## 2. Deployment Topologies

### A. Docker Compose + SQLite (Zero-Ops Default — Small to Medium Installs)

```bash
cp .env.example .env
# Edit .env with BOT_TOKEN, SUPER_ADMIN_IDS, ENCRYPTION_KEY
docker compose up -d --build
docker compose logs -f bot
```

- Database persists in the named Docker volume `bot-data` (`/app/data/opengenerate.db`, WAL mode).
- Health check endpoint: `GET http://127.0.0.1:3000/healthz`.

### B. Docker Compose + PostgreSQL 16 (High-Concurrency / Multi-Worker Scale-Out)

```bash
export POSTGRES_PASSWORD="replace-with-strong-password"
DATABASE_URL="postgres://opengenerate:${POSTGRES_PASSWORD}@postgres:5432/opengenerate" \
  docker compose --profile postgres up -d --build
```

- PostgreSQL enables `FOR UPDATE SKIP LOCKED` job claiming, allowing multiple horizontal worker replicas to share one database safely.
- To run a dedicated worker replica without duplicating webhook ingress, set `RUN_MODE=webhook` on web instances (with `WORKER_ENABLED=false` if separating tiers) and `WORKER_ENABLED=true` on worker instances.

### C. Bare-Metal VPS with `systemd` + Webhook TLS (Caddy / Nginx)

1. Build once:

   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   ```
2. Create `/etc/systemd/system/opengenerate.service`:

   ```ini
   [Unit]
   Description=OpenGenerate Telegram Content Automation Platform
   After=network-online.target postgresql.service
   Wants=network-online.target

   [Service]
   Type=simple
   User=opengenerate
   WorkingDirectory=/opt/opengenerate
   EnvironmentFile=/opt/opengenerate/.env
   ExecStart=/usr/bin/node --no-warnings=ExperimentalWarning /opt/opengenerate/packages/node/dist/cli.js start
   Restart=on-failure
   RestartSec=5
   NoNewPrivileges=true
   ProtectSystem=strict
   ReadWritePaths=/opt/opengenerate/data

   [Install]
   WantedBy=multi-user.target
   ```
3. Configure Caddy for automatic HTTPS webhook delivery (`RUN_MODE=webhook`, `WEBHOOK_URL=https://bot.example.com`, `WEBHOOK_SECRET=<random-32-chars>`):

   ```caddyfile
   bot.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

### D. Telegram Serverless (`tgcloud`)

```bash
SUPER_ADMIN_IDS=123456789 ENCRYPTION_KEY="<your-key>" pnpm build:tgcloud
cd packages/tgcloud/tgcloud-out
npx tgcloud login
npx tgcloud push
npx tgcloud migrate
```

See [ADR-0002](adr/0002-telegram-serverless-constraints.md) for honest Telegram Serverless limits.

---

## 3. Backup, Restore & Data Portability

### Online SQLite Backup & Verified Restore

OpenGenerate uses SQLite's `VACUUM INTO` for consistent online snapshots without stopping the bot:

```bash
# Online binary backup while bot is running
node packages/node/dist/cli.js backup ./backups/og-$(date +%F).db

# Stop the bot before restoring, then run integrity-checked restore:
node packages/node/dist/cli.js restore ./backups/og-2026-12-30.db
```

`restore` runs `PRAGMA integrity_check` on the backup file first and automatically creates a `.pre-restore-<ts>` safety copy of the existing database.

### PostgreSQL Native Backup & Restore

```bash
pg_dump --format=custom "$DATABASE_URL" > ./backups/og-$(date +%F).dump
pg_restore --clean --if-exists --dbname="$DATABASE_URL" ./backups/og-2026-12-30.dump
```

### Dialect-Neutral Portable Export / Import (SQLite ↔ PostgreSQL)

Use the built-in SHA-256 integrity-verified portable snapshot CLI to migrate seamlessly between SQLite and PostgreSQL without vendor lock-in:

```bash
# 1. Export from SQLite (preserves AES-256-GCM encrypted credentials; keep ENCRYPTION_KEY identical!)
SQLITE_PATH=./data/opengenerate.db \
  node packages/node/dist/cli.js export ./backups/portable.json

# Optional: export a sanitized copy with all encrypted secrets stripped for staging/debugging
SQLITE_PATH=./data/opengenerate.db \
  node packages/node/dist/cli.js export ./backups/staging.json --redact-secrets

# 2. Import directly into PostgreSQL 16 (automatically runs migrations, verifies SHA-256,
#    imports all tables, and syncs PostgreSQL identity sequences!)
DATABASE_URL="postgres://opengenerate:pass@127.0.0.1:5432/opengenerate" \
  node packages/node/dist/cli.js import ./backups/portable.json --replace
```

Import modes:

- Default (`merge`): inserts missing rows (`ON CONFLICT DO NOTHING`) safely and idempotently.
- `--replace`: clears target tables before restoring a clean point-in-time snapshot.

---

## 4. Zero-Downtime Upgrades & Database Migrations

OpenGenerate migrations (`0001`–`0009`) are strictly additive, forward-only, and idempotent:

1. Take a fresh backup (`cli.js backup` or `pg_dump`).
2. Pull the new release and build (`git fetch --tags && git checkout vX.Y.Z && pnpm install --frozen-lockfile && pnpm build`).
3. Apply migrations explicitly before restarting (or let `start` apply them automatically):

   ```bash
   node packages/node/dist/cli.js migrate
   ```
4. Restart the service (`docker compose up -d --build` or `systemctl restart opengenerate`).
5. Verify `/healthz` returns `{"ok":true}` and inspect **Super Admin → 🩺 System Health** in Telegram.

---

## 5. Operational Troubleshooting

- **System Health shows `CRITICAL` (`overdue queued jobs` or `expired leases`):**
  Verify `WORKER_ENABLED=true` and inspect worker logs. Dead jobs can be inspected, individually retried, bulk retried, or purged directly inside **Super Admin → 🩺 System Health → 💀 Dead Jobs**.
- **AI Provider Circuit Open:**
  OpenGenerate automatically isolates failing providers temporarily (60s–600s depending on error category) and routes traffic to healthy fallback providers. Inspect details in **Super Admin → 🤖 AI Infrastructure → 📊 Health & Usage** and reset circuits once upstream recovers.
- **Discussion-Group Q&A not seeing replies:**
  Promote the bot to administrator in the linked discussion group (or disable Group Privacy via `@BotFather → /setprivacy → Disable`) and tap **🔍 Check Group Access** inside the channel's **💬 Discussion Q&A** screen.
- **Channel post marked `uncertain`:**
  A network timeout occurred after invoking Telegram's send API, so OpenGenerate intentionally refused automatic retry to prevent duplicate posts. Inspect the Telegram channel manually; if not published, use **🔄 Retry Publish** in the Review Queue (recorded in `audit_log`).
