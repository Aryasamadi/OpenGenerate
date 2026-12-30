export const en = {
  // Language names
  lang_name_en: '🇬🇧 English',
  lang_name_fa: '🇮🇷 فارسی',

  // Onboarding
  onboarding_title: '👋 <b>Welcome to ChannelPilot</b>',
  onboarding_body:
    'AI-powered Telegram content automation and publishing.\n\nChoose your preferred language to continue:',
  lang_saved: 'Language updated to English.',

  // Home
  home_title: '✈️ <b>ChannelPilot</b>',
  home_greeting: 'Hello, {name}.',
  home_subtitle:
    'Manage your Telegram channels, content sources, AI workflows, and publishing schedules from one place.',
  home_role_admin: '🛡️ Role: <b>Super Administrator</b>',
  home_role_user: '👤 Account: <b>Standard</b>',

  // Buttons
  btn_channels: '📢 My Channels',
  btn_subscription: '⭐ Plans & Wallet',
  btn_account: '👤 My Account',
  btn_settings: '⚙️ Language & Settings',
  btn_help: '❓ Help',
  btn_admin: '🛡️ Super Admin',
  btn_back_home: '⬅️ Main Menu',
  btn_refresh: '🔄 Refresh',
  btn_admin_test_job: '⚙️ Enqueue Test Job',
  btn_admin_audit: '📜 Recent Audit Log',

  // Account
  account_title: '👤 <b>My Account</b>',
  account_body: 'ID: <code>{id}</code>\nRole: <b>{role}</b>\nLanguage: <b>{locale}</b>',
  role_user: 'User',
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
    '• /help — Show this help\n\n' +
    'Navigation edits this message in place so your chat stays clean.',

  // Placeholders for upcoming phases (honest, clear)
  coming_soon_channels:
    '📢 <b>My Channels</b>\n\nChannel registration, permission verification, content sources, and publishing workflows arrive in the next milestones.',
  coming_soon_subscription:
    '⭐ <b>Plans & Wallet</b>\n\nSubscription plans, Telegram Stars checkout, promo codes, referrals, and wallet ledger arrive in Phase 2.',

  // Super Admin
  admin_title: '🛡️ <b>Super Admin Dashboard</b>',
  admin_body:
    '<b>Users</b>\n' +
    '• Total: <code>{usersTotal}</code> (Admins: <code>{usersAdmins}</code>, Banned: <code>{usersBanned}</code>)\n\n' +
    '<b>Job Queue</b>\n' +
    '• Queued: <code>{jobsQueued}</code> · Running: <code>{jobsRunning}</code>\n' +
    '• Done: <code>{jobsDone}</code> · Dead: <code>{jobsDead}</code>',
  admin_audit_title: '📜 <b>Recent Audit Log</b>',
  admin_audit_empty: 'No audit entries recorded yet.',
  admin_test_job_enqueued: 'Test job #{id} enqueued.',
  admin_denied: 'Access denied: super administrator privileges required.',

  // Guards & errors
  banned_notice: '⛔ Your account has been suspended.\n{reason}',
  banned_no_reason: 'Contact support if you believe this is a mistake.',
  unknown_action: 'This button is no longer active. Returning to the main menu.',
  internal_error: 'Something went wrong. Please try again in a moment.',
} as const;

export type MessageKey = keyof typeof en;
export type MessageCatalog = Record<MessageKey, string>;
