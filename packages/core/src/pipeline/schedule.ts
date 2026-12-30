/**
 * Runtime-neutral IANA timezone & quiet-hours scheduler using only `Intl.DateTimeFormat`
 * (available natively on Node.js AND Telegram Serverless V8 isolates).
 */

export function getLocalHourInTimezone(unixSeconds: number, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(unixSeconds * 1000));
    const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
    const hour = Number(hourStr);
    return Number.isInteger(hour) ? hour % 24 : 0;
  } catch {
    return new Date(unixSeconds * 1000).getUTCHours();
  }
}

/**
 * Check whether a local 0..23 hour falls inside `[start, end)`.
 * Handles both overnight ranges (e.g., `23..7` => 23, 0..6) and same-day ranges (e.g., `13..16` => 13..15).
 */
export function isWithinQuietHours(
  localHour: number,
  quietStart: number | null,
  quietEnd: number | null,
): boolean {
  if (quietStart === null || quietEnd === null || quietStart === quietEnd) return false;
  if (quietStart < quietEnd) {
    return localHour >= quietStart && localHour < quietEnd;
  }
  // Overnight wrap-around (e.g. 23:00 -> 07:00)
  return localHour >= quietStart || localHour < quietEnd;
}

/**
 * Return the earliest unix timestamp `>= nowSec` outside the channel's quiet hours.
 * DST-safe: advances by exact hour boundaries and verifies local hour in `timezone`.
 */
export function computeNextPublishTime(
  nowSec: number,
  timezone: string,
  quietStart: number | null,
  quietEnd: number | null,
): number {
  if (quietStart === null || quietEnd === null || quietStart === quietEnd) {
    return nowSec;
  }
  const curHour = getLocalHourInTimezone(nowSec, timezone);
  if (!isWithinQuietHours(curHour, quietStart, quietEnd)) {
    return nowSec;
  }

  // Round up to the start of the next hour and scan up to 26 hours (handles DST fall-back cleanly)
  const baseNextHour = Math.floor(nowSec / 3600) * 3600 + 3600;
  for (let offsetHours = 0; offsetHours < 26; offsetHours++) {
    const candidate = baseNextHour + offsetHours * 3600;
    const h = getLocalHourInTimezone(candidate, timezone);
    if (!isWithinQuietHours(h, quietStart, quietEnd)) {
      // Snap to top of local hour if timezone has a 30-minute offset (e.g., Asia/Tehran UTC+03:30!)
      return snapToQuietEndMinute(candidate, timezone, quietStart, quietEnd);
    }
  }
  return nowSec + 3600;
}

/**
 * For half-hour or 45-minute offset timezones like `Asia/Tehran` (UTC+03:30) or `Asia/Kathmandu` (UTC+05:45),
 * step backward in 15-minute increments to find the exact local minute quiet hours ended.
 */
function snapToQuietEndMinute(
  firstFreeSec: number,
  timezone: string,
  quietStart: number,
  quietEnd: number,
): number {
  let best = firstFreeSec;
  for (let step = 1; step <= 4; step++) {
    const earlier = firstFreeSec - step * 900; // 15-minute steps
    const h = getLocalHourInTimezone(earlier, timezone);
    if (!isWithinQuietHours(h, quietStart, quietEnd)) {
      best = earlier;
    } else {
      break;
    }
  }
  return best;
}

/** Compute next UTC midnight unix timestamp (used to defer posts when daily post quota is exhausted). */
export function nextUtcMidnight(nowSec: number): number {
  return Math.floor(nowSec / 86_400) * 86_400 + 86_400 + 60;
}
