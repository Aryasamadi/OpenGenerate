export type DomainErrorCode =
  'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT' | 'LIMIT_EXCEEDED';

/** Typed domain error thrown by services; safely convertible to user UI or Mini App errors. */
export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
