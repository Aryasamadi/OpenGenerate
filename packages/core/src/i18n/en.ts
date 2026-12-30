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
