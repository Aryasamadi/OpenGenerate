import type { ApiMethods } from '@grammyjs/types';

/** A file to upload, runtime-neutral (no Blob/Buffer). */
export interface UploadFile {
  readonly kind: 'upload';
  bytes: Uint8Array;
  filename: string;
  mimeType?: string;
}

type Methods = ApiMethods<UploadFile>;
export type BotMethod = keyof Methods;
export type BotParams<M extends BotMethod> = Parameters<Methods[M]>[0];
export type BotResult<M extends BotMethod> = ReturnType<Methods[M]>;

/** Bot API port. `params` may be omitted for parameterless methods such as getMe. */
export interface BotApi {
  call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>>;
}

/** Normalised Bot API failure, thrown by every adapter. */
export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    readonly description: string,
    readonly parameters: { retry_after?: number; migrate_to_chat_id?: number } = {},
  ) {
    super(`${method}: ${code} ${description}`);
    this.name = 'TelegramApiError';
  }

  get retryAfter(): number | undefined {
    return this.parameters.retry_after;
  }

  /** "message is not modified" is a benign result of an idempotent edit. */
  get isNotModified(): boolean {
    return this.code === 400 && /message is not modified/i.test(this.description);
  }

  /** The target message can no longer be edited (deleted, too old, not found). */
  get isMessageGone(): boolean {
    return (
      this.code === 400 &&
      /message to edit not found|message can't be edited|message to delete not found|MESSAGE_ID_INVALID/i.test(
        this.description,
      )
    );
  }

  get isBlockedByUser(): boolean {
    return this.code === 403;
  }
}
