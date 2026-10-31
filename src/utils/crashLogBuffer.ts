const MAX_LOG_ENTRIES = 50
const MAX_LOG_LENGTH = 800
const entries: string[] = []
let installed = false

function appendLog(level: string, values: unknown[]): void {
  const text = values
    .map((value) => {
      if (value instanceof Error) return `${value.name}: ${value.message}`
      if (typeof value === 'string') return value
      try {
        return JSON.stringify(value)
      } catch {
        return String(value)
      }
    })
    .join(' ')
    .replace(/\r?\n/g, ' ')
    .trim()

  if (!text) return

  entries.push(`[${new Date().toISOString()}] [${level}] ${text.slice(0, MAX_LOG_LENGTH)}`)
  if (entries.length > MAX_LOG_ENTRIES) entries.splice(0, entries.length - MAX_LOG_ENTRIES)
}

export function getRecentCrashLogs(): string[] {
  return [...entries]
}

export function installCrashLogBuffer(): void {
  if (installed || typeof window === 'undefined') return
  installed = true

  const originalError = console.error.bind(console)
  const originalWarn = console.warn.bind(console)

  console.error = (...values: unknown[]) => {
    appendLog('error', values)
    originalError(...values)
  }

  console.warn = (...values: unknown[]) => {
    appendLog('warn', values)
    originalWarn(...values)
  }

  window.addEventListener('error', (event) => {
    appendLog('window', [event.message, event.filename, event.lineno, event.colno, event.error])
  })

  window.addEventListener('unhandledrejection', (event) => {
    appendLog('rejection', [event.reason])
  })
}
