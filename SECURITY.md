# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately via GitHub Security Advisories on this repository (Security → Advisories → Report a vulnerability). Include reproduction steps, impact, and any suggested remediation. We aim to acknowledge reports within 72 hours.

## Security Design Principles

- **Secrets at rest:** Third-party API keys and source credentials are encrypted using AES-256-GCM (`SecretBox`) with versioned keys for zero-downtime rotation and tenant-bound AAD (`channel:<id>`) to prevent cross-tenant ciphertext replay.
- **Webhook verification:** Incoming Telegram webhooks require `X-Telegram-Bot-Api-Secret-Token` verified with constant-time comparison (`timingSafeEqual`) and bounded request bodies.
- **Update deduplication:** Every `update_id` is claimed atomically in `processed_updates` to prevent replay/double-processing across retries.
- **Log redaction:** The structured logger recursively redacts sensitive field names and Telegram bot token patterns.
- **Container hardening:** The default Docker Compose deployment runs non-root (`uid 10001`), read-only root filesystem, `no-new-privileges`, and `cap_drop: ALL`.

## Telegram Platform Policy Notice (Payments)

Per Telegram's Bot Payments rules for digital goods and services, bots selling subscriptions, AI access, or credits inside Telegram must use **Telegram Stars (`XTR`)**. Any optional manual-receipt flow implemented in later phases is disabled by default and carries an explicit operator warning.
