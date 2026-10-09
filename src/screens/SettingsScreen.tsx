import React, { useEffect, useState } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import { DefaultTheme, WhiteTheme, loadTheme, saveTheme, applyTheme, Theme, hexToRgba } from '../theme/Default';
import { THEME_ACCENT_COLORS, MIN_TERMINAL_FONT_SIZE, MAX_TERMINAL_FONT_SIZE } from '../theme/preferences';
import { Project } from '../utils/projectService';
import {
  getNotificationSettings,
  sendTestNotification,
  setNotificationSettings,
  NotificationSettingsSnapshot
} from '../utils/notificationService';
import { NotificationSettings } from '../domain/settings';
import {
  getBehaviorSettings,
  setBehaviorSettings
} from '../utils/behaviorService';
import {
  getSpeechSettings,
  setSpeechSettings
} from '../utils/speechSettingsService';
import { SPEECH_LANGUAGE_OPTIONS, SPEECH_PROVIDER_OPTIONS, SPEECH_MODEL_OPTIONS } from '../utils/speechService';
import { SpeechSettings, SpeechProvider, SpeechModelSize } from '../domain/settings';

interface SettingsScreenProps {
  onNavigate: (screen: 'startup' | 'projects' | 'settings' | 'workspace' | 'missions' | 'runtime' | 'agents') => void;
  mode?: 'global' | 'workspace';
  activeProject?: Project | null;
  totalPanelsCount?: number;
  onCloseProject?: () => void;
}

type SettingsSection = 'appearance' | 'terminal' | 'notifications' | 'general' | 'voice';
type ThemePresetName = 'OLED' | 'White';

const SECTION_LABELS: Record<SettingsSection, string> = {
  appearance: 'Appearance',
  terminal: 'Terminal',
  notifications: 'Notifications',
  general: 'General',
  voice: 'Voice Input'
};

const SECTION_CODES: Record<SettingsSection, string> = {
  appearance: '01',
  terminal: '02',
  notifications: '03',
  general: '04',
  voice: '05'
};

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  onNavigate,
  mode = 'global',
  activeProject,
  totalPanelsCount = 0,
  onCloseProject
}) => {
  const swatches = THEME_ACCENT_COLORS;
  const themePresets: Record<ThemePresetName, Theme> = {
    OLED: DefaultTheme,
    White: WhiteTheme
  };
  const [activeSection, setActiveSection] = useState<SettingsSection>('appearance');
  const [activeThemePreset, setActiveThemePreset] = useState<ThemePresetName>('OLED');
  const [activeSwatch, setActiveSwatch] = useState(0);
  const [dotGrid, setDotGrid] = useState(true);
  const [customColor, setCustomColor] = useState('');
  const [currentTheme, setCurrentTheme] = useState<Theme | null>(null);
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [termFontSize, setTermFontSize] = useState<number>(12);
  const [termFontFamily, setTermFontFamily] = useState<string>('');

  const [notificationSettings, setNotificationSettingsState] = useState<NotificationSettings | null>(null);
  const [notificationChannel, setNotificationChannel] = useState<NotificationSettingsSnapshot['channel'] | null>(null);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState<string | null>(null);

  const [minimizeToClose, setMinimizeToClose] = useState<boolean>(true);

  const [speechSettings, setSpeechSettingsState] = useState<SpeechSettings | null>(null);
  const [speechDevices, setSpeechDevices] = useState<MediaDeviceInfo[]>([]);
  const [speechBusy, setSpeechBusy] = useState(false);
  const [speechMessage, setSpeechMessage] = useState<string | null>(null);

  useEffect(() => {
    window.ipcRenderer.invoke('get-system-fonts').then((fonts) => {
      setSystemFonts(fonts || []);
    });

    loadTheme().then((theme) => {
      setCurrentTheme(theme);
      setActiveThemePreset(theme.name.toLowerCase() === 'white' ? 'White' : 'OLED');
      setDotGrid(theme.settings?.dotGrid ?? true);
      const accent = theme.colors.accent;
      const index = swatches.indexOf(accent);
      if (index !== -1) {
        setActiveSwatch(index);
        setCustomColor('');
      } else {
        setActiveSwatch(-1);
        setCustomColor(accent);
      }
      if (theme.terminal) {
        setTermFontSize(theme.terminal.fontSize || 12);
        setTermFontFamily(theme.terminal.fontFamily || '');
      }
    });
  }, []);

  useEffect(() => {
    let mounted = true;

    const loadNotificationSettings = async () => {
      try {
        const snapshot = await getNotificationSettings();
        if (!mounted) return;
        setNotificationSettingsState(snapshot.notifications);
        setNotificationChannel(snapshot.channel);
      } catch (error) {
        if (!mounted) return;
        setNotificationMessage(error instanceof Error ? error.message : String(error));
      }
    };

    loadNotificationSettings();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    const loadBehaviorSettings = async () => {
      try {
        const settings = await getBehaviorSettings();
        if (!mounted) return;
        setMinimizeToClose(settings.behavior?.minimizeToClose ?? true);
      } catch (error) {
        if (!mounted) return;
        console.error('Failed to load behavior settings:', error);
      }
    };

    loadBehaviorSettings();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    const loadSpeechSettings = async () => {
      try {
        const settings = await getSpeechSettings();
        if (!mounted) return;
        setSpeechSettingsState(settings.speech ?? null);
      } catch (error) {
        if (!mounted) return;
        console.error('Failed to load speech settings:', error);
      }
    };

    loadSpeechSettings();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (activeSection !== 'voice') return;
    let mounted = true;

    const refreshDevices = async () => {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) {
          setSpeechDevices([]);
          return;
        }

        let permissionStream: MediaStream | null = null;
        try {
          permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (error) {
          setSpeechMessage('Microphone permission was not granted.');
        }

        const devices = await navigator.mediaDevices.enumerateDevices();
        if (permissionStream) permissionStream.getTracks().forEach((track) => track.stop());

        if (!mounted) return;
        setSpeechDevices(devices.filter((device) => device.kind === 'audioinput'));
      } catch (error) {
        if (!mounted) return;
        console.error('Failed to enumerate audio devices:', error);
        setSpeechDevices([]);
      }
    };

    refreshDevices();

    return () => {
      mounted = false;
    };
  }, [activeSection]);

  const updateSpeechSetting = async (patch: Partial<SpeechSettings>) => {
    if (!speechSettings) return;
    const nextSettings = { ...speechSettings, ...patch };
    setSpeechSettingsState(nextSettings);
    setSpeechMessage(null);
    setSpeechBusy(true);

    try {
      const result = await setSpeechSettings({ speech: patch });
      if (!result?.success) {
        throw new Error(result?.error || 'Failed to save speech settings.');
      }
      if (result.settings) setSpeechSettingsState(result.settings.speech);
    } catch (error) {
      setSpeechSettingsState(speechSettings);
      setSpeechMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSpeechBusy(false);
    }
  };

  const handleTerminalSettingChange = async (key: 'fontSize' | 'fontFamily', value: string | number) => {
    if (key === 'fontSize') setTermFontSize(value as number);
    if (key === 'fontFamily') setTermFontFamily(value as string);

    if (currentTheme) {
      const updatedTheme = {
        ...currentTheme,
        terminal: {
          ...(currentTheme.terminal || {}),
          [key]: value
        }
      };
      setCurrentTheme(updatedTheme);
      await saveTheme(updatedTheme);
    }
  };

  const handleColorChange = async (color: string, isSwatch = true) => {
    if (isSwatch) {
      setActiveSwatch(swatches.indexOf(color));
      setCustomColor('');
    } else {
      setActiveSwatch(-1);
      setCustomColor(color);
    }

    document.documentElement.style.setProperty('--theme-accent', color);
    const dim = hexToRgba(color, 0.55);
    const ghost = hexToRgba(color, 0.12);
    document.documentElement.style.setProperty('--theme-accent-dim', dim);
    document.documentElement.style.setProperty('--theme-accent-ghost', ghost);

    if (currentTheme) {
      const updatedTheme = {
        ...currentTheme,
        colors: {
          ...currentTheme.colors,
          accent: color,
          'accent-dim': dim,
          'accent-ghost': ghost
        }
      };
      setCurrentTheme(updatedTheme);
      await saveTheme(updatedTheme);
    }
  };

  const handleThemePresetChange = async (presetName: ThemePresetName) => {
    const preset = themePresets[presetName];
    const updatedTheme: Theme = {
      ...preset,
      settings: {
        ...(currentTheme?.settings || {}),
        ...(preset.settings || {}),
        dotGrid
      },
      terminal: currentTheme?.terminal
    };

    setActiveThemePreset(presetName);
    setCurrentTheme(updatedTheme);
    const accent = updatedTheme.colors.accent;
    const swatchIndex = swatches.indexOf(accent);
    setActiveSwatch(swatchIndex);
    setCustomColor(swatchIndex === -1 ? accent : '');
    applyTheme(updatedTheme);
    await saveTheme(updatedTheme);
  };

  const handleDotGridChange = async () => {
    const nextValue = !dotGrid;
    setDotGrid(nextValue);

    if (currentTheme) {
      const updatedTheme = {
        ...currentTheme,
        settings: {
          ...currentTheme.settings,
          dotGrid: nextValue
        }
      };
      setCurrentTheme(updatedTheme);
      applyTheme(updatedTheme);
      await saveTheme(updatedTheme);
    }
  };

  const updateNotificationSetting = async (key: keyof NotificationSettings, value: boolean) => {
    if (!notificationSettings) return;
    const nextSettings = { ...notificationSettings, [key]: value };
    setNotificationSettingsState(nextSettings);
    setNotificationMessage(null);

    try {
      const result = await setNotificationSettings({
        notifications: { [key]: value }
      });
      if (!result?.success) {
        throw new Error(result?.error || 'Failed to save notification settings.');
      }
      if (result.settings) setNotificationSettingsState(result.settings.notifications);
    } catch (error) {
      setNotificationSettingsState(notificationSettings);
      setNotificationMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const runNotificationTest = async () => {
    setNotificationBusy(true);
    setNotificationMessage(null);

    try {
      const result = await sendTestNotification();
      if (result?.success) {
        setNotificationMessage('Test notification sent.');
      } else {
        setNotificationMessage('Native notifications are not supported on this system.');
      }
    } catch (error) {
      setNotificationMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setNotificationBusy(false);
    }
  };

  const updateMinimizeToClose = async (value: boolean) => {
    const previous = minimizeToClose;
    setMinimizeToClose(value);

    try {
      const result = await setBehaviorSettings({
        behavior: { minimizeToClose: value }
      });
      if (!result?.success) {
        throw new Error(result?.error || 'Failed to save behavior settings.');
      }
    } catch (error) {
      setMinimizeToClose(previous);
      console.error(error instanceof Error ? error.message : String(error));
    }
  };

  const renderSectionContent = () => {
    if (activeSection === 'appearance') {
      return (
        <>
          <div className="mb-8">
            <div className="text-fg-dim text-[10px] tracking-[0.2em] uppercase mb-1">// settings / appearance</div>
            <h1 className="text-[20px] font-medium text-fg m-0">Appearance</h1>
          </div>

          <div className="mb-10">
            <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] tracking-[0.15em] uppercase">
              <div className="text-fg-dim">Theme</div>
              <div className="text-fg-mid">{activeThemePreset}</div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft">
              <div>
                <div className="text-[12px] text-fg font-medium">Theme mode</div>
                <div className="text-[11px] text-fg-dim mt-1">switch the full app surface</div>
              </div>
              <div className="flex gap-2 items-center">
                {(Object.keys(themePresets) as ThemePresetName[]).map((presetName) => (
                  <button
                    key={presetName}
                    onClick={() => handleThemePresetChange(presetName)}
                    className={`px-3 py-1.5 border text-[10px] tracking-[0.14em] uppercase transition-colors ${
                      activeThemePreset === presetName
                        ? 'border-accent text-accent bg-accent/10'
                        : 'border-line-2 text-fg-mid hover:text-fg hover:border-line'
                    }`}
                  >
                    {presetName}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft">
              <div>
                <div className="text-[12px] text-fg font-medium">Accent color</div>
                <div className="text-[11px] text-fg-dim mt-1">used for focus and runtime signal</div>
              </div>
              <div className="flex gap-2 items-center">
                {swatches.map((color, index) => (
                  <button
                    key={index}
                    onClick={() => handleColorChange(color, true)}
                    className={`w-[18px] h-[18px] rounded-full flex items-center justify-center transition-transform ${activeSwatch === index ? 'scale-125 border-2 border-panel shadow-[0_0_0_1px_var(--theme-fg)]' : 'hover:scale-110 border border-panel'}`}
                    style={{ background: color }}
                    aria-label={`Select color ${color}`}
                  />
                ))}
                <div className="w-[1px] h-[16px] bg-line ml-1 mr-1" />
                <div className={`relative w-[18px] h-[18px] rounded-full flex items-center justify-center transition-transform overflow-hidden ${activeSwatch === -1 ? 'scale-125 border-2 border-panel shadow-[0_0_0_1px_var(--theme-fg)]' : 'hover:scale-110 border border-panel'}`}>
                  <input
                    type="color"
                    value={customColor || '#ffffff'}
                    onChange={(e) => handleColorChange(e.target.value, false)}
                    className="absolute inset-[-10px] w-[40px] h-[40px] cursor-pointer"
                    aria-label="Custom color picker"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft">
              <div>
                <div className="text-[12px] text-fg font-medium">Dot grid</div>
                <div className="text-[11px] text-fg-dim mt-1">subtle background pattern</div>
              </div>
              <button
                onClick={handleDotGridChange}
                className={`w-[36px] h-[20px] rounded-full p-[2px] transition-colors ${dotGrid ? 'bg-accent' : 'bg-line-2'}`}
              >
                <div className={`w-[16px] h-[16px] bg-panel rounded-full shadow-sm transition-transform ${dotGrid ? 'translate-x-[16px]' : 'translate-x-0'}`} />
              </button>
            </div>
          </div>
        </>
      );
    }

    if (activeSection === 'terminal') {
      return (
        <>
          <div className="mb-8">
            <div className="text-fg-dim text-[10px] tracking-[0.2em] uppercase mb-1">// settings / terminal</div>
            <h1 className="text-[20px] font-medium text-fg m-0">Terminal</h1>
          </div>

          <div className="mb-10">
            <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] tracking-[0.15em] uppercase">
              <div className="text-fg-dim">Terminal</div>
              <div className="text-fg-mid overflow-hidden text-ellipsis whitespace-nowrap max-w-[150px]" title={termFontFamily}>
                {termFontFamily.split(',')[0] || 'DEFAULT'}
              </div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft gap-4">
              <div className="shrink-0">
                <div className="text-[12px] text-fg font-medium">Font Family</div>
                <div className="text-[11px] text-fg-dim mt-1">Nerd fonts recommended for full icons</div>
              </div>
              <div className="flex-1 max-w-[300px]">
                <select
                  value={termFontFamily}
                  onChange={(e) => handleTerminalSettingChange('fontFamily', e.target.value)}
                  className="w-full bg-panel border border-line-2 text-fg text-[11px] p-2 outline-none focus:border-accent font-mono appearance-none"
                  style={{ fontFamily: termFontFamily }}
                >
                  <option value={termFontFamily}>[{termFontFamily.split(',')[0]}] (Current)</option>
                  {systemFonts.map((font, index) => (
                    <option key={index} value={`"${font}", monospace`}>{font}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft gap-4">
              <div className="shrink-0">
                <div className="text-[12px] text-fg font-medium">Font Size</div>
                <div className="text-[11px] text-fg-dim mt-1">Applies to all terminal panels</div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={MIN_TERMINAL_FONT_SIZE}
                  max={MAX_TERMINAL_FONT_SIZE}
                  value={termFontSize}
                  onChange={(e) => handleTerminalSettingChange('fontSize', parseInt(e.target.value, 10) || 12)}
                  className="w-[60px] bg-panel border border-line-2 text-fg text-[11px] p-1 text-center outline-none focus:border-accent font-mono"
                />
                <span className="text-[11px] text-fg-dim font-mono">px</span>
              </div>
            </div>
          </div>
        </>
      );
    }

    if (activeSection === 'notifications') {
      const channelLabel = notificationChannel?.supported
        ? `native Â· ${notificationChannel.channel}`
        : 'not available (fallback: console)';

      const notificationRows: { key: keyof NotificationSettings; title: string; description: string }[] = [
        {
          key: 'enabled',
          title: 'Enable notifications',
          description: 'Master switch for all Terminus notifications.'
        },
        {
          key: 'missionCompleted',
          title: 'Mission finished',
          description: 'Alert when the AI or the user marks a mission as completed.'
        },
        {
          key: 'missionFailed',
          title: 'Mission failed',
          description: 'Alert when a running mission transitions to failed.'
        },
        {
          key: 'notifyWhenFocused',
          title: 'Notify while focused',
          description: 'Also show the OS alert when the Terminus window is in focus.'
        }
      ];

      return (
        <>
          <div className="mb-8">
            <div className="text-fg-dim text-[10px] tracking-[0.2em] uppercase mb-1">// settings / notifications</div>
            <h1 className="text-[20px] font-medium text-fg m-0">Notifications</h1>
          </div>

          <div className="mb-10">
            <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] tracking-[0.15em] uppercase">
              <div className="text-fg-dim">Channel</div>
              <div className="text-fg-mid">{channelLabel}</div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft gap-4">
              <div className="shrink-0">
                <div className="text-[12px] text-fg font-medium">Test notification</div>
                <div className="text-[11px] text-fg-dim mt-1">Verify native OS alerts are working.</div>
              </div>
              <button
                onClick={runNotificationTest}
                disabled={notificationBusy}
                className="px-3 py-1.5 border border-line text-[10px] tracking-[0.12em] uppercase text-fg hover:border-accent disabled:opacity-50 cursor-pointer"
              >
                Send Test
              </button>
            </div>

            {notificationRows.map((row) => (
              <div key={row.key} className="flex justify-between items-center py-3 border-b border-line-soft gap-4">
                <div>
                  <div className="text-[12px] text-fg font-medium">{row.title}</div>
                  <div className="text-[11px] text-fg-dim mt-1">{row.description}</div>
                </div>
                <button
                  onClick={() => updateNotificationSetting(row.key, !notificationSettings?.[row.key])}
                  disabled={notificationBusy || !notificationSettings}
                  className={`w-[36px] h-[20px] rounded-full p-[2px] transition-colors disabled:opacity-50 ${notificationSettings?.[row.key] ? 'bg-accent' : 'bg-line-2'}`}
                >
                  <div className={`w-[16px] h-[16px] bg-panel rounded-full shadow-sm transition-transform ${notificationSettings?.[row.key] ? 'translate-x-[16px]' : 'translate-x-0'}`} />
                </button>
              </div>
            ))}

            {notificationMessage && (
              <div className="mt-4 text-[11px] text-accent font-mono">
                {notificationMessage}
              </div>
            )}
          </div>
        </>
      );
    }

    if (activeSection === 'general') {
      return (
        <>
          <div className="mb-8">
            <div className="text-fg-dim text-[10px] tracking-[0.2em] uppercase mb-1">// settings / general</div>
            <h1 className="text-[20px] font-medium text-fg m-0">General</h1>
          </div>

          <div className="mb-10">
            <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] tracking-[0.15em] uppercase">
              <div className="text-fg-dim">Behavior</div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft gap-4">
              <div>
                <div className="text-[12px] text-fg font-medium">Minimize to tray on close</div>
                <div className="text-[11px] text-fg-dim mt-1">Keep running in the background when the window is closed.</div>
              </div>
              <button
                onClick={() => updateMinimizeToClose(!minimizeToClose)}
                className={`w-[36px] h-[20px] rounded-full p-[2px] transition-colors ${minimizeToClose ? 'bg-accent' : 'bg-line-2'}`}
              >
                <div className={`w-[16px] h-[16px] bg-panel rounded-full shadow-sm transition-transform ${minimizeToClose ? 'translate-x-[16px]' : 'translate-x-0'}`} />
              </button>
            </div>
          </div>
        </>
      );
    }

    if (activeSection === 'voice') {
      const selectedDeviceLabel = speechDevices.find((device) => device.deviceId === speechSettings?.deviceId)?.label;

      return (
        <>
          <div className="mb-8">
            <div className="text-fg-dim text-[10px] tracking-[0.2em] uppercase mb-1">// settings / voice input</div>
            <h1 className="text-[20px] font-medium text-fg m-0">Voice Input</h1>
          </div>

          <div className="mb-10">
            <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] tracking-[0.15em] uppercase">
              <div className="text-fg-dim">Speech to text</div>
              <div className="text-fg-mid">local whisper · microphone</div>
            </div>

            <div className="flex justify-between items-center py-3 border-b border-line-soft gap-4">
              <div>
                <div className="text-[12px] text-fg font-medium">Enable voice input</div>
                <div className="text-[11px] text-fg-dim mt-1">Type your voice into the selected terminal via the mic in the header.</div>
              </div>
              <button
                onClick={() => speechSettings && updateSpeechSetting({ enabled: !speechSettings.enabled })}
                disabled={speechBusy || !speechSettings}
                className={`w-[36px] h-[20px] rounded-full p-[2px] transition-colors disabled:opacity-50 ${speechSettings?.enabled ? 'bg-accent' : 'bg-line-2'}`}
              >
                <div className={`w-[16px] h-[16px] bg-panel rounded-full shadow-sm transition-transform ${speechSettings?.enabled ? 'translate-x-[16px]' : 'translate-x-0'}`} />
              </button>
            </div>

            <div className="flex justify-between items-start py-3 border-b border-line-soft gap-5">
              <div className="w-[240px] shrink-0">
                <div className="text-[12px] text-fg font-medium leading-tight">Input device</div>
                <div className="text-[11px] text-fg-dim mt-1 leading-snug">Which microphone captures your voice.</div>
              </div>
              <div className="w-[320px] shrink-0 self-center">
                <select
                  value={speechSettings?.deviceId || ''}
                  onChange={(e) => updateSpeechSetting({ deviceId: e.target.value })}
                  disabled={speechBusy}
                  className="w-full bg-panel border border-line-2 text-fg text-[11px] p-2 outline-none focus:border-accent font-mono appearance-none"
                >
                  <option value="">[System default microphone]</option>
                  {speechDevices.map((device, index) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || `Microphone ${index + 1}`}
                    </option>
                  ))}
                </select>
                {selectedDeviceLabel && (
                  <div className="text-[10px] text-fg-dim mt-1 font-mono normal-case tracking-normal">{selectedDeviceLabel}</div>
                )}
              </div>
            </div>

            <div className="flex justify-between items-start py-3 border-b border-line-soft gap-5">
              <div className="w-[240px] shrink-0">
                <div className="text-[12px] text-fg font-medium leading-tight">Provider / service</div>
                <div className="text-[11px] text-fg-dim mt-1 leading-snug">Where transcription runs. Local stays on-device.</div>
              </div>
              <div className="w-[320px] shrink-0 self-center">
                <select
                  value={speechSettings?.provider || 'local'}
                  onChange={(e) => updateSpeechSetting({ provider: e.target.value as SpeechProvider })}
                  disabled={speechBusy}
                  className="w-full bg-panel border border-line-2 text-fg text-[11px] p-2 outline-none focus:border-accent font-mono appearance-none"
                >
                  {SPEECH_PROVIDER_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                {(() => {
                  const option = SPEECH_PROVIDER_OPTIONS.find((item) => item.value === (speechSettings?.provider || 'local'));
                  return option ? (
                    <div className="text-[10px] text-fg-dim mt-1 font-mono normal-case tracking-normal">{option.description}</div>
                  ) : null;
                })()}
              </div>
            </div>

            <div className="flex justify-between items-start py-3 border-b border-line-soft gap-5">
              <div className="w-[240px] shrink-0">
                <div className="text-[12px] text-fg font-medium leading-tight">Model size</div>
                <div className="text-[11px] text-fg-dim mt-1 leading-snug">Bigger models are more accurate but slower and heavier.</div>
              </div>
              <div className="w-[320px] shrink-0 self-center">
                <select
                  value={speechSettings?.modelSize || 'base'}
                  onChange={(e) => updateSpeechSetting({ modelSize: e.target.value as SpeechModelSize })}
                  disabled={speechBusy}
                  className="w-full bg-panel border border-line-2 text-fg text-[11px] p-2 outline-none focus:border-accent font-mono appearance-none"
                >
                  {SPEECH_MODEL_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                {(() => {
                  const option = SPEECH_MODEL_OPTIONS.find((item) => item.value === (speechSettings?.modelSize || 'base'));
                  return option ? (
                    <div className="text-[10px] text-fg-dim mt-1 font-mono normal-case tracking-normal">{option.note}</div>
                  ) : null;
                })()}
              </div>
            </div>

            <div className="flex justify-between items-start py-3 border-b border-line-soft gap-5">
              <div className="w-[240px] shrink-0">
                <div className="text-[12px] text-fg font-medium leading-tight">Language</div>
                <div className="text-[11px] text-fg-dim mt-1 leading-snug">The spoken language used for transcription.</div>
              </div>
              <div className="w-[320px] shrink-0 self-center">
                <select
                  value={speechSettings?.language || 'pt-BR'}
                  onChange={(e) => updateSpeechSetting({ language: e.target.value })}
                  disabled={speechBusy}
                  className="w-full bg-panel border border-line-2 text-fg text-[11px] p-2 outline-none focus:border-accent font-mono appearance-none"
                >
                  {SPEECH_LANGUAGE_OPTIONS.map((option) => (
                    <option key={option.code} value={option.code}>{option.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {speechMessage && (
              <div className="mt-4 text-[11px] text-warn font-mono">
                {speechMessage}
              </div>
            )}

            <div className="mt-4 text-[11px] text-fg-dim leading-relaxed">
              Transcribes your voice locally with a Whisper model running in the app
              (free, no cloud service). The model downloads once on first use. The
              microphone is only active while the mic button in the header is on;
              transcribed text is typed into the currently selected terminal.
            </div>

            <div className="mt-4 text-[10px] text-fg-dim font-mono leading-relaxed tracking-normal normal-case">
              task: transcribe · sample rate: 16 kHz · model: whisper-{speechSettings?.modelSize || 'base'}
            </div>
          </div>
        </>
      );
    }

    return null;
  };

  return (
    <div className="flex flex-col h-full overflow-hidden relative">
      <Titlebar />
      <Topbar
        activeTab="settings"
        onTabChange={onNavigate as any}
        mode={mode}
        totalPanelsCount={totalPanelsCount}
        activeProject={activeProject}
        onCloseProject={onCloseProject}
      />

      <div className="flex-1 min-h-0 flex px-[32px] pt-[32px] gap-[48px] overflow-hidden">
        <aside className="w-[180px] shrink-0 flex flex-col gap-3 text-[11px] tracking-[0.1em] uppercase text-fg-mid font-medium">
          {(Object.keys(SECTION_LABELS) as SettingsSection[]).map((sectionKey) => (
            <button
              key={sectionKey}
              onClick={() => setActiveSection(sectionKey)}
              className={`flex justify-between items-center text-left py-1.5 px-3 border-l-2 cursor-pointer transition-colors ${
                activeSection === sectionKey
                  ? 'text-fg bg-line-soft/50 border-accent'
                  : 'border-transparent hover:text-fg'
              }`}
            >
              <span>{SECTION_LABELS[sectionKey]}</span>
              <span className="text-fg-faint border border-line-2 px-1 text-[9.5px]">{SECTION_CODES[sectionKey]}</span>
            </button>
          ))}
        </aside>

        <section className="flex-1 overflow-y-auto pr-[32px] pb-[64px]">
          {renderSectionContent()}
        </section>
      </div>

      <div className="h-[28px] shrink-0 border-t border-line flex items-center px-[14px] bg-panel text-[10px] tracking-[0.18em] uppercase">
        {activeProject ? (
          <span className="text-fg-dim flex items-center select-none">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent mr-1.5 shadow-[0_0_8px_var(--theme-accent)]" />
            ACTIVE PROJECT: <b className="text-fg font-mono normal-case tracking-normal ml-1.5">{activeProject.nm}</b>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCloseProject && onCloseProject();
              }}
              title="Close project"
              className="text-[9.5px] text-accent hover:text-err ml-2 cursor-pointer bg-transparent border-none p-0 flex items-center justify-center font-mono leading-none tracking-normal normal-case hover:underline"
            >
              [CLOSE]
            </button>
          </span>
        ) : (
          <span className="text-fg-dim flex items-center">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-fg mr-1.5" />
            SETTINGS
          </span>
        )}
        <div className="flex-1" />
        <span className="text-accent">CMD+S SAVE</span>
      </div>
    </div>
  );
};
