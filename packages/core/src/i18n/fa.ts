import type { MessageCatalog } from './en.js';

export const fa: MessageCatalog = {
  lang_name_en: '🇬🇧 English',
  lang_name_fa: '🇮🇷 فارسی',

  onboarding_title: '👋 <b>به OpenGenerate خوش آمدید</b>',
  onboarding_body:
    'پلتفرم هوشمند خودکارسازی و انتشار محتوای تلگرام.\n\nبرای شروع، زبان رابط کاربری را انتخاب کنید:',
  lang_saved: 'زبان به فارسی تغییر یافت.',

  home_title: '✈️ <b>OpenGenerate</b>',
  home_greeting: 'سلام، {name}.',
  home_subtitle: 'کانال‌ها، منابع محتوا، پردازش هوش مصنوعی و زمان‌بندی انتشار را یک‌جا مدیریت کنید.',
  home_role_admin: '🛡️ نقش: <b>مدیر ارشد</b>',
  home_role_user: '👤 حساب کاربری: <b>عادی</b>',

  btn_channels: '📢 کانال‌های من',
  btn_subscription: '⭐ اشتراک و کیف پول',
  btn_account: '👤 حساب کاربری',
  btn_settings: '⚙️ زبان و تنظیمات',
  btn_help: '❓ راهنما',
  btn_admin: '🛡️ مدیریت کل',
  btn_back_home: '⬅️ منوی اصلی',
  btn_refresh: '🔄 بروزرسانی',
  btn_admin_test_job: '⚙️ ثبت کار آزمایشی',
  btn_admin_audit: '📜 گزارش رویدادها',

  account_title: '👤 <b>حساب کاربری</b>',
  account_body: 'شناسه: <code>{id}</code>\nنقش: <b>{role}</b>\nزبان: <b>{locale}</b>',
  role_user: 'کاربر',
  role_super_admin: 'مدیر ارشد',

  settings_title: '⚙️ <b>تنظیمات</b>',
  settings_body: 'زبان فعلی: <b>{locale}</b>\n\nزبان مورد نظر را انتخاب کنید:',

  help_title: '❓ <b>راهنما و دستورات</b>',
  help_body:
    '<b>دستورات</b>\n' +
    '• /start — باز کردن منوی اصلی\n' +
    '• /menu — بروزرسانی پنل\n' +
    '• /help — نمایش این راهنما\n\n' +
    'جابه‌جایی بین منوها با ویرایش همین پیام انجام می‌شود تا گفت‌وگو شلوغ نشود.',

  coming_soon_channels:
    '📢 <b>کانال‌های من</b>\n\nثبت کانال، بررسی دسترسی‌ها، افزودن منابع محتوا و مدیریت انتشار در فازهای بعدی فعال می‌شود.',
  coming_soon_subscription:
    '⭐ <b>اشتراک و کیف پول</b>\n\nپلن‌های اشتراک، پرداخت با Telegram Stars، کد تخفیف، دعوت دوستان و کیف پول در فاز ۲ فعال می‌شود.',

  admin_title: '🛡️ <b>پنل مدیریت کل</b>',
  admin_body:
    '<b>کاربران</b>\n' +
    '• کل: <code>{usersTotal}</code> (مدیران: <code>{usersAdmins}</code>، مسدود: <code>{usersBanned}</code>)\n\n' +
    '<b>صف کارهای پس‌زمینه</b>\n' +
    '• در انتظار: <code>{jobsQueued}</code> · در حال اجرا: <code>{jobsRunning}</code>\n' +
    '• انجام‌شده: <code>{jobsDone}</code> · ناموفق: <code>{jobsDead}</code>',
  admin_audit_title: '📜 <b>آخرین رویدادهای ممیزی</b>',
  admin_audit_empty: 'هنوز رویدادی ثبت نشده است.',
  admin_test_job_enqueued: 'کار آزمایشی #{id} در صف ثبت شد.',
  admin_denied: 'دسترسی غیرمجاز: این بخش مخصوص مدیر ارشد است.',

  banned_notice: '⛔ حساب کاربری شما مسدود شده است.\n{reason}',
  banned_no_reason: 'در صورت اشتباه با پشتیبانی تماس بگیرید.',
  unknown_action: 'این دکمه دیگر معتبر نیست. بازگشت به منوی اصلی.',
  internal_error: 'خطایی رخ داد. لطفاً لحظاتی دیگر دوباره تلاش کنید.',
};
