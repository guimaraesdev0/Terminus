export type HotkeyActionId =
  // General & Projects
  | 'global:newProject'
  | 'global:openProject'
  // Screen Navigation
  | 'nav:projects'
  | 'nav:workspace'
  | 'nav:missions'
  | 'nav:usage'
  | 'nav:agents'
  | 'nav:settings'
  // Canvas & Selection
  | 'workspace:selectAll'
  | 'workspace:deleteSelected'
  | 'workspace:deselectAll'
  | 'workspace:fitView'
  | 'workspace:resetZoom'
  | 'workspace:reorganizeGrid'
  // Node Creation
  | 'workspace:newTerminal'
  | 'workspace:newBrowser'
  | 'workspace:newNotepad'
  | 'workspace:newNote'
  | 'workspace:newText'
  // Voice & Microphone
  | 'workspace:toggleVoice';

export type HotkeyCategory = 'general' | 'navigation' | 'workspace' | 'creation' | 'voice';

export interface HotkeyDefinition {
  id: HotkeyActionId;
  title: string;
  description: string;
  category: HotkeyCategory;
  defaultKey: string;
  scope: 'global' | 'workspace' | 'startup';
}

export const HOTKEY_CATEGORIES: { id: HotkeyCategory; title: string; code: string }[] = [
  { id: 'general', title: 'General & Projects', code: '01' },
  { id: 'navigation', title: 'Screen Navigation', code: '02' },
  { id: 'workspace', title: 'Canvas & Selection', code: '03' },
  { id: 'creation', title: 'Node Creation', code: '04' },
  { id: 'voice', title: 'Voice & Microphone', code: '05' }
];

export const HOTKEY_DEFINITIONS: readonly HotkeyDefinition[] = [
  // General & Projects
  {
    id: 'global:newProject',
    title: 'New Project',
    description: 'Open dialog to configure and initialize a new project workspace',
    category: 'general',
    defaultKey: 'Ctrl+N',
    scope: 'global'
  },
  {
    id: 'global:openProject',
    title: 'Open Project',
    description: 'Browse and load an existing project directory from disk',
    category: 'general',
    defaultKey: 'Ctrl+O',
    scope: 'global'
  },

  // Screen Navigation
  {
    id: 'nav:projects',
    title: 'Go to Projects',
    description: 'Navigate to recent projects list and launchpad',
    category: 'navigation',
    defaultKey: 'Alt+1',
    scope: 'global'
  },
  {
    id: 'nav:workspace',
    title: 'Go to Workspace',
    description: 'Open the active project canvas and runtime nodes',
    category: 'navigation',
    defaultKey: 'Alt+2',
    scope: 'global'
  },
  {
    id: 'nav:missions',
    title: 'Go to Missions',
    description: 'View autonomous mission orchestration and execution state',
    category: 'navigation',
    defaultKey: 'Alt+3',
    scope: 'global'
  },
  {
    id: 'nav:usage',
    title: 'Go to Token Usage',
    description: 'Open real-time token telemetry and provider usage metrics',
    category: 'navigation',
    defaultKey: 'Alt+4',
    scope: 'global'
  },
  {
    id: 'nav:agents',
    title: 'Go to Agents',
    description: 'View agent configuration catalog and available AI models',
    category: 'navigation',
    defaultKey: 'Alt+5',
    scope: 'global'
  },
  {
    id: 'nav:settings',
    title: 'Go to Settings',
    description: 'Open preferences, themes, notifications, and keyboard shortcuts',
    category: 'navigation',
    defaultKey: 'Alt+6',
    scope: 'global'
  },

  // Canvas & Selection
  {
    id: 'workspace:selectAll',
    title: 'Select All Nodes',
    description: 'Simultaneously select all terminals, browsers, and notes on the canvas',
    category: 'workspace',
    defaultKey: 'Ctrl+A',
    scope: 'workspace'
  },
  {
    id: 'workspace:deleteSelected',
    title: 'Close / Delete Selected Nodes',
    description: 'Remove all selected nodes and items from the canvas',
    category: 'workspace',
    defaultKey: 'Delete',
    scope: 'workspace'
  },
  {
    id: 'workspace:deselectAll',
    title: 'Clear Selection / Close Menus',
    description: 'Deselect any active nodes and dismiss open context menus',
    category: 'workspace',
    defaultKey: 'Esc',
    scope: 'workspace'
  },
  {
    id: 'workspace:fitView',
    title: 'Fit Nodes to View',
    description: 'Recenter canvas and adjust zoom level to enclose all nodes',
    category: 'workspace',
    defaultKey: 'Ctrl+0',
    scope: 'workspace'
  },
  {
    id: 'workspace:resetZoom',
    title: 'Reset Zoom to 100%',
    description: 'Restore canvas zoom level to 100% and pan to default origin',
    category: 'workspace',
    defaultKey: 'Ctrl+1',
    scope: 'workspace'
  },
  {
    id: 'workspace:reorganizeGrid',
    title: 'Reorganize Nodes to Grid',
    description: 'Automatically arrange and align all nodes in a clean layout grid',
    category: 'workspace',
    defaultKey: 'Ctrl+Shift+G',
    scope: 'workspace'
  },

  // Node Creation
  {
    id: 'workspace:newTerminal',
    title: 'New Terminal Node',
    description: 'Add a new native terminal or AI agent shell to the canvas',
    category: 'creation',
    defaultKey: 'Ctrl+Shift+T',
    scope: 'workspace'
  },
  {
    id: 'workspace:newBrowser',
    title: 'New Browser Node',
    description: 'Add a new embedded Chromium browser viewport to the canvas',
    category: 'creation',
    defaultKey: 'Ctrl+Shift+B',
    scope: 'workspace'
  },
  {
    id: 'workspace:newNotepad',
    title: 'New Notepad Node',
    description: 'Add a new shared scratchpad / notes document to the canvas',
    category: 'creation',
    defaultKey: 'Ctrl+Shift+N',
    scope: 'workspace'
  },
  {
    id: 'workspace:newNote',
    title: 'New Sticky Note',
    description: 'Add a sticky comment card to the canvas',
    category: 'creation',
    defaultKey: 'Ctrl+Shift+C',
    scope: 'workspace'
  },
  {
    id: 'workspace:newText',
    title: 'New Text Block',
    description: 'Add a freeform resizable text element to the canvas',
    category: 'creation',
    defaultKey: 'Ctrl+Shift+X',
    scope: 'workspace'
  },

  // Voice & Microphone
  {
    id: 'workspace:toggleVoice',
    title: 'Toggle Voice Input (Microphone)',
    description: 'Start or stop local voice transcription for the selected terminal or notepad',
    category: 'voice',
    defaultKey: 'Ctrl+M',
    scope: 'workspace'
  }
];

export const DEFAULT_HOTKEYS: Record<HotkeyActionId, string> = Object.fromEntries(
  HOTKEY_DEFINITIONS.map((def) => [def.id, def.defaultKey])
) as Record<HotkeyActionId, string>;

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  if (target.closest('.xterm-helper-textarea') || target.closest('[contenteditable="true"]')) return true;
  return false;
}

function normalizeKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower === 'escape' || lower === 'esc') return 'esc';
  if (lower === 'delete' || lower === 'del') return 'delete';
  if (lower === 'backspace' || lower === 'bksp') return 'backspace';
  if (lower === ' ' || lower === 'space') return 'space';
  return lower;
}

export function formatKeyCombination(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Cmd');

  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
    return parts.join('+');
  }

  let mainKey = e.key;
  if (mainKey === ' ') mainKey = 'Space';
  else if (mainKey === 'Escape') mainKey = 'Esc';
  else if (mainKey === 'Delete') mainKey = 'Delete';
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase();

  parts.push(mainKey);
  return parts.join('+');
}

export function matchesHotkey(e: KeyboardEvent, binding?: string): boolean {
  if (!binding || !binding.trim()) return false;
  const parts = binding.split('+').map((p) => p.trim());
  const hasCtrl = parts.includes('Ctrl') || parts.includes('Control');
  const hasAlt = parts.includes('Alt');
  const hasShift = parts.includes('Shift');
  const hasCmd = parts.includes('Cmd') || parts.includes('Meta');

  const mainKey = parts.find((p) => !['Ctrl', 'Control', 'Alt', 'Shift', 'Cmd', 'Meta'].includes(p));
  if (!mainKey) return false;

  const isMac = (window as any).sysInfo?.platform === 'darwin' || /Mac|iPhone|iPad/i.test(navigator.platform || '');
  if (isMac && hasCtrl && !hasCmd) {
    // Allow either Cmd+key or Ctrl+key to satisfy default Ctrl+ bindings on macOS
    if (!e.metaKey && !e.ctrlKey) return false;
  } else {
    if (hasCtrl !== e.ctrlKey) return false;
    if (hasCmd !== e.metaKey) return false;
  }
  if (hasAlt !== e.altKey) return false;
  if (hasShift !== e.shiftKey) return false;

  let eventKey = e.key;
  if (eventKey === ' ') eventKey = 'Space';
  else if (eventKey === 'Escape') eventKey = 'Esc';
  else if (eventKey === 'Delete') eventKey = 'Delete';
  else if (eventKey.length === 1) eventKey = eventKey.toUpperCase();

  return normalizeKey(eventKey) === normalizeKey(mainKey);
}
