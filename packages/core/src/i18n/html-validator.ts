/**
 * Validates Telegram Bot API HTML formatting before saving admin-edited UI texts.
 * Prevents broken HTML tags or unsafe hrefs from causing Telegram 400 errors across the bot.
 *
 * Allowed tags per https://core.telegram.org/bots/api#html-style:
 * b, strong, i, em, u, ins, s, strike, del, code, pre, a, blockquote, tg-spoiler, tg-emoji.
 */

const ALLOWED_TAGS = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'strike',
  'del',
  'code',
  'pre',
  'a',
  'blockquote',
  'tg-spoiler',
  'tg-emoji',
]);

export interface HtmlValidationResult {
  valid: boolean;
  error?: string;
}

export function validateTelegramHtml(input: string, maxLength = 3500): HtmlValidationResult {
  if (input.length === 0) return { valid: false, error: 'Text cannot be empty.' };
  if (input.length > maxLength) {
    return { valid: false, error: `Text exceeds maximum length (${maxLength} characters).` };
  }

  const stack: string[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === '>') {
      return { valid: false, error: 'Unescaped ">" outside of a tag (use &gt;).' };
    }
    if (ch !== '<') {
      i++;
      continue;
    }

    const close = input.indexOf('>', i + 1);
    if (close === -1) {
      return { valid: false, error: 'Unclosed "<" tag (use &lt; for literal <).' };
    }

    const rawTag = input.slice(i + 1, close).trim();
    if (!rawTag || rawTag.includes('<')) {
      return { valid: false, error: 'Malformed HTML tag.' };
    }

    const isClosing = rawTag.startsWith('/');
    const body = isClosing ? rawTag.slice(1).trim() : rawTag;
    const spaceIdx = body.search(/\s/);
    const tagName = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
    const attrs = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1).trim();

    if (!ALLOWED_TAGS.has(tagName)) {
      return { valid: false, error: `Unsupported Telegram HTML tag: <${tagName}>.` };
    }

    if (isClosing) {
      if (attrs.length > 0) {
        return { valid: false, error: `Closing tag </${tagName}> cannot have attributes.` };
      }
      const expected = stack.pop();
      if (expected !== tagName) {
        return {
          valid: false,
          error: expected
            ? `Mismatched closing tag </${tagName}> (expected </${expected}>).`
            : `Unexpected closing tag </${tagName}>.`,
        };
      }
    } else {
      if (tagName === 'a') {
        const hrefMatch = /^href\s*=\s*(?:"([^"]*)"|'([^']*)')$/i.exec(attrs);
        const href = hrefMatch?.[1] ?? hrefMatch?.[2];
        if (!href || !/^(https?:\/\/|tg:\/\/)/i.test(href)) {
          return {
            valid: false,
            error: '<a> tag requires href="https://...", "http://...", or "tg://...".',
          };
        }
      } else if (tagName === 'code' || tagName === 'pre') {
        if (
          attrs &&
          !/^class\s*=\s*(?:"language-[a-z0-9_+-]+"|'language-[a-z0-9_+-]+')$/i.test(attrs)
        ) {
          return { valid: false, error: `Invalid attributes on <${tagName}>.` };
        }
      } else if (tagName === 'blockquote') {
        if (attrs && !/^expandable$/i.test(attrs)) {
          return { valid: false, error: '<blockquote> only supports the expandable attribute.' };
        }
      } else if (tagName === 'tg-emoji') {
        if (!/^emoji-id\s*=\s*(?:"\d+"|'\d+')$/i.test(attrs)) {
          return { valid: false, error: '<tg-emoji> requires emoji-id="<digits>".' };
        }
      } else if (attrs.length > 0) {
        return { valid: false, error: `Tag <${tagName}> does not accept attributes.` };
      }
      stack.push(tagName);
    }

    i = close + 1;
  }

  if (stack.length > 0) {
    return { valid: false, error: `Unclosed tag: <${stack[stack.length - 1]}>.` };
  }

  return { valid: true };
}
