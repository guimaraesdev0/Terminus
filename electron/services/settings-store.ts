import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { app } from 'electron';
import {
  AppBehaviorSchema,
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  DEFAULT_SPEECH_SETTINGS,
  NotificationSettingsSchema,
  SpeechSettingsSchema,
  OnboardingSettingsSchema,
  type AppBehavior,
  type AppSettings,
  type AppSettingsPatch,
  type NotificationSettings,
  type NotificationSettingsPatch,
  type SpeechSettings
} from '../../src/domain/settings';

const SETTINGS_FILE = 'settings.json';

export class SettingsStoreError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid_input' | 'io_error'
  ) {
    super(message);
    this.name = 'SettingsStoreError';
  }
}

export class SettingsStore {
  private pendingUpdate: Promise<void> = Promise.resolve();
  async get(): Promise<AppSettings> {
    const filePath = this.resolveFile();
    try {
      const raw = JSON.parse(await fs.readFile(filePath, 'utf-8'));
      return this.normalize(raw);
    } catch (error) {
      if (isNodeError(error, 'ENOENT')) return DEFAULT_APP_SETTINGS;
      console.error('Failed to read settings.json:', error);
      return DEFAULT_APP_SETTINGS;
    }
  }

  async update(patch: AppSettingsPatch): Promise<AppSettings> {
    const operation = this.pendingUpdate.then(() => this.updateNow(patch));
    this.pendingUpdate = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async updateNow(patch: AppSettingsPatch): Promise<AppSettings> {
    const current = await this.get();
    const next: AppSettings = {
      ...current,
      ...patch,
      schemaVersion: 1,
      notifications: patch.notifications
        ? this.parseNotificationPatch(patch.notifications, current.notifications)
        : current.notifications,
      behavior: patch.behavior
        ? this.parseBehaviorPatch(patch.behavior, current.behavior)
        : current.behavior,
      speech: patch.speech
        ? this.parseSpeechPatch(patch.speech, current.speech)
        : current.speech,
      language: patch.language || current.language || 'en',
      hotkeys: patch.hotkeys
        ? { ...current.hotkeys, ...patch.hotkeys }
        : current.hotkeys
    };
    const parsed = AppSettingsSchema.parse(next);
    await this.write(parsed);
    return parsed;
  }

  private parseNotificationPatch(patch: NotificationSettingsPatch, current: NotificationSettings): NotificationSettings {
    const result = NotificationSettingsSchema.partial().safeParse(patch);
    if (!result.success) {
      throw new SettingsStoreError(
        result.error.issues.map((issue) => issue.message).join('; '),
        'invalid_input'
      );
    }
    return { ...current, ...result.data };
  }

  private parseBehaviorPatch(patch: Partial<AppBehavior>, current: AppBehavior): AppBehavior {
    const result = AppBehaviorSchema.partial().safeParse(patch);
    if (!result.success) {
      throw new SettingsStoreError(
        result.error.issues.map((issue) => issue.message).join('; '),
        'invalid_input'
      );
    }
    return { ...current, ...result.data };
  }

  private parseSpeechPatch(patch: Partial<SpeechSettings>, current: SpeechSettings): SpeechSettings {
    const result = SpeechSettingsSchema.partial().safeParse(patch);
    if (!result.success) {
      throw new SettingsStoreError(
        result.error.issues.map((issue) => issue.message).join('; '),
        'invalid_input'
      );
    }
    return { ...current, ...result.data };
  }

  private normalize(raw: unknown): AppSettings {
    if (!raw || typeof raw !== 'object') return DEFAULT_APP_SETTINGS;

    const record = raw as Record<string, unknown>;
    const notifications = NotificationSettingsSchema.partial().safeParse(record.notifications ?? {});
    const behavior = AppBehaviorSchema.partial().safeParse(record.behavior ?? {});
    const speech = SpeechSettingsSchema.partial().safeParse(record.speech ?? {});
    const onboarding = OnboardingSettingsSchema.safeParse(record.onboarding);

    return AppSettingsSchema.parse({
      schemaVersion: 1,
      language: record.language === 'pt-BR' || record.language === 'en' ? record.language : DEFAULT_APP_SETTINGS.language,
      onboarding: onboarding.success ? onboarding.data : DEFAULT_APP_SETTINGS.onboarding,
      notifications: {
        ...DEFAULT_APP_SETTINGS.notifications,
        ...(notifications.success ? notifications.data : {})
      },
      behavior: {
        ...DEFAULT_APP_SETTINGS.behavior,
        ...(behavior.success ? behavior.data : {})
      },
      speech: {
        ...DEFAULT_SPEECH_SETTINGS,
        ...(speech.success ? speech.data : {})
      },
      hotkeys: {
        ...DEFAULT_APP_SETTINGS.hotkeys,
        ...(typeof record.hotkeys === 'object' && record.hotkeys !== null
          ? (record.hotkeys as Record<string, string>)
          : {})
      }
    });
  }

  private async write(settings: AppSettings): Promise<void> {
    const filePath = this.resolveFile();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf-8');
      await fs.rename(temporaryPath, filePath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
      throw new SettingsStoreError(`Failed to write settings: ${getErrorMessage(error)}`, 'io_error');
    }
  }

  private resolveFile(): string {
    return path.join(app.getPath('userData'), SETTINGS_FILE);
  }
}

function isNodeError(error: unknown, code: string): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === code;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
