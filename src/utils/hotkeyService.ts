import { useEffect, useState, useCallback, useRef } from 'react';
import {
  type HotkeyActionId,
  DEFAULT_HOTKEYS,
  isEditableTarget,
  matchesHotkey
} from '../domain/hotkeys';
import { getBehaviorSettings, setBehaviorSettings } from './behaviorService';

let cachedHotkeys: Record<string, string> = { ...DEFAULT_HOTKEYS };
let isInitialized = false;
const listeners = new Set<(hotkeys: Record<string, string>) => void>();

function notifyListeners() {
  const current = { ...cachedHotkeys };
  listeners.forEach((listener) => {
    try {
      listener(current);
    } catch (err) {
      console.error('Error in hotkey listener:', err);
    }
  });
}

export async function initHotkeyService(): Promise<Record<string, string>> {
  try {
    const settings = await getBehaviorSettings();
    if (settings?.hotkeys && typeof settings.hotkeys === 'object') {
      cachedHotkeys = {
        ...DEFAULT_HOTKEYS,
        ...settings.hotkeys
      };
    } else {
      cachedHotkeys = { ...DEFAULT_HOTKEYS };
    }
    isInitialized = true;
    notifyListeners();
  } catch (err) {
    console.error('Failed to initialize hotkeys from settings:', err);
    cachedHotkeys = { ...DEFAULT_HOTKEYS };
    isInitialized = true;
  }
  return cachedHotkeys;
}

export function getActiveHotkeys(): Record<string, string> {
  return { ...cachedHotkeys };
}

export function getActionHotkey(actionId: HotkeyActionId): string {
  return cachedHotkeys[actionId] ?? DEFAULT_HOTKEYS[actionId] ?? '';
}

export async function saveHotkey(actionId: HotkeyActionId, keyCombination: string): Promise<boolean> {
  cachedHotkeys = {
    ...cachedHotkeys,
    [actionId]: keyCombination
  };
  notifyListeners();
  try {
    const result = await setBehaviorSettings({ hotkeys: cachedHotkeys });
    return Boolean(result.success);
  } catch (err) {
    console.error(`Failed to save hotkey for ${actionId}:`, err);
    return false;
  }
}

export async function unbindHotkey(actionId: HotkeyActionId): Promise<boolean> {
  return saveHotkey(actionId, '');
}

export async function resetHotkeysToDefault(): Promise<boolean> {
  cachedHotkeys = { ...DEFAULT_HOTKEYS };
  notifyListeners();
  try {
    const result = await setBehaviorSettings({ hotkeys: DEFAULT_HOTKEYS });
    return Boolean(result.success);
  } catch (err) {
    console.error('Failed to reset hotkeys to defaults:', err);
    return false;
  }
}

export function subscribeToHotkeys(listener: (hotkeys: Record<string, string>) => void): () => void {
  listeners.add(listener);
  if (!isInitialized) {
    void initHotkeyService();
  } else {
    listener({ ...cachedHotkeys });
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Hook for consuming hotkey definitions & mutation functions inside UI (e.g. SettingsScreen)
 */
export function useHotkeySettings() {
  const [hotkeys, setHotkeys] = useState<Record<string, string>>(() => ({ ...cachedHotkeys }));
  const [isLoaded, setIsLoaded] = useState(isInitialized);

  useEffect(() => {
    const unsubscribe = subscribeToHotkeys((current) => {
      setHotkeys(current);
      setIsLoaded(true);
    });
    return unsubscribe;
  }, []);

  const updateBinding = useCallback(async (actionId: HotkeyActionId, key: string) => {
    return saveHotkey(actionId, key);
  }, []);

  const unbindAction = useCallback(async (actionId: HotkeyActionId) => {
    return unbindHotkey(actionId);
  }, []);

  const resetDefaults = useCallback(async () => {
    return resetHotkeysToDefault();
  }, []);

  return {
    hotkeys,
    isLoaded,
    updateBinding,
    unbindAction,
    resetDefaults
  };
}

/**
 * Hook to attach hotkey handlers to window keydown events.
 * Handles input element guarding so typing in terminals, textareas, and inputs is not hijacked.
 */
export function useHotkeys(
  actionMap: Partial<Record<HotkeyActionId, (e: KeyboardEvent) => void>>,
  enabled = true
) {
  const actionMapRef = useRef(actionMap);
  actionMapRef.current = actionMap;

  useEffect(() => {
    if (!isInitialized) {
      void initHotkeyService();
    }

    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;

      const targetIsEditable = isEditableTarget(e.target);
      const map = actionMapRef.current;

      for (const [rawId, handler] of Object.entries(map)) {
        if (!handler) continue;
        const actionId = rawId as HotkeyActionId;
        const binding = cachedHotkeys[actionId] ?? DEFAULT_HOTKEYS[actionId];

        if (!binding || !binding.trim()) continue;

        // Editable target guard:
        // When typing in input/textarea/terminal:
        // Never hijack canvas selection/deletion or editing shortcuts.
        if (targetIsEditable) {
          const isSafeInInput =
            actionId === 'workspace:toggleVoice' ||
            actionId.startsWith('nav:') ||
            actionId === 'global:newProject' ||
            actionId === 'global:openProject';

          if (!isSafeInInput) {
            continue;
          }
        }

        if (matchesHotkey(e, binding)) {
          e.preventDefault();
          e.stopPropagation();
          handler(e);
          break;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [enabled]);
}
