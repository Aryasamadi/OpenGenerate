import type { AuditRepository, SettingsRepository } from '../storage/repositories.js';
import type { UserManagementService } from './user-management.js';

const KEY_GLOBAL_AUTOMATION = 'global_automation';

export interface GlobalAutomationSetting {
  enabled: boolean;
}

export class PlatformSettingsService {
  constructor(
    private readonly settings: SettingsRepository,
    private readonly audit: AuditRepository,
    private readonly userMgmt: UserManagementService,
  ) {}

  async isGlobalAutomationEnabled(): Promise<boolean> {
    const val = await this.settings.get<GlobalAutomationSetting>(KEY_GLOBAL_AUTOMATION);
    return val?.enabled ?? true;
  }

  async setGlobalAutomation(actorId: number, enabled: boolean): Promise<boolean> {
    await this.userMgmt.assertSuperAdmin(actorId);
    await this.settings.set(KEY_GLOBAL_AUTOMATION, { enabled }, actorId);
    await this.audit.record({
      actorId,
      action: 'platform.global_automation_changed',
      targetType: 'setting',
      targetId: KEY_GLOBAL_AUTOMATION,
      details: { enabled },
    });
    return enabled;
  }
}
