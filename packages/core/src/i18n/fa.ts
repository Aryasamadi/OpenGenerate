import type { MessageCatalog } from './en.js';

export const fa: MessageCatalog = {
  lang_name_en: '🇬🇧 English',
  lang_name_fa: '🇮🇷 فارسی',

  onboarding_title: '👋 <b>به OpenGenerate خوش آمدید</b>',
  onboarding_body:
    'پلتفرم هوشمند خودکارسازی و انتشار محتوای تلگرام.\n\nبرای ادامه، زبان رابط کاربری را انتخاب کنید:',
  lang_saved: 'زبان به فارسی تغییر یافت.',

  home_title: '✈️ <b>OpenGenerate</b>',
  home_greeting: 'سلام، {name}.',
  home_subtitle: 'کانال‌ها، منابع محتوا، پردازش هوش مصنوعی و زمان‌بندی انتشار را یک‌جا مدیریت کنید.',
  home_role_admin: '🛡️ نقش: <b>مدیر ارشد</b>',
  home_role_channel_admin: '📢 نقش: <b>مدیر کانال</b>',
  home_role_user: '👤 حساب کاربری: <b>عادی</b>',

  btn_channels: '📢 کانال‌های من',
  btn_subscription: '⭐ اشتراک و کیف پول',
  btn_support: '💬 پشتیبانی',
  btn_account: '👤 حساب کاربری',
  btn_settings: '⚙️ زبان و تنظیمات',
  btn_help: '❓ راهنما',
  btn_admin: '🛡️ مدیریت کل',
  btn_back_home: '⬅️ منوی اصلی',
  btn_back: '⬅️ بازگشت',
  btn_cancel: '❌ انصراف',
  btn_skip: '⏭️ رد کردن',
  btn_refresh: '🔄 بروزرسانی',
  btn_prev: '◀️ قبلی',
  btn_next: 'بعدی ▶️',

  account_title: '👤 <b>حساب کاربری</b>',
  account_body: 'شناسه: <code>{id}</code>\nنقش: <b>{role}</b>\nزبان: <b>{locale}</b>',
  role_user: 'کاربر عادی',
  role_channel_admin: 'مدیر کانال',
  role_super_admin: 'مدیر ارشد',

  settings_title: '⚙️ <b>تنظیمات</b>',
  settings_body: 'زبان فعلی: <b>{locale}</b>\n\nزبان مورد نظر را انتخاب کنید:',

  help_title: '❓ <b>راهنما و دستورات</b>',
  help_body:
    '<b>دستورات</b>\n' +
    '• /start — باز کردن منوی اصلی\n' +
    '• /menu — بروزرسانی پنل\n' +
    '• /support — درخواست‌های پشتیبانی\n' +
    '• /cancel — لغو عملیات فعلی\n' +
    '• /help — نمایش این راهنما\n\n' +
    'جابه‌جایی بین منوها با ویرایش همین پیام انجام می‌شود تا گفت‌وگو شلوغ نشود.',

  coming_soon_channels:
    '📢 <b>کانال‌های من</b>\n\nثبت کانال، بررسی دسترسی‌ها، افزودن منابع محتوا و مدیریت انتشار در فاز ۳ فعال می‌شود.',
  coming_soon_subscription:
    '⭐ <b>اشتراک و کیف پول</b>\n\nپلن‌های اشتراک، پرداخت با Telegram Stars، کد تخفیف، دعوت دوستان و کیف پول در فاز ۲ فعال می‌شود.',

  mship_gate_title: '🔔 <b>عضویت اجباری در کانال</b>',
  mship_gate_body:
    'برای ادامه استفاده از OpenGenerate، لطفاً ابتدا در کانال(های) زیر عضو شوید و سپس دکمه <b>بررسی عضویت</b> را بزنید:',
  mship_btn_verify: '✅ عضو شدم — بررسی',
  mship_still_missing: 'لطفاً ابتدا در همه کانال‌های بالا عضو شوید و دوباره بررسی کنید.',
  mship_verified: 'عضویت شما تأیید شد! خوش آمدید.',

  support_title: '💬 <b>درخواست‌های پشتیبانی</b>',
  support_body: 'درخواست جدید ثبت کنید یا برای مشاهده پاسخ‌ها یکی از تیکت‌های قبلی را باز کنید.',
  support_empty: 'هنوز درخواست پشتیبانی ثبت نکرده‌اید.',
  support_btn_new: '➕ ثبت درخواست جدید',
  support_prompt_subject:
    '📝 <b>ثبت تیکت پشتیبانی (مرحله ۱ از ۲)</b>\n\nموضوع کوتاه درخواست خود را ارسال کنید (۳ تا ۱۲۰ کاراکتر):',
  support_prompt_body:
    '📝 <b>ثبت تیکت پشتیبانی (مرحله ۲ از ۲)</b>\nموضوع: <b>{subject}</b>\n\nحالا شرح کامل سؤال یا مشکل خود را بنویسید:',
  support_created: '✅ تیکت پشتیبانی <code>#{id}</code> ثبت شد. به‌زودی پاسخ می‌دهیم.',
  support_ticket_header: '🎫 <b>تیکت #{id}</b> · {status}\n<b>موضوع:</b> {subject}',
  support_status_open: '🟢 باز',
  support_status_answered: '💬 پاسخ داده‌شده',
  support_status_closed: '🔒 بسته',
  support_btn_reply: '💬 ارسال پاسخ',
  support_btn_close: '🔒 بستن تیکت',
  support_prompt_reply: '💬 <b>پاسخ به تیکت #{id}</b>\n\nپیام خود را در ادامه ارسال کنید:',
  support_reply_sent: '✅ پاسخ ثبت شد.',
  support_closed: '🔒 تیکت #{id} بسته شد.',
  support_user_notify:
    '📩 <b>پاسخ جدید برای تیکت پشتیبانی #{id}</b>\n<b>موضوع:</b> {subject}\n\n{body}',
  support_btn_view_ticket: '📩 مشاهده تیکت #{id}',

  admin_title: '🛡️ <b>پنل مدیریت کل</b>',
  admin_body:
    '<b>کاربران</b>\n' +
    '• کل: <code>{usersTotal}</code> · مدیر کانال: <code>{channelAdmins}</code> · مدیر ارشد: <code>{usersAdmins}</code> · مسدود: <code>{usersBanned}</code>\n\n' +
    '<b>عملیات</b>\n' +
    '• خودکارسازی سراسری: {automation}\n' +
    '• تیکت‌های باز: <code>{ticketsOpen}</code> · کانال‌های عضویت اجباری فعال: <code>{mandatoryActive}</code>\n' +
    '• متن‌های سفارشی رابط کاربری: <code>{customTexts}</code>\n\n' +
    '<b>صف کارهای پس‌زمینه</b>\n' +
    '• در انتظار: <code>{jobsQueued}</code> · در حال اجرا: <code>{jobsRunning}</code> · انجام‌شده: <code>{jobsDone}</code> · ناموفق: <code>{jobsDead}</code>',
  status_on: '🟢 <b>فعال</b>',
  status_off: '🔴 <b>غیرفعال</b>',
  btn_admin_users: '👥 کاربران',
  btn_admin_tickets: '🎫 تیکت‌های پشتیبانی',
  btn_admin_mandatory: '📢 عضویت اجباری',
  btn_admin_texts: '📝 متن‌های رابط (FA/EN)',
  btn_admin_automation_on: '🟢 خودکارسازی: فعال',
  btn_admin_automation_off: '🔴 خودکارسازی: غیرفعال',
  btn_admin_test_job: '⚙️ کار آزمایشی',
  btn_admin_audit: '📜 گزارش ممیزی',
  admin_automation_toggled: 'وضعیت خودکارسازی سراسری تغییر کرد.',
  admin_test_job_enqueued: 'کار آزمایشی #{id} در صف ثبت شد.',
  admin_denied: 'دسترسی غیرمجاز: این بخش مخصوص مدیر ارشد است.',

  admin_users_title: '👥 <b>مدیریت کاربران</b>',
  admin_users_summary:
    'فیلتر: <b>{filter}</b> · تعداد: <code>{total}</code> (صفحه {page} از {totalPages})',
  admin_users_empty: 'کاربری با این فیلتر پیدا نشد.',
  btn_search_user: '🔍 جستجوی کاربر',
  btn_filter_all: 'همه',
  btn_filter_users: 'عادی',
  btn_filter_ch_admins: 'مدیر کانال',
  btn_filter_admins: 'مدیر ارشد',
  btn_filter_banned: 'مسدود',
  admin_user_search_prompt:
    '🔍 <b>جستجوی کاربر</b>\n\nشناسه عددی تلگرام، <code>@username</code> یا بخشی از نام را ارسال کنید:',
  admin_user_search_results: '🔍 <b>نتایج جستجو برای</b> <code>{query}</code> ({count})',
  admin_user_search_empty: 'کاربری مطابق با <code>{query}</code> پیدا نشد.',
  admin_user_detail:
    '👤 <b>اطلاعات کاربر</b>\n\n' +
    '• شناسه: <code>{id}</code>\n' +
    '• نام: {name}\n' +
    '• نام کاربری: {username}\n' +
    '• نقش: <b>{role}</b>\n' +
    '• زبان: <b>{locale}</b>\n' +
    '• وضعیت: {status}',
  admin_user_active: '🟢 فعال',
  admin_user_banned: '⛔ مسدود ({reason})',
  btn_ban_user: '⛔ مسدودسازی',
  btn_unban_user: '✅ رفع مسدودیت',
  btn_role_user: 'نقش: کاربر عادی',
  btn_role_ch_admin: 'نقش: مدیر کانال',
  btn_role_super: 'نقش: مدیر ارشد',
  admin_ban_reason_prompt:
    '⛔ <b>مسدودسازی کاربر</b> <code>{id}</code>\n\nدلیل مسدودسازی را بنویسید یا دکمه <b>رد کردن</b> را بزنید:',
  admin_user_banned_toast: 'کاربر مسدود شد.',
  admin_user_unbanned_toast: 'مسدودیت کاربر برداشته شد.',
  admin_user_role_toast: 'نقش کاربر تغییر کرد.',

  admin_tickets_title: '🎫 <b>تیکت‌های پشتیبانی</b>',
  admin_tickets_summary:
    'فیلتر: <b>{filter}</b> · تعداد: <code>{total}</code> (صفحه {page} از {totalPages})',
  admin_tickets_empty: 'تیکتی در این بخش وجود ندارد.',
  btn_filter_open: 'باز',
  btn_filter_answered: 'پاسخ داده‌شده',
  btn_filter_closed: 'بسته',
  btn_admin_reopen_ticket: '🔓 بازگشایی',
  btn_admin_inspect_owner: '👤 مشاهده کاربر',
  admin_ticket_replied_toast: 'پاسخ برای کاربر ارسال شد.',
  admin_ticket_status_toast: 'وضعیت تیکت تغییر کرد.',

  admin_mship_title: '📢 <b>کانال‌های عضویت اجباری</b>',
  admin_mship_summary:
    'تعداد: <code>{total}</code> (صفحه {page} از {totalPages})\nکاربران باید در کانال‌های فعال متناسب با زبان خود عضو شوند.',
  admin_mship_empty: 'هنوز کانالی برای عضویت اجباری تنظیم نشده است.',
  btn_mship_add: '➕ افزودن کانال',
  admin_mship_detail:
    '📢 <b>کانال عضویت اجباری #{id}</b>\n\n' +
    '• عنوان: <b>{title}</b>\n' +
    '• شناسه: <code>{chatId}</code>\n' +
    '• لینک دعوت: {inviteUrl}\n' +
    '• محدوده زبان: <b>{scope}</b>\n' +
    '• وضعیت: {status}',
  btn_mship_enable: '🟢 فعال‌سازی',
  btn_mship_disable: '🔴 غیرفعال‌سازی',
  btn_mship_delete: '🗑️ حذف',
  admin_mship_add_scope_prompt:
    '📢 <b>افزودن کانال اجباری (مرحله ۱ از ۲)</b>\n\nاین کانال برای کدام زبان‌ها اعمال شود؟',
  btn_scope_all: '🌐 همه زبان‌ها',
  btn_scope_en: '🇬🇧 فقط انگلیسی',
  btn_scope_fa: '🇮🇷 فقط فارسی',
  admin_mship_add_input_prompt:
    '📢 <b>افزودن کانال اجباری (مرحله ۲ از ۲)</b>\nمحدوده زبان: <b>{scope}</b>\n\n' +
    'کانال را به یکی از شکل‌های زیر بفرستید:\n<code>@channelusername</code>\nیا برای کانال خصوصی:\n<code>-1001234567890 | https://t.me/+invite | عنوان کانال</code>\n\n' +
    '<i>نکته: ربات باید ادمین کانال باشد تا بتواند عضویت کاربران را بررسی کند.</i>',
  admin_mship_saved: '✅ کانال عضویت اجباری ذخیره شد.',
  admin_mship_deleted: 'کانال عضویت اجباری حذف شد.',

  admin_texts_title: '📝 <b>ویرایشگر متن‌های رابط کاربری</b>',
  admin_texts_summary:
    'زبان: <b>{lang}</b> · فیلتر: <b>{filter}</b> · کلیدها: <code>{total}</code> (صفحه {page} از {totalPages})',
  btn_texts_all: 'همه کلیدها',
  btn_texts_custom: 'ویرایش‌شده‌ها',
  admin_text_detail:
    '📝 <b>کلید:</b> <code>{key}</code> (<b>{lang}</b>)\n' +
    '<b>وضعیت:</b> {status}\n' +
    '<b>متغیرها:</b> {placeholders}\n\n' +
    '<b>مقدار فعلی:</b>\n<pre>{current}</pre>',
  admin_text_custom_badge: '✏️ سفارشی',
  admin_text_default_badge: '📦 پیش‌فرض',
  btn_text_edit: '✏️ ویرایش متن',
  btn_text_reset: '↩️ بازگشت به پیش‌فرض',
  admin_text_edit_prompt:
    '✏️ <b>ویرایش</b> <code>{key}</code> (<b>{lang}</b>)\n' +
    'متغیرها: {placeholders}\n\n' +
    'متن جدید را با فرمت مجاز HTML تلگرام ارسال کنید:',
  admin_text_saved: '✅ متن رابط کاربری ذخیره شد.',
  admin_text_reset_done: '↩️ متن به حالت پیش‌فرض بازگشت.',

  admin_audit_title: '📜 <b>گزارش ممیزی</b>',
  admin_audit_summary: 'کل رویدادها: <code>{total}</code> (صفحه {page} از {totalPages})',
  admin_audit_empty: 'هنوز رویدادی ثبت نشده است.',

  banned_notice: '⛔ حساب کاربری شما مسدود شده است.\n{reason}',
  banned_no_reason: 'در صورت اشتباه با پشتیبانی تماس بگیرید.',
  dialog_cancelled: 'عملیات لغو شد.',
  validation_error: '⚠️ {error}\n\nلطفاً دوباره ارسال کنید یا انصراف را بزنید.',
  unknown_action: 'این دکمه دیگر معتبر نیست. بازگشت به منوی اصلی.',
  internal_error: 'خطایی رخ داد. لطفاً لحظاتی دیگر دوباره تلاش کنید.',
};
