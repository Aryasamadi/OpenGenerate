export const en = {
  // Language names
  lang_name_en: '🇬🇧 English',
  lang_name_fa: '🇮🇷 فارسی',

  // Onboarding
  onboarding_title: '👋 <b>Welcome to OpenGenerate</b>',
  onboarding_body:
    'AI-powered Telegram content automation and publishing.\n\nChoose your preferred language to continue:',
  lang_saved: 'Language updated to English.',

  // Home
  home_title: '✈️ <b>OpenGenerate</b>',
  home_greeting: 'Hello, {name}.',
  home_subtitle:
    'Manage your Telegram channels, content sources, AI workflows, and publishing schedules from one place.',
  home_role_admin: '🛡️ Role: <b>Super Administrator</b>',
  home_role_channel_admin: '📢 Role: <b>Channel Administrator</b>',
  home_role_user: '👤 Account: <b>Standard</b>',

  // Common buttons
  btn_channels: '📢 My Channels',
  btn_subscription: '⭐ Plans & Wallet',
  btn_support: '💬 Support',
  btn_account: '👤 My Account',
  btn_settings: '⚙️ Language & Settings',
  btn_help: '❓ Help',
  btn_admin: '🛡️ Super Admin',
  btn_back_home: '⬅️ Main Menu',
  btn_back: '⬅️ Back',
  btn_cancel: '❌ Cancel',
  btn_skip: '⏭️ Skip',
  btn_refresh: '🔄 Refresh',
  btn_prev: '◀️ Prev',
  btn_next: 'Next ▶️',

  // Account
  account_title: '👤 <b>My Account</b>',
  account_body: 'ID: <code>{id}</code>\nRole: <b>{role}</b>\nLanguage: <b>{locale}</b>',
  role_user: 'User',
  role_channel_admin: 'Channel Administrator',
  role_super_admin: 'Super Administrator',

  // Settings
  settings_title: '⚙️ <b>Settings</b>',
  settings_body: 'Current language: <b>{locale}</b>\n\nSelect a language below:',

  // Help
  help_title: '❓ <b>Help & Commands</b>',
  help_body:
    '<b>Commands</b>\n' +
    '• /start — Open main menu\n' +
    '• /menu — Refresh the control panel\n' +
    '• /support — Open support requests\n' +
    '• /cancel — Cancel current input\n' +
    '• /help — Show this help\n\n' +
    'Navigation edits this message in place so your chat stays clean.',

  // Placeholders for upcoming phases
  coming_soon_channels:
    '📢 <b>My Channels</b>\n\nChannel registration, permission verification, content sources, and publishing workflows arrive in Phase 3.',
  coming_soon_subscription:
    '⭐ <b>Plans & Wallet</b>\n\nSubscription plans, Telegram Stars checkout, promo codes, referrals, and wallet ledger arrive in Phase 2.',

  // Mandatory membership gate
  mship_gate_title: '🔔 <b>Channel Membership Required</b>',
  mship_gate_body:
    'To continue using OpenGenerate, please join the required channel(s) below and then tap <b>Verify</b>:',
  mship_btn_verify: '✅ I Joined — Verify',
  mship_still_missing: 'Please join all listed channels first, then tap Verify again.',
  mship_verified: 'Membership verified! Welcome.',

  // Support (User)
  support_title: '💬 <b>Support Requests</b>',
  support_body: 'Create a new ticket or open an existing request below to view replies.',
  support_empty: 'You have not opened any support requests yet.',
  support_btn_new: '➕ New Support Request',
  support_prompt_subject:
    '📝 <b>New Support Request (Step 1/2)</b>\n\nSend a short subject for your request (3–120 characters):',
  support_prompt_body:
    '📝 <b>New Support Request (Step 2/2)</b>\nSubject: <b>{subject}</b>\n\nNow send the details of your question or issue:',
  support_created: '✅ Support ticket <code>#{id}</code> created. Our team will reply soon.',
  support_ticket_header: '🎫 <b>Ticket #{id}</b> · {status}\n<b>Subject:</b> {subject}',
  support_status_open: '🟢 Open',
  support_status_answered: '💬 Answered',
  support_status_closed: '🔒 Closed',
  support_btn_reply: '💬 Reply',
  support_btn_close: '🔒 Close Ticket',
  support_prompt_reply: '💬 <b>Reply to Ticket #{id}</b>\n\nSend your reply message below:',
  support_reply_sent: '✅ Reply sent.',
  support_closed: '🔒 Ticket #{id} has been closed.',
  support_user_notify:
    '📩 <b>New reply on Support Ticket #{id}</b>\n<b>Subject:</b> {subject}\n\n{body}',
  support_btn_view_ticket: '📩 Open Ticket #{id}',

  // Super Admin Dashboard
  admin_title: '🛡️ <b>Super Admin Dashboard</b>',
  admin_body:
    '<b>Users</b>\n' +
    '• Total: <code>{usersTotal}</code> · Ch. Admins: <code>{channelAdmins}</code> · Super Admins: <code>{usersAdmins}</code> · Banned: <code>{usersBanned}</code>\n\n' +
    '<b>Operations</b>\n' +
    '• Global Automation: {automation}\n' +
    '• Open Support Tickets: <code>{ticketsOpen}</code> · Active Mandatory Channels: <code>{mandatoryActive}</code>\n' +
    '• Custom UI Texts: <code>{customTexts}</code>\n\n' +
    '<b>Job Queue</b>\n' +
    '• Queued: <code>{jobsQueued}</code> · Running: <code>{jobsRunning}</code> · Done: <code>{jobsDone}</code> · Dead: <code>{jobsDead}</code>',
  status_on: '🟢 <b>ON</b>',
  status_off: '🔴 <b>OFF</b>',
  btn_admin_users: '👥 Users',
  btn_admin_tickets: '🎫 Support Tickets',
  btn_admin_mandatory: '📢 Mandatory Channels',
  btn_admin_texts: '📝 UI Texts (EN/FA)',
  btn_admin_automation_on: '🟢 Automation: ON',
  btn_admin_automation_off: '🔴 Automation: OFF',
  btn_admin_test_job: '⚙️ Test Job',
  btn_admin_audit: '📜 Audit Log',
  admin_automation_toggled: 'Global automation updated.',
  admin_test_job_enqueued: 'Test job #{id} enqueued.',
  admin_denied: 'Access denied: super administrator privileges required.',

  // Super Admin — Users
  admin_users_title: '👥 <b>User Management</b>',
  admin_users_summary:
    'Filter: <b>{filter}</b> · Total: <code>{total}</code> (Page {page}/{totalPages})',
  admin_users_empty: 'No users match this filter.',
  btn_search_user: '🔍 Search User',
  btn_filter_all: 'All',
  btn_filter_users: 'Users',
  btn_filter_ch_admins: 'Ch. Admins',
  btn_filter_admins: 'Admins',
  btn_filter_banned: 'Banned',
  admin_user_search_prompt:
    '🔍 <b>Search Users</b>\n\nSend a Telegram user ID, <code>@username</code>, or part of a name:',
  admin_user_search_results: '🔍 <b>Search results for</b> <code>{query}</code> ({count})',
  admin_user_search_empty: 'No users found matching <code>{query}</code>.',
  admin_user_detail:
    '👤 <b>User Details</b>\n\n' +
    '• ID: <code>{id}</code>\n' +
    '• Name: {name}\n' +
    '• Username: {username}\n' +
    '• Role: <b>{role}</b>\n' +
    '• Language: <b>{locale}</b>\n' +
    '• Status: {status}',
  admin_user_active: '🟢 Active',
  admin_user_banned: '⛔ Banned ({reason})',
  btn_ban_user: '⛔ Ban User',
  btn_unban_user: '✅ Unban User',
  btn_role_user: 'Set: User',
  btn_role_ch_admin: 'Set: Ch. Admin',
  btn_role_super: 'Set: Super Admin',
  admin_ban_reason_prompt:
    '⛔ <b>Ban User</b> <code>{id}</code>\n\nSend a reason for the ban, or tap <b>Skip</b>:',
  admin_user_banned_toast: 'User banned.',
  admin_user_unbanned_toast: 'User unbanned.',
  admin_user_role_toast: 'User role updated.',

  // Super Admin — Tickets
  admin_tickets_title: '🎫 <b>Support Tickets</b>',
  admin_tickets_summary:
    'Filter: <b>{filter}</b> · Total: <code>{total}</code> (Page {page}/{totalPages})',
  admin_tickets_empty: 'No support tickets in this view.',
  btn_filter_open: 'Open',
  btn_filter_answered: 'Answered',
  btn_filter_closed: 'Closed',
  btn_admin_reopen_ticket: '🔓 Reopen',
  btn_admin_inspect_owner: '👤 Inspect User',
  admin_ticket_replied_toast: 'Reply sent to user.',
  admin_ticket_status_toast: 'Ticket status updated.',

  // Super Admin — Mandatory Channels
  admin_mship_title: '📢 <b>Mandatory Channels</b>',
  admin_mship_summary:
    'Total: <code>{total}</code> (Page {page}/{totalPages})\nUsers must join active channels matching their language.',
  admin_mship_empty: 'No mandatory channels configured.',
  btn_mship_add: '➕ Add Channel',
  admin_mship_detail:
    '📢 <b>Mandatory Channel #{id}</b>\n\n' +
    '• Title: <b>{title}</b>\n' +
    '• Chat ID: <code>{chatId}</code>\n' +
    '• Invite URL: {inviteUrl}\n' +
    '• Language Scope: <b>{scope}</b>\n' +
    '• Status: {status}',
  btn_mship_enable: '🟢 Enable',
  btn_mship_disable: '🔴 Disable',
  btn_mship_delete: '🗑️ Delete',
  admin_mship_add_scope_prompt:
    '📢 <b>Add Mandatory Channel (Step 1/2)</b>\n\nChoose which users this channel applies to:',
  btn_scope_all: '🌐 All Languages',
  btn_scope_en: '🇬🇧 English Only',
  btn_scope_fa: '🇮🇷 Persian Only',
  admin_mship_add_input_prompt:
    '📢 <b>Add Mandatory Channel (Step 2/2)</b>\nScope: <b>{scope}</b>\n\n' +
    'Send the channel as:\n<code>@channelusername</code>\nor for private channels:\n<code>-1001234567890 | https://t.me/+invite | Channel Title</code>\n\n' +
    '<i>Note: Make sure the bot is an admin in the channel so it can check membership.</i>',
  admin_mship_saved: '✅ Mandatory channel saved.',
  admin_mship_deleted: 'Mandatory channel removed.',

  // Super Admin — UI Text Editor
  admin_texts_title: '📝 <b>Interface Texts Editor</b>',
  admin_texts_summary:
    'Language: <b>{lang}</b> · Filter: <b>{filter}</b> · Keys: <code>{total}</code> (Page {page}/{totalPages})',
  btn_texts_all: 'All Keys',
  btn_texts_custom: 'Customized',
  admin_text_detail:
    '📝 <b>Key:</b> <code>{key}</code> (<b>{lang}</b>)\n' +
    '<b>Status:</b> {status}\n' +
    '<b>Placeholders:</b> {placeholders}\n\n' +
    '<b>Current Value:</b>\n<pre>{current}</pre>',
  admin_text_custom_badge: '✏️ Customized',
  admin_text_default_badge: '📦 Default',
  btn_text_edit: '✏️ Edit Value',
  btn_text_reset: '↩️ Reset to Default',
  admin_text_edit_prompt:
    '✏️ <b>Edit</b> <code>{key}</code> (<b>{lang}</b>)\n' +
    'Placeholders: {placeholders}\n\n' +
    'Send the new Telegram HTML text below:',
  admin_text_saved: '✅ Interface text updated.',
  admin_text_reset_done: '↩️ Restored default text.',

  // Super Admin — Audit Log
  admin_audit_title: '📜 <b>Audit Log</b>',
  admin_audit_summary: 'Total entries: <code>{total}</code> (Page {page}/{totalPages})',
  admin_audit_empty: 'No audit entries recorded yet.',

  // Phase 2 — Billing, Plans, Wallet, Promos, Referrals & Optional Receipts
  paysupport_title: '🧾 <b>Billing & Payment Support</b>',
  paysupport_body:
    'Need help with a Telegram Stars purchase, subscription, wallet credit, or refund?\n\n' +
    'Open a support ticket below and include your order details — our team will assist you promptly.',

  sub_hub_title: '⭐ <b>Subscription & Wallet</b>',
  sub_hub_body:
    '<b>Active Plan:</b> {planName} ({expiry})\n' +
    '<b>Wallet Balance:</b> <code>{balance} ⭐</code>\n\n' +
    '<b>Today’s Usage & Quotas</b>\n' +
    '• Max Channels: <code>{maxChannels}</code> · Sources/Channel: <code>{maxSources}</code>\n' +
    '• AI Requests Today: <code>{usedAi} / {limitAi}</code>\n' +
    '• Posts Published Today: <code>{usedPosts} / {limitPosts}</code>\n' +
    '• Private AI (BYOK): {privateAi} · Discussion Q&amp;A: {qa}',
  sub_expiry_unlimited: 'No expiration',
  sub_expiry_date: 'Expires {date}',
  yes_badge: '✅ Yes',
  no_badge: '❌ No',
  btn_browse_plans: '📦 Plans & Upgrade',
  btn_wallet: '💰 Wallet',
  btn_referrals: '🎁 Referrals',
  btn_my_receipts: '🧾 My Receipts',

  plans_list_title: '📦 <b>Subscription Plans</b>',
  plans_list_body: 'Select a plan below to view full quotas and payment options:',
  plan_price_free: 'Free',
  plan_price_stars: '{price} ⭐ / {days}d',
  plan_detail_body:
    '📦 <b>{name}</b>\n{description}\n\n' +
    '<b>Price:</b> {priceLine}\n' +
    '<b>Quotas &amp; Features</b>\n' +
    '• Channels: <code>{maxChannels}</code> · Sources/Channel: <code>{maxSources}</code>\n' +
    '• Daily AI Requests: <code>{dailyAi}</code> · Daily Posts: <code>{dailyPosts}</code>\n' +
    '• Private AI (BYOK): {privateAi} · Discussion Q&amp;A: {qa}',
  plan_promo_applied:
    '🎟️ Promo <code>{code}</code> applied: <b>-{discount} ⭐</b> → Final: <b>{final} ⭐</b>',
  btn_pay_stars: '⭐ Pay {amount} Stars',
  btn_pay_wallet: '💰 Pay from Wallet ({balance} ⭐)',
  btn_apply_promo: '🎟️ Apply Promo Code',
  btn_clear_promo: '✖️ Remove Promo',
  btn_submit_receipt: '🧾 Submit Manual Receipt',
  promo_prompt: '🎟️ <b>Apply Promo Code</b>\n\nSend your promotional or discount code below:',
  promo_applied_ok: '✅ Promo code applied.',
  payment_success_plan: '✅ Payment received! Your <b>{planName}</b> subscription is now active.',
  payment_success_topup:
    '✅ Payment received! <code>+{amount} ⭐</code> added to your wallet (Balance: <code>{balance} ⭐</code>).',
  payment_invoice_sent: '⭐ Telegram Stars invoice sent below. Tap Pay to complete your purchase.',

  wallet_title: '💰 <b>Internal Wallet</b>',
  wallet_body:
    'Current balance: <code>{balance} ⭐</code>\n\n' +
    'Use your wallet credits to buy or upgrade plans instantly, or top up with Telegram Stars.',
  wallet_history_empty: 'No wallet transactions yet.',
  btn_topup_custom: '✏️ Custom Top-Up',
  wallet_topup_prompt:
    '💰 <b>Wallet Top-Up (Telegram Stars)</b>\n\nEnter the amount of Stars to add (1–100000):',

  referral_title: '🎁 <b>Referral Program</b>',
  referral_body:
    'Invite friends to OpenGenerate and earn wallet credits on their first qualifying purchase!\n\n' +
    '<b>Your Referral Code:</b> <code>{code}</code>\n' +
    '<b>Your Invite Link:</b>\n<code>{link}</code>\n\n' +
    '<b>Stats</b>\n' +
    '• Invited Users: <code>{invited}</code>\n' +
    '• Qualified Purchases: <code>{rewarded}</code>\n' +
    '• Total Earned: <code>{earned} ⭐</code>\n' +
    '• Reward: <code>+{fixed} ⭐</code> + <code>{percent}%</code> (orders ≥ <code>{minOrder} ⭐</code>)',
  referral_reward_notify:
    '🎉 <b>Referral Reward!</b>\nA user you invited completed their first purchase. <code>+{amount} ⭐</code> has been credited to your wallet!',

  receipts_user_title: '🧾 <b>My Payment Receipts</b>',
  receipts_user_empty: 'You have not submitted any manual receipts yet.',
  receipt_prompt_submit:
    '🧾 <b>Submit Payment Receipt</b>\nAmount: <code>{amount} ⭐</code>\n\n' +
    '{instructions}\n\n' +
    'Send a photo with caption or a text reference number:',
  receipt_prompt_topup_amount:
    '🧾 <b>Manual Wallet Top-Up Receipt</b>\n\nSend <code>AMOUNT | REFERENCE</code> (for example: <code>250 | TX-99182</code>), or send a receipt photo with caption <code>250 | TX-99182</code>:',
  receipt_submitted_ok:
    '✅ Receipt <code>#{id}</code> submitted and awaiting administrator review.',
  receipt_user_approved_notify:
    '✅ <b>Receipt #{id} Approved</b>\nYour payment of <code>{amount} ⭐</code> has been approved and applied to your account.',
  receipt_user_rejected_notify: '❌ <b>Receipt #{id} Rejected</b>\nReason: {reason}',

  // Super Admin — Billing, Plans, Promos, Orders, Receipts
  btn_admin_billing: '💰 Billing & Plans',
  admin_billing_title: '💰 <b>Billing &amp; Monetization</b>',
  admin_billing_body:
    '• Active Subscriptions: <code>{activeSubs}</code>\n' +
    '• Paid Orders: <code>{paidCount}</code> (Total: <code>{paidTotal} ⭐</code>)\n' +
    '• Refunded Orders: <code>{refundedCount}</code>\n' +
    '• Pending Manual Receipts: <code>{pendingReceipts}</code>\n' +
    '• Optional Manual Receipts: {manualStatus}\n\n' +
    '<i>Policy notice: Telegram requires Telegram Stars (XTR) for digital subscriptions and AI credits inside Telegram bots. Keep manual receipts OFF unless you accept the platform policy risk.</i>',
  btn_admin_plans: '📦 Plans',
  btn_admin_promos: '🎟️ Promo Codes',
  btn_admin_orders: '💳 Orders & Refunds',
  btn_admin_receipts: '🧾 Receipts',
  btn_admin_toggle_manual: '🧾 Manual Receipts: {state}',
  admin_manual_toggled: 'Manual receipts setting updated.',

  admin_plans_title: '📦 <b>Manage Plans</b>',
  btn_admin_new_plan: '➕ Create Plan',
  admin_plan_prompt_create:
    '📦 <b>Create New Plan</b>\n\nSend fields separated by <code>|</code>:\n' +
    '<code>slug | Name EN | نام فارسی | priceStars | durationDays | maxChannels | maxSources | dailyAi | dailyPosts | privateAi(0/1) | qa(0/1)</code>\n\n' +
    'Example:\n<code>starter | Starter | استارتر | 100 | 30 | 2 | 5 | 50 | 25 | 0 | 1</code>',
  admin_plan_prompt_price:
    '✏️ <b>Edit Plan #{id} Price &amp; Limits</b>\n\nSend: <code>priceStars | durationDays | maxChannels | dailyAi | dailyPosts</code>',
  btn_admin_edit_plan: '✏️ Edit Price/Limits',
  btn_admin_toggle_plan: 'Toggle Active',
  admin_plan_saved: '✅ Plan saved.',

  admin_promos_title: '🎟️ <b>Promo Codes</b>',
  admin_promos_empty: 'No promo codes created yet.',
  btn_admin_new_promo: '➕ New Promo Code',
  admin_promo_prompt_create:
    '🎟️ <b>Create Promo Code</b>\n\nSend fields separated by <code>|</code>:\n' +
    '<code>CODE | percent|fixed | value | maxUses(0=unlimited) | validDays(0=never)</code>\n\n' +
    'Example:\n<code>LAUNCH25 | percent | 25 | 100 | 30</code>',
  admin_promo_saved: '✅ Promo code created.',

  admin_orders_title: '💳 <b>Payment Orders</b>',
  admin_orders_empty: 'No orders in this filter.',
  admin_order_detail:
    '💳 <b>Order #{id}</b> · <b>{status}</b>\n' +
    '• User: <code>{userId}</code>\n' +
    '• Type: <code>{kind}</code> · Method: <code>{method}</code>\n' +
    '• Amount: <code>{finalAmount} ⭐</code> (Original: <code>{originalAmount} ⭐</code>, Discount: <code>{discountAmount} ⭐</code>)\n' +
    '• Charge ID: <code>{chargeId}</code>',
  btn_refund_wallet: '💰 Refund to Wallet',
  btn_refund_stars: '⭐ Refund via Stars',
  admin_refund_done: '✅ Refund processed.',

  admin_receipts_title: '🧾 <b>Manual Payment Receipts</b>',
  admin_receipts_empty: 'No receipts in this view.',
  admin_receipt_detail:
    '🧾 <b>Receipt #{id}</b> · <b>{status}</b>\n' +
    '• User: <code>{userId}</code>\n' +
    '• Target: <b>{target}</b> · Amount: <code>{amount} ⭐</code>\n' +
    '• Reference: <code>{reference}</code>\n' +
    '• Review Note: {note}',
  btn_receipt_approve: '✅ Approve',
  btn_receipt_reject: '❌ Reject',
  admin_receipt_reject_prompt:
    '❌ <b>Reject Receipt #{id}</b>\n\nSend a short rejection reason for the user:',
  admin_receipt_approved_toast: 'Receipt approved & fulfilled.',
  admin_receipt_rejected_toast: 'Receipt rejected.',

  btn_admin_wallet_adjust: '💰 Adjust Wallet',
  admin_wallet_adjust_prompt:
    '💰 <b>Adjust Wallet for User</b> <code>{id}</code>\n\nSend <code>DELTA | NOTE</code> (e.g. <code>+100 | Welcome bonus</code> or <code>-50 | Correction</code>):',
  admin_wallet_adjusted: '✅ Wallet balance updated (New balance: {balance} ⭐).',

  // Phase 3 — Multi-Channel Management, Verification, Config & Ownership Transfer/Recovery
  channels_title: '📢 <b>My Channels</b>',
  channels_summary: 'Active Channels: <code>{used} / {limit}</code> (Page {page}/{totalPages})',
  channels_empty: 'You have not registered any Telegram channels yet.',
  btn_ch_add: '➕ Register Channel',
  btn_ch_claim: '🔑 Claim Token',
  btn_ch_recover: '🛡️ Creator Recovery',
  ch_register_prompt:
    '➕ <b>Register a Telegram Channel</b>\n\n' +
    '1. Add this bot as an <b>Administrator</b> in your channel with <b>Post Messages</b> permission.\n' +
    '2. Forward any message from that channel here, OR send its <code>@username</code> / numeric <code>-100...</code> ID:',
  ch_registered_ok: '✅ Channel <b>{title}</b> verified and registered!',
  ch_restored_ok: '✅ Channel <b>{title}</b> restored and re-verified!',
  ch_status_active: '🟢 Active',
  ch_status_paused: '⏸️ Paused',
  ch_status_error: '⚠️ Permissions Error',
  ch_status_archived: '🗄️ Archived',
  ch_detail_body:
    '📢 <b>{title}</b> ({handle})\n' +
    '• ID: <code>{chatId}</code> · Status: {status}\n' +
    '• Bot Rights: Post {canPost} · Edit {canEdit} · Delete {canDelete}\n' +
    '• Discussion Group: {linked}\n' +
    '• Publishing: <b>{publishMode}</b> · Lang: <b>{lang}</b> · TZ: <code>{tz}</code>\n' +
    '• Quiet Hours: <code>{quiet}</code>',
  ch_perm_error_box: '\n\n⚠️ <b>Permission Issue:</b> {error}',
  btn_ch_pause: '⏸️ Pause',
  btn_ch_resume: '▶️ Resume',
  btn_ch_verify: '🔄 Re-Verify',
  btn_ch_publishing: '⚙️ Publishing',
  btn_ch_content: '🧠 Content & AI',
  btn_ch_transfer: '🔁 Transfer Ownership',
  btn_ch_archive: '🗑️ Archive',
  ch_verified_ok: '✅ Permissions verified.',
  ch_verified_err: '⚠️ Permission check failed — see details.',
  ch_archived_ok: 'Channel archived.',

  ch_pub_title: '⚙️ <b>Publishing Settings</b> — {title}',
  ch_pub_body:
    '• Mode: <b>{publishMode}</b>\n' +
    '• Language: <b>{lang}</b>\n' +
    '• Time Zone: <code>{tz}</code>\n' +
    '• Quiet Hours: <code>{quiet}</code>',
  publish_mode_auto: 'Automatic',
  publish_mode_manual: 'Manual Approval',
  btn_ch_toggle_mode: '🔄 Mode: {mode}',
  btn_ch_toggle_lang: '🌐 Language: {lang}',
  btn_ch_set_tz: '🕒 Set Time Zone',
  btn_ch_set_quiet: '🌙 Set Quiet Hours',
  ch_tz_prompt:
    '🕒 <b>Set Channel Time Zone</b>\n\nSend a valid IANA time zone (e.g. <code>Asia/Tehran</code>, <code>UTC</code>, <code>Europe/London</code>):',
  ch_quiet_prompt:
    '🌙 <b>Set Quiet Hours</b>\n\nSend <code>START-END</code> in 24h local time (e.g. <code>23-7</code>), or send <code>off</code> to disable:',

  ch_cnt_title: '🧠 <b>Content &amp; AI Settings</b> — {title}',
  ch_cnt_body:
    '• Topics: <code>{topics}</code>\n' +
    '• Style: <b>{style}</b> · Max Words: <code>{maxWords}</code> · Hashtags: <code>{maxHashtags}</code>\n' +
    '• Ad Filter: {adFilter} · Min Relevance: <code>{minRel}%</code>\n' +
    '• Discussion Q&amp;A: {qa}\n' +
    '• Signature: {sig}\n' +
    '• AI Instructions: {prompt}',
  btn_ch_topics: '🏷️ Topics',
  btn_ch_style: '✍️ Style: {style}',
  btn_ch_adfilter: '🚫 Ad Filter: {state}',
  btn_ch_qa: '💬 Discussion Q&A: {state}',
  btn_ch_signature: '🖋️ Signature',
  btn_ch_prompt: '🤖 AI Prompt',
  ch_topics_prompt:
    '🏷️ <b>Set Channel Topics</b>\n\nSend comma-separated topics (e.g. <code>AI, Startups, Tech</code>) or send <code>clear</code>:',
  ch_signature_prompt:
    '🖋️ <b>Set Channel Signature</b>\n\nSend Telegram HTML footer text (max 300 chars, e.g. <code>📣 @mychannel</code>) or send <code>clear</code>:',
  ch_prompt_prompt:
    '🤖 <b>Set Channel AI Instructions</b>\n\nSend custom prompt instructions (max 1500 chars) or send <code>clear</code>:',

  ch_transfer_issued:
    '🔁 <b>One-Time Ownership Transfer Token</b>\n\n' +
    'Channel: <b>{title}</b>\n' +
    'Token (shown once, valid 15 min):\n<code>{token}</code>\n\n' +
    'Share this token privately with another Telegram administrator of the channel. They can redeem it via <b>My Channels → Claim Token</b>.',
  btn_ch_revoke_tokens: '❌ Revoke Active Tokens',
  ch_tokens_revoked: 'Active ownership tokens revoked.',
  ch_claim_prompt:
    '🔑 <b>Claim Channel Ownership</b>\n\nSend your one-time transfer (<code>ogt_...</code>) or recovery (<code>ogr_...</code>) token:',
  ch_claim_ok: '✅ Ownership of <b>{title}</b> has been transferred to your account!',
  ch_recover_prompt:
    '🛡️ <b>Creator Ownership Recovery</b>\n\n' +
    'If you are the original <b>Telegram channel creator</b>, forward a message from the channel or send its <code>@username</code> / <code>-100...</code> ID:',
  ch_recover_issued:
    '🛡️ <b>Creator Verified!</b>\n\nChannel: <b>{title}</b>\n' +
    'One-time recovery token (valid 10 min):\n<code>{token}</code>\n\n' +
    'Tap <b>Claim Token</b> and submit this code to complete recovery, or cancel to abort.',
  ch_owner_transferred_notify:
    'ℹ️ Ownership of channel <b>{title}</b> has been transferred to Telegram user <code>{newOwnerId}</code>.',
  ch_perms_lost_notify:
    '⚠️ <b>Channel Permissions Lost</b>\n\nChannel: <b>{title}</b>\nIssue: {error}\n\nAutomation for this channel is paused until bot permissions are restored.',
  ch_perms_restored_notify:
    '✅ <b>Channel Permissions Restored</b>\n\nChannel <b>{title}</b> is active again.',

  // Super Admin — Channels
  btn_admin_channels: '📢 Channels',
  admin_channels_title: '📢 <b>Platform Channels</b>',
  admin_channels_empty: 'No channels match this filter.',
  btn_admin_issue_recovery: '🛡️ Issue Recovery Token',
  admin_recovery_issued:
    '🛡️ <b>Admin Recovery Token Issued</b>\n\nChannel: <b>{title}</b>\n' +
    'One-time token (valid 30 min):\n<code>{token}</code>\n\n' +
    'The recipient must be a verified Telegram admin/creator of this channel to redeem it.',

  // Phase 4 — Content Sources, Extraction, Credentials & Discovered Items
  btn_ch_sources: '📡 Sources',
  src_list_title: '📡 <b>Content Sources</b> — {title}',
  src_list_summary: 'Sources: <code>{used} / {limit}</code> (Page {page}/{totalPages})',
  src_list_empty:
    'No content sources configured yet. Tap <b>Add Source</b> to connect an RSS feed, API, XML sitemap, or web page.',
  btn_src_add: '➕ Add Source',
  btn_src_items: '📰 Discovered Items',
  src_kind_prompt:
    '➕ <b>Add Content Source</b> — {title}\n\nSelect the type of content source to connect:',
  btn_src_kind_rss: '📰 RSS / Atom Feed',
  btn_src_kind_api: '🔌 JSON API',
  btn_src_kind_sitemap: '🗺️ XML Sitemap',
  btn_src_kind_html: '🌐 HTML Web Page',
  src_add_url_prompt:
    '🔗 <b>Add {kind} Source</b>\n\nSend the public <code>https://...</code> URL, or <code>Name | https://...</code>:',
  src_created_ok: '✅ Source <b>{name}</b> added!',
  src_status_active: '🟢 Active',
  src_status_paused: '⏸️ Paused',
  src_detail_body:
    '📡 <b>{name}</b> (<code>{kind}</code>)\n' +
    '• Channel: <b>{channel}</b>\n' +
    '• URL: <code>{url}</code>\n' +
    '• Status: {status} · Interval: <code>{interval}</code>\n' +
    '• Full Article Fetch: {fullArticle} · Credentials: {creds}\n' +
    '• Total Discovered: <code>{totalDiscovered}</code> · Last Poll: <code>{lastPolled}</code>',
  src_error_box: '\n\n⚠️ <b>Last Error ({count}x):</b> {error}',
  src_creds_set: '🔐 Encrypted',
  src_creds_none: 'None',
  btn_src_test: '🧪 Test Run',
  btn_src_poll: '🔄 Poll Now',
  btn_src_pause: '⏸️ Pause',
  btn_src_activate: '▶️ Activate',
  btn_src_interval: '⏱️ Every {interval}',
  btn_src_full_article: '📄 Full Article: {state}',
  btn_src_config: '⚙️ Extractor Rules',
  btn_src_creds: '🔐 Credentials',
  btn_src_delete: '🗑️ Delete',
  btn_src_delete_confirm: '⚠️ Confirm Delete',
  src_delete_confirm_prompt:
    '🗑️ Delete source <b>{name}</b>?\n\nPreviously discovered items will remain in history, but this source will stop polling.',
  src_deleted_ok: 'Source deleted.',
  src_test_title: '🧪 <b>Source Test Run</b> — {name}',
  src_test_summary:
    '• HTTP: <code>{status}</code> · Latency: <code>{elapsedMs} ms</code>\n' +
    '• Extracted: <code>{found}</code> · New: <code>{newCount}</code> · Already Seen: <code>{dupCount}</code>',
  src_test_empty: 'No items matched this source configuration.',
  src_test_warnings: '\n\n⚠️ <b>Warnings:</b>\n{warnings}',
  src_poll_ok_toast: '✅ Poll done: +{inserted} new ({dups} duplicates).',
  src_poll_not_modified: 'ℹ️ Source unchanged (HTTP 304).',
  src_poll_err_toast: '⚠️ Poll failed: {error}',
  src_config_prompt:
    '⚙️ <b>Extractor Rules</b> — {name} (<code>{kind}</code>)\n\n' +
    'Send one <code>key=value</code> per line (set value to <code>clear</code> to reset).\n' +
    'Supported keys:\n' +
    '• General: <code>maxItemsPerPoll</code>, <code>linkPattern</code>\n' +
    '• JSON API: <code>itemsPath</code>, <code>titlePath</code>, <code>urlPath</code>, <code>bodyPath</code>, <code>imagePath</code>, <code>datePath</code>\n' +
    '• HTML: <code>itemSelector</code>, <code>titleSelector</code>, <code>linkSelector</code>, <code>contentSelector</code>, <code>imageSelector</code>\n' +
    '• Sitemap: <code>maxSubSitemaps</code>',
  src_config_saved: '✅ Extractor rules updated.',
  src_creds_prompt:
    '🔐 <b>Encrypted Source Credentials</b> — {name}\n\n' +
    'Credentials are encrypted with AES-256-GCM bound to your channel. Your message will be deleted immediately after saving.\n\n' +
    'Send one of:\n' +
    '• <code>bearer YOUR_TOKEN</code>\n' +
    '• <code>header X-API-Key: YOUR_KEY</code>\n' +
    '• <code>basic username:password</code>\n' +
    '• <code>clear</code> (remove credentials)',
  src_creds_saved: '🔐 Credentials encrypted and saved.',
  src_creds_cleared: 'Credentials removed.',
  src_items_title: '📰 <b>Discovered Items</b> — {title}',
  src_items_summary: 'Total: <code>{total}</code> (Page {page}/{totalPages})',
  src_items_empty: 'No items discovered yet. Run a poll on one of your sources to fetch content.',

  // Phase 5 — Multi-Provider AI Infrastructure & Searchable Model Explorer
  btn_admin_ai: '🤖 AI Infrastructure',
  btn_ch_ai: '🤖 AI Providers',
  ai_pub_title: '🤖 <b>Public AI Providers</b>',
  ai_ch_title: '🤖 <b>Channel AI Providers</b> — {title}',
  ai_list_summary: 'Providers: <code>{total}</code> (Page {page}/{totalPages})',
  ai_pub_empty:
    'No public AI providers configured yet. Add any OpenAI-compatible, Anthropic, or Gemini endpoint (including custom Base URLs).',
  ai_ch_empty:
    'No private AI providers configured for this channel. Your channel uses platform public providers by default.',
  ai_ch_byok_locked:
    '\n\n🔒 <i>Private BYOK AI providers require a subscription plan with Private AI enabled.</i>',
  ai_ch_prefer_private: '• Routing Preference: <b>{mode}</b>',
  ai_mode_private_first: 'Private BYOK → Public Fallback',
  ai_mode_public_only: 'Public Providers First',
  btn_ai_toggle_prefer: '🔀 Routing: {mode}',
  btn_ai_add: '➕ Add Provider',
  btn_ai_health: '📊 Health & Usage',
  ai_preset_prompt:
    '➕ <b>Add AI Provider</b>\n\nChoose a preset or a Custom Base URL adapter. Entering a model is optional — you can browse, search & pick models live after entering your API key:',
  ai_baseurl_prompt:
    '🌐 <b>Custom Base URL ({adapter})</b>\n\nSend <code>https://your-gateway.example.com/v1</code> or <code>Name | https://...</code>:',
  ai_apikey_prompt:
    '🔐 <b>API Key — {name}</b>\n' +
    'Endpoint: <code>{baseUrl}</code>\n\n' +
    'Send your API key (your message will be deleted immediately & encrypted with AES-256-GCM).\n' +
    '• Optional custom Base URL override: <code>sk-xxx | https://proxy.example.com/v1</code>\n' +
    '• Keyless local gateway: send <code>none</code>\n' +
    '• <i>Model selection comes next automatically!</i>',
  ai_provider_created_ok: '✅ Provider <b>{name}</b> saved!',
  ai_provider_created_browse_ok:
    '✅ Provider <b>{name}</b> saved! Found <code>{count}</code> models — tap any model to enable or search below:',
  ai_provider_created_manual_hint:
    '✅ Provider <b>{name}</b> saved! Live /models discovery returned an error ({error}) — use <b>Add Model Manually</b> below.',
  ai_detail_body:
    '🤖 <b>{name}</b> (<code>{adapter}</code>)\n' +
    '• Scope: <b>{scope}</b> · Priority: <code>{priority}</code>\n' +
    '• Base URL: <code>{baseUrl}</code>\n' +
    '• Status: {status} · API Key: {apiKey}\n' +
    '• Enabled Models: <code>{modelCount}</code> · Last Latency: <code>{latency}</code>',
  ai_status_healthy: '🟢 Active (Healthy)',
  ai_status_degraded: '🟡 Active (Degraded)',
  ai_status_circuit_open: '🔴 Circuit Open (Temp Excluded)',
  ai_status_paused: '⏸️ Paused',
  ai_error_box: '\n\n⚠️ <b>Last Error ({count}x):</b> {error}',
  btn_ai_browse_models: '🔍 Browse & Search Models',
  btn_ai_enabled_models: '✅ Enabled Models ({count})',
  btn_ai_manual_model: '✏️ Add Model ID',
  btn_ai_pause: '⏸️ Pause',
  btn_ai_activate: '▶️ Activate',
  btn_ai_priority: '⬆️ Priority: {priority}',
  btn_ai_edit_baseurl: '🌐 Base URL',
  btn_ai_edit_key: '🔐 Rotate Key',
  btn_ai_reset_circuit: '♻️ Reset Circuit',
  btn_ai_delete: '🗑️ Delete',
  btn_ai_delete_confirm: '⚠️ Confirm Delete',
  ai_delete_confirm_prompt: '🗑️ Delete AI provider <b>{name}</b> and all its configured models?',
  ai_deleted_ok: 'AI provider deleted.',
  ai_circuit_reset_ok: 'Circuit breaker reset.',
  ai_edit_baseurl_prompt:
    '🌐 <b>Update Base URL</b> — {name}\nCurrent: <code>{baseUrl}</code>\n\nSend the new <code>https://...</code> Base URL:',
  ai_baseurl_saved: '✅ Base URL updated.',
  ai_edit_key_prompt:
    '🔐 <b>Rotate API Key</b> — {name}\n\nSend the new API key (or <code>none</code> to clear). Your message will be deleted immediately:',
  ai_key_saved: '🔐 API key encrypted and updated.',
  ai_manual_model_prompt:
    '✏️ <b>Add Model Manually</b> — {name}\n\nSend a model ID (e.g. <code>gpt-4o-mini</code>, <code>claude-sonnet-4-5</code>, <code>gemini-2.5-flash</code>):',
  ai_model_added_ok: '✅ Model <code>{modelId}</code> enabled!',
  ai_model_removed_ok: '➖ Model <code>{modelId}</code> removed.',

  // Model Explorer (Paginated + Searchable + Family Chips)
  ai_explorer_title: '🔍 <b>Model Explorer</b> — {name}',
  ai_explorer_summary:
    'Catalog: <code>{totalCatalog}</code> · Matching: <code>{matching}</code> · Enabled: <code>{enabled}</code> · Page <code>{page}/{totalPages}</code>',
  ai_explorer_search_badge: '\n🔎 Search: <code>{query}</code>',
  ai_explorer_family_badge: ' · Filter: <code>{family}</code>',
  ai_explorer_empty:
    'No models matched your filter/search. Clear filters or tap <b>Add Model ID</b>.',
  btn_ai_search: '🔎 Search',
  btn_ai_clear_filter: '✖ Clear Filter',
  btn_ai_refresh_catalog: '🔄 Refresh List',
  ai_search_prompt:
    '🔎 <b>Search Models</b> — {name}\n\nSend keywords to search by model ID, family, or name (e.g. <code>flash</code>, <code>claude sonnet</code>, <code>llama 70b</code>, <code>free</code>), or <code>clear</code>:',

  // Enabled Models & Live Ping Test
  ai_models_title: '✅ <b>Enabled Models</b> — {name}',
  ai_models_summary: 'Total: <code>{total}</code> (Page {page}/{totalPages})',
  ai_models_empty:
    'No models enabled yet. Tap <b>Browse &amp; Search Models</b> to pick from live models!',
  ai_model_detail_body:
    '🧠 <b>{displayName}</b>\n' +
    '• Model ID: <code>{modelId}</code>\n' +
    '• Provider: <b>{provider}</b> (<code>{adapter}</code>)\n' +
    '• Role: <b>{role}</b> · Priority: <code>{priority}</code>\n' +
    '• Context: <code>{ctx}</code> · Max Output: <code>{maxOut}</code>',
  btn_ai_test_model: '🧪 Live Ping Test',
  btn_ai_model_role: '🎭 Role: {role}',
  btn_ai_model_priority: '⬆️ Priority: {priority}',
  btn_ai_model_delete: '🗑️ Remove Model',
  ai_test_ok:
    '✅ <b>Ping OK!</b> ({latencyMs} ms)\n• Tokens: <code>{pt}</code> in / <code>{ct}</code> out\n• Reply: <i>{reply}</i>',
  ai_test_fail: '❌ <b>Ping Failed</b> ({latencyMs} ms)\n• Error: {error}',

  // Health & Usage Dashboard
  ai_health_title: '📊 <b>AI Health &amp; Usage Report</b>',
  ai_health_usage:
    '• <b>Last 24h:</b> <code>{req24}</code> reqs (<code>{ok24}</code> ok / <code>{err24}</code> err) · <code>{tok24}</code> tokens · ~<code>{cost24}</code> · avg <code>{lat24}ms</code>\n' +
    '• <b>Last 7d:</b> <code>{req7}</code> reqs · <code>{tok7}</code> tokens · ~<code>{cost7}</code>',
  ai_health_providers_hdr: '\n\n<b>Public Providers:</b>',
  ai_health_no_providers: '\n\n<i>No public providers registered yet.</i>',

  // Phase 6 — Content Processing, Review Queue, Quiet Hours & Publishing Pipeline
  btn_ch_posts: '📝 Posts & Review',
  btn_ch_e2e: '🧪 E2E Pipeline Test',
  btn_src_process_pending: '⚡ Process Discovered',
  pip_list_title: '📝 <b>Posts &amp; Review Queue</b> — {title}',
  pip_list_summary:
    '⏳ Pending: <code>{pending}</code> · 🕒 Scheduled: <code>{scheduled}</code> · ✅ Published: <code>{published}</code> · ⚠️ Failed: <code>{failed}</code>',
  pip_list_empty: 'No posts in this tab yet.',
  pip_tab_pending: '⏳ Pending',
  pip_tab_scheduled: '🕒 Sched',
  pip_tab_published: '✅ Pub',
  pip_tab_failed: '⚠️ Failed',
  pip_tab_trash: '🗑️ Trash',
  pip_detail_meta:
    '📝 <b>Post #{id}</b> — <b>{channel}</b>\n' +
    '• Status: <b>{status}</b> · Score: <code>{score}%</code> · Cat: <code>{category}</code>\n' +
    '• Media: <code>{media}</code> · Model: <code>{model}</code> · Schedule: <code>{sched}</code>',
  pip_detail_ad_flag: '\n• Ad Check: ⚠️ Flagged ({reason})',
  pip_detail_tg_msg: '\n• Telegram Msg ID: <code>{msgId}</code>',
  pip_detail_err_box: '\n\n⚠️ <b>Note / Error:</b> {error}',
  pip_detail_preview_hdr: '\n\n——— <b>Post Preview</b> ———\n',
  btn_pip_approve: '✅ Approve & Schedule',
  btn_pip_publish_now: '🚀 Publish Now',
  btn_pip_edit: '✏️ Edit Body',
  btn_pip_reject: '❌ Reject',
  btn_pip_delete: '🗑️ Delete',
  btn_pip_recover: '♻️ Recover to Review',
  btn_pip_retry: '🔄 Retry Publish',
  pip_edit_prompt:
    '✏️ <b>Edit Post #{id} Body</b>\n\nSend the updated post body (supports Telegram HTML: <code>&lt;b&gt;</code>, <code>&lt;i&gt;</code>, <code>&lt;code&gt;</code>, <code>&lt;a&gt;</code>). Hashtags, source link &amp; signature are preserved automatically:',
  pip_edited_ok: '✅ Post body updated.',
  pip_approved_sched: '✅ Approved & scheduled for publishing.',
  pip_published_ok: '🚀 Published to channel (Msg #{msgId})!',
  pip_rescheduled_toast: '🕒 Rescheduled due to quiet hours or rate limit.',
  pip_uncertain_toast: '⚠️ Delivery uncertain after network error — check channel before retrying!',
  pip_publish_fail_toast: '❌ Publish failed: {error}',
  pip_rejected_ok: 'Post rejected.',
  pip_deleted_ok: 'Post moved to trash (recoverable).',
  pip_recovered_ok: '♻️ Post recovered to Review Queue.',
  pip_process_done_toast:
    '⚡ Processed {processed}: {pending} review, {scheduled} scheduled, {rejected} filtered.',
  pip_e2e_title: '🧪 <b>End-to-End Pipeline Test</b> — {title}',
  pip_e2e_meta:
    '• Source: <b>{source}</b> · Model: <code>{model}</code> · Latency: <code>{latencyMs} ms</code>\n' +
    '• Category: <code>{category}</code> · Relevance: <code>{score}%</code> (min <code>{minScore}%</code>)\n' +
    '• Ad Flag: {adFlag} · Decision: <b>{decision}</b>\n' +
    '<i>(Dry-run only — nothing was published to Telegram.)</i>',
  pip_e2e_pass: '✅ Would Publish / Queue',
  pip_e2e_filter: '🚫 Would Be Filtered Out',

  // Phase 7 — Linked Discussion-Group AI Q&A
  btn_ch_qa_hub: '💬 Discussion Q&A',
  qa_hub_title: '💬 <b>Discussion-Group AI Q&amp;A</b> — {title}',
  qa_hub_body:
    '• Status: <b>{status}</b> · Plan Access: {planAccess}\n' +
    '• Linked Group: <code>{linkedGroup}</code>\n' +
    '• Today Quota: <code>{usedToday} / {limitToday}</code> · Trigger: <b>{trigger}</b>\n' +
    '• Cooldown: <code>{cooldown}s</code> · Max Length: <code>{maxWords}w</code> · Scope: <b>{scope}</b>\n' +
    '• Custom Instructions: {customPrompt}\n' +
    '• <b>Last 24h:</b> <code>{ans24}</code> answered · <code>{fail24}</code> failed · avg <code>{lat24}ms</code>\n' +
    '• <b>Last 7d:</b> <code>{ans7}</code> answered (<code>{tot7}</code> total)\n\n' +
    '<i>Tip: Add this bot as an administrator in the linked discussion group (or disable Group Privacy in @BotFather) so it can see post replies.</i>',
  qa_status_on: '🟢 Enabled',
  qa_status_off: '🔴 Disabled',
  qa_plan_ok: '✅ Included',
  qa_plan_locked: '🔒 Upgrade Required',
  qa_trigger_reply: 'All Post Replies',
  qa_trigger_mention: 'Mention /ask or ?',
  qa_scope_all: 'All Channel Posts',
  qa_scope_tracked: 'OpenGenerate Posts Only',
  btn_qa_enable: '🟢 Enable Q&A',
  btn_qa_disable: '🔴 Disable Q&A',
  btn_qa_check_group: '🔍 Check Group Access',
  btn_qa_mode: '🎯 Mode: {mode}',
  btn_qa_cooldown: '⏱️ Cooldown: {sec}s',
  btn_qa_maxwords: '📏 Max: {words}w',
  btn_qa_scope: '📌 Scope: {scope}',
  btn_qa_prompt: '📝 Q&A Instructions',
  btn_qa_test: '🧪 Test Q&A',
  btn_qa_history: '📜 Q&A History',
  qa_toggled_on: '✅ Discussion Q&A enabled!',
  qa_toggled_off: 'Discussion Q&A disabled.',
  qa_group_ok_banner:
    '✅ <b>Discussion Group Access OK</b> ({group})\n• Bot in group: ✅ · Can send: ✅ · Admin: {admin}',
  qa_group_warn_banner: '⚠️ <b>Discussion Group Check</b>\n• Issue: {error}',
  qa_prompt_prompt:
    '📝 <b>Custom Q&amp;A Instructions</b> — {title}\n\nSend channel-specific Q&amp;A guidelines (tone, boundaries, disclaimer — max 1000 chars) or send <code>clear</code>:',
  qa_prompt_saved: '✅ Q&A instructions updated.',
  qa_test_prompt:
    '🧪 <b>Dry-Run Q&amp;A Test</b> — {title}\n\nSend a sample reader question about your latest post. The AI answer will be previewed here without posting to your discussion group:',
  qa_test_result_title: '🧪 <b>Q&amp;A Dry-Run Preview</b> — {title}',
  qa_test_result_meta:
    '• Post: <b>{postTitle}</b>\n' +
    '• Question: <i>{question}</i>\n' +
    '• Provider: <b>{provider}</b> · Model: <code>{model}</code> · Latency: <code>{latencyMs} ms</code>\n\n' +
    '——— <b>AI Reply Preview</b> ———\n',
  qa_history_title: '📜 <b>Discussion Q&amp;A History</b> — {title}',
  qa_history_summary: 'Total: <code>{total}</code> (Page {page}/{totalPages})',
  qa_history_empty:
    'No discussion Q&amp;A interactions yet. Enable Q&amp;A and reply to a channel post in the linked discussion group to test it live.',

  // Phase 8 — Super-Admin Broadcasts, System Health, DLQ & Operational Reports
  btn_admin_broadcasts: '📣 Broadcasts',
  btn_admin_health: '🩺 System Health',
  btn_admin_report: '📊 Platform Report',
  ops_bcast_title: '📣 <b>Platform Broadcasts</b>',
  ops_bcast_summary: 'Total campaigns: <code>{total}</code> (Page {page}/{totalPages})',
  ops_bcast_empty:
    'No platform announcements created yet. Tap <b>New Announcement</b> to compose one.',
  btn_ops_bcast_new: '➕ New Announcement',
  ops_bcast_audience_prompt:
    '📣 <b>New Platform Announcement</b>\n\nSelect the target audience segment:',
  btn_ops_aud_all: '👥 All Active Users',
  btn_ops_aud_ch: '📢 Channel Admins',
  btn_ops_aud_fa: '🇮🇷 Persian (FA)',
  btn_ops_aud_en: '🇬🇧 English (EN)',
  btn_ops_aud_sub: '⭐ Active Subscribers',
  ops_bcast_body_prompt:
    '✍️ <b>Compose Announcement</b>\n• Audience: <b>{audience}</b> (~<code>{count}</code> recipients)\n\nSend the message text (supports Telegram HTML: <code>&lt;b&gt;</code>, <code>&lt;i&gt;</code>, <code>&lt;code&gt;</code>, <code>&lt;a&gt;</code>). You will see a full preview before anything is sent:',
  ops_bcast_detail_meta:
    '📣 <b>Broadcast #{id}</b>\n' +
    '• Status: <b>{status}</b> · Audience: <b>{audience}</b>\n' +
    '• Progress: <code>{sent} / {total}</code> sent · 🚫 <code>{blocked}</code> blocked · ⚠️ <code>{failed}</code> failed',
  ops_bcast_err_line: '\n• Last Note: <i>{error}</i>',
  ops_bcast_preview_hdr: '\n\n——— <b>Message Preview</b> ———\n',
  btn_ops_bcast_send: '🚀 Send Now',
  btn_ops_bcast_cancel: '🛑 Stop / Cancel',
  ops_bcast_launched_toast: '🚀 Broadcast queued for flood-safe delivery!',
  ops_bcast_cancelled_toast: 'Broadcast cancelled.',
  ops_health_title: '🩺 <b>System Health &amp; Operations</b>',
  ops_health_verdict_healthy: '🟢 HEALTHY',
  ops_health_verdict_degraded: '🟡 DEGRADED',
  ops_health_verdict_critical: '🔴 CRITICAL',
  ops_health_body:
    '• Verdict: <b>{verdict}</b> · Global Automation: <b>{auto}</b>\n' +
    '• <b>Job Queue:</b> <code>{queued}</code> queued (<code>{overdue}</code> overdue) · <code>{running}</code> running (<code>{expired}</code> stale) · <code>{dead}</code> dead\n' +
    '• <b>Channels:</b> <code>{chActive}</code> active · <code>{chPaused}</code> paused · <code>{chErr}</code> perm errors\n' +
    '• <b>Sources:</b> <code>{srcActive}/{srcTotal}</code> active · <code>{srcFail}</code> failing\n' +
    '• <b>Posts:</b> <code>{postPub24}</code> pub (24h) · <code>{postRev}</code> review · <code>{postSched}</code> sched · <code>{postFail}</code> failed · <code>{postUnc}</code> uncertain\n' +
    '• <b>Q&amp;A (24h):</b> <code>{qaAns}</code> answered · <code>{qaFail}</code> failed · <code>{qaQuota}</code> quota · avg <code>{qaLat}ms</code>\n' +
    '• <b>Public AI:</b> <code>{aiActive}/{aiTotal}</code> active · <code>{aiOpen}</code> circuit-open · <code>{aiDeg}</code> degraded · 24h err <code>{aiErr24}/{aiReq24}</code>\n' +
    '• <b>Broadcasts:</b> <code>{bcActive}</code> active · <code>{bcDone}</code> completed',
  ops_health_alerts_hdr: '\n\n⚠️ <b>Active Alerts:</b>\n',
  ops_health_failing_src_hdr: '\n\n📡 <b>Top Failing Sources:</b>\n',
  btn_ops_dlq: '💀 Dead Jobs ({count})',
  btn_ops_maint: '🧹 Run Maintenance',
  ops_maint_triggered_toast: '🧹 Maintenance job queued!',
  ops_dlq_title: '💀 <b>Dead-Letter Jobs</b>',
  ops_dlq_summary: 'Dead jobs: <code>{total}</code> (Page {page}/{totalPages})',
  ops_dlq_empty: '✅ No dead-letter jobs! The queue is completely clean.',
  btn_ops_dlq_retry_one: '🔄 Retry #{id}',
  btn_ops_dlq_retry_all: '♻️ Retry All Dead',
  btn_ops_dlq_purge: '🗑️ Purge Dead',
  ops_dlq_retried_one: '🔄 Job #{id} re-queued.',
  ops_dlq_retried_all: '♻️ Re-queued {count} dead job(s).',
  ops_dlq_purged: '🗑️ Purged {count} dead job(s).',
  ops_report_title: '📊 <b>Platform Statistics &amp; Executive Report</b>',
  ops_report_body:
    '<b>👥 Users &amp; Growth</b>\n' +
    '• Total: <code>{uTotal}</code> (+<code>{uNew24}</code> 24h / +<code>{uNew7}</code> 7d)\n' +
    '• Active: <code>{uAct24}</code> (24h) / <code>{uAct7}</code> (7d)\n' +
    '• Roles: <code>{uChAdm}</code> ch-admins · <code>{uSAdm}</code> super-admins · <code>{uBan}</code> banned\n' +
    '• Languages: FA <code>{uFa}</code> · EN <code>{uEn}</code> · Unset <code>{uUnset}</code>\n\n' +
    '<b>💳 Monetization &amp; Subscriptions</b>\n' +
    '• Active Subscriptions: <code>{subAct}</code> · Pending Receipts: <code>{recPend}</code>\n' +
    '• Paid Orders: <code>{ord24}</code> (24h) / <code>{ord7}</code> (7d)\n' +
    '• Stars Revenue: <code>{rev7} XTR</code> (7d) / <code>{rev30} XTR</code> (30d)\n' +
    '• Wallet Credits Circulating: <code>{walBal}</code>\n\n' +
    '<b>📡 Content Automation &amp; Q&amp;A</b>\n' +
    '• Active Channels: <code>{chAct}/{chTot}</code> · Active Sources: <code>{srcAct}</code>\n' +
    '• Discovered Items: <code>{it24}</code> (24h) / <code>{it7}</code> (7d)\n' +
    '• Published Posts: <code>{p24}</code> (24h) / <code>{p7}</code> (7d) / <code>{pAll}</code> total · <code>{pRev}</code> in review\n' +
    '• Discussion Q&amp;A: <code>{q24}</code> (24h) / <code>{q7}</code> (7d)\n\n' +
    '<b>🤖 AI Consumption</b>\n' +
    '• 24h: <code>{aiReq24}</code> reqs ({aiOkPct24}% ok) · <code>{aiTok24}</code> tokens · ~<code>{aiCost24}</code>\n' +
    '• 7d: <code>{aiReq7}</code> reqs · <code>{aiTok7}</code> tokens · ~<code>{aiCost7}</code>\n\n' +
    '<b>🛠️ Operations</b>\n' +
    '• Open Tickets: <code>{tkOpen}</code> · Mandatory Channels: <code>{mship}</code> · Custom Texts: <code>{uiTxt}</code> · Broadcasts Done: <code>{bcDone}</code>',

  // Guards & errors
  banned_notice: '⛔ Your account has been suspended.\n{reason}',
  banned_no_reason: 'Contact support if you believe this is a mistake.',
  dialog_cancelled: 'Cancelled.',
  validation_error: '⚠️ {error}\n\nPlease try again or tap Cancel.',
  unknown_action: 'This button is no longer active. Returning to the main menu.',
  internal_error: 'Something went wrong. Please try again in a moment.',
} as const;

export type MessageKey = keyof typeof en;
export type MessageCatalog = Record<MessageKey, string>;
