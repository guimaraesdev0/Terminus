export interface Project {
  id: string;
  nm: string; // project name
  ds: string; // project description
  pt: string; // absolute path of the project folder
  st: string; // status ('ACTIVE' | 'IDLE')
  lastRun?: string;
}

/**
 * Opens the native operating system directory chooser dialog to select a folder.
 */
export async function selectDirectory(): Promise<string | null> {
  try {
    return await (window as any).ipcRenderer.invoke('select-directory');
  } catch (err) {
    console.error('Failed to select directory:', err);
    return null;
  }
}

/**
 * Checks that the path is an existing directory. Any folder can be opened as a
 * project; Terminus keeps its own state in the app data folder.
 */
export async function checkProjectDirectory(projectPath: string): Promise<{ exists: boolean; error?: string }> {
  try {
    return await (window as any).ipcRenderer.invoke('check-project-directory', projectPath);
  } catch (err: any) {
    console.error('Failed to check project directory:', err);
    return { exists: false, error: err.message };
  }
}

/**
 * Fetches the recent project and history list (up to 5 items) from AppData.
 */
export async function getRecentProjects(): Promise<{ recent: Project | null; history: Project[] }> {
  try {
    const result = await (window as any).ipcRenderer.invoke('get-recent-projects');
    return result || { recent: null, history: [] };
  } catch (err) {
    console.error('Failed to fetch recent projects:', err);
    return { recent: null, history: [] };
  }
}

/**
 * Saves/updates a project to recent and history lists in AppData.
 */
export async function saveRecentProject(project: Project): Promise<{ success: boolean; config?: any; error?: string }> {
  try {
    return await (window as any).ipcRenderer.invoke('save-recent-project', project);
  } catch (err: any) {
    console.error('Failed to save recent project:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Lists files and directories physically present in the given path.
 */
export async function listDirectoryFiles(projectPath: string): Promise<string[]> {
  try {
    return await (window as any).ipcRenderer.invoke('list-directory-files', projectPath);
  } catch (err) {
    console.error('Failed to list directory files:', err);
    return [];
  }
}

/**
 * Opens the project folder directly in the OS native file manager (Explorer/Finder).
 */
export async function openProjectFolder(projectPath: string): Promise<{ success: boolean; error?: string }> {
  try {
    return await (window as any).ipcRenderer.invoke('open-project-folder', projectPath);
  } catch (err: any) {
    console.error('Failed to open project folder:', err);
    return { success: false, error: err.message };
  }
}
