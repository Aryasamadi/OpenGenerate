import { validateTelegramHtml } from '../i18n/html-validator.js';
import type { Locale } from '../i18n/index.js';
import type { Clock, Logger } from '../ports.js';
import {
  type ArticleLink,
  type ArticleLinkRepository,
  buildTelegramPostUrl,
  generateOpaqueArticleToken,
} from '../storage/article-links-repository.js';
import type { Channel, ChannelRepository } from '../storage/phase3-repositories.js';
import type { PostRepository } from '../storage/phase6-repositories.js';
import type { UserRepository } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import { escapeAttr, escapeHtml } from '../telegram/html.js';

const VALID_ARTICLE_TOKEN = /^[A-Za-z0-9_-]{16,44}$/;
const MAX_STORED_ARTICLE_CHARS = 40_000;
const DEFAULT_PAGE_CHARS = 3_900;

export type ResolveArticleResult =
  | {
      status: 'ok';
      article: ArticleLink;
      returnUrl: string | null;
      channelTitle: string | null;
      isPrivateChannel: boolean;
      channelExists: boolean;
    }
  | { status: 'invalid' }
  | { status: 'expired' }
  | { status: 'unavailable' }
  | { status: 'private_denied'; channelTitle: string | null };

export interface PaginatedArticle {
  pages: string[];
  totalPages: number;
}

/**
 * Split a long article cleanly into Telegram-HTML-safe pages (each strictly under Telegram's 4096-char limit)
 * without ever slicing mid-HTML tag.
 */
export function paginateArticleHtml(
  title: string,
  rawBodyHtml: string,
  sourceUrl: string | null,
  locale: Locale,
  opts?: {
    maxPageChars?: number;
    privateChannelNote?: string | null;
  },
): PaginatedArticle {
  const maxChars = Math.max(800, Math.min(3950, opts?.maxPageChars ?? DEFAULT_PAGE_CHARS));
  const safeTitle = escapeHtml(title.trim().slice(0, 220));
  const header = safeTitle ? `<b>${safeTitle}</b>\n\n` : '';

  const footerParts: string[] = [];
  if (sourceUrl) {
    const label = locale === 'fa' ? 'مشاهده منبع اصلی' : 'View original source';
    footerParts.push(`🔗 <a href="${escapeAttr(sourceUrl)}">${label}</a>`);
  }
  if (opts?.privateChannelNote) {
    footerParts.push(`<i>${escapeHtml(opts.privateChannelNote)}</i>`);
  }
  const footer = footerParts.length > 0 ? `\n\n${footerParts.join('\n')}` : '';

  const cleanHtml = rawBodyHtml.trim();
  // Fast-path: if complete article fits cleanly in one Telegram message and is valid HTML, keep rich HTML!
  const singleCandidate = `${header}${cleanHtml}${footer}`;
  if (singleCandidate.length <= maxChars && validateTelegramHtml(singleCandidate, 4096).valid) {
    return { pages: [singleCandidate], totalPages: 1 };
  }

  // Rich HTML block-level pagination: when every double-newline block is self-contained valid Telegram HTML
  // and fits inside a page, split on block boundaries so bold headings, blockquotes, and bullets stay intact!
  const rawBlocks = cleanHtml
    .split(/\n\n+/)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  const bodyBudgetFirstHtml = Math.max(400, maxChars - header.length - 80);
  const bodyBudgetRestHtml = Math.max(400, maxChars - 80);
  if (
    rawBlocks.length > 1 &&
    rawBlocks.every(
      (b) => b.length <= bodyBudgetRestHtml && validateTelegramHtml(b, bodyBudgetRestHtml).valid,
    )
  ) {
    const htmlChunks: string[] = [];
    let cur = '';
    for (const block of rawBlocks) {
      const budget = htmlChunks.length === 0 ? bodyBudgetFirstHtml : bodyBudgetRestHtml;
      const cand = cur ? `${cur}\n\n${block}` : block;
      if (cand.length <= budget) {
        cur = cand;
      } else {
        if (cur) htmlChunks.push(cur);
        cur = block;
      }
    }
    if (cur) htmlChunks.push(cur);
    const totalHtml = htmlChunks.length;
    const richPages = htmlChunks.map((chunk, idx) => {
      const prefix =
        idx === 0 ? header : safeTitle ? `<b>${safeTitle}</b> (${idx + 1}/${totalHtml})\n\n` : '';
      const suffix = idx === totalHtml - 1 ? footer : '';
      return `${prefix}${chunk}${suffix}`;
    });
    if (richPages.every((p) => p.length <= 4096 && validateTelegramHtml(p, 4096).valid)) {
      return { pages: richPages, totalPages: richPages.length };
    }
  }

  // Multi-page safe splitting fallback: convert to normalized paragraph blocks (preserving plain text safely
  // so no opening/closing tag can ever be split across page boundaries).
  const normalized = cleanHtml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|blockquote|h[1-6])>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const paragraphs = normalized
    .split(/\n\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (paragraphs.length === 0) {
    const fallback = `${header}${footer}`.trim() || '—';
    return { pages: [fallback], totalPages: 1 };
  }

  const chunks: string[] = [];
  let current = '';

  const pushChunk = (text: string) => {
    const t = text.trim();
    if (t) chunks.push(t);
  };

  const bodyBudgetFirst = Math.max(400, maxChars - header.length - 80);
  const bodyBudgetRest = Math.max(400, maxChars - 80);

  for (const para of paragraphs) {
    const escapedPara = escapeHtml(para);
    const budget = chunks.length === 0 ? bodyBudgetFirst : bodyBudgetRest;

    if (escapedPara.length > budget) {
      // Flush current buffer first, then slice long paragraph on word/sentence boundaries
      if (current) {
        pushChunk(current);
        current = '';
      }
      let remaining = para;
      while (remaining.length > 0) {
        const curBudget = chunks.length === 0 ? bodyBudgetFirst : bodyBudgetRest;
        // Account for HTML escaping growth conservatively
        const sliceLimit = Math.max(200, Math.floor(curBudget * 0.85));
        if (escapeHtml(remaining).length <= curBudget) {
          current = escapeHtml(remaining);
          remaining = '';
          break;
        }
        let cut = remaining.lastIndexOf('\n', sliceLimit);
        if (cut < sliceLimit * 0.5) cut = remaining.lastIndexOf('. ', sliceLimit);
        if (cut < sliceLimit * 0.5) cut = remaining.lastIndexOf(' ', sliceLimit);
        if (cut < 100) cut = sliceLimit;
        pushChunk(escapeHtml(remaining.slice(0, cut).trim()));
        remaining = remaining.slice(cut).trim();
      }
      continue;
    }

    const candidate = current ? `${current}\n\n${escapedPara}` : escapedPara;
    if (candidate.length <= budget) {
      current = candidate;
    } else {
      pushChunk(current);
      current = escapedPara;
    }
  }
  if (current) pushChunk(current);

  const total = chunks.length;
  const pages = chunks.map((chunk, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === total - 1;
    const pagePrefix = isFirst
      ? header
      : safeTitle
        ? `<b>${safeTitle}</b> (${idx + 1}/${total})\n\n`
        : '';
    const pageSuffix = isLast ? footer : '';
    const assembled = `${pagePrefix}${chunk}${pageSuffix}`;
    return assembled.length <= 4096 ? assembled : `${assembled.slice(0, 4090)}…`;
  });

  return { pages, totalPages: pages.length };
}

export class ArticleLinkService {
  constructor(
    private readonly links: ArticleLinkRepository,
    private readonly channels: ChannelRepository,
    private readonly posts: PostRepository,
    private readonly users: UserRepository,
    private readonly api: BotApi,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  /** Generate an opaque, URL-safe token for attaching to a channel post prior to Telegram delivery. */
  generateToken(): string {
    return generateOpaqueArticleToken();
  }

  /** Build the Telegram private deep link (`https://t.me/<bot>?start=art_<token>`). */
  buildDeepLinkUrl(botUsername: string, token: string): string {
    const cleanBot = botUsername.replace(/^@+/, '').trim();
    return `https://t.me/${cleanBot}?start=art_${token}`;
  }

  /**
   * Persist the 1:1 deep-link record ONLY after Telegram confirms post publication.
   * Prevents orphan links on failed sends and duplicate records on retries.
   */
  async savePublishedArticleLink(input: {
    token: string;
    postId: number;
    channel: Channel;
    telegramMessageId: number;
    observedChannelUsername?: string | null;
    title: string;
    fullBodyHtml: string;
    sourceUrl: string | null;
    mediaType: 'photo' | 'video' | null;
    mediaUrl: string | null;
    expiresAt?: number | null;
  }): Promise<ArticleLink> {
    const username =
      (input.observedChannelUsername ?? '').replace(/^@+/, '').trim() ||
      (input.channel.username ?? '').replace(/^@+/, '').trim() ||
      null;

    const trimmedBody = input.fullBodyHtml.trim().slice(0, MAX_STORED_ARTICLE_CHARS);

    return this.links.upsertForPost({
      token: input.token,
      postId: input.postId,
      channelId: input.channel.id,
      telegramChatId: input.channel.telegramChatId,
      telegramMessageId: input.telegramMessageId,
      channelUsernameSnapshot: username,
      title: input.title,
      fullBodyHtml: trimmedBody,
      sourceUrl: input.sourceUrl,
      mediaType: input.mediaType,
      mediaUrl: input.mediaUrl,
      isPublicChannel: Boolean(username),
      expiresAt: input.expiresAt ?? null,
    });
  }

  async deactivateForPost(postId: number): Promise<void> {
    await this.links.deactivateByPostId(postId);
  }

  async deactivateForChannel(channelId: number): Promise<void> {
    await this.links.deactivateByChannelId(channelId);
  }

  async getByPostId(postId: number): Promise<ArticleLink | null> {
    return this.links.getByPostId(postId);
  }

  async pruneExpired(): Promise<number> {
    return this.links.pruneExpired();
  }

  /**
   * Validate an opaque deep-link token, enforce expiration/availability/private-channel access control,
   * and derive the exact return URL pointing to the original channel post.
   */
  async resolveArticleForReader(
    rawToken: string,
    viewerUserId: number,
    opts?: { countView?: boolean },
  ): Promise<ResolveArticleResult> {
    const token = rawToken.trim();
    if (!VALID_ARTICLE_TOKEN.test(token)) {
      return { status: 'invalid' };
    }

    const link = await this.links.getByToken(token);
    if (!link) {
      return { status: 'invalid' };
    }

    const now = this.clock.now();
    if (link.expiresAt !== null && link.expiresAt <= now) {
      return { status: 'expired' };
    }

    if (!link.isActive) {
      return { status: 'unavailable' };
    }

    const [channel, post, viewer] = await Promise.all([
      this.channels.getById(link.channelId),
      this.posts.getById(link.postId),
      this.users.getById(viewerUserId),
    ]);

    if (post && (post.status === 'deleted' || post.status === 'rejected')) {
      return { status: 'unavailable' };
    }
    if (channel && channel.status === 'archived') {
      return { status: 'unavailable' };
    }

    // Prefer live channel username (auto-heals renamed channels), fallback to publish-time snapshot
    const liveUsername = channel?.username?.trim() || null;
    const effectiveUsername = liveUsername || link.channelUsernameSnapshot?.trim() || null;
    const isPrivateChannel = !effectiveUsername;

    // Enforce access control on private channels so unauthorized users cannot read private content
    if (isPrivateChannel) {
      const isOwnerOrSuper =
        viewer?.role === 'super_admin' ||
        (channel !== null && channel.ownerUserId === viewerUserId);
      if (!isOwnerOrSuper) {
        const isMember = await this.checkChannelMembership(link.telegramChatId, viewerUserId);
        if (isMember === false) {
          return { status: 'private_denied', channelTitle: channel?.title ?? null };
        }
        if (isMember === null) {
          // Fail closed when private channel membership cannot be verified
          return { status: 'unavailable' };
        }
      }
    }

    if (opts?.countView !== false) {
      await this.links.incrementViews(link.id).catch(() => undefined);
    }

    const returnUrl = buildTelegramPostUrl(
      link.telegramChatId,
      link.telegramMessageId,
      effectiveUsername,
    );

    return {
      status: 'ok',
      article: link,
      returnUrl,
      channelTitle: channel?.title ?? null,
      isPrivateChannel,
      channelExists: channel !== null,
    };
  }

  private async checkChannelMembership(
    telegramChatId: number,
    userId: number,
  ): Promise<boolean | null> {
    try {
      const member = await this.api.call('getChatMember', {
        chat_id: telegramChatId,
        user_id: userId,
      });
      if (
        member.status === 'creator' ||
        member.status === 'administrator' ||
        member.status === 'member'
      ) {
        return true;
      }
      if (member.status === 'restricted') {
        return member.is_member === true;
      }
      return false;
    } catch (err) {
      this.logger.debug('article.private_membership_check_failed', {
        chatId: telegramChatId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }
}
