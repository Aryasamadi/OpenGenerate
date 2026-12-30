# ADR 0003: Financial & Quota Data Integrity Without Multi-Statement Transactions

## Context

Telegram Serverless (`tgcloud`) exposes an SQLite-backed database with `PRAGMA foreign_keys` disabled and no documented multi-statement SQL transaction API (`BEGIN` / `COMMIT` / `ROLLBACK`). At the same time, OpenGenerate runs on PostgreSQL 16 (with multiple concurrent worker processes) and SQLite (self-hosted), and must guarantee strict financial and quota invariants:

- A user's internal wallet balance must **never** go negative, even under concurrent debits.
- Retries and duplicate Telegram updates must **never** double-credit, double-debit, double-activate, double-refund, or double-approve a payment receipt.
- Daily plan quotas and promo code `max_uses` ceilings must **never** be exceeded under concurrent load.

## Decision

Every critical invariant in `@opengenerate/core` is enforced via **single-statement atomic SQL** using only features supported identically by SQLite 3.35+, PostgreSQL 16+, and Telegram Serverless SQLite (`UNIQUE` constraints, `ON CONFLICT ... DO UPDATE ... WHERE ...`, `HAVING`, `RETURNING`).

### Patterns Used

1. **Append-Only Wallet Ledger (`wallet_ledger`)**
   - Each wallet has a strictly monotonic `seq` enforced by `UNIQUE(user_id, seq)` and deduplicated by `UNIQUE(idempotency_key)`.
   - Appends use one `INSERT ... SELECT COALESCE(MAX(seq), 0) + 1, ..., latest_balance + delta FROM wallet_ledger WHERE user_id = ? HAVING latest_balance + delta >= 0 RETURNING *`.
   - Under multi-connection concurrency (PostgreSQL MVCC), simultaneous writers collide on `UNIQUE(user_id, seq)` and retry up to 12 times against the latest `seq` and `balance_after`; if the new balance would be negative, `HAVING` produces 0 rows and rejects the debit cleanly.
2. **Conditional State Transitions (`payment_orders`, `payment_receipts`)**
   - Order finalization uses `UPDATE payment_orders SET status = 'paid', ... WHERE id = ? AND status = 'pending' RETURNING *`.
   - Receipt review uses `UPDATE payment_receipts SET status = ?, ... WHERE id = ? AND status = 'pending' RETURNING *`.
   - Refunds use `UPDATE payment_orders SET status = 'refunded', ... WHERE id = ? AND status = 'paid' RETURNING *` before crediting the internal wallet with `idempotency_key = 'refund_order:<id>'`.
3. **Atomic Daily Quotas (`usage_counters`) & Promo Caps (`promo_codes`)**
   - Daily quotas use `INSERT INTO usage_counters ... ON CONFLICT (user_id, metric, period_key) DO UPDATE SET used = usage_counters.used + excluded.used WHERE usage_counters.used + excluded.used <= ? RETURNING used`.
   - Promo usage caps use `UPDATE promo_codes SET used_count = used_count + 1 WHERE id = ? AND is_active = 1 AND (max_uses IS NULL OR used_count < max_uses)`.
4. **One-Time Referral Rewards (`referral_rewards`)**
   - Enforced by `UNIQUE(referred_user_id)` with `ON CONFLICT (referred_user_id) DO NOTHING RETURNING *` paired with wallet `idempotency_key = 'ref_reward:<referredUserId>'`.

## Verification

Automated tests run 20-way concurrent wallet debits, concurrent receipt approvals, and 10-way concurrent quota consumption against **both** SQLite and real PostgreSQL 16 (via `pg.Pool`), plus stripped-isolate execution for Telegram Serverless.
