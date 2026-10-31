/// <reference types="vite-plugin-electron/electron-env" />

declare namespace NodeJS {
  interface ProcessEnv {
    /**
     * The built directory structure
     *
     * ```tree
     * ├─┬─┬ dist
     * │ │ └── index.html
     * │ │
     * │ ├─┬ dist-electron
     * │ │ ├── main.js
     * │ │ └── preload.js
     * │
     * ```
     */
    APP_ROOT: string
    /** /dist/ or /public/ */
    VITE_PUBLIC: string
  }
}

interface TerminusSystemInfo {
  platform: string
  arch: string
  appName: string
  releaseChannel: string
  release?: string
  electron?: string
}

interface SaveCrashReportResult {
  success: boolean
  path?: string
  error?: string
}

interface TerminusSystemInfoApi {
  getInfo: () => Promise<TerminusSystemInfo>
  getVersion: () => Promise<string>
  getMemoryUsage: () => Promise<{ rss: number; heapUsed: number; heapTotal: number }>
  openFeedback: (kind: 'bug' | 'suggestion' | 'portal', crashId?: string) => Promise<boolean>
  saveCrashReport: (report: unknown) => Promise<SaveCrashReportResult>
}

// Used in Renderer process, expose in `preload.ts`
interface Window {
  ipcRenderer: import('electron').IpcRenderer
  systemInfo: TerminusSystemInfoApi
}
