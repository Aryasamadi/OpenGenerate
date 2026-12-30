# OpenGenerate — Product Correction, Legacy Audit & UX Architecture

This document records **Phase 1 (Audit)** and **Phase 2 (UX Architecture)** of the OpenGenerate UX Redesign & Product Correction, preserving all existing user data and working platform capabilities while fixing usability, onboarding, AI configuration, diagnostics, free-plan administration, and deep-link article continuation.

---

## 1. Phase 1 — Current OpenGenerate Audit Summary

### 1.1 Key Usability & Functional Deficiencies Identified

1. **Overcrowded Main Menu & Misleading Labels:**
   - `renderHome` displayed 6 buttons (`My Channels`, `Plans & Wallet`, `Support`, `My Account`, `Language & Settings`, `Help`) plus `Super Admin`.
   - `"Language & Settings"` (`settings`) ONLY changed the interface language — zero other settings existed, and it was duplicated on `My Account`.
   - `setMyCommands` was never invoked, leaving Telegram's `/` command bar empty, and commands `/create`, `/subscribe`, `/profile`, `/lang` were missing.
   - Obsolete `coming_soon_channels` and `coming_soon_subscription` strings lingered in i18n catalogs; several raw English tokens (`Private`, `OFF`, `BYOK`, `Wallet`, `Support/User`, enum status names) leaked into Persian screens.
2. **Overcrowded Channel & Admin Screens:**
   - `renderChannelDetail` had 13 buttons across 7 rows, duplicated Discussion Q&A toggles (`qa:v:<id>` and `ch:qa:<id>`), exposed raw technical IDs and rare Transfer/Archive ops alongside daily editorial controls, and archived channels without confirmation.
   - `renderChannelsList` put `Claim Token` and `Creator Recovery` on Row 2 even for first-time users with zero channels.
   - `ops-screens.ts` contained a broken callback (`ai:hlth` instead of `ai:st`), and `renderAdminDashboard` had 15 buttons including a debug `Test Job` button.
3. **Overly Complex AI Provider Registration:**
   - Clicking `Add Provider` forced users through a 9-button predefined preset wall (including 3 separate "Custom <Adapter> URL" choices).
   - Provider Detail exposed internal routing jargon (`[P100]`, `adapter`, `BYOK`, `Circuit Open`) and lacked a direct **Test Connection** button or **Edit** / **Select Default Model** actions.
   - Super admins were hidden from adding BYOK providers on channels owned by Free-plan users in the UI.
4. **Fragmented & Opaque Testing / Diagnostics:**
   - `runEndToEndTest` required an existing content source or stored item, silently swallowed source fetch errors (`try/catch`), never checked live Telegram channel permissions, never offered a live test post option, and surfaced generic truncated alert popups.
   - `pip:proc` omitted processing errors from its toast summary.
5. **Missing Article Deep-Link Reading & Return to Exact Post:**
   - `PipelineService.sendPostToTelegram` attached no `reply_markup` continuation button, had no opaque deep-link token store, had no private-channel reader authorization check, and did not track or refresh `botUsername` centrally.
6. **Onboarding & Free Plan Configurability Gaps:**
   - New users had no Welcome → `Create Panel` (`/create`) flow.
   - `PlanService.updatePlan` forbade disabling the default Free plan, never enforced `durationDays` for free trials, lacked per-field interactive admin editing, and returned dead-end limit notices without a contextual `/subscribe` upgrade path.

---

## 2. Legacy Reference Comparison (`Aryasamadi/Bot-Official-Telegram-`)

> **Exclusion respected:** Legacy Markdown/HTML formatting (`rich_format.py`, `rich_send.py`, `text_format.py`) is intentionally excluded; OpenGenerate's HTML validator and formatter remain independent.

| Capability                                                                                                                                                      | Status                           | Assessment & Action                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Multi-channel management, ownership transfer & recovery                                                                                                         | **Existing**                     | Preserved & cleaned up under channel settings/ownership sub-menu.                                                                                                                                                                                      |
| RSS/Atom, JSON API, XML Sitemap, HTML ingestion + SSRF guard                                                                                                    | **Existing**                     | Preserved intact.                                                                                                                                                                                                                                      |
| Multi-provider AI with custom Base URLs, searchable paginated Model Explorer, circuit breakers & BYOK                                                           | **Existing**                     | Preserved; registration simplified to Base URL + API Key with auto-protocol detection & Advanced Settings separation.                                                                                                                                  |
| Processing pipeline, quiet hours, review queue, `uncertain` delivery recovery                                                                                   | **Existing**                     | Preserved intact.                                                                                                                                                                                                                                      |
| Linked discussion group AI Q&A                                                                                                                                  | **Existing**                     | Preserved; removed duplicate toggle from Content settings.                                                                                                                                                                                             |
| Super-admin ops (users, tickets, mandatory channels, broadcasts, health/DLQ, reports, UI texts, audit, Stars/wallet/promos/referrals)                           | **Existing**                     | Preserved; fixed broken `ai:hlth` callback & decluttered dashboard.                                                                                                                                                                                    |
| **Article Deep-Link Continuation (`Continue Reading / ادامه مطلب` → full article + `بازگشت به کانال` exact post URL)**                                          | **Missing — Useful (Mandatory)** | **Implementing now:** Opaque 128-bit `art_<token>` links, `article_links` table, edit-in-place pagination, live username self-healing, private-channel `getChatMember` access check, exact post link (`t.me/<user>/<id>` or `t.me/c/<internal>/<id>`). |
| **Direct Deep-Link Entry bypassing onboarding (Scenario A) vs Welcome → `Create Panel` / `/create` (Scenario B)**                                               | **Missing — Useful (Mandatory)** | **Implementing now:** Additive `users.panel_initialized` & `users.free_plan_claimed` CAS flags preserving all existing users.                                                                                                                          |
| **Fully Configurable Free Plan (enable/disable, duration, channels, posts, sources, AI quotas & features)**                                                     | **Partially Implemented**        | **Upgrading now:** Remove deactivation block, enforce free-trial duration via real `subscriptions` row, interactive field-by-field admin editor, contextual `/subscribe` upgrade prompt only when limits are hit.                                      |
| **Simplified Main Menu (`کانال‌های من`) + Telegram `setMyCommands` + Slash Commands**                                                                            | **Partially Implemented**        | **Upgrading now:** Main menu centered on `کانال‌های من`; register EN/FA commands (`/start`, `/create`, `/channels`, `/subscribe`, `/profile`, `/lang`, `/support`, `/help`, `/cancel`).                                                                 |
| **Independent Step-by-Step Channel + AI Diagnostic Flow**                                                                                                       | **Partially Implemented**        | **Upgrading now:** 5-stage diagnostic engine (Permissions → AI Provider/Model → Source/Extraction or built-in sample → AI Generation & Formatting → Optional Live Test Post + optional Technical Details).                                             |
| **Typing indicator (`sendChatAction`) during long AI operations**                                                                                               | **Missing — Useful**             | **Implementing now:** Portable best-effort typing signal before AI diagnostic/test/Q&A calls.                                                                                                                                                          |
| Legacy single-process `fcntl`/`msvcrt` DB lock, Cloudflare D1 mirror, flat `ai_models` credentials, raw `/providers` text CLI, legacy Markdown/HTML `rich_send` | **Obsolete / Excluded**          | **Not migrating:** Superseded by OpenGenerate's portable SQLite/PostgreSQL/`tgcloud` architecture and excluded per specification.                                                                                                                      |

---

## 3. Phase 2 — Simplified UX Architecture

### 3.1 Entry Flows (`/start` & Deep Links)

- **Scenario A (`/start art_<token>`):**
  - Bypasses onboarding, mandatory channel gate, and panel creation.
  - Validates opaque token, checks active/expiry/post status, enforces `getChatMember` membership for private channels, renders complete article with edit-in-place pagination (`art:p:<token>:<page>`) and **`↩️ بازگشت به کانال` / `↩️ Back to channel`** URL button pointing to the exact original channel post.
- **Scenario B (Normal `/start`):**
  1. First-ever user with unset locale → 1-tap Language Picker (`🇮🇷 فارسی` | `🇬🇧 English`).
  2. Mandatory channel gate (only if configured by super admin for the user's locale).
  3. If panel not initialized (`!panelInitialized`, ordinary user with 0 channels & no active subscription) → concise Welcome screen with single primary CTA **`🚀 ساخت پنل` / `🚀 Create Panel`** (`onb:create`, equivalent to `/create`).
  4. Tapping `Create Panel` (or sending `/create`) initializes the panel, atomically claims and activates the configured Free Plan (if enabled), and opens **My Channels** immediately.
  5. Returning users with an initialized panel go directly to the simplified Main Menu.

### 3.2 Navigation Map by Role

#### Ordinary User & Channel Administrator

- **Main Menu (`/start`, `/menu`):**
  - Primary button: **`📢 کانال‌های من` / `📢 My Channels`** (`channels`)
  - _(No cluttered 6-button grid!)_
- **Slash Commands (registered via `setMyCommands` in FA & EN):**
  - `/create` — Initialize panel & open My Channels
  - `/channels` — My Channels
  - `/subscribe` — Current plan, usage, upgrade plans, wallet & referrals
  - `/profile` — Account summary, plan status & referral link
  - `/lang` — Change interface language (accurately named **Language / زبان**)
  - `/support` — Support tickets
  - `/paysupport` — Billing & payment support
  - `/help` — Commands & quick guide
  - `/cancel` — Cancel current prompt
- **My Channels (`channels`):**
  - Channel list (`🟢 Channel Title`), **`➕ افزودن کانال`** (`ch:add`), **`🔑 انتقال یا بازیابی کانال`** (`ch:own` → Claim Token / Creator Recovery).
- **Channel Panel (`ch:v:<id>` — 4 clean rows):**
  - Row 1: **`📝 پست‌ها و صف`** (`pip:l:<id>:p:1`) | **`🧪 تست کامل کانال`** (`pip:e2e:<id>`)
  - Row 2: **`📡 منابع محتوا`** (`src:l:<id>:1`) | **`🤖 هوش مصنوعی`** (`ai:cl:<id>:1`)
  - Row 3: **`⏸️ توقف / ▶️ فعال‌سازی`** (`ch:tog:<id>`) | **`⚙️ تنظیمات کانال`** (`ch:cfg:<id>`)
  - Row 4: **`⬅️ کانال‌های من`** (`ch:l:1`)
- **Channel Settings Hub (`ch:cfg:<id>`):**
  - `📅 زمان‌بندی و انتشار` (`ch:pub:<id>` — includes Auto/Manual, Language, Timezone, Quiet Hours, Continue Reading button toggle)
  - `✍️ محتوا و سبک نگارش` (`ch:cnt:<id>` — Topics, Style, Ad Filter, Signature, AI Instructions)
  - `💬 پرسش‌وپاسخ گروه بحث` (`qa:v:<id>`)
  - `🔄 بررسی دسترسی ربات` (`ch:ver:<id>`)
  - `🔁 انتقال مالکیت` (`ch:trn:<id>`) | `🗑️ حذف کانال` (`ch:arc:<id>` → confirm `ch:arcd:<id>`)
- **AI Provider Setup & Management (`ai:*`):**
  - Add Provider (`ai:a:p` / `ai:a:c:<chId>`):
    - Step 1: Enter **Base URL** (name auto-detected from hostname, or optional `Name | URL`; protocol auto-detected with optional `⚙️ Other Protocol` link).
    - Step 2: Enter **API Key** (auto-deleted from chat) → saves securely → immediately runs live connectivity check → clearly reports success/failure → opens searchable paginated **Default Model Selector** (or manual model input if `/models` unsupported).
  - Provider Detail (`ai:v:<pid>`):
    - Row 1: **`🧪 تست اتصال`** (`ai:test:<pid>`) | **`🎯 انتخاب مدل پیش‌فرض`** (`ai:br:<pid>:1`)
    - Row 2: **`✏️ ویرایش`** (`ai:ed:<pid>`) | **`⏸️ غیرفعال / ▶️ فعال`** (`ai:g:<pid>`)
    - Row 3: **`⚙️ تنظیمات پیشرفته`** (`ai:adv:<pid>`) | **`🗑️ حذف`** (`ai:d:<pid>`)
    - Row 4: **`⬅️ بازگشت`**

#### Super Administrator

- **Main Menu:** `📢 کانال‌های من` + `🛡️ پنل مدیریت کل` (`/admin`).
- **Admin Dashboard (`adm:home`):** Cleanly grouped into Users & Channels, AI & Billing/Free Plan, Tickets & Mandatory Channels, Broadcasts & Health/Reports, UI Texts & Global Automation (with `Test Job` moved under System Health, and broken `ai:hlth` fixed to `ai:st`).
- **Free Plan & Plan Administration (`adm:pv:<id>`):**
  - Interactive per-field buttons to configure: Active/Disabled toggle, Duration (days), Max Channels, Max Sources/Channel, Daily Posts, Daily AI Requests, Private AI toggle, Discussion Q&A toggle, and Price (Stars).

---

## 4. Data Preservation & Migration Safety

- All changes use additive migration `0010_ux_redesign_deeplinks_onboarding` (immutable `0001`–`0009` untouched).
- Existing users who already own channels, hold `channel_admin`/`super_admin` roles, or hold active subscriptions bypass Welcome onboarding automatically.
- All existing callback routes (`ai:ap:*`, `adm:pe:*`, `adm:ping`, `admin:ping`, `ch:clm`, `ch:rec`, `account`, `settings`, `sub`, `sup:l:1`) remain backwards-compatible.
