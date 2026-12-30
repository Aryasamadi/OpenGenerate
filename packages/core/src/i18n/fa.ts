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
  home_subtitle: 'کانال‌های تلگرام، منابع محتوا و انتشار خودکار را به‌سادگی از یک جا مدیریت کنید.',
  home_role_admin: '🛡️ نقش: <b>مدیر ارشد</b>',
  home_role_channel_admin: '📢 پنل شما: <b>آماده استفاده</b>',
  home_role_user: '👤 حساب کاربری: <b>عادی</b>',

  btn_channels: '📢 کانال‌های من',
  btn_subscription: '⭐ اشتراک و پلن‌ها',
  btn_support: '💬 پشتیبانی',
  btn_account: '👤 پروفایل من',
  btn_settings: '🌐 زبان',
  btn_help: '❓ راهنما',
  btn_admin: '🛡️ پنل مدیریت کل',
  btn_back_home: '⬅️ منوی اصلی',
  btn_back: '⬅️ بازگشت',
  btn_cancel: '❌ انصراف',
  btn_skip: '⏭️ رد کردن',
  btn_refresh: '🔄 بروزرسانی',
  btn_prev: '◀️ قبلی',
  btn_next: 'بعدی ▶️',

  account_title: '👤 <b>پروفایل کاربری</b>',
  account_body: 'شناسه: <code>{id}</code>\nنقش: <b>{role}</b>\nزبان: <b>{locale}</b>',
  role_user: 'کاربر عادی',
  role_channel_admin: 'مدیر کانال',
  role_super_admin: 'مدیر ارشد',

  settings_title: '🌐 <b>زبان رابط کاربری</b>',
  settings_body: 'زبان فعلی: <b>{locale}</b>\n\nزبان مورد نظر خود را انتخاب کنید:',

  help_title: '❓ <b>راهنما و دستورات</b>',
  help_body:
    '<b>دستورات سریع</b>\n' +
    '• /start — منوی اصلی\n' +
    '• /create — ساخت یا باز کردن پنل کانال‌ها\n' +
    '• /channels — کانال‌های من\n' +
    '• /subscribe — مشاهده پلن‌ها، سهمیه، کیف پول و دعوت دوستان\n' +
    '• /profile — اطلاعات حساب کاربری\n' +
    '• /lang — تغییر زبان ربات\n' +
    '• /support — ارتباط با پشتیبانی\n' +
    '• /paysupport — پشتیبانی مالی و پرداخت‌ها\n' +
    '• /cancel — لغو عملیات جاری\n' +
    '• /help — نمایش این راهنما',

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

  // فاز ۲ — اشتراک، کیف پول، استارز، تخفیف، دعوت دوستان و رسید دستی
  paysupport_title: '🧾 <b>پشتیبانی پرداخت و اشتراک</b>',
  paysupport_body:
    'در مورد خرید با Telegram Stars، وضعیت اشتراک، اعتبار کیف پول یا بازپرداخت به کمک نیاز دارید؟\n\n' +
    'از دکمه زیر تیکت پشتیبانی ثبت کنید تا تیم ما در سریع‌ترین زمان پیگیری کند.',

  sub_hub_title: '⭐ <b>اشتراک و کیف پول</b>',
  sub_hub_body:
    '<b>پلن فعال:</b> {planName} ({expiry})\n' +
    '<b>موجودی کیف پول:</b> <code>{balance} ⭐</code>\n\n' +
    '<b>مصرف امروز و سهمیه‌ها</b>\n' +
    '• حداکثر کانال: <code>{maxChannels}</code> · منابع هر کانال: <code>{maxSources}</code>\n' +
    '• درخواست AI امروز: <code>{usedAi} / {limitAi}</code>\n' +
    '• انتشار امروز: <code>{usedPosts} / {limitPosts}</code>\n' +
    '• هوش مصنوعی اختصاصی (BYOK): {privateAi} · پرسش‌وپاسخ گروه بحث: {qa}',
  sub_expiry_unlimited: 'بدون انقضا',
  sub_expiry_date: 'انقضا: {date}',
  yes_badge: '✅ فعال',
  no_badge: '❌ غیرفعال',
  btn_browse_plans: '📦 مشاهده پلن‌ها و ارتقا',
  btn_wallet: '💰 کیف پول',
  btn_referrals: '🎁 دعوت دوستان',
  btn_my_receipts: '🧾 رسیدهای من',

  plans_list_title: '📦 <b>پلن‌های اشتراک</b>',
  plans_list_body: 'برای مشاهده جزئیات سهمیه و روش‌های پرداخت، یکی از پلن‌ها را انتخاب کنید:',
  plan_price_free: 'رایگان',
  plan_price_stars: '{price} ⭐ / {days} روز',
  plan_detail_body:
    '📦 <b>{name}</b>\n{description}\n\n' +
    '<b>قیمت:</b> {priceLine}\n' +
    '<b>سهمیه‌ها و امکانات</b>\n' +
    '• تعداد کانال: <code>{maxChannels}</code> · منابع هر کانال: <code>{maxSources}</code>\n' +
    '• درخواست AI روزانه: <code>{dailyAi}</code> · انتشار روزانه: <code>{dailyPosts}</code>\n' +
    '• هوش مصنوعی اختصاصی: {privateAi} · پرسش‌وپاسخ گروه بحث: {qa}',
  plan_promo_applied:
    '🎟️ کد تخفیف <code>{code}</code> اعمال شد: <b>-{discount} ⭐</b> ← مبلغ نهایی: <b>{final} ⭐</b>',
  btn_pay_stars: '⭐ پرداخت {amount} استارز',
  btn_pay_wallet: '💰 پرداخت از کیف پول ({balance} ⭐)',
  btn_apply_promo: '🎟️ اعمال کد تخفیف',
  btn_clear_promo: '✖️ حذف کد تخفیف',
  btn_submit_receipt: '🧾 ارسال رسید دستی',
  promo_prompt: '🎟️ <b>اعمال کد تخفیف</b>\n\nکد تخفیف خود را در ادامه ارسال کنید:',
  promo_applied_ok: '✅ کد تخفیف با موفقیت اعمال شد.',
  payment_success_plan: '✅ پرداخت با موفقیت انجام شد! اشتراک <b>{planName}</b> برای شما فعال شد.',
  payment_success_topup:
    '✅ پرداخت موفق! <code>+{amount} ⭐</code> به کیف پول شما اضافه شد (موجودی: <code>{balance} ⭐</code>).',
  payment_invoice_sent:
    '⭐ فاکتور Telegram Stars در زیر ارسال شد. برای تکمیل خرید روی دکمه پرداخت بزنید.',

  wallet_title: '💰 <b>کیف پول داخلی</b>',
  wallet_body:
    'موجودی فعلی: <code>{balance} ⭐</code>\n\n' +
    'از اعتبار کیف پول برای خرید آنی اشتراک استفاده کنید یا آن را با Telegram Stars شارژ نمایید.',
  wallet_history_empty: 'هنوز تراکنشی در کیف پول ثبت نشده است.',
  btn_topup_custom: '✏️ مبلغ دلخواه',
  wallet_topup_prompt:
    '💰 <b>شارژ کیف پول (Telegram Stars)</b>\n\nتعداد استارز مورد نظر برای شارژ را وارد کنید (۱ تا ۱۰۰۰۰۰):',

  referral_title: '🎁 <b>دعوت دوستان و پاداش</b>',
  referral_body:
    'دوستان خود را به OpenGenerate دعوت کنید و از اولین خرید معتبر آن‌ها پاداش کیف پول دریافت کنید!\n\n' +
    '<b>کد دعوت شما:</b> <code>{code}</code>\n' +
    '<b>لینک اختصاصی دعوت:</b>\n<code>{link}</code>\n\n' +
    '<b>آمار شما</b>\n' +
    '• کاربران دعوت‌شده: <code>{invited}</code>\n' +
    '• خریدهای واجد شرایط: <code>{rewarded}</code>\n' +
    '• کل پاداش دریافتی: <code>{earned} ⭐</code>\n' +
    '• فرمول پاداش: <code>+{fixed} ⭐</code> + <code>{percent}%</code> (خریدهای حداقل <code>{minOrder} ⭐</code>)',
  referral_reward_notify:
    '🎉 <b>پاداش دعوت دوستان!</b>\nیکی از کاربران دعوت‌شده توسط شما اولین خرید خود را انجام داد و <code>+{amount} ⭐</code> به کیف پول شما واریز شد.',

  receipts_user_title: '🧾 <b>رسیدهای پرداخت من</b>',
  receipts_user_empty: 'هنوز رسید پرداخت دستی ارسال نکرده‌اید.',
  receipt_prompt_submit:
    '🧾 <b>ارسال رسید پرداخت</b>\nمبلغ: <code>{amount} ⭐</code>\n\n' +
    '{instructions}\n\n' +
    'تصویر رسید (با کپشن) یا شماره پیگیری متنی را ارسال کنید:',
  receipt_prompt_topup_amount:
    '🧾 <b>ارسال رسید شارژ کیف پول</b>\n\nبه شکل <code>مبلغ | کد پیگیری</code> بفرستید (مثلاً <code>250 | TX-99182</code>) یا تصویر رسید را با همین کپشن ارسال کنید:',
  receipt_submitted_ok: '✅ رسید <code>#{id}</code> ثبت شد و در صف بررسی مدیر قرار گرفت.',
  receipt_user_approved_notify:
    '✅ <b>رسید #{id} تأیید شد</b>\nپرداخت شما به مبلغ <code>{amount} ⭐</code> تأیید و روی حساب اعمال شد.',
  receipt_user_rejected_notify: '❌ <b>رسید #{id} رد شد</b>\nدلیل: {reason}',

  btn_admin_billing: '💰 مالی و اشتراک‌ها',
  admin_billing_title: '💰 <b>مدیریت مالی و اشتراک‌ها</b>',
  admin_billing_body:
    '• اشتراک‌های فعال: <code>{activeSubs}</code>\n' +
    '• سفارش‌های پرداخت‌شده: <code>{paidCount}</code> (مجموع: <code>{paidTotal} ⭐</code>)\n' +
    '• سفارش‌های بازپرداخت‌شده: <code>{refundedCount}</code>\n' +
    '• رسیدهای دستی در انتظار بررسی: <code>{pendingReceipts}</code>\n' +
    '• ماژول اختیاری رسید دستی: {manualStatus}\n\n' +
    '<i>هشدار قوانین تلگرام: طبق قوانین تلگرام، فروش خدمات دیجیتال (اشتراک و اعتبار AI) درون ربات باید منحصراً با Telegram Stars انجام شود. ماژول رسید دستی به‌صورت پیش‌فرض خاموش است و فعال‌سازی آن با مسئولیت اپراتور است.</i>',
  btn_admin_plans: '📦 پلن‌ها',
  btn_admin_promos: '🎟️ کدهای تخفیف',
  btn_admin_orders: '💳 سفارش‌ها و بازپرداخت',
  btn_admin_receipts: '🧾 رسیدهای دستی',
  btn_admin_toggle_manual: '🧾 رسید دستی: {state}',
  admin_manual_toggled: 'وضعیت ماژول رسید دستی تغییر کرد.',

  admin_plans_title: '📦 <b>مدیریت پلن‌ها</b>',
  btn_admin_new_plan: '➕ ایجاد پلن جدید',
  admin_plan_prompt_create:
    '📦 <b>ایجاد پلن جدید</b>\n\nفیلدها را با <code>|</code> جدا کرده و بفرستید:\n' +
    '<code>slug | Name EN | نام فارسی | priceStars | durationDays | maxChannels | maxSources | dailyAi | dailyPosts | privateAi(0/1) | qa(0/1)</code>\n\n' +
    'نمونه:\n<code>starter | Starter | استارتر | 100 | 30 | 2 | 5 | 50 | 25 | 0 | 1</code>',
  admin_plan_prompt_price:
    '✏️ <b>ویرایش قیمت و سقف‌های پلن #{id}</b>\n\nبفرستید: <code>priceStars | durationDays | maxChannels | dailyAi | dailyPosts</code>',
  btn_admin_edit_plan: '✏️ ویرایش قیمت/سقف',
  btn_admin_toggle_plan: 'تغییر وضعیت فعال',
  admin_plan_saved: '✅ پلن ذخیره شد.',

  admin_promos_title: '🎟️ <b>کدهای تخفیف</b>',
  admin_promos_empty: 'هنوز کد تخفیفی ثبت نشده است.',
  btn_admin_new_promo: '➕ کد تخفیف جدید',
  admin_promo_prompt_create:
    '🎟️ <b>ایجاد کد تخفیف</b>\n\nفیلدها را با <code>|</code> جدا کنید:\n' +
    '<code>CODE | percent|fixed | value | maxUses(0=نامحدود) | validDays(0=بی‌انقضا)</code>\n\n' +
    'نمونه:\n<code>LAUNCH25 | percent | 25 | 100 | 30</code>',
  admin_promo_saved: '✅ کد تخفیف ایجاد شد.',

  admin_orders_title: '💳 <b>سفارش‌های پرداخت</b>',
  admin_orders_empty: 'سفارشی در این فیلتر وجود ندارد.',
  admin_order_detail:
    '💳 <b>سفارش #{id}</b> · <b>{status}</b>\n' +
    '• کاربر: <code>{userId}</code>\n' +
    '• نوع: <code>{kind}</code> · روش: <code>{method}</code>\n' +
    '• مبلغ: <code>{finalAmount} ⭐</code> (اصلی: <code>{originalAmount} ⭐</code>، تخفیف: <code>{discountAmount} ⭐</code>)\n' +
    '• شناسه تراکنش: <code>{chargeId}</code>',
  btn_refund_wallet: '💰 بازپرداخت به کیف پول',
  btn_refund_stars: '⭐ بازپرداخت Stars',
  admin_refund_done: '✅ بازپرداخت انجام شد.',

  admin_receipts_title: '🧾 <b>رسیدهای پرداخت دستی</b>',
  admin_receipts_empty: 'رسیدی در این بخش وجود ندارد.',
  admin_receipt_detail:
    '🧾 <b>رسید #{id}</b> · <b>{status}</b>\n' +
    '• کاربر: <code>{userId}</code>\n' +
    '• بابت: <b>{target}</b> · مبلغ: <code>{amount} ⭐</code>\n' +
    '• کد پیگیری/شرح: <code>{reference}</code>\n' +
    '• یادداشت مدیر: {note}',
  btn_receipt_approve: '✅ تأیید',
  btn_receipt_reject: '❌ رد کردن',
  admin_receipt_reject_prompt:
    '❌ <b>رد کردن رسید #{id}</b>\n\nدلیل رد کردن رسید را برای ارسال به کاربر بنویسید:',
  admin_receipt_approved_toast: 'رسید تأیید و اعمال شد.',
  admin_receipt_rejected_toast: 'رسید رد شد.',

  btn_admin_wallet_adjust: '💰 تعدیل کیف پول',
  admin_wallet_adjust_prompt:
    '💰 <b>تعدیل کیف پول کاربر</b> <code>{id}</code>\n\nبفرستید: <code>مقدار | توضیح</code> (مثلاً <code>+100 | هدیه خوش‌آمد</code> یا <code>-50 | اصلاح</code>):',
  admin_wallet_adjusted: '✅ موجودی کیف پول به‌روزرسانی شد (موجودی جدید: {balance} ⭐).',

  // فاز ۳ — مدیریت کانال‌ها، احراز دسترسی‌ها، تنظیمات و انتقال/بازیابی مالکیت
  channels_title: '📢 <b>کانال‌های من</b>',
  channels_summary: 'کانال‌های فعال: <code>{used} / {limit}</code> (صفحه {page} از {totalPages})',
  channels_empty: 'هنوز کانالی ثبت نکرده‌اید.',
  btn_ch_add: '➕ ثبت کانال جدید',
  btn_ch_claim: '🔑 دریافت مالکیت با توکن',
  btn_ch_recover: '🛡️ بازیابی مالکیت سازنده',
  ch_register_prompt:
    '➕ <b>ثبت کانال تلگرام</b>\n\n' +
    '۱. ابتدا ربات را با دسترسی <b>ارسال پیام (Post Messages)</b> ادمین کانال کنید.\n' +
    '۲. سپس یک پیام از کانال به اینجا فوروارد کنید یا <code>@username</code> / شناسه عددی <code>-100...</code> کانال را بفرستید:',
  ch_registered_ok: '✅ کانال <b>{title}</b> احراز و ثبت شد!',
  ch_restored_ok: '✅ کانال <b>{title}</b> بازیابی و دوباره احراز شد!',
  ch_status_active: '🟢 فعال',
  ch_status_paused: '⏸️ متوقف',
  ch_status_error: '⚠️ خطای دسترسی',
  ch_status_archived: '🗄️ آرشیوشده',
  ch_detail_body:
    '📢 <b>{title}</b> ({handle})\n' +
    '• شناسه: <code>{chatId}</code> · وضعیت: {status}\n' +
    '• دسترسی ربات: ارسال {canPost} · ویرایش {canEdit} · حذف {canDelete}\n' +
    '• گروه بحث متصل: {linked}\n' +
    '• انتشار: <b>{publishMode}</b> · زبان: <b>{lang}</b> · منطقه زمانی: <code>{tz}</code>\n' +
    '• ساعات سکوت: <code>{quiet}</code>',
  ch_perm_error_box: '\n\n⚠️ <b>مشکل دسترسی:</b> {error}',
  btn_ch_pause: '⏸️ توقف موقت',
  btn_ch_resume: '▶️ فعال‌سازی',
  btn_ch_verify: '🔄 بررسی مجدد دسترسی',
  btn_ch_publishing: '⚙️ تنظیمات انتشار',
  btn_ch_content: '🧠 محتوا و هوش مصنوعی',
  btn_ch_transfer: '🔁 انتقال مالکیت',
  btn_ch_archive: '🗑️ آرشیو کانال',
  ch_verified_ok: '✅ دسترسی‌ها تأیید شد.',
  ch_verified_err: '⚠️ بررسی دسترسی ناموفق بود — جزئیات را ببینید.',
  ch_archived_ok: 'کانال آرشیو شد.',

  ch_pub_title: '⚙️ <b>تنظیمات انتشار</b> — {title}',
  ch_pub_body:
    '• حالت انتشار: <b>{publishMode}</b>\n' +
    '• زبان خروجی: <b>{lang}</b>\n' +
    '• منطقه زمانی: <code>{tz}</code>\n' +
    '• ساعات سکوت: <code>{quiet}</code>',
  publish_mode_auto: 'خودکار',
  publish_mode_manual: 'تأیید دستی',
  btn_ch_toggle_mode: '🔄 حالت: {mode}',
  btn_ch_toggle_lang: '🌐 زبان: {lang}',
  btn_ch_set_tz: '🕒 منطقه زمانی',
  btn_ch_set_quiet: '🌙 ساعات سکوت',
  ch_tz_prompt:
    '🕒 <b>تنظیم منطقه زمانی کانال</b>\n\nشناسه معتبر IANA بفرستید (مثلاً <code>Asia/Tehran</code>، <code>UTC</code> یا <code>Europe/Berlin</code>):',
  ch_quiet_prompt:
    '🌙 <b>تنظیم ساعات سکوت</b>\n\nبازه ۲۴ ساعته را به‌صورت <code>شروع-پایان</code> بفرستید (مثلاً <code>23-7</code>) یا برای غیرفعال‌سازی <code>off</code> بفرستید:',

  ch_cnt_title: '🧠 <b>تنظیمات محتوا و هوش مصنوعی</b> — {title}',
  ch_cnt_body:
    '• موضوعات: <code>{topics}</code>\n' +
    '• سبک نگارش: <b>{style}</b> · سقف کلمات: <code>{maxWords}</code> · هشتگ: <code>{maxHashtags}</code>\n' +
    '• فیلتر تبلیغات: {adFilter} · حداقل ارتباط: <code>{minRel}%</code>\n' +
    '• پرسش‌وپاسخ گروه بحث: {qa}\n' +
    '• امضای پست‌ها: {sig}\n' +
    '• دستورالعمل AI: {prompt}',
  btn_ch_topics: '🏷️ موضوعات',
  btn_ch_style: '✍️ سبک: {style}',
  btn_ch_adfilter: '🚫 فیلتر تبلیغ: {state}',
  btn_ch_qa: '💬 پرسش‌وپاسخ: {state}',
  btn_ch_signature: '🖋️ امضا',
  btn_ch_prompt: '🤖 دستورالعمل AI',
  ch_topics_prompt:
    '🏷️ <b>تنظیم موضوعات کانال</b>\n\nموضوعات را با ویرگول جدا کرده و بفرستید (مثلاً <code>هوش مصنوعی, فناوری, استارتاپ</code>) یا <code>clear</code> بفرستید:',
  ch_signature_prompt:
    '🖋️ <b>تنظیم امضای کانال</b>\n\nمتن فوتر با فرمت مجاز HTML تلگرام (حداکثر ۳۰۰ کاراکتر، مثلاً <code>📣 @mychannel</code>) یا <code>clear</code> بفرستید:',
  ch_prompt_prompt:
    '🤖 <b>دستورالعمل اختصاصی هوش مصنوعی کانال</b>\n\nدستورالعمل دلخواه (حداکثر ۱۵۰۰ کاراکتر) یا <code>clear</code> بفرستید:',

  ch_transfer_issued:
    '🔁 <b>توکن یک‌بارمصرف انتقال مالکیت</b>\n\n' +
    'کانال: <b>{title}</b>\n' +
    'توکن (فقط همین یک بار نمایش داده می‌شود، اعتبار ۱۵ دقیقه):\n<code>{token}</code>\n\n' +
    'این توکن را به‌صورت خصوصی برای ادمین مقصد بفرستید تا از بخش <b>کانال‌های من ← دریافت مالکیت با توکن</b> آن را ثبت کند.',
  btn_ch_revoke_tokens: '❌ لغو توکن‌های فعال',
  ch_tokens_revoked: 'توکن‌های فعال مالکیت لغو شدند.',
  ch_claim_prompt:
    '🔑 <b>دریافت مالکیت کانال</b>\n\nتوکن یک‌بارمصرف انتقال (<code>ogt_...</code>) یا بازیابی (<code>ogr_...</code>) را ارسال کنید:',
  ch_claim_ok: '✅ مالکیت کانال <b>{title}</b> با موفقیت به حساب شما منتقل شد!',
  ch_recover_prompt:
    '🛡️ <b>بازیابی مالکیت توسط سازنده کانال</b>\n\n' +
    'اگر <b>سازنده اصلی (Creator)</b> کانال در تلگرام هستید، پیامی از کانال فوروارد کنید یا <code>@username</code> / شناسه <code>-100...</code> آن را بفرستید:',
  ch_recover_issued:
    '🛡️ <b>سازنده کانال احراز شد!</b>\n\nکانال: <b>{title}</b>\n' +
    'توکن یک‌بارمصرف بازیابی (اعتبار ۱۰ دقیقه):\n<code>{token}</code>\n\n' +
    'برای تکمیل بازیابی، وارد <b>دریافت مالکیت با توکن</b> شوید و این کد را وارد کنید.',
  ch_owner_transferred_notify:
    'ℹ️ مالکیت کانال <b>{title}</b> به کاربر تلگرام با شناسه <code>{newOwnerId}</code> منتقل شد.',
  ch_perms_lost_notify:
    '⚠️ <b>از دست رفتن دسترسی کانال</b>\n\nکانال: <b>{title}</b>\nعلت: {error}\n\nانتشار خودکار این کانال تا زمان بازگرداندن دسترسی ربات متوقف شد.',
  ch_perms_restored_notify:
    '✅ <b>دسترسی کانال بازیابی شد</b>\n\nکانال <b>{title}</b> دوباره فعال است.',

  btn_admin_channels: '📢 کانال‌ها',
  admin_channels_title: '📢 <b>کانال‌های پلتفرم</b>',
  admin_channels_empty: 'کانالی در این فیلتر وجود ندارد.',
  btn_admin_issue_recovery: '🛡️ صدور توکن بازیابی',
  admin_recovery_issued:
    '🛡️ <b>توکن بازیابی مدیر کل صادر شد</b>\n\nکانال: <b>{title}</b>\n' +
    'توکن یک‌بارمصرف (اعتبار ۳۰ دقیقه):\n<code>{token}</code>\n\n' +
    'گیرنده برای استفاده از توکن باید ادمین یا سازنده واقعی این کانال در تلگرام باشد.',

  // فاز ۴ — منابع محتوا، استخراج، اعتبارنامه‌ها و آیتم‌های کشف‌شده
  btn_ch_sources: '📡 منابع محتوا',
  src_list_title: '📡 <b>منابع محتوا</b> — {title}',
  src_list_summary: 'منابع: <code>{used} / {limit}</code> (صفحه {page} از {totalPages})',
  src_list_empty:
    'هنوز منبعی ثبت نشده است. با دکمه <b>افزودن منبع</b> می‌توانید فید RSS، API، نقشه سایت XML یا صفحه HTML متصل کنید.',
  btn_src_add: '➕ افزودن منبع',
  btn_src_items: '📰 مطالب کشف‌شده',
  src_kind_prompt: '➕ <b>افزودن منبع محتوا</b> — {title}\n\nنوع منبع مورد نظر را انتخاب کنید:',
  btn_src_kind_rss: '📰 فید RSS / Atom',
  btn_src_kind_api: '🔌 رابط JSON API',
  btn_src_kind_sitemap: '🗺️ نقشه سایت XML',
  btn_src_kind_html: '🌐 صفحه وب HTML',
  src_add_url_prompt:
    '🔗 <b>افزودن منبع {kind}</b>\n\nنشانی عمومی <code>https://...</code> را بفرستید، یا به‌صورت <code>نام منبع | https://...</code> ارسال کنید:',
  src_created_ok: '✅ منبع <b>{name}</b> با موفقیت اضافه شد!',
  src_status_active: '🟢 فعال',
  src_status_paused: '⏸️ متوقف',
  src_detail_body:
    '📡 <b>{name}</b> (<code>{kind}</code>)\n' +
    '• کانال: <b>{channel}</b>\n' +
    '• نشانی: <code>{url}</code>\n' +
    '• وضعیت: {status} · بازه بررسی: <code>{interval}</code>\n' +
    '• استخراج متن کامل: {fullArticle} · احراز هویت: {creds}\n' +
    '• کل مطالب کشف‌شده: <code>{totalDiscovered}</code> · آخرین بررسی: <code>{lastPolled}</code>',
  src_error_box: '\n\n⚠️ <b>آخرین خطا ({count} بار):</b> {error}',
  src_creds_set: '🔐 رمزنگاری‌شده',
  src_creds_none: 'ندارد',
  btn_src_test: '🧪 تست زنده منبع',
  btn_src_poll: '🔄 بررسی فوری',
  btn_src_pause: '⏸️ توقف موقت',
  btn_src_activate: '▶️ فعال‌سازی',
  btn_src_interval: '⏱️ هر {interval}',
  btn_src_full_article: '📄 متن کامل: {state}',
  btn_src_config: '⚙️ تنظیمات استخراج',
  btn_src_creds: '🔐 کلید / احراز هویت',
  btn_src_delete: '🗑️ حذف منبع',
  btn_src_delete_confirm: '⚠️ تأیید حذف منبع',
  src_delete_confirm_prompt:
    '🗑️ منبع <b>{name}</b> حذف شود؟\n\nمطالب قبلاً کشف‌شده در تاریخچه باقی می‌مانند اما این منبع دیگر بررسی نخواهد شد.',
  src_deleted_ok: 'منبع حذف شد.',
  src_test_title: '🧪 <b>نتیجه تست زنده منبع</b> — {name}',
  src_test_summary:
    '• وضعیت HTTP: <code>{status}</code> · زمان پاسخ: <code>{elapsedMs} ms</code>\n' +
    '• استخراج‌شده: <code>{found}</code> · جدید: <code>{newCount}</code> · تکراری: <code>{dupCount}</code>',
  src_test_empty: 'هیچ مطلبی با پیکربندی فعلی استخراج نشد.',
  src_test_warnings: '\n\n⚠️ <b>هشدارها:</b>\n{warnings}',
  src_poll_ok_toast: '✅ بررسی انجام شد: +{inserted} مطلب جدید ({dups} تکراری).',
  src_poll_not_modified: 'ℹ️ محتوای منبع تغییری نکرده بود (HTTP 304).',
  src_poll_err_toast: '⚠️ خطا در بررسی منبع: {error}',
  src_config_prompt:
    '⚙️ <b>تنظیمات استخراج</b> — {name} (<code>{kind}</code>)\n\n' +
    'در هر خط یک <code>key=value</code> ارسال کنید (برای پاک‌کردن مقدار، <code>clear</code> بنویسید).\n' +
    'کلیدهای مجاز:\n' +
    '• عمومی: <code>maxItemsPerPoll</code>، <code>linkPattern</code>\n' +
    '• JSON API: <code>itemsPath</code>، <code>titlePath</code>، <code>urlPath</code>، <code>bodyPath</code>، <code>imagePath</code>، <code>datePath</code>\n' +
    '• HTML: <code>itemSelector</code>، <code>titleSelector</code>، <code>linkSelector</code>، <code>contentSelector</code>، <code>imageSelector</code>\n' +
    '• Sitemap: <code>maxSubSitemaps</code>',
  src_config_saved: '✅ تنظیمات استخراج ذخیره شد.',
  src_creds_prompt:
    '🔐 <b>اعتبارنامه رمزنگاری‌شده منبع</b> — {name}\n\n' +
    'اطلاعات شما با رمزنگاری AES-256-GCM مختص همین کانال ذخیره شده و پیام شما بلافاصله پاک می‌شود.\n\n' +
    'یکی از قالب‌های زیر را بفرستید:\n' +
    '• <code>bearer YOUR_TOKEN</code>\n' +
    '• <code>header X-API-Key: YOUR_KEY</code>\n' +
    '• <code>basic username:password</code>\n' +
    '• <code>clear</code> (حذف اعتبارنامه)',
  src_creds_saved: '🔐 اعتبارنامه با رمزنگاری ذخیره شد.',
  src_creds_cleared: 'اعتبارنامه حذف شد.',
  src_items_title: '📰 <b>مطالب کشف‌شده</b> — {title}',
  src_items_summary: 'مجموع: <code>{total}</code> (صفحه {page} از {totalPages})',
  src_items_empty:
    'هنوز مطلبی برای این کانال کشف نشده است. از دکمه «بررسی فوری» روی یکی از منابع استفاده کنید.',

  // فاز ۵ — زیرساخت چندارائه‌دهنده‌ای هوش مصنوعی و مرورگر جستجوپذیر مدل‌ها
  btn_admin_ai: '🤖 زیرساخت AI',
  btn_ch_ai: '🤖 ارائه‌دهندگان AI',
  ai_pub_title: '🤖 <b>ارائه‌دهندگان عمومی هوش مصنوعی</b>',
  ai_ch_title: '🤖 <b>ارائه‌دهندگان AI کانال</b> — {title}',
  ai_list_summary: 'تعداد ارائه‌دهنده: <code>{total}</code> (صفحه {page} از {totalPages})',
  ai_pub_empty:
    'هنوز ارائه‌دهنده عمومی ثبت نشده است. می‌توانید هر سرویس سازگار با OpenAI، Anthropic یا Gemini (با Base URL دلخواه) اضافه کنید.',
  ai_ch_empty:
    'هنوز ارائه‌دهنده اختصاصی (BYOK) برای این کانال ثبت نشده است. کانال به‌طور پیش‌فرض از مدل‌های عمومی پلتفرم استفاده می‌کند.',
  ai_ch_byok_locked:
    '\n\n🔒 <i>ثبت ارائه‌دهنده AI اختصاصی (BYOK) نیازمند پلنی است که قابلیت Private AI داشته باشد.</i>',
  ai_ch_prefer_private: '• اولویت مسیریابی: <b>{mode}</b>',
  ai_mode_private_first: 'اختصاصی (BYOK) ← پشتیبان عمومی',
  ai_mode_public_only: 'اولویت با ارائه‌دهندگان عمومی',
  btn_ai_toggle_prefer: '🔀 مسیریابی: {mode}',
  btn_ai_add: '➕ افزودن ارائه‌دهنده',
  btn_ai_health: '📊 سلامت و مصرف AI',
  ai_preset_prompt:
    '➕ <b>افزودن ارائه‌دهنده هوش مصنوعی</b>\n\nیکی از پیش‌تنظیم‌ها یا حالت <b>Base URL سفارشی</b> را انتخاب کنید. وارد کردن مدل در این مرحله اختیاری است؛ پس از ثبت توکن می‌توانید لیست کامل مدل‌ها را با صفحه‌بندی و جستجو انتخاب کنید:',
  ai_baseurl_prompt:
    '🌐 <b>نشانی Base URL سفارشی ({adapter})</b>\n\nنشانی <code>https://your-gateway.example.com/v1</code> یا <code>نام | https://...</code> را بفرستید:',
  ai_apikey_prompt:
    '🔐 <b>کلید API — {name}</b>\n' +
    'نشانی پایه: <code>{baseUrl}</code>\n\n' +
    'توکن API خود را بفرستید (پیام شما بلافاصله پاک شده و با AES-256-GCM رمزنگاری می‌شود).\n' +
    '• برای تغییر Base URL هم‌زمان: <code>sk-xxx | https://proxy.example.com/v1</code>\n' +
    '• برای سرویس محلی بدون کلید: <code>none</code>\n' +
    '• <i>انتخاب مدل بلافاصله در مرحله بعد باز می‌شود!</i>',
  ai_provider_created_ok: '✅ ارائه‌دهنده <b>{name}</b> ذخیره شد!',
  ai_provider_created_browse_ok:
    '✅ ارائه‌دهنده <b>{name}</b> ذخیره شد! تعداد <code>{count}</code> مدل شناسایی شد — برای فعال‌سازی روی هر مدل بزنید یا جستجو کنید:',
  ai_provider_created_manual_hint:
    '✅ ارائه‌دهنده <b>{name}</b> ذخیره شد! دریافت خودکار لیست مدل‌ها خطا داد ({error}) — از دکمه <b>افزودن دستی مدل</b> استفاده کنید.',
  ai_detail_body:
    '🤖 <b>{name}</b> (<code>{adapter}</code>)\n' +
    '• دامنه: <b>{scope}</b> · اولویت: <code>{priority}</code>\n' +
    '• نشانی پایه: <code>{baseUrl}</code>\n' +
    '• وضعیت: {status} · کلید API: {apiKey}\n' +
    '• مدل‌های فعال: <code>{modelCount}</code> · آخرین تأخیر: <code>{latency}</code>',
  ai_status_healthy: '🟢 فعال (سالم)',
  ai_status_degraded: '🟡 فعال (ناپایدار)',
  ai_status_circuit_open: '🔴 قطع موقت (Circuit Open)',
  ai_status_paused: '⏸️ متوقف',
  ai_error_box: '\n\n⚠️ <b>آخرین خطا ({count} بار):</b> {error}',
  btn_ai_browse_models: '🔍 مرور و جستجوی مدل‌ها',
  btn_ai_enabled_models: '✅ مدل‌های فعال ({count})',
  btn_ai_manual_model: '✏️ افزودن دستی مدل',
  btn_ai_pause: '⏸️ توقف موقت',
  btn_ai_activate: '▶️ فعال‌سازی',
  btn_ai_priority: '⬆️ اولویت: {priority}',
  btn_ai_edit_baseurl: '🌐 ویرایش Base URL',
  btn_ai_edit_key: '🔐 تغییر کلید API',
  btn_ai_reset_circuit: '♻️ ریست Circuit',
  btn_ai_delete: '🗑️ حذف',
  btn_ai_delete_confirm: '⚠️ تأیید حذف',
  ai_delete_confirm_prompt: '🗑️ ارائه‌دهنده <b>{name}</b> و تمامی مدل‌های متصل به آن حذف شود؟',
  ai_deleted_ok: 'ارائه‌دهنده هوش مصنوعی حذف شد.',
  ai_circuit_reset_ok: 'وضعیت Circuit Breaker ریست شد.',
  ai_edit_baseurl_prompt:
    '🌐 <b>ویرایش Base URL</b> — {name}\nنشانی فعلی: <code>{baseUrl}</code>\n\nنشانی پایه جدید <code>https://...</code> را بفرستید:',
  ai_baseurl_saved: '✅ نشانی Base URL به‌روزرسانی شد.',
  ai_edit_key_prompt:
    '🔐 <b>تغییر کلید API</b> — {name}\n\nکلید API جدید را ارسال کنید (یا <code>none</code> برای حذف). پیام شما بلافاصله پاک می‌شود:',
  ai_key_saved: '🔐 کلید API جدید با رمزنگاری ذخیره شد.',
  ai_manual_model_prompt:
    '✏️ <b>افزودن دستی مدل</b> — {name}\n\nشناسه مدل را ارسال کنید (مثلاً <code>gpt-4o-mini</code>، <code>claude-sonnet-4-5</code> یا <code>gemini-2.5-flash</code>):',
  ai_model_added_ok: '✅ مدل <code>{modelId}</code> فعال شد!',
  ai_model_removed_ok: '➖ مدل <code>{modelId}</code> حذف شد.',

  // مرورگر صفحه‌بندی‌شده و قابل جستجوی مدل‌ها
  ai_explorer_title: '🔍 <b>مرورگر مدل‌ها</b> — {name}',
  ai_explorer_summary:
    'کل کاتالوگ: <code>{totalCatalog}</code> · منطبق: <code>{matching}</code> · فعال: <code>{enabled}</code> · صفحه <code>{page}/{totalPages}</code>',
  ai_explorer_search_badge: '\n🔎 جستجو: <code>{query}</code>',
  ai_explorer_family_badge: ' · فیلتر: <code>{family}</code>',
  ai_explorer_empty:
    'مدلی مطابق جستجو یا فیلتر شما یافت نشد. فیلتر را پاک کنید یا با <b>افزودن دستی مدل</b> شناسه را وارد نمایید.',
  btn_ai_search: '🔎 جستجوی مدل',
  btn_ai_clear_filter: '✖ پاک‌کردن فیلتر',
  btn_ai_refresh_catalog: '🔄 بروزرسانی لیست',
  ai_search_prompt:
    '🔎 <b>جستجوی مدل‌ها</b> — {name}\n\nبخشی از نام یا خانواده مدل را بفرستید (مثلاً <code>flash</code>، <code>claude sonnet</code>، <code>llama 70b</code>، <code>free</code>) یا برای نمایش همه <code>clear</code> بفرستید:',

  // مدل‌های فعال و تست زنده
  ai_models_title: '✅ <b>مدل‌های فعال</b> — {name}',
  ai_models_summary: 'مجموع: <code>{total}</code> (صفحه {page} از {totalPages})',
  ai_models_empty:
    'هنوز مدلی فعال نشده است. روی <b>مرور و جستجوی مدل‌ها</b> بزنید تا از لیست زنده انتخاب کنید!',
  ai_model_detail_body:
    '🧠 <b>{displayName}</b>\n' +
    '• شناسه مدل: <code>{modelId}</code>\n' +
    '• ارائه‌دهنده: <b>{provider}</b> (<code>{adapter}</code>)\n' +
    '• نقش: <b>{role}</b> · اولویت: <code>{priority}</code>\n' +
    '• پنجره زمینه: <code>{ctx}</code> · سقف خروجی: <code>{maxOut}</code>',
  btn_ai_test_model: '🧪 تست زنده (Ping)',
  btn_ai_model_role: '🎭 نقش: {role}',
  btn_ai_model_priority: '⬆️ اولویت: {priority}',
  btn_ai_model_delete: '🗑️ حذف مدل',
  ai_test_ok:
    '✅ <b>تست موفق!</b> ({latencyMs} ms)\n• توکن‌ها: <code>{pt}</code> ورودی / <code>{ct}</code> خروجی\n• پاسخ: <i>{reply}</i>',
  ai_test_fail: '❌ <b>تست ناموفق</b> ({latencyMs} ms)\n• خطا: {error}',

  // گزارش سلامت و مصرف
  ai_health_title: '📊 <b>گزارش سلامت و مصرف هوش مصنوعی</b>',
  ai_health_usage:
    '• <b>۲۴ ساعت اخیر:</b> <code>{req24}</code> درخواست (<code>{ok24}</code> موفق / <code>{err24}</code> خطا) · <code>{tok24}</code> توکن · حدود <code>{cost24}</code> · میانگین <code>{lat24}ms</code>\n' +
    '• <b>۷ روز اخیر:</b> <code>{req7}</code> درخواست · <code>{tok7}</code> توکن · حدود <code>{cost7}</code>',
  ai_health_providers_hdr: '\n\n<b>ارائه‌دهندگان عمومی:</b>',
  ai_health_no_providers: '\n\n<i>هنوز ارائه‌دهنده عمومی ثبت نشده است.</i>',

  // فاز ۶ — پردازش محتوا، صف بررسی، ساعات سکوت و انتشار
  btn_ch_posts: '📝 پست‌ها و صف بررسی',
  btn_ch_e2e: '🧪 تست کامل پایپلاین',
  btn_src_process_pending: '⚡ پردازش مطالب جدید',
  pip_list_title: '📝 <b>پست‌ها و صف بررسی</b> — {title}',
  pip_list_summary:
    '⏳ در انتظار: <code>{pending}</code> · 🕒 زمان‌بندی‌شده: <code>{scheduled}</code> · ✅ منتشرشده: <code>{published}</code> · ⚠️ ناموفق: <code>{failed}</code>',
  pip_list_empty: 'هنوز پستی در این بخش وجود ندارد.',
  pip_tab_pending: '⏳ بررسی',
  pip_tab_scheduled: '🕒 زمان‌بندی',
  pip_tab_published: '✅ منتشرشده',
  pip_tab_failed: '⚠️ ناموفق',
  pip_tab_trash: '🗑️ حذف/رد',
  pip_detail_meta:
    '📝 <b>پست #{id}</b> — <b>{channel}</b>\n' +
    '• وضعیت: <b>{status}</b> · امتیاز ارتباط: <code>{score}%</code> · دسته: <code>{category}</code>\n' +
    '• رسانه: <code>{media}</code> · مدل AI: <code>{model}</code> · زمان انتشار: <code>{sched}</code>',
  pip_detail_ad_flag: '\n• تشخیص تبلیغ: ⚠️ پرچم‌گذاری‌شده ({reason})',
  pip_detail_tg_msg: '\n• شناسه پیام تلگرام: <code>{msgId}</code>',
  pip_detail_err_box: '\n\n⚠️ <b>توضیح / خطا:</b> {error}',
  pip_detail_preview_hdr: '\n\n——— <b>پیش‌نمایش پست</b> ———\n',
  btn_pip_approve: '✅ تأیید و زمان‌بندی',
  btn_pip_publish_now: '🚀 انتشار فوری',
  btn_pip_edit: '✏️ ویرایش متن',
  btn_pip_reject: '❌ رد کردن',
  btn_pip_delete: '🗑️ حذف',
  btn_pip_recover: '♻️ بازیابی به صف بررسی',
  btn_pip_retry: '🔄 تلاش مجدد انتشار',
  pip_edit_prompt:
    '✏️ <b>ویرایش متن پست #{id}</b>\n\nمتن جدید پست را ارسال کنید (تگ‌های HTML تلگرام مانند <code>&lt;b&gt;</code>، <code>&lt;i&gt;</code> و <code>&lt;a&gt;</code> پشتیبانی می‌شوند). هشتگ‌ها، لینک منبع و امضای کانال خودکار حفظ می‌شوند:',
  pip_edited_ok: '✅ متن پست ویرایش شد.',
  pip_approved_sched: '✅ پست تأیید و برای انتشار زمان‌بندی شد.',
  pip_published_ok: '🚀 پست با موفقیت در کانال منتشر شد (پیام #{msgId})!',
  pip_rescheduled_toast: '🕒 به دلیل ساعات سکوت یا محدودیت تلگرام زمان‌بندی مجدد شد.',
  pip_uncertain_toast:
    '⚠️ وضعیت انتشار به علت خطای شبکه نامشخص است — قبل از تلاش مجدد کانال را بررسی کنید!',
  pip_publish_fail_toast: '❌ خطا در انتشار: {error}',
  pip_rejected_ok: 'پست رد شد.',
  pip_deleted_ok: 'پست به سطل زباله منتقل شد (قابل بازیابی).',
  pip_recovered_ok: '♻️ پست به صف بررسی بازیابی شد.',
  pip_process_done_toast:
    '⚡ {processed} مطلب پردازش شد: {pending} در صف بررسی، {scheduled} زمان‌بندی‌شده، {rejected} فیلترشده.',
  pip_e2e_title: '🧪 <b>نتیجه تست کامل پایپلاین (E2E)</b> — {title}',
  pip_e2e_meta:
    '• منبع: <b>{source}</b> · مدل: <code>{model}</code> · تأخیر: <code>{latencyMs} ms</code>\n' +
    '• دسته: <code>{category}</code> · امتیاز ارتباط: <code>{score}%</code> (حداقل <code>{minScore}%</code>)\n' +
    '• تبلیغ: {adFlag} · تصمیم سیستم: <b>{decision}</b>\n' +
    '<i>(تست آزمایشی — هیچ پستی در کانال منتشر نشد.)</i>',
  pip_e2e_pass: '✅ تأیید برای انتشار / صف بررسی',
  pip_e2e_filter: '🚫 فیلتر خواهد شد',

  // Phase 7 — Linked Discussion-Group AI Q&A
  btn_ch_qa_hub: '💬 پرسش‌وپاسخ گروه',
  qa_hub_title: '💬 <b>پرسش‌وپاسخ هوشمند گروه بحث</b> — {title}',
  qa_hub_body:
    '• وضعیت: <b>{status}</b> · دسترسی پلن: {planAccess}\n' +
    '• گروه متصل: <code>{linkedGroup}</code>\n' +
    '• سهمیه امروز: <code>{usedToday} / {limitToday}</code> · حالت فعال‌سازی: <b>{trigger}</b>\n' +
    '• فاصله هر کاربر: <code>{cooldown}s</code> · سقف پاسخ: <code>{maxWords} کلمه</code> · دامنه: <b>{scope}</b>\n' +
    '• دستورالعمل اختصاصی: {customPrompt}\n' +
    '• <b>۲۴ ساعت اخیر:</b> <code>{ans24}</code> پاسخ‌داده‌شده · <code>{fail24}</code> خطا · میانگین <code>{lat24}ms</code>\n' +
    '• <b>۷ روز اخیر:</b> <code>{ans7}</code> پاسخ موفق (از <code>{tot7}</code> درخواست)\n\n' +
    '<i>نکته: ربات را در گروه بحث متصل ادمین کنید (یا Group Privacy را در @BotFather غیرفعال کنید) تا ریپلای کاربران روی پست‌ها را دریافت کند.</i>',
  qa_status_on: '🟢 فعال',
  qa_status_off: '🔴 غیرفعال',
  qa_plan_ok: '✅ فعال در پلن',
  qa_plan_locked: '🔒 نیازمند ارتقای پلن',
  qa_trigger_reply: 'همه ریپلای‌های پست',
  qa_trigger_mention: 'منشن / /ask / علامت ؟',
  qa_scope_all: 'همه پست‌های کانال',
  qa_scope_tracked: 'فقط پست‌های OpenGenerate',
  btn_qa_enable: '🟢 فعال‌سازی Q&A',
  btn_qa_disable: '🔴 غیرفعال‌سازی Q&A',
  btn_qa_check_group: '🔍 بررسی دسترسی گروه',
  btn_qa_mode: '🎯 حالت: {mode}',
  btn_qa_cooldown: '⏱️ کول‌داون: {sec}s',
  btn_qa_maxwords: '📏 سقف: {words} کلمه',
  btn_qa_scope: '📌 دامنه: {scope}',
  btn_qa_prompt: '📝 دستورالعمل Q&A',
  btn_qa_test: '🧪 تست پرسش‌وپاسخ',
  btn_qa_history: '📜 تاریخچه Q&A',
  qa_toggled_on: '✅ پرسش‌وپاسخ گروه بحث فعال شد!',
  qa_toggled_off: 'پرسش‌وپاسخ گروه بحث غیرفعال شد.',
  qa_group_ok_banner:
    '✅ <b>دسترسی گروه بحث تایید شد</b> ({group})\n• عضویت ربات: ✅ · مجوز ارسال: ✅ · ادمین: {admin}',
  qa_group_warn_banner: '⚠️ <b>نتیجه بررسی گروه بحث</b>\n• خطا: {error}',
  qa_prompt_prompt:
    '📝 <b>دستورالعمل اختصاصی Q&amp;A</b> — {title}\n\nقوانین، لحن یا محدودیت‌های پاسخ‌گویی ربات در گروه بحث را بفرستید (حداکثر ۱۰۰۰ کاراکتر) یا <code>clear</code> ارسال کنید:',
  qa_prompt_saved: '✅ دستورالعمل Q&A ذخیره شد.',
  qa_test_prompt:
    '🧪 <b>تست آزمایشی پرسش‌وپاسخ</b> — {title}\n\nیک سوال نمونه درباره آخرین پست کانال بفرستید تا پاسخ هوش مصنوعی فقط اینجا پیش‌نمایش شود (بدون ارسال در گروه):',
  qa_test_result_title: '🧪 <b>پیش‌نمایش تست Q&amp;A</b> — {title}',
  qa_test_result_meta:
    '• پست: <b>{postTitle}</b>\n' +
    '• سوال: <i>{question}</i>\n' +
    '• ارائه‌دهنده: <b>{provider}</b> · مدل: <code>{model}</code> · تأخیر: <code>{latencyMs} ms</code>\n\n' +
    '——— <b>پیش‌نمایش پاسخ ربات</b> ———\n',
  qa_history_title: '📜 <b>تاریخچه پرسش‌وپاسخ گروه</b> — {title}',
  qa_history_summary: 'کل تعاملات: <code>{total}</code> (صفحه {page}/{totalPages})',
  qa_history_empty:
    'هنوز تعامل پرسش‌وپاسخی ثبت نشده است. پس از فعال‌سازی، در گروه بحث روی یک پست ریپلای بزنید.',

  // Phase 8 — Super-Admin Broadcasts, System Health, DLQ & Operational Reports
  btn_admin_broadcasts: '📣 اعلان همگانی',
  btn_admin_health: '🩺 سلامت سیستم',
  btn_admin_report: '📊 گزارش جامع',
  ops_bcast_title: '📣 <b>اعلان‌های همگانی پلتفرم</b>',
  ops_bcast_summary: 'کل کمپین‌ها: <code>{total}</code> (صفحه {page}/{totalPages})',
  ops_bcast_empty: 'هنوز اعلان همگانی ثبت نشده است. برای ایجاد، <b>اعلان جدید</b> را بزنید.',
  btn_ops_bcast_new: '➕ اعلان جدید',
  ops_bcast_audience_prompt:
    '📣 <b>ایجاد اعلان همگانی جدید</b>\n\nگروه مخاطبان هدف را انتخاب کنید:',
  btn_ops_aud_all: '👥 همه کاربران فعال',
  btn_ops_aud_ch: '📢 ادمین‌های کانال',
  btn_ops_aud_fa: '🇮🇷 فارسی‌زبان‌ها',
  btn_ops_aud_en: '🇬🇧 انگلیسی‌زبان‌ها',
  btn_ops_aud_sub: '⭐ مشترکین فعال',
  ops_bcast_body_prompt:
    '✍️ <b>نگارش متن اعلان</b>\n• مخاطبان: <b>{audience}</b> (حدود <code>{count}</code> کاربر)\n\nمتن پیام را ارسال کنید (پشتیبانی از HTML تلگرام: <code>&lt;b&gt;</code>، <code>&lt;i&gt;</code>، <code>&lt;code&gt;</code>، <code>&lt;a&gt;</code>). پیش از ارسال، پیش‌نمایش کامل نمایش داده می‌شود:',
  ops_bcast_detail_meta:
    '📣 <b>اعلان #{id}</b>\n' +
    '• وضعیت: <b>{status}</b> · مخاطب: <b>{audience}</b>\n' +
    '• پیشرفت: <code>{sent} / {total}</code> ارسال‌شده · 🚫 <code>{blocked}</code> مسدود/بلاک · ⚠️ <code>{failed}</code> خطا',
  ops_bcast_err_line: '\n• آخرین یادداشت: <i>{error}</i>',
  ops_bcast_preview_hdr: '\n\n——— <b>پیش‌نمایش پیام</b> ———\n',
  btn_ops_bcast_send: '🚀 شروع ارسال',
  btn_ops_bcast_cancel: '🛑 توقف / لغو',
  ops_bcast_launched_toast: '🚀 اعلان در صف ارسال ضد-فلاد قرار گرفت!',
  ops_bcast_cancelled_toast: 'ارسال اعلان لغو شد.',
  ops_health_title: '🩺 <b>سلامت سیستم و عملیات</b>',
  ops_health_verdict_healthy: '🟢 سالم (HEALTHY)',
  ops_health_verdict_degraded: '🟡 نیازمند توجه (DEGRADED)',
  ops_health_verdict_critical: '🔴 بحرانی (CRITICAL)',
  ops_health_body:
    '• وضعیت کل: <b>{verdict}</b> · اتوماسیون سراسری: <b>{auto}</b>\n' +
    '• <b>صف کارها:</b> <code>{queued}</code> در صف (<code>{overdue}</code> معوق) · <code>{running}</code> در اجرا (<code>{expired}</code> منقضی) · <code>{dead}</code> خطادار (Dead)\n' +
    '• <b>کانال‌ها:</b> <code>{chActive}</code> فعال · <code>{chPaused}</code> متوقف · <code>{chErr}</code> خطای دسترسی\n' +
    '• <b>منابع:</b> <code>{srcActive}/{srcTotal}</code> فعال · <code>{srcFail}</code> دارای خطا\n' +
    '• <b>پست‌ها:</b> <code>{postPub24}</code> انتشار (۲۴س) · <code>{postRev}</code> صف بررسی · <code>{postSched}</code> زمان‌بندی · <code>{postFail}</code> خطا · <code>{postUnc}</code> نامشخص\n' +
    '• <b>پرسش‌وپاسخ (۲۴س):</b> <code>{qaAns}</code> پاسخ · <code>{qaFail}</code> خطا · <code>{qaQuota}</code> سهمیه · میانگین <code>{qaLat}ms</code>\n' +
    '• <b>هوش مصنوعی عمومی:</b> <code>{aiActive}/{aiTotal}</code> فعال · <code>{aiOpen}</code> مدار باز · <code>{aiDeg}</code> افت کیفیت · خطای ۲۴س <code>{aiErr24}/{aiReq24}</code>\n' +
    '• <b>اعلان‌ها:</b> <code>{bcActive}</code> در حال ارسال · <code>{bcDone}</code> تکمیل‌شده',
  ops_health_alerts_hdr: '\n\n⚠️ <b>هشدارهای فعال:</b>\n',
  ops_health_failing_src_hdr: '\n\n📡 <b>منابع دارای بیشترین خطا:</b>\n',
  btn_ops_dlq: '💀 کارهای خطادار ({count})',
  btn_ops_maint: '🧹 اجرای پاک‌سازی اکنون',
  ops_maint_triggered_toast: '🧹 جاب نگهداری و پاک‌سازی در صف قرار گرفت!',
  ops_dlq_title: '💀 <b>صف کارهای خطادار (Dead-Letter)</b>',
  ops_dlq_summary: 'کارهای Dead: <code>{total}</code> (صفحه {page}/{totalPages})',
  ops_dlq_empty: '✅ هیچ کار خطاداری وجود ندارد! صف کاملاً سالم است.',
  btn_ops_dlq_retry_one: '🔄 تلاش مجدد #{id}',
  btn_ops_dlq_retry_all: '♻️ تلاش مجدد همه',
  btn_ops_dlq_purge: '🗑️ پاک‌کردن همه',
  ops_dlq_retried_one: '🔄 جاب #{id} دوباره به صف بازگشت.',
  ops_dlq_retried_all: '♻️ تعداد {count} جاب خطادار دوباره به صف برگشت.',
  ops_dlq_purged: '🗑️ تعداد {count} جاب خطادار حذف شد.',
  ops_report_title: '📊 <b>گزارش جامع آمار و عملیات پلتفرم</b>',
  ops_report_body:
    '<b>👥 کاربران و رشد</b>\n' +
    '• کل کاربران: <code>{uTotal}</code> (+<code>{uNew24}</code> ۲۴س / +<code>{uNew7}</code> ۷روز)\n' +
    '• کاربران فعال: <code>{uAct24}</code> (۲۴س) / <code>{uAct7}</code> (۷روز)\n' +
    '• نقش‌ها: <code>{uChAdm}</code> ادمین کانال · <code>{uSAdm}</code> سوپرادمین · <code>{uBan}</code> مسدود\n' +
    '• زبان‌ها: فارسی <code>{uFa}</code> · انگلیسی <code>{uEn}</code> · نامشخص <code>{uUnset}</code>\n\n' +
    '<b>💳 اشتراک‌ها و مالی</b>\n' +
    '• اشتراک‌های فعال: <code>{subAct}</code> · رسیدهای در انتظار: <code>{recPend}</code>\n' +
    '• سفارش‌های موفق: <code>{ord24}</code> (۲۴س) / <code>{ord7}</code> (۷روز)\n' +
    '• درآمد Stars: <code>{rev7} XTR</code> (۷روز) / <code>{rev30} XTR</code> (۳۰روز)\n' +
    '• اعتبار کل کیف‌پول‌ها: <code>{walBal}</code>\n\n' +
    '<b>📡 اتوماسیون محتوا و پرسش‌وپاسخ</b>\n' +
    '• کانال‌های فعال: <code>{chAct}/{chTot}</code> · منابع فعال: <code>{srcAct}</code>\n' +
    '• مطالب کشف‌شده: <code>{it24}</code> (۲۴س) / <code>{it7}</code> (۷روز)\n' +
    '• پست‌های منتشرشده: <code>{p24}</code> (۲۴س) / <code>{p7}</code> (۷روز) / <code>{pAll}</code> کل · <code>{pRev}</code> در صف بررسی\n' +
    '• پاسخ‌های Q&amp;A گروه: <code>{q24}</code> (۲۴س) / <code>{q7}</code> (۷روز)\n\n' +
    '<b>🤖 مصرف هوش مصنوعی</b>\n' +
    '• ۲۴ ساعت: <code>{aiReq24}</code> درخواست ({aiOkPct24}% موفق) · <code>{aiTok24}</code> توکن · ~<code>{aiCost24}</code>\n' +
    '• ۷ روز: <code>{aiReq7}</code> درخواست · <code>{aiTok7}</code> توکن · ~<code>{aiCost7}</code>\n\n' +
    '<b>🛠️ عملیات پشتیبانی</b>\n' +
    '• تیکت‌های باز: <code>{tkOpen}</code> · عضویت اجباری فعال: <code>{mship}</code> · متن‌های سفارشی: <code>{uiTxt}</code> · اعلان‌های تکمیل‌شده: <code>{bcDone}</code>',

  banned_notice: '⛔ حساب کاربری شما مسدود شده است.\n{reason}',
  banned_no_reason: 'در صورت اشتباه با پشتیبانی تماس بگیرید.',
  dialog_cancelled: 'عملیات لغو شد.',
  validation_error: '⚠️ {error}\n\nلطفاً دوباره ارسال کنید یا انصراف را بزنید.',
  unknown_action: 'این دکمه دیگر معتبر نیست. بازگشت به منوی اصلی.',
  internal_error: 'خطایی رخ داد. لطفاً لحظاتی دیگر دوباره تلاش کنید.',

  // خوش‌آمدگویی و ساخت پنل
  welcome_panel_title: '👋 <b>به OpenGenerate خوش آمدید</b>',
  welcome_panel_body:
    'سلام، {name}!\n\nبا OpenGenerate محتوای کانال‌های تلگرام خود را به‌صورت هوشمند و خودکار تولید و منتشر کنید. همین حالا پنل خود را بسازید:',
  btn_create_panel: '🚀 ساخت پنل',
  panel_created_toast: '✅ پنل شما آماده است!',
  panel_created_free_toast: '✅ پنل شما ساخته شد و پلن رایگان فعال گردید!',
  panel_created_no_free_note:
    '✅ پنل شما ساخته شد. برای شروع استفاده، از دستور /subscribe پلن دلخواه خود را فعال کنید.',
  home_commands_hint: 'دستورات سریع: /subscribe · /profile · /lang · /support · /help',

  // پیام محدودیت پلن (فقط هنگام رسیدن به سقف)
  plan_limit_reached_title: '⭐ <b>رسیدن به سقف پلن فعلی</b>',
  plan_limit_reached_body:
    'شما به سقف ظرفیت پلن فعلی خود رسیده‌اید.\n\n{reason}\n\nبرای دسترسی به ظرفیت و امکانات بیشتر، اشتراک خود را ارتقا دهید. برای مشاهده پلن‌های موجود دستور /subscribe را ارسال کنید.',
  btn_view_plans: '⭐ مشاهده پلن‌ها',
  plan_limit_channels: 'پلن فعلی شما حداکثر امکان ثبت {limit} کانال را دارد.',
  plan_limit_sources: 'پلن فعلی شما حداکثر امکان ثبت {limit} منبع برای هر کانال را دارد.',
  plan_limit_ai: 'سهمیه روزانه درخواست هوش مصنوعی شما تکمیل شده است ({used}/{limit}).',
  plan_limit_posts: 'سهمیه روزانه انتشار پست شما تکمیل شده است ({used}/{limit}).',
  plan_limit_private_ai: 'اتصال سرویس هوش مصنوعی اختصاصی در پلن فعلی شما فعال نیست.',
  plan_limit_qa: 'پاسخ‌گویی هوشمند در گروه بحث در پلن فعلی شما فعال نیست.',
  plan_limit_no_active: 'در حال حاضر اشتراک فعالی ندارید.',

  // مطالعه کامل مقاله از طریق دیپ‌لینک
  btn_article_back_channel: '↩️ بازگشت به کانال',
  article_page_indicator: 'صفحه {page} از {total}',
  article_private_note: 'این دکمه فقط برای اعضای همین کانال خصوصی باز می‌شود.',
  article_unknown_note: 'اگر عضو این کانال هستید، این دکمه دقیقاً همان پست را باز می‌کند.',
  article_invalid: '⚠️ این لینک مطلب معتبر نیست.',
  article_expired: '⏳ مهلت این لینک مطلب به پایان رسیده است.',
  article_unavailable: '📭 این مطلب دیگر در دسترس نیست یا حذف شده است.',
  article_private_denied:
    '🔒 این مطلب مربوط به یک کانال خصوصی است. برای مطالعه کامل، ابتدا عضو کانال شوید.',

  // منوی ساده کانال و بخش تنظیمات
  btn_ch_settings_hub: '⚙️ تنظیمات کانال',
  btn_ch_ownership_hub: '🔑 انتقال یا بازیابی کانال',
  ch_ownership_title: '🔑 <b>انتقال و بازیابی مالکیت کانال</b>',
  ch_ownership_body:
    'اگر توکن انتقال مالکیت دارید آن را ثبت کنید، یا در صورت مالکیت اصلی کانال در تلگرام، آن را بازیابی نمایید.',
  ch_settings_hub_title: '⚙️ <b>تنظیمات کانال — {title}</b>',
  ch_settings_hub_body: 'بخش مورد نظر برای تنظیم این کانال را انتخاب کنید:',
  btn_ch_continue_reading: '📖 دکمه ادامه مطلب: {state}',
  ch_archive_confirm_title: '⚠️ <b>حذف / بایگانی کانال؟</b>',
  ch_archive_confirm_body:
    'آیا مطمئن هستید که می‌خواهید کانال <b>{title}</b> را بایگانی کنید؟ انتشار خودکار این کانال متوقف خواهد شد.',
  btn_ch_archive_confirm: '🗑️ بله، بایگانی شود',
  ch_private_label: 'خصوصی',
  ch_off_label: 'خاموش',
  ticket_sender_admin: '🛡️ <b>پشتیبانی</b>',
  ticket_sender_user: '👤 <b>شما</b>',
  admin_wallet_line: '• موجودی کیف پول: <code>{balance} ⭐</code>',
  btn_ch_full_test: '🧪 تست کامل کانال',

  // ثبت و مدیریت ساده سرویس هوش مصنوعی
  ai_direct_baseurl_prompt:
    '🤖 <b>اتصال سرویس هوش مصنوعی (مرحله ۱ از ۲)</b>\n\nآدرس <b>Base URL</b> سرویس خود را ارسال کنید (مثلاً:\n<code>https://api.openai.com/v1</code> یا <code>https://openrouter.ai/api/v1</code>).\n\n<i>نام سرویس و نوع پروتکل به‌صورت خودکار تشخیص داده می‌شود. برای نام دلخواه می‌توانید به شکل <code>نام | آدرس</code> ارسال کنید.</i>',
  btn_ai_other_protocol: '⚙️ انتخاب دستی پروتکل (Anthropic / Gemini)',
  ai_direct_apikey_prompt:
    '🔑 <b>اتصال سرویس هوش مصنوعی (مرحله ۲ از ۲)</b>\nسرویس: <b>{name}</b>\nآدرس: <code>{baseUrl}</code>\n\nحالا <b>کلید API</b> خود را ارسال کنید.\n<i>پیام شما بلافاصله از چت حذف شده و به‌صورت رمزنگاری‌شده ذخیره می‌شود. اگر سرویس بدون کلید است کلمه <code>none</code> را بفرستید.</i>',
  btn_ai_test_conn: '🧪 تست اتصال',
  btn_ai_select_default: '🎯 انتخاب مدل پیش‌فرض',
  btn_ai_edit_menu: '✏️ ویرایش',
  btn_ai_advanced_menu: '⚙️ تنظیمات پیشرفته',
  btn_ai_rename: '✏️ تغییر نام',
  btn_ai_change_protocol: '🔌 پروتکل: {adapter}',
  btn_ai_set_default_model: '⭐ انتخاب به‌عنوان مدل پیش‌فرض',
  ai_default_model_set: '✅ مدل پیش‌فرض روی {model} تنظیم شد.',
  ai_edit_menu_title: '✏️ <b>ویرایش سرویس — {name}</b>',
  ai_edit_menu_body: 'آدرس: <code>{baseUrl}</code>\nکلید API: {apiKey}',
  ai_rename_prompt: '✏️ نام جدید برای سرویس <b>{name}</b> را ارسال کنید:',
  ai_renamed_ok: '✅ نام سرویس بروزرسانی شد.',
  ai_advanced_title: '⚙️ <b>تنظیمات پیشرفته — {name}</b>',
  ai_advanced_body:
    '• پروتکل API: <code>{adapter}</code>\n• اولویت: <code>{priority}</code>\n• مدل‌های فعال: <code>{modelCount}</code>',
  ai_simple_detail_body:
    '🤖 <b>{name}</b>\n\n• وضعیت: {status}\n• مدل پیش‌فرض: <code>{defaultModel}</code>\n• آدرس پایه: <code>{baseUrl}</code>\n• کلید API: {apiKey}\n• زمان پاسخ: <code>{latency}</code>',
  ai_no_model_yet: 'هنوز انتخاب نشده',
  ai_conn_ok_full:
    '✅ <b>اتصال با موفقیت برقرار شد!</b> ({latencyMs}ms)\nمدل <code>{model}</code> به‌درستی پاسخ داد.',
  ai_conn_ok_pick_model:
    '✅ <b>اتصال برقرار شد!</b> ({latencyMs}ms · {count} مدل دریافت شد)\nحالا یک مدل پیش‌فرض را از فهرست زیر انتخاب کنید.',
  ai_conn_fail_key:
    '❌ <b>کلید API نامعتبر است</b>\nسرویس‌دهنده کلید شما را رد کرد (خطای 401/403). کلید API را اصلاح کرده و دوباره تست کنید.',
  ai_conn_fail_network:
    '❌ <b>خطا در برقراری اتصال</b>\nدسترسی به آدرس سرویس امکان‌پذیر نبود. صحت Base URL را بررسی کنید.',
  ai_conn_fail_endpoint:
    '❌ <b>آدرس یا مسیر نامعتبر (404)</b>\nآدرس پایه یا نوع پروتکل با این سرویس مطابقت ندارد.',
  ai_conn_fail_model:
    '❌ <b>مدل پشتیبانی نمی‌شود</b>\nمدل انتخاب‌شده (<code>{model}</code>) در این سرویس در دسترس نیست. مدل دیگری انتخاب کنید.',
  ai_conn_fail_rate:
    '⚠️ <b>محدودیت نرخ یا اتمام اعتبار (429)</b>\nسرویس‌دهنده به دلیل محدودیت درخواست یا کمبود اعتبار پاسخ نداد.',
  ai_conn_fail_response:
    '⚠️ <b>پاسخ نامعتبر از هوش مصنوعی</b>\nسرویس پاسخ خالی یا با قالب غیرمنتظره برگرداند.',
  ai_conn_fail_generic: '❌ <b>خطا در درخواست هوش مصنوعی</b>\n{error}',
  ai_protocol_switched: '✅ پروتکل API به {adapter} تغییر یافت.',
  ai_ch_simple_intro:
    'می‌توانید سرویس هوش مصنوعی اختصاصی خود را برای این کانال متصل کنید یا از هوش مصنوعی پیش‌فرض پلتفرم استفاده نمایید.',
  ai_ch_using_custom: 'حالت فعال: <b>هوش مصنوعی اختصاصی کانال</b>',
  ai_ch_using_platform: 'حالت فعال: <b>هوش مصنوعی پیش‌فرض پلتفرم</b>',
  btn_ai_use_custom: '🔀 حالت: اولویت با سرویس اختصاصی',
  btn_ai_use_platform: '🔀 حالت: فقط سرویس پلتفرم',

  // صفحه تشخیص ۵ مرحله‌ای کانال و هوش مصنوعی
  diag_title: '🧪 <b>تست و عیب‌یابی کامل — {title}</b>',
  diag_verdict_ok:
    '✅ <b>همه‌چیز آماده است!</b> اتصال هوش مصنوعی، قالب‌بندی و دسترسی کانال با موفقیت تأیید شد.',
  diag_verdict_fail: '⚠️ <b>مشکلی شناسایی شد</b> — مراحل خطادار زیر را بررسی کنید:',
  diag_stage_perms: 'دسترسی ربات در کانال',
  diag_stage_ai_conn: 'اتصال و مدل هوش مصنوعی',
  diag_stage_extract: 'استخراج محتوا از منبع',
  diag_stage_ai_gen: 'تولید محتوا با هوش مصنوعی',
  diag_stage_format: 'قالب‌بندی تلگرام',
  diag_stage_publish: 'ارسال واقعی در کانال',
  diag_err_incorrect_channel_config:
    'دسترسی به کانال ممکن نیست — تنظیمات کانال را بررسی یا دوباره ثبت کنید.',
  diag_err_missing_bot_permissions:
    'ربات در این کانال ادمین نیست. ابتدا ربات را به‌عنوان ادمین اضافه کنید.',
  diag_err_missing_publish_permissions:
    'ربات مجوز «ارسال پیام (Post Messages)» در این کانال را ندارد.',
  diag_err_channel_paused: 'کانال در حالت توقف است (دسترسی‌های ربات سالم است).',
  diag_err_no_ai_provider: 'هیچ سرویس هوش مصنوعی فعالی متصل نیست. ابتدا یک سرویس اضافه کنید.',
  diag_err_no_ai_model: 'سرویس هوش مصنوعی متصل است اما هنوز مدل پیش‌فرضی انتخاب نشده است.',
  diag_err_provider_circuit_open:
    'سرویس هوش مصنوعی پس از خطاهای پیاپی موقتاً غیرفعال شده است. کلید API را بررسی یا از تنظیمات پیشرفته ریست کنید.',
  diag_err_provider_connection_failed:
    'اتصال به آدرس سرویس هوش مصنوعی برقرار نشد (خطای شبکه یا تایم‌اوت).',
  diag_err_invalid_api_key:
    'کلید API هوش مصنوعی نامعتبر است (401/403). کلید را در بخش هوش مصنوعی اصلاح کنید.',
  diag_err_unsupported_model: 'مدل انتخاب‌شده توسط این سرویس پشتیبانی نمی‌شود یا در دسترس نیست.',
  diag_err_ai_rate_limited: 'محدودیت نرخ یا اتمام اعتبار در سرویس هوش مصنوعی (429).',
  diag_err_invalid_ai_response: 'هوش مصنوعی پاسخ نامعتبر یا با ساختار اشتباه برگرداند.',
  diag_err_ai_request_failed:
    'درخواست به هوش مصنوعی ناموفق بود. برای خطای دقیق، جزئیات فنی را ببینید.',
  diag_err_content_extraction_failed:
    'دریافت یا خواندن منبع محتوا با خطا مواجه شد (هوش مصنوعی با متن نمونه تست شد).',
  diag_err_formatting_error: 'قالب‌بندی متن تولیدشده برای تلگرام معتبر نبود.',
  diag_err_telegram_api_error: 'تلگرام ارسال پیام آزمایشی را رد کرد.',
  diag_sample_synthetic_note:
    'هنوز منبعی اضافه نشده — هوش مصنوعی و قالب‌بندی با یک خبر نمونه داخلی تست شد.',
  diag_tech_hdr: '\n\n<b>🔎 جزئیات فنی</b>\n',
  diag_live_sent_ok: '🚀 <b>پست آزمایشی با موفقیت در کانال منتشر شد!</b> (پیام #{msgId})',
  diag_live_deleted_ok: '🗑️ پست آزمایشی از کانال حذف شد.',
  diag_live_delete_fail: '⚠️ حذف پست آزمایشی ممکن نشد (ممکن است ربات مجوز حذف پیام نداشته باشد).',
  btn_diag_send_live: '🚀 ارسال پست آزمایشی به کانال',
  btn_diag_open_post: '↗️ مشاهده پست آزمایشی',
  btn_diag_delete_post: '🗑️ حذف پست آزمایشی',
  btn_diag_show_tech: '🔎 جزئیات فنی',
  btn_diag_hide_tech: '🙈 مخفی کردن جزئیات',
  pip_process_done_with_err:
    '⚡ {processed} مورد پردازش شد ({pending} بررسی، {scheduled} زمان‌بندی، {rejected} رد، {errors} خطا).',

  // تنظیمات تعاملی پلن رایگان و پلن‌ها برای مدیر ارشد
  btn_admin_free_plan: '🎁 تنظیمات پلن رایگان',
  admin_plan_status_line: '• وضعیت: {status}\n• مدت اعتبار: <code>{duration}</code>',
  admin_plan_unlimited_days: 'نامحدود (۰ روز)',
  admin_plan_days_val: '{days} روز',
  btn_pf_duration: '⏱️ مدت: {val}',
  btn_pf_channels: '📢 سقف کانال: {val}',
  btn_pf_sources: '📡 سقف منبع/کانال: {val}',
  btn_pf_posts: '📝 انتشار روزانه: {val}',
  btn_pf_ai: '🤖 سقف AI روزانه: {val}',
  btn_pf_price: '⭐ قیمت: {val}',
  btn_pf_private_ai: '🔑 AI اختصاصی: {state}',
  btn_pf_qa: '💬 پرسش‌وپاسخ گروه: {state}',
  admin_plan_field_prompt:
    '✏️ <b>ویرایش {field}</b> برای پلن <b>{planName}</b>\nمقدار فعلی: <code>{current}</code>\n\nعدد صحیح غیرمنفی جدید را ارسال کنید (برای مدت نامحدود عدد <code>0</code> بفرستید):',
  pf_label_duration: 'مدت اعتبار (روز)',
  pf_label_channels: 'حداکثر تعداد کانال',
  pf_label_sources: 'حداکثر منبع در هر کانال',
  pf_label_posts: 'حداکثر انتشار روزانه',
  pf_label_ai: 'حداکثر درخواست AI روزانه',
  pf_label_price: 'قیمت (Telegram Stars)',
};
