import { AiProviderError } from '../ai/types.js';
import type { DomainError } from '../services/errors.js';
import { TelegramApiError } from '../telegram/api.js';
import type { Locale, Translator } from './index.js';

function httpStatusHintFa(status: number | null | undefined): string {
  switch (status) {
    case 400:
      return 'درخواست نامعتبر (400)';
    case 401:
      return 'کلید API نامعتبر یا منقضی (401)';
    case 402:
      return 'اتمام اعتبار حساب AI (402)';
    case 403:
      return 'دسترسی رد شد / تحریم یا محدودیت کلید (403)';
    case 404:
      return 'آدرس پایه یا شناسه مدل یافت نشد (404)';
    case 422:
      return 'پارامترهای درخواست پشتیبانی نمی‌شود (422)';
    case 429:
      return 'محدودیت نرخ یا اتمام سهمیه (429)';
    case 500:
    case 502:
    case 503:
    case 504:
    case 520:
    case 522:
    case 524:
      return `خطای سرور ارائه‌دهنده (${status})`;
    default:
      return status ? `خطای HTTP ${status}` : '';
  }
}

function formatStructuredAiError(err: DomainError, locale: Locale): string | null {
  const d = err.details;
  if (!d) return null;
  const hasAiDetails =
    typeof d.aiFailureKind === 'string' ||
    typeof d.aiCategory === 'string' ||
    typeof d.rawError === 'string' ||
    typeof d.attemptsSummary === 'string';
  if (!hasAiDetails) return null;

  const httpStatus = typeof d.httpStatus === 'number' ? d.httpStatus : null;
  const providerName = typeof d.providerName === 'string' ? d.providerName : null;
  const modelId = typeof d.modelId === 'string' ? d.modelId : null;
  const raw = sanitizeErrorSecrets(
    typeof d.rawError === 'string'
      ? d.rawError
      : typeof d.attemptsSummary === 'string'
        ? d.attemptsSummary
        : err.message,
  ).trim();
  const target = providerName ? (modelId ? `${providerName}/${modelId}` : providerName) : '';

  if (locale !== 'fa') {
    const codePart = httpStatus ? `HTTP ${httpStatus}` : '';
    const prefix = [codePart, target].filter(Boolean).join(' · ');
    return prefix ? `AI error (${prefix}): ${raw.slice(0, 180)}` : `AI error: ${raw.slice(0, 180)}`;
  }

  const hint =
    httpStatusHintFa(httpStatus) ||
    (d.aiFailureKind === 'no_model_selected'
      ? 'مدل پیش‌فرض انتخاب نشده است'
      : d.aiFailureKind === 'no_candidates'
        ? 'سرویس یا مدل هوش مصنوعی فعالی تنظیم نشده است'
        : d.aiFailureKind === 'invalid_response'
          ? 'پاسخ JSON نامعتبر یا ناقص از مدل'
          : d.aiCategory === 'timeout'
            ? 'اتمام زمان انتظار (Timeout)'
            : 'خطا در ارتباط با هوش مصنوعی');

  const parts = [`❌ ${hint}`];
  if (target) parts.push(`[${target}]`);
  if (raw && d.aiFailureKind !== 'no_candidates' && d.aiFailureKind !== 'no_model_selected') {
    parts.push(raw.slice(0, 160));
  }
  return parts.join(' — ');
}

/**
 * Translate DomainError messages into fluent Persian (or English) for Telegram UI popups,
 * notices, and validation prompts — preserving exact HTTP/AI error codes while redacting secrets.
 */
export function localizeDomainError(
  err: DomainError,
  tr: Translator,
  locale: Locale,
  opts?: { isSuperAdmin?: boolean },
): string {
  const errorKey = typeof err.details?.errorKey === 'string' ? err.details.errorKey : null;
  const isSuperAdmin = opts?.isSuperAdmin === true;

  // 1. Structured error keys (encryption, Q&A group linking, etc.)
  if (errorKey === 'encryption_key_missing') {
    return isSuperAdmin ? tr('err_encryption_missing_admin') : tr('err_encryption_missing_user');
  }
  if (errorKey === 'encryption_decrypt_failed') {
    return isSuperAdmin ? tr('err_encryption_decrypt_admin') : tr('err_encryption_decrypt_user');
  }
  if (errorKey === 'encryption_encrypt_failed') {
    return isSuperAdmin ? tr('err_encryption_encrypt_admin') : tr('err_encryption_encrypt_user');
  }
  if (errorKey === 'qa_err_no_linked_group') {
    return tr('qa_err_no_linked_group');
  }

  // 2. Structured AI errors -> ALWAYS preserve exact HTTP status & provider/model detail!
  const aiFormatted = formatStructuredAiError(err, locale);
  if (aiFormatted) {
    return aiFormatted;
  }

  if (locale !== 'fa') {
    return sanitizeErrorSecrets(err.message);
  }

  return localizeErrorTextToFa(err.message, isSuperAdmin, tr);
}

/**
 * Format any unexpected runtime error (AiProviderError, TelegramApiError, network/timeout, Error)
 * into a concise, actionable, secret-safe message instead of hiding behind generic "internal_error".
 */
export function formatUnexpectedErrorForUser(err: unknown, locale: Locale): string {
  if (err instanceof AiProviderError) {
    const safe = sanitizeErrorSecrets(err.message).slice(0, 160);
    if (locale === 'fa') {
      const hint = httpStatusHintFa(err.httpStatus) || 'خطای سرویس هوش مصنوعی';
      return `❌ ${hint}: ${safe}`;
    }
    return `❌ AI Error${err.httpStatus ? ` (HTTP ${err.httpStatus})` : ''}: ${safe}`;
  }
  if (err instanceof TelegramApiError) {
    const safe = sanitizeErrorSecrets(err.description || err.message).slice(0, 150);
    return locale === 'fa'
      ? `❌ خطای تلگرام (${err.code}): ${safe}`
      : `❌ Telegram API (${err.code}): ${safe}`;
  }
  const raw = sanitizeErrorSecrets(err instanceof Error ? err.message : String(err)).trim();
  if (!raw) {
    return locale === 'fa' ? '❌ خطای نامشخص رخ داد.' : '❌ An unexpected error occurred.';
  }
  if (locale === 'fa') {
    if (/timeout|timed out|abort/i.test(raw)) {
      return `⏱ خطای تایم‌اوت اتصال: ${raw.slice(0, 140)}`;
    }
    const httpMatch = /\bHTTP\s*(\d{3})\b/i.exec(raw);
    if (httpMatch) {
      const code = Number(httpMatch[1]);
      return `❌ ${httpStatusHintFa(code)}: ${raw.slice(0, 140)}`;
    }
    return `❌ خطا: ${raw.slice(0, 160)}`;
  }
  return `❌ Error: ${raw.slice(0, 160)}`;
}

/**
 * Translate known service/runtime English error messages into clear, natural Persian.
 * Safely redacts any accidental secret-like tokens before returning.
 */
export function localizeErrorText(raw: string, locale: Locale): string {
  const safe = sanitizeErrorSecrets(raw);
  if (locale !== 'fa') return safe;
  return localizeErrorTextToFa(safe, false);
}

function sanitizeErrorSecrets(raw: string): string {
  return raw
    .replace(/(bot)?\d{6,15}:[A-Za-z0-9_-]{25,}/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|AIza)[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]');
}

const EXACT_FA_MAP: ReadonlyArray<[RegExp, string | ((m: RegExpExecArray) => string)]> = [
  // Encryption errors
  [
    /ENCRYPTION_KEY is not configured/i,
    'کلید رمزگذاری (ENCRYPTION_KEY) روی سرور تنظیم نشده است. لطفاً به مدیر سیستم اطلاع دهید.',
  ],
  [
    /ENCRYPTION_KEY mismatch|Cannot decrypt/i,
    'خطا در رمزگشایی اطلاعات ذخیره‌شده. احتمالاً کلید رمزگذاری (ENCRYPTION_KEY) تغییر کرده است.',
  ],
  // Channels & Permissions
  [
    /Link a discussion group to this channel/i,
    'ابتدا در تنظیمات کانال تلگرام یک گروه گفتگو (Discussion) متصل کنید و ربات را عضو گروه نمایید.',
  ],
  [
    /Provide a public @channelusername|Provide a valid @username/i,
    'لطفاً یوزرنیم عمومی کانال (@username)، شناسه عددی (-100...) یا یک پیام فورواردشده از کانال ارسال کنید.',
  ],
  [
    /already registered by another account/i,
    'این کانال قبلاً توسط حساب دیگری ثبت شده است. برای دریافت مالکیت از توکن انتقال یا بازیابی مالک کانال استفاده کنید.',
  ],
  [/already registered in your workspace/i, 'این کانال قبلاً در پنل شما ثبت شده است.'],
  [
    /Bot must be an administrator with "Post Messages"/i,
    'ربات باید در کانال مدیر (Admin) باشد و دسترسی «ارسال پیام / Post Messages» داشته باشد.',
  ],
  [
    /Bot was removed from the channel/i,
    'ربات از کانال حذف شده است. دوباره آن را با دسترسی ارسال پیام مدیر کانال کنید.',
  ],
  [/Bot lost administrator/i, 'دسترسی مدیریت یا ارسال پیام ربات در کانال لغو شده است.'],
  [/Channel owner no longer has administrator/i, 'مالک کانال دیگر دسترسی مدیریت در تلگرام ندارد.'],
  [
    /Cannot activate channel while permissions are invalid/i,
    'تا زمانی که دسترسی‌های ربات در کانال اصلاح نشده باشد، امکان فعال‌سازی وجود ندارد. ابتدا دسترسی‌ها را بررسی کنید.',
  ],
  [/Archived channels must be re-registered/i, 'کانال‌های بایگانی‌شده باید دوباره ثبت شوند.'],
  [/Cannot transfer an archived channel/i, 'کانال بایگانی‌شده قابل انتقال نیست.'],
  [
    /Target user already owns this channel|You already own this channel/i,
    'شما هم‌اکنون مالک این کانال هستید.',
  ],
  [/Invalid ownership token format/i, 'قالب توکن انتقال یا بازیابی نامعتبر است.'],
  [
    /Token is invalid, expired, or has already been used/i,
    'این توکن نامعتبر، منقضی یا قبلاً استفاده شده است.',
  ],
  [
    /This token is locked to a different Telegram account/i,
    'این توکن فقط برای یک حساب تلگرام دیگر صادر شده است.',
  ],
  [/Publish mode must be/i, 'حالت انتشار باید خودکار یا دستی باشد.'],
  [
    /Language must be 1–60 characters/i,
    'زبان خروجی باید بین ۱ تا ۶۰ کاراکتر باشد (مثلاً: فارسی، فارسی عامیانه، انگلیسی).',
  ],
  [/Invalid IANA time zone/i, 'منطقه زمانی معتبر نیست. مثال‌های معتبر: Asia/Tehran یا UTC.'],
  [
    /Quiet hours must be two distinct hours|Both quiet hours start and end/i,
    'ساعات سکوت باید دو ساعت متفاوت بین ۰ تا ۲۳ باشد (مثلاً 23-07).',
  ],
  [
    /Invalid signature HTML|Invalid Telegram HTML/i,
    'قالب HTML واردشده معتبر نیست. فقط تگ‌های مجاز تلگرام مثل <b> و <i> قابل استفاده‌اند.',
  ],
  [
    /AI instructions cannot exceed/i,
    'متن دستورالعمل هوش مصنوعی نمی‌تواند بیش از ۱۵۰۰ کاراکتر باشد.',
  ],
  [
    /Q&A instructions cannot exceed/i,
    'متن دستورالعمل پرسش‌وپاسخ نمی‌تواند بیش از ۱۰۰۰ کاراکتر باشد.',
  ],
  [/Channel #(\d+) not found/i, (m) => `کانال شماره ${m[1]} یافت نشد.`],
  [/You do not have permission to manage this channel/i, 'شما دسترسی مدیریت این کانال را ندارید.'],
  [/Account is not authorized|Account is not allowed/i, 'حساب شما مجاز به انجام این عملیات نیست.'],
  // Sources & URL guard
  [/URL must start with http:\/\/ or https:\/\//i, 'آدرس باید با http:// یا https:// شروع شود.'],
  [/URL must be between 1 and 2048/i, 'آدرس واردشده خالی یا بیش از حد طولانی است.'],
  [/URL contains invalid whitespace/i, 'آدرس شامل فاصله یا کاراکتر نامعتبر است.'],
  [/Unsupported URL scheme/i, 'پروتکل آدرس پشتیبانی نمی‌شود؛ فقط http و https مجاز است.'],
  [
    /Blocked internal hostname|Blocked internal domain|Private or reserved IP|Host must be a valid public domain/i,
    'آدرس‌های داخلی و خصوصی به دلایل امنیتی مجاز نیستند؛ لطفاً یک دامنه عمومی معتبر وارد کنید.',
  ],
  [
    /Embedded credentials .* not allowed/i,
    'قرار دادن نام کاربری و رمز عبور داخل آدرس مجاز نیست؛ از بخش اطلاعات ورود امن منبع استفاده کنید.',
  ],
  [
    /Poll interval must be between (\d+) and (\d+)/i,
    (m) => `بازه بررسی منبع باید بین ${m[1]} تا ${m[2]} ثانیه باشد.`,
  ],
  [/Source #(\d+) not found/i, (m) => `منبع شماره ${m[1]} یافت نشد.`],
  [
    /Cannot add sources to an archived channel/i,
    'امکان افزودن منبع به کانال بایگانی‌شده وجود ندارد.',
  ],
  [/Source name must be between/i, 'نام منبع باید بین ۱ تا ۸۰ کاراکتر باشد.'],
  [/Invalid link regex pattern/i, 'الگوی Regex فیلتر لینک نامعتبر است.'],
  [
    /Bearer token cannot be empty|API key value cannot be empty/i,
    'مقدار توکن یا کلید API نمی‌تواند خالی باشد.',
  ],
  // AI Providers & Models
  [
    /A channel can have at most (\d+) private AI providers/i,
    (m) => `برای هر کانال حداکثر ${m[1]} ارائه‌دهنده هوش مصنوعی اختصاصی می‌توانید ثبت کنید.`,
  ],
  [/Provider name must be at least/i, 'نام ارائه‌دهنده باید حداقل ۲ کاراکتر باشد.'],
  [
    /No healthy AI providers\/models are currently available/i,
    'هیچ ارائه‌دهنده یا مدل هوش مصنوعی فعالی در دسترس نیست. ابتدا یک ارائه‌دهنده اضافه و مدل پیش‌فرض را انتخاب کنید.',
  ],
  [
    /Could not fetch remote models from [^:]+:\s*(.+)/i,
    (m) => `دریافت فهرست مدل‌ها ناموفق بود: ${(m[1] ?? '').slice(0, 140)}`,
  ],
  [
    /Could not fetch remote models/i,
    'دریافت فهرست مدل‌ها از سرور ارائه‌دهنده ناموفق بود. آدرس Base URL و کلید API را بررسی کنید.',
  ],
  [
    /Model entry expired from cache/i,
    'فهرست مدل‌ها منقضی شده است؛ دکمه بروزرسانی را بزنید و دوباره تلاش کنید.',
  ],
  [/AI provider #(\d+) not found/i, (m) => `ارائه‌دهنده هوش مصنوعی شماره ${m[1]} یافت نشد.`],
  [/AI model #(\d+) not found/i, (m) => `مدل هوش مصنوعی شماره ${m[1]} یافت نشد.`],
  [/Model ID must be between/i, 'شناسه مدل باید بین ۱ تا ۱۴۰ کاراکتر باشد.'],
  [
    /AI(?:\s*\([^)]+\))?\s+returned an invalid structured response:\s*(.+)/i,
    (m) => `پاسخ JSON مدل نامعتبر بود: ${(m[1] ?? '').slice(0, 140)}`,
  ],
  [
    /AI returned an invalid structured response/i,
    'پاسخ مدل هوش مصنوعی ساختار استاندارد نداشت. لطفاً دوباره امتحان کنید یا مدل قوی‌تری انتخاب نمایید.',
  ],
  [
    /All AI providers failed[^:]*:\s*(.+)/i,
    (m) => `خطای سرویس هوش مصنوعی: ${(m[1] ?? '').slice(0, 150)}`,
  ],
  [
    /All AI providers failed/i,
    'ارتباط با ارائه‌دهنده هوش مصنوعی ناموفق بود. کلید API، اعتبار حساب یا مدل انتخاب‌شده را بررسی کنید.',
  ],
  // Pipeline & Posts
  [/Post #(\d+) not found/i, (m) => `پست شماره ${m[1]} یافت نشد.`],
  [/This post has already been published/i, 'این پست قبلاً در کانال منتشر شده است.'],
  [/Published posts cannot be edited/i, 'پست‌های منتشرشده از صف بازبینی قابل ویرایش نیستند.'],
  [/Post body cannot be empty/i, 'متن پست نمی‌تواند خالی باشد.'],
  [/Cannot reject an already published post/i, 'پست منتشرشده را نمی‌توان رد کرد.'],
  [
    /Only failed or uncertain posts can be retried/i,
    'فقط پست‌های ناموفق یا نامطمئن قابل تلاش مجدد هستند.',
  ],
  [/Add at least one content source/i, 'ابتدا حداقل یک منبع محتوا به کانال اضافه کنید.'],
  [
    /Channel is paused or bot lacks "Post Messages"/i,
    'کانال متوقف شده یا ربات دسترسی ارسال پیام در کانال را ندارد.',
  ],
  // Q&A
  [/Please send a question of at least 2 characters/i, 'لطفاً یک پرسش حداقل ۲ کاراکتری ارسال کنید.'],
  [/No posts found for this channel yet/i, 'هنوز پستی برای این کانال پردازش یا منتشر نشده است.'],
  [
    /Discussion group AI Q&A requires a plan/i,
    'قابلیت پرسش‌وپاسخ هوشمند گروه گفتگو در پلن فعلی شما فعال نیست. برای ارتقا دستور /subscribe را بزنید.',
  ],
  // Billing, Wallet, Promos & Support
  [/Insufficient wallet balance/i, 'موجودی کیف پول شما برای این خرید کافی نیست.'],
  [
    /Manual payment is currently disabled|Manual payment receipts are disabled/i,
    'پرداخت دستی در حال حاضر غیرفعال است.',
  ],
  [/Subject must be between/i, 'موضوع تیکت باید بین ۳ تا ۱۲۰ کاراکتر باشد.'],
  [/Support ticket #(\d+) not found/i, (m) => `تیکت پشتیبانی شماره ${m[1]} یافت نشد.`],
  [/Promo code .* not found|Invalid promo code/i, 'کد تخفیف واردشده معتبر نیست یا منقضی شده است.'],
  [/User (\d+) not found/i, (m) => `کاربر با شناسه ${m[1]} یافت نشد.`],
  [/Daily post quota reached/i, 'سهمیه انتشار روزانه پست شما به پایان رسیده است.'],
  [/Daily AI request quota reached/i, 'سهمیه روزانه درخواست هوش مصنوعی شما به پایان رسیده است.'],
  // Common Telegram API error descriptions
  [
    /chat not found|PEER_ID_INVALID/i,
    'کانال یا گروه مورد نظر در تلگرام پیدا نشد. شناسه یا یوزرنیم را بررسی و از عضویت ربات اطمینان حاصل کنید.',
  ],
  [
    /not enough rights|have no rights to send/i,
    'ربات دسترسی کافی در کانال یا گروه ندارد. دسترسی «ارسال پیام» را فعال کنید.',
  ],
  [
    /bot was kicked|bot is not a member/i,
    'ربات عضو این کانال یا گروه نیست. ابتدا ربات را اضافه کنید.',
  ],
  [
    /Too Many Requests/i,
    'تعداد درخواست‌ها به تلگرام زیاد شده است؛ لطفاً چند لحظه دیگر دوباره تلاش کنید.',
  ],
];

function localizeErrorTextToFa(raw: string, isSuperAdmin: boolean, tr?: Translator): string {
  const safe = sanitizeErrorSecrets(raw).trim();
  if (!safe) return tr ? tr('unknown_error') : 'خطای نامشخص رخ داد.';

  // Already Persian? Return cleanly as-is.
  if (/[\u0600-\u06FF]/.test(safe)) {
    return safe;
  }

  if (tr && /ENCRYPTION_KEY is not configured/i.test(safe)) {
    return isSuperAdmin ? tr('err_encryption_missing_admin') : tr('err_encryption_missing_user');
  }
  if (tr && (/ENCRYPTION_KEY mismatch/i.test(safe) || /Cannot decrypt/i.test(safe))) {
    return isSuperAdmin ? tr('err_encryption_decrypt_admin') : tr('err_encryption_decrypt_user');
  }

  for (const [pattern, replacement] of EXACT_FA_MAP) {
    const match = pattern.exec(safe);
    if (match) {
      return typeof replacement === 'function' ? replacement(match) : replacement;
    }
  }

  const httpMatch = /\bHTTP\s*(\d{3})\b/i.exec(safe);
  if (httpMatch) {
    const code = Number(httpMatch[1]);
    return `${httpStatusHintFa(code)}: ${safe.slice(0, 150)}`;
  }
  if (/timeout|timed out|abort/i.test(safe)) {
    return `اتمام زمان انتظار اتصال (Timeout): ${safe.slice(0, 140)}`;
  }
  if (/network error|fetch failed|econnrefused|enotfound/i.test(safe)) {
    return `خطای شبکه در اتصال به سرور: ${safe.slice(0, 140)}`;
  }

  // Fallback keeps concise sanitized technical reason so real errors are never hidden
  return `عملیات انجام نشد (${safe.slice(0, 140)})`;
}
