import type {
  WalletEntry,
  WalletEntryKind,
  WalletLedgerRepository,
} from '../storage/phase2-repositories.js';
import type { AuditRepository, PageResult, UserRepository } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';

export class WalletService {
  constructor(
    private readonly ledger: WalletLedgerRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly userMgmt: UserManagementService,
  ) {}

  async getBalance(userId: number): Promise<number> {
    return this.ledger.getBalance(userId);
  }

  async listHistory(userId: number, page = 1, pageSize = 8): Promise<PageResult<WalletEntry>> {
    return this.ledger.listByUser(userId, page, pageSize);
  }

  async credit(
    userId: number,
    amount: number,
    kind: WalletEntryKind,
    idempotencyKey: string,
    meta: { refType?: string | null; refId?: string | null; note?: string | null } = {},
  ): Promise<{ entry: WalletEntry; duplicate: boolean }> {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new DomainError('VALIDATION', 'Credit amount must be a positive integer.');
    }
    const res = await this.ledger.append({
      userId,
      delta: amount,
      kind,
      idempotencyKey,
      refType: meta.refType ?? null,
      refId: meta.refId ?? null,
      note: meta.note ?? null,
    });
    if (!res.ok) {
      throw new DomainError('CONFLICT', 'Wallet credit failed unexpectedly.');
    }
    return { entry: res.entry, duplicate: res.duplicate };
  }

  async debit(
    userId: number,
    amount: number,
    kind: WalletEntryKind,
    idempotencyKey: string,
    meta: { refType?: string | null; refId?: string | null; note?: string | null } = {},
  ): Promise<{ entry: WalletEntry; duplicate: boolean }> {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new DomainError('VALIDATION', 'Debit amount must be a positive integer.');
    }
    const res = await this.ledger.append({
      userId,
      delta: -amount,
      kind,
      idempotencyKey,
      refType: meta.refType ?? null,
      refId: meta.refId ?? null,
      note: meta.note ?? null,
    });
    if (!res.ok) {
      throw new DomainError('CONFLICT', 'Insufficient wallet balance.');
    }
    return { entry: res.entry, duplicate: res.duplicate };
  }

  /** Audited manual credit/debit adjustment by a Super Administrator. */
  async adminAdjust(
    actorId: number,
    targetUserId: number,
    delta: number,
    rawNote: string,
    idempotencyKey = `admin_adj:${actorId}:${targetUserId}:${crypto.randomUUID()}`,
  ): Promise<WalletEntry> {
    await this.userMgmt.assertSuperAdmin(actorId);
    if (!Number.isSafeInteger(delta) || delta === 0) {
      throw new DomainError('VALIDATION', 'Adjustment amount must be a non-zero integer.');
    }
    const target = await this.users.getById(targetUserId);
    if (!target) throw new DomainError('NOT_FOUND', `User ${targetUserId} not found.`);

    const note = rawNote.trim().slice(0, 200) || null;
    const res = await this.ledger.append({
      userId: targetUserId,
      delta,
      kind: 'admin_adjust',
      idempotencyKey,
      refType: 'admin',
      refId: String(actorId),
      note,
    });
    if (!res.ok) {
      throw new DomainError('CONFLICT', 'Adjustment would result in a negative wallet balance.');
    }
    if (!res.duplicate) {
      await this.audit.record({
        actorId,
        action: 'wallet.admin_adjusted',
        targetType: 'user',
        targetId: String(targetUserId),
        details: { delta, balanceAfter: res.entry.balanceAfter, note },
      });
    }
    return res.entry;
  }
}
