import { z } from 'zod';
import { DEFAULT_HOTKEYS } from './hotkeys';

export const NotificationSettingsSchema = z.object({
  enabled: z.boolean(),
  missionCompleted: z.boolean(),
  missionFailed: z.boolean(),
  notifyWhenFocused: z.boolean()
});

export const AppBehaviorSchema = z.object({
  minimizeToClose: z.boolean()
});

export const SpeechProviderSchema = z.enum(['local']);
export type SpeechProvider = z.infer<typeof SpeechProviderSchema>;
export const SPEECH_PROVIDERS: readonly SpeechProvider[] = ['local'];

export const SpeechModelSizeSchema = z.enum(['tiny', 'base', 'small', 'medium', 'large-v3-turbo']);
export type SpeechModelSize = z.infer<typeof SpeechModelSizeSchema>;
export const SPEECH_MODEL_SIZES: readonly SpeechModelSize[] = ['tiny', 'base', 'small', 'medium', 'large-v3-turbo'];

export const SpeechSettingsSchema = z.object({
  enabled: z.boolean(),
  deviceId: z.string(),
  language: z.string(),
  provider: SpeechProviderSchema,
  modelSize: SpeechModelSizeSchema
});
export const OnboardingSettingsSchema = z.object({
  status: z.enum(['pending', 'completed', 'skipped']),
  firstSeenAt: z.string().datetime().nullable(),
  finishedAt: z.string().datetime().nullable()
});
export type OnboardingSettings = z.infer<typeof OnboardingSettingsSchema>;
export const DEFAULT_ONBOARDING_SETTINGS: OnboardingSettings = { status: 'pending', firstSeenAt: null, finishedAt: null };

export const HotkeySettingsSchema = z.record(z.string(), z.string());
export type HotkeySettings = z.infer<typeof HotkeySettingsSchema>;

export const SupportedLocaleSchema = z.enum(['en', 'pt-BR']);
export type SupportedLocale = z.infer<typeof SupportedLocaleSchema>;
export const DEFAULT_LOCALE: SupportedLocale = 'en';

export const AppSettingsSchema = z.object({
  schemaVersion: z.literal(1),
  language: SupportedLocaleSchema.default(DEFAULT_LOCALE),
  notifications: NotificationSettingsSchema,
  behavior: AppBehaviorSchema,
  speech: SpeechSettingsSchema,
  onboarding: OnboardingSettingsSchema,
  hotkeys: HotkeySettingsSchema.default(DEFAULT_HOTKEYS)
});

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  missionCompleted: true,
  missionFailed: true,
  notifyWhenFocused: false
};

export const DEFAULT_BEHAVIOR_SETTINGS: AppBehavior = {
  minimizeToClose: true
};

export const DEFAULT_SPEECH_SETTINGS: SpeechSettings = {
  enabled: false,
  deviceId: '',
  language: 'pt-BR',
  provider: 'local',
  modelSize: 'base'
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  schemaVersion: 1,
  language: DEFAULT_LOCALE,
  notifications: DEFAULT_NOTIFICATION_SETTINGS,
  behavior: DEFAULT_BEHAVIOR_SETTINGS,
  speech: DEFAULT_SPEECH_SETTINGS,
  onboarding: DEFAULT_ONBOARDING_SETTINGS,
  hotkeys: DEFAULT_HOTKEYS
};

export const MISSION_NOTIFICATION_EVENTS = ['mission.completed', 'mission.failed'] as const;

export type MissionNotificationEventName = typeof MISSION_NOTIFICATION_EVENTS[number];

export interface MissionNotificationEvent {
  kind: MissionNotificationEventName;
  missionId: string;
  missionTitle: string;
  projectPath: string;
}

export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;
const NotificationSettingsPatchSchema = NotificationSettingsSchema.partial();
export type NotificationSettingsPatch = z.infer<typeof NotificationSettingsPatchSchema>;
export type AppBehavior = z.infer<typeof AppBehaviorSchema>;
export type SpeechSettings = z.infer<typeof SpeechSettingsSchema>;
export type AppSettings = z.infer<typeof AppSettingsSchema>;
export interface AppSettingsPatch {
  schemaVersion?: 1;
  language?: SupportedLocale;
  notifications?: NotificationSettingsPatch;
  behavior?: Partial<AppBehavior>;
  speech?: Partial<SpeechSettings>;
  onboarding?: OnboardingSettings;
  hotkeys?: Record<string, string>;
}
