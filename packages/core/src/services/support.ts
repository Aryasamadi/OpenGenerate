import type {
  SupportMessage,
  SupportTicket,
  SupportTicketRepository,
  TicketFilter,
  TicketStatus,
} from '../storage/phase1-repositories.js';
import type { AuditRepository, PageResult, User, UserRepository } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';

export const MAX_ACTIVE_TICKETS_PER_USER = 5;
export const MAX_TICKET_SUBJECT_LEN = 120;
export const MAX_TICKET_BODY_LEN = 2000;

export interface TicketThread {
  ticket: SupportTicket;
  messages: SupportMessage[];
  owner: User | null;
}

export class SupportService {
  constructor(
    private readonly tickets: SupportTicketRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly userMgmt: UserManagementService,
  ) {}

  async createTicket(userId: number, rawSubject: string, rawBody: string): Promise<SupportTicket> {
    const user = await this.users.getById(userId);
    if (!user || user.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not permitted to create support requests.');
    }

    const subject = rawSubject.trim();
    const body = rawBody.trim();
    if (subject.length < 3 || subject.length > MAX_TICKET_SUBJECT_LEN) {
      throw new DomainError(
        'VALIDATION',
        `Subject must be between 3 and ${MAX_TICKET_SUBJECT_LEN} characters.`,
      );
    }
    if (body.length < 3 || body.length > MAX_TICKET_BODY_LEN) {
      throw new DomainError(
        'VALIDATION',
        `Message must be between 3 and ${MAX_TICKET_BODY_LEN} characters.`,
      );
    }

    const activeCount = await this.tickets.countActiveByUser(userId);
    if (activeCount >= MAX_ACTIVE_TICKETS_PER_USER) {
      throw new DomainError(
        'LIMIT_EXCEEDED',
        `You already have ${MAX_ACTIVE_TICKETS_PER_USER} active support tickets. Please wait for a response or close an existing ticket.`,
      );
    }

    const ticket = await this.tickets.create(userId, subject, body);
    await this.audit.record({
      actorId: userId,
      action: 'support.ticket_created',
      targetType: 'support_ticket',
      targetId: String(ticket.id),
      details: { subject },
    });
    return ticket;
  }

  async listUserTickets(
    userId: number,
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<SupportTicket>> {
    return this.tickets.listByUser(userId, page, pageSize);
  }

  async getUserTicket(userId: number, ticketId: number): Promise<TicketThread> {
    const ticket = await this.tickets.getById(ticketId);
    if (!ticket || ticket.userId !== userId) {
      throw new DomainError('NOT_FOUND', `Support ticket #${ticketId} not found.`);
    }
    const messages = await this.tickets.listMessages(ticketId);
    const owner = await this.users.getById(userId);
    return { ticket, messages, owner };
  }

  async replyAsUser(userId: number, ticketId: number, rawBody: string): Promise<SupportMessage> {
    const ticket = await this.tickets.getById(ticketId);
    if (!ticket || ticket.userId !== userId) {
      throw new DomainError('NOT_FOUND', `Support ticket #${ticketId} not found.`);
    }
    if (ticket.status === 'closed') {
      throw new DomainError('CONFLICT', 'This support ticket is closed.');
    }
    const body = rawBody.trim();
    if (body.length < 1 || body.length > MAX_TICKET_BODY_LEN) {
      throw new DomainError(
        'VALIDATION',
        `Reply must be between 1 and ${MAX_TICKET_BODY_LEN} characters.`,
      );
    }
    const msg = await this.tickets.addMessage(ticketId, userId, 'user', body, 'open');
    await this.audit.record({
      actorId: userId,
      action: 'support.user_replied',
      targetType: 'support_ticket',
      targetId: String(ticketId),
    });
    return msg;
  }

  async closeAsUser(userId: number, ticketId: number): Promise<SupportTicket> {
    const ticket = await this.tickets.getById(ticketId);
    if (!ticket || ticket.userId !== userId) {
      throw new DomainError('NOT_FOUND', `Support ticket #${ticketId} not found.`);
    }
    if (ticket.status !== 'closed') {
      await this.tickets.setStatus(ticketId, 'closed', userId);
      await this.audit.record({
        actorId: userId,
        action: 'support.closed_by_user',
        targetType: 'support_ticket',
        targetId: String(ticketId),
      });
    }
    return (await this.tickets.getById(ticketId))!;
  }

  // --- Super Admin operations ---

  async listAdminTickets(
    actorId: number,
    filter: TicketFilter = 'open',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<SupportTicket>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.tickets.listAll(filter, page, pageSize);
  }

  async getAdminTicket(actorId: number, ticketId: number): Promise<TicketThread> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const ticket = await this.tickets.getById(ticketId);
    if (!ticket) throw new DomainError('NOT_FOUND', `Support ticket #${ticketId} not found.`);
    const [messages, owner] = await Promise.all([
      this.tickets.listMessages(ticketId),
      this.users.getById(ticket.userId),
    ]);
    return { ticket, messages, owner };
  }

  async replyAsAdmin(
    actorId: number,
    ticketId: number,
    rawBody: string,
  ): Promise<{ ticket: SupportTicket; message: SupportMessage; owner: User | null }> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const ticket = await this.tickets.getById(ticketId);
    if (!ticket) throw new DomainError('NOT_FOUND', `Support ticket #${ticketId} not found.`);
    const body = rawBody.trim();
    if (body.length < 1 || body.length > MAX_TICKET_BODY_LEN) {
      throw new DomainError(
        'VALIDATION',
        `Reply must be between 1 and ${MAX_TICKET_BODY_LEN} characters.`,
      );
    }
    const message = await this.tickets.addMessage(ticketId, actorId, 'admin', body, 'answered');
    await this.audit.record({
      actorId,
      action: 'support.admin_replied',
      targetType: 'support_ticket',
      targetId: String(ticketId),
      details: { userId: ticket.userId },
    });
    const [updated, owner] = await Promise.all([
      this.tickets.getById(ticketId),
      this.users.getById(ticket.userId),
    ]);
    return { ticket: updated!, message, owner };
  }

  async setStatusAsAdmin(
    actorId: number,
    ticketId: number,
    status: TicketStatus,
  ): Promise<SupportTicket> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const ticket = await this.tickets.getById(ticketId);
    if (!ticket) throw new DomainError('NOT_FOUND', `Support ticket #${ticketId} not found.`);
    await this.tickets.setStatus(ticketId, status, actorId);
    await this.audit.record({
      actorId,
      action: 'support.status_changed',
      targetType: 'support_ticket',
      targetId: String(ticketId),
      details: { from: ticket.status, to: status },
    });
    return (await this.tickets.getById(ticketId))!;
  }

  async stats(): Promise<Record<TicketStatus, number>> {
    return this.tickets.countByStatus();
  }
}
