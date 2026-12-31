export {
  type AiAdapterCallContext,
  listAdapterModels,
  normalizeAiBaseUrl,
  runAdapterCompletion,
} from './ai/adapters.js';
export {
  type CatalogFilterChip,
  type CatalogSearchResult,
  extractCatalogFamilies,
  filterAndPaginateCatalog,
} from './ai/catalog.js';
export {
  AI_PROVIDER_PRESETS,
  type AiAdapterKind,
  type AiChatMessage,
  type AiCompletionRequest,
  type AiCompletionResult,
  type AiErrorCategory,
  type AiModelRole,
  type AiOperationKind,
  AiProviderError,
  type AiProviderPreset,
  type AiProviderScope,
  type AiUsageStatus,
  defaultBaseUrlForAdapter,
  deriveProviderNameFromUrl,
  detectAdapterFromBaseUrl,
  extractJsonFromAiOutput,
  getPresetByCode,
  type RemoteModelInfo,
} from './ai/types.js';
export { type AppDependencies, createApp, type OpenGenerateApp } from './app.js';
export { AiBotHandlers, type AiHandlerDeps } from './bot/ai-handlers.js';
export { BillingBotHandlers, type BillingHandlerDeps } from './bot/billing-handlers.js';
export {
  ChannelBotHandlers,
  type ChannelHandlerDeps,
  extractForwardedChannelId,
} from './bot/channel-handlers.js';
export { type DialogState, DialogStore } from './bot/dialog.js';
export { OpsBotHandlers, type OpsHandlerDeps } from './bot/ops-handlers.js';
export {
  inlineButton,
  PanelManager,
  paginationRow,
  type ScreenView,
  urlButton,
} from './bot/panel.js';
export {
  PipelineBotHandlers,
  type PipelineHandlerDeps,
} from './bot/pipeline-handlers.js';
export { QaBotHandlers, type QaHandlerDeps } from './bot/qa-handlers.js';
export { type BotContext, BotRouter } from './bot/router.js';
export {
  parseConfigPatchInput,
  parseCredentialsInput,
  SourceBotHandlers,
  type SourceHandlerDeps,
} from './bot/source-handlers.js';
export {
  formatUnexpectedErrorForUser,
  localizeDomainError,
  localizeErrorText,
} from './i18n/error-localizer.js';
export {
  ALL_MESSAGE_KEYS,
  createTranslator,
  getDefaultTemplate,
  type HtmlValidationResult,
  isMessageKey,
  isSupportedLocale,
  type Locale,
  type MessageKey,
  resolveLocale,
  SUPPORTED_LOCALES,
  type TranslateVars,
  type Translator,
  t,
  validateTelegramHtml,
} from './i18n/index.js';
export {
  buildSourceHeaders,
  computeContentHash,
  computeDedupeHash,
  type FetchExtractResult,
  type FetchSourceOptions,
  fetchAndExtractSource,
  safeCanonicalizeUrl,
} from './ingestion/fetcher.js';
export {
  decodeEntities,
  extractArticleFromHtml,
  extractHtmlSource,
  extractMediaFromHtml,
  htmlToPlainText,
  isUsableMediaUrl,
  parseAttributes,
  parseDateToUnix,
  querySelectorAll,
} from './ingestion/html.js';
export { getJsonPath, parseJsonApi } from './ingestion/json-api.js';
export {
  extractSignificantTokens,
  findDuplicateStory,
  isDuplicateStory,
  normalizeTextForSimilarity,
  type StoryComparable,
  type StoryDuplicateCheck,
} from './ingestion/similarity.js';
export {
  DEFAULT_SOURCE_CONFIG,
  type ExtractedItem,
  type MediaAttachment,
  normalizeSourceConfig,
  type SourceAuthType,
  type SourceConfig,
  type SourceCredentials,
  type SourceKind,
} from './ingestion/types.js';
export {
  assertPublicHttpUrl,
  canonicalizeUrl,
  isPrivateOrReservedIp,
  type ParsedHttpUrl,
  parseHttpUrl,
  parseIpv4ToUint32,
  resolveHttpUrl,
} from './ingestion/url-guard.js';
export {
  type ParsedSitemap,
  parseFeed,
  parseSitemap,
  type SitemapUrlEntry,
  titleFromUrlSlug,
} from './ingestion/xml.js';
export {
  type EnqueueOptions,
  type Job,
  type JobDetail,
  JobQueue,
  type JobQueueHealth,
  type JobStatus,
} from './jobs/queue.js';
export {
  computeBackoff,
  type JobContext,
  type JobHandler,
  JobRetryError,
  JobRunner,
  type TickOptions,
  type TickResult,
} from './jobs/runner.js';
export { createConsoleLogger, redact } from './logging.js';
export {
  type AssembledPost,
  type AssemblePostInput,
  assembleTelegramPost,
  ensureSafeTelegramHtml,
  findBlockedKeyword,
  formatHashtags,
  type MediaCandidate,
  normalizeAiTelegramHtml,
  selectPostMedia,
  selectPostMediaCandidates,
  stripPromotionalAndSeoFluff,
} from './pipeline/formatter.js';
export {
  type AiProcessedContent,
  buildProcessingPrompt,
  validateProcessedOutput,
} from './pipeline/prompts.js';
export {
  computeNextPublishTime,
  getLocalHourInTimezone,
  isWithinQuietHours,
  nextUtcMidnight,
} from './pipeline/schedule.js';
export type {
  Clock,
  HttpFetch,
  HttpRequestInit,
  HttpResponseLike,
  JobKicker,
  KvStore,
  Logger,
  LogLevel,
  SqlDialect,
  SqlDriver,
  SqlRunResult,
  SqlValue,
} from './ports.js';
export {
  type ChannelForwardOrigin,
  countMeaningfulChars,
  type ExtractedQuestion,
  extractChannelForwardOrigin,
  extractQuestionText,
  formatAskerName,
  TELEGRAM_SERVICE_USER_ID,
} from './qa/message-parser.js';
export {
  type BuiltQaPrompt,
  buildQaPrompt,
  type QaPromptInput,
  sanitizeQaAnswerHtml,
} from './qa/prompts.js';
export {
  decodeBase64Url,
  encodeBase64Url,
  encodeHex,
  SecretBox,
  sha256Hex,
  timingSafeEqual,
} from './security/crypto.js';
export {
  type AiBrowseModelsResult,
  type AiExecutionOptions,
  type AiExecutionResult,
  type AiHealthReport,
  type AiModelTestResult,
  type AiProviderConnectionTestResult,
  AiService,
  type ChannelAiReadiness,
  type CreateAiProviderInput,
  type ProviderConnectionFailureCode,
} from './services/ai.js';
export {
  ArticleLinkService,
  type PaginatedArticle,
  paginateArticleHtml,
  type ResolveArticleResult,
} from './services/articles.js';
export {
  BillingService,
  type ManualReceiptsConfig,
  type PaidOrderOutcome,
} from './services/billing.js';
export {
  BroadcastService,
  type BroadcastStepResult,
  DEFAULT_BROADCAST_BATCH_SIZE,
} from './services/broadcasts.js';
export {
  ChannelService,
  type IssuedChannelToken,
  isValidTimezone,
  type MyChatMemberResult,
  type OwnershipTransferResult,
} from './services/channels.js';
export { DomainError, type DomainErrorCode } from './services/errors.js';
export {
  type AddMandatoryChannelInput,
  MandatoryChannelService,
  type MembershipCheckResult,
} from './services/mandatory-channels.js';
export {
  type FailingSourceSummary,
  type HealthVerdict,
  OpsService,
  type PlatformStatsReport,
  type SystemHealthReport,
} from './services/ops.js';
export {
  type ChannelDiagnosticResult,
  type DiagnosticFailureCode,
  type DiagnosticStageKey,
  type DiagnosticStageResult,
  type EndToEndTestResult,
  PipelineService,
  type ProcessItemResult,
  type PublishPostResult,
} from './services/pipeline.js';
export {
  type InitializePanelResult,
  PlanService,
  type UserEntitlements,
} from './services/plans.js';
export {
  type GlobalAutomationSetting,
  PlatformSettingsService,
} from './services/platform-settings.js';
export {
  computePromoDiscount,
  type EvaluatedPromo,
  PromoService,
} from './services/promos.js';
export {
  type ChannelQaDashboard,
  type DiscussionGroupStatus,
  type QaDryRunResult,
  type QaIngressResult,
  type QaProcessResult,
  QaService,
} from './services/qa.js';
export {
  type ReferralConfig,
  ReferralService,
  type ReferralStats,
} from './services/referrals.js';
export {
  type CreateSourceInput,
  type SourcePollResult,
  SourceService,
  type SourceTestResult,
  type SourceTestSample,
} from './services/sources.js';
export {
  MAX_ACTIVE_TICKETS_PER_USER,
  MAX_TICKET_BODY_LEN,
  MAX_TICKET_SUBJECT_LEN,
  SupportService,
  type TicketThread,
} from './services/support.js';
export { extractPlaceholders, type UiTextEntry, UiTextService } from './services/ui-texts.js';
export { UserManagementService } from './services/user-management.js';
export { WalletService } from './services/wallet.js';
export {
  type ArticleLink,
  ArticleLinkRepository,
  buildTelegramPostUrl,
  generateOpaqueArticleToken,
  type UpsertArticleLinkInput,
} from './storage/article-links-repository.js';
export {
  createIndexSql,
  createTableSql,
  generateTgcloudSchema,
  type MigratableDriver,
  type MigrateResult,
  migrate,
  migrationSql,
  stepSql,
} from './storage/ddl.js';
export {
  foldSchema,
  type Migration,
  type MigrationStep,
  migrations,
} from './storage/migrations.js';
export {
  type LocaleScope,
  type MandatoryChannel,
  MandatoryChannelRepository,
  type SupportMessage,
  type SupportTicket,
  SupportTicketRepository,
  type TicketFilter,
  type TicketStatus,
  type UiTextOverride,
  UiTextOverrideRepository,
} from './storage/phase1-repositories.js';
export {
  type AppendWalletInput,
  type AppendWalletResult,
  type CreatePlanInput,
  type DiscountType,
  type OrderKind,
  type OrderStatus,
  type PaymentMethod,
  type PaymentOrder,
  PaymentOrderRepository,
  type PaymentReceipt,
  PaymentReceiptRepository,
  type Plan,
  PlanRepository,
  type PromoCode,
  PromoCodeRepository,
  type ReceiptStatus,
  type ReferralReward,
  ReferralRewardRepository,
  type RefundDestination,
  type Subscription,
  SubscriptionRepository,
  type SubscriptionStatus,
  UsageCounterRepository,
  type UsageMetric,
  utcDayKey,
  type WalletEntry,
  type WalletEntryKind,
  WalletLedgerRepository,
} from './storage/phase2-repositories.js';
export {
  type Channel,
  type ChannelContentConfig,
  ChannelRepository,
  type ChannelStatus,
  type ChannelToken,
  type ChannelTokenKind,
  ChannelTokenRepository,
  type CreateChannelInput,
  DEFAULT_CONTENT_CONFIG,
  type MediaMode,
  normalizeContentConfig,
  type PublishMode,
  type QaTriggerMode,
  type WritingStyle,
} from './storage/phase3-repositories.js';
export {
  type ContentItem,
  ContentItemRepository,
  type ContentItemStatus,
  type ContentSource,
  type ContentSourceWithSecret,
  type InsertContentItemInput,
  SourceRepository,
  stripSourceSecret,
} from './storage/phase4-repositories.js';
export {
  type AiModel,
  AiModelRepository,
  type AiProvider,
  AiProviderRepository,
  type AiProviderWithSecrets,
  AiUsageRepository,
  type AiUsageSummary,
  stripProviderSecrets,
} from './storage/phase5-repositories.js';
export {
  type ChannelPost,
  type CreatePostInput,
  type PostListFilter,
  PostRepository,
  type PostStatus,
} from './storage/phase6-repositories.js';
export {
  type CreateQaInteractionInput,
  type QaChannelStats,
  type QaInteraction,
  QaInteractionRepository,
  type QaInteractionStatus,
} from './storage/phase7-repositories.js';
export {
  type Broadcast,
  type BroadcastAudience,
  BroadcastRepository,
  type BroadcastStatus,
} from './storage/phase8-repositories.js';
export { rewritePlaceholders } from './storage/placeholders.js';
export {
  type ExportSnapshotOptions,
  exportPortableSnapshot,
  type ImportSnapshotOptions,
  type ImportSnapshotResult,
  importPortableSnapshot,
  PORTABLE_SNAPSHOT_FORMAT,
  PORTABLE_SNAPSHOT_VERSION,
  type PortableSnapshot,
} from './storage/portability.js';
export {
  type AuditEntry,
  type AuditEntryInput,
  AuditRepository,
  normalizePage,
  type PageResult,
  SettingsRepository,
  SqlKvStore,
  UpdateDedupeRepository,
  type UpsertUserInput,
  type User,
  type UserListFilter,
  UserRepository,
  type UserRole,
  type UserStats,
} from './storage/repositories.js';
export {
  type ColumnDef,
  type ColumnType,
  col,
  type IndexDef,
  index,
  type TableDef,
  table,
  uniqueIndex,
} from './storage/schema-dsl.js';
export {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  TelegramApiError,
  type UploadFile,
} from './telegram/api.js';
export { escapeAttr, escapeHtml } from './telegram/html.js';
