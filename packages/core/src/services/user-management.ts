import type {
  AuditRepository,
  PageResult,
  User,
  UserListFilter,
  UserRepository,
  UserRole,
} from '../storage/repositories.js';
import { DomainError } from './errors.js';

const MAX_BAN_REASON_LENGTH = 300;
const VALID_ROLES: readonly UserRole[] = ['user', 'channel_admin', 'super_admin'];

export class UserManagementService {
  constructor(
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly bootstrapSuperAdminIds: ReadonlySet<number>,
  ) {}

  async assertSuperAdmin(actorId: number): Promise<User> {
    const actor = await this.users.getById(actorId);
    if (!actor || actor.isBanned || actor.role !== 'super_admin') {
      throw new DomainError('FORBIDDEN', 'Super administrator privileges required.');
    }
    return actor;
  }

  async listUsers(
    actorId: number,
    filter: UserListFilter = 'all',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<User>> {
    await this.assertSuperAdmin(actorId);
    return this.users.list(filter, page, pageSize);
  }

  async searchUsers(actorId: number, query: string): Promise<User[]> {
    await this.assertSuperAdmin(actorId);
    const trimmed = query.trim();
    if (!trimmed) {
      throw new DomainError('VALIDATION', 'Search query cannot be empty.');
    }
    if (trimmed.length > 64) {
      throw new DomainError('VALIDATION', 'Search query is too long.');
    }
    return this.users.search(trimmed, 10);
  }

  async inspectUser(actorId: number, targetUserId: number): Promise<User> {
    await this.assertSuperAdmin(actorId);
    const target = await this.users.getById(targetUserId);
    if (!target) throw new DomainError('NOT_FOUND', `User ${targetUserId} not found.`);
    return target;
  }

  async banUser(actorId: number, targetUserId: number, rawReason?: string | null): Promise<User> {
    await this.assertSuperAdmin(actorId);
    if (actorId === targetUserId) {
      throw new DomainError('CONFLICT', 'You cannot ban your own account.');
    }
    const target = await this.users.getById(targetUserId);
    if (!target) throw new DomainError('NOT_FOUND', `User ${targetUserId} not found.`);

    if (this.bootstrapSuperAdminIds.has(targetUserId)) {
      throw new DomainError(
        'CONFLICT',
        'Bootstrap super administrators must be removed from SUPER_ADMIN_IDS before being banned.',
      );
    }
    if (target.role === 'super_admin' && !target.isBanned) {
      const remaining = await this.users.countActiveSuperAdmins();
      if (remaining <= 1) {
        throw new DomainError('CONFLICT', 'Cannot ban the last active super administrator.');
      }
    }

    const cleanReason = rawReason?.trim() ? rawReason.trim().slice(0, MAX_BAN_REASON_LENGTH) : null;
    await this.users.setBanned(targetUserId, true, cleanReason);
    await this.audit.record({
      actorId,
      action: 'user.banned',
      targetType: 'user',
      targetId: String(targetUserId),
      details: { reason: cleanReason },
    });
    return (await this.users.getById(targetUserId))!;
  }

  async unbanUser(actorId: number, targetUserId: number): Promise<User> {
    await this.assertSuperAdmin(actorId);
    const target = await this.users.getById(targetUserId);
    if (!target) throw new DomainError('NOT_FOUND', `User ${targetUserId} not found.`);
    if (!target.isBanned) return target;

    await this.users.setBanned(targetUserId, false, null);
    await this.audit.record({
      actorId,
      action: 'user.unbanned',
      targetType: 'user',
      targetId: String(targetUserId),
    });
    return (await this.users.getById(targetUserId))!;
  }

  async setUserRole(actorId: number, targetUserId: number, nextRole: UserRole): Promise<User> {
    await this.assertSuperAdmin(actorId);
    if (!VALID_ROLES.includes(nextRole)) {
      throw new DomainError('VALIDATION', `Invalid role: ${nextRole}`);
    }
    const target = await this.users.getById(targetUserId);
    if (!target) throw new DomainError('NOT_FOUND', `User ${targetUserId} not found.`);
    if (target.role === nextRole) return target;

    if (actorId === targetUserId && nextRole !== 'super_admin') {
      throw new DomainError('CONFLICT', 'You cannot demote your own account.');
    }
    if (this.bootstrapSuperAdminIds.has(targetUserId) && nextRole !== 'super_admin') {
      throw new DomainError(
        'CONFLICT',
        'Bootstrap super administrators must be removed from SUPER_ADMIN_IDS before demotion.',
      );
    }
    if (target.role === 'super_admin' && nextRole !== 'super_admin' && !target.isBanned) {
      const remaining = await this.users.countActiveSuperAdmins();
      if (remaining <= 1) {
        throw new DomainError('CONFLICT', 'Cannot demote the last active super administrator.');
      }
    }

    const previousRole = target.role;
    await this.users.setRole(targetUserId, nextRole);
    await this.audit.record({
      actorId,
      action: 'user.role_changed',
      targetType: 'user',
      targetId: String(targetUserId),
      details: { from: previousRole, to: nextRole },
    });
    return (await this.users.getById(targetUserId))!;
  }
}
