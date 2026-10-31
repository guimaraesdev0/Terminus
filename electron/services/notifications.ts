import path from 'node:path';
import { Notification, BrowserWindow } from 'electron';
import { SettingsStore } from './settings-store';
import type { MissionNotificationEvent } from '../../src/domain/settings';
import type { Mission } from '../../src/domain/missions';

interface NotificationPayload {
  title: string;
  body: string;
}

interface NotificationChannel {
  readonly id: string;
  readonly supported: boolean;
  show(payload: NotificationPayload): void;
}

class NativeNotificationChannel implements NotificationChannel {
  readonly id = 'native';

  get supported(): boolean {
    return Notification.isSupported();
  }

  show(payload: NotificationPayload): void {
    new Notification({
      title: payload.title,
      body: payload.body,
      silent: false
    }).show();
  }
}

class ConsoleNotificationChannel implements NotificationChannel {
  readonly id = 'console';

  get supported(): boolean {
    return true;
  }

  show(payload: NotificationPayload): void {
    console.info(`[notifications] ${payload.title}: ${payload.body}`);
  }
}

export interface NotificationChannelStatus {
  supported: boolean;
  channel: string;
}

export class NotificationService {
  private readonly nativeChannel = new NativeNotificationChannel();
  private readonly consoleChannel = new ConsoleNotificationChannel();
  private readonly notifiedKeys = new Set<string>();

  constructor(private readonly settingsStore: SettingsStore) {}

  getChannelStatus(): NotificationChannelStatus {
    return {
      supported: this.nativeChannel.supported,
      channel: this.nativeChannel.id
    };
  }

  async notifyMissionLifecycle(projectPath: string, mission: Mission): Promise<void> {
    const event = this.buildMissionEvent(projectPath, mission);
    if (!event) return;

    const settings = await this.settingsStore.get();
    const notifications = settings.notifications;
    if (!notifications.enabled) return;

    const allowed = event.kind === 'mission.completed'
      ? notifications.missionCompleted
      : notifications.missionFailed;
    if (!allowed) return;

    const resolvedProjectPath = path.resolve(projectPath);
    const normalizedPath = process.platform === 'win32' || process.platform === 'darwin'
      ? resolvedProjectPath.toLowerCase()
      : resolvedProjectPath;
    const key = `${normalizedPath}:${mission.id}:${mission.revision}`;
    if (this.notifiedKeys.has(key)) return;

    if (!notifications.notifyWhenFocused && this.isAppFocused()) return;

    this.notifiedKeys.add(key);
    this.dispatch(event);
  }

  sendTest(): boolean {
    const channel = this.resolveChannel();
    channel.show({
      title: 'Terminus notification test',
      body: 'If you can read this, native notifications are working.'
    });
    return channel.id === 'native';
  }

  async notifyBackgrounded(): Promise<boolean> {
    const settings = await this.settingsStore.get();
    if (!settings.notifications.enabled) return false;

    const channel = this.resolveChannel();
    channel.show({
      title: 'Terminus is running in the background',
      body: 'The window was hidden to the tray. Use the tray icon to reopen the app.'
    });
    return channel.id === 'native';
  }

  private buildMissionEvent(projectPath: string, mission: Mission): MissionNotificationEvent | null {
    if (mission.status === 'completed') {
      return {
        kind: 'mission.completed',
        missionId: mission.id,
        missionTitle: mission.title,
        projectPath
      };
    }
    if (mission.status === 'failed') {
      return {
        kind: 'mission.failed',
        missionId: mission.id,
        missionTitle: mission.title,
        projectPath
      };
    }
    return null;
  }

  private resolveChannel(): NotificationChannel {
    if (this.nativeChannel.supported) return this.nativeChannel;
    return this.consoleChannel;
  }

  private dispatch(event: MissionNotificationEvent): void {
    const channel = this.resolveChannel();
    const title = event.kind === 'mission.completed'
      ? 'Mission completed'
      : 'Mission failed';
    channel.show({
      title,
      body: `${event.missionTitle} · ${event.missionId}`
    });
  }

  private isAppFocused(): boolean {
    return BrowserWindow.getFocusedWindow() != null;
  }
}
