const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g')
const CONTROL_CHARACTERS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 127]
  .map((code) => String.fromCharCode(code))
  .join('')
const CONTROL_PATTERN = new RegExp(`[${CONTROL_CHARACTERS}]`, 'g')

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{16,}/gi, '$1 [REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_KEY]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\b(password|passwd|secret|token|api[_-]?key|access[_-]?key|session)\s*[:=]\s*["']?[^\s"',;]{4,}/gi, '$1=[REDACTED]'],
  [/\bTERMINUS_SESSION\s*=\s*[^\s;]+/gi, 'TERMINUS_SESSION=[REDACTED]']
]

export type CrashProcess = 'renderer' | 'main' | 'react'

export interface CrashReport {
  schemaVersion: 1
  id: string
  createdAt: string
  appVersion: string
  electronVersion: string
  platform: string
  arch: string
  osRelease: string
  process: CrashProcess
  failureType: string
  reason?: string
  exitCode?: number
  message?: string
  stack?: string
  logs: string[]
}

export interface CrashReportInput {
  id?: string
  createdAt?: string
  appVersion?: string
  electronVersion?: string
  platform?: string
  arch?: string
  osRelease?: string
  process: CrashProcess
  failureType: string
  reason?: string
  exitCode?: number
  message?: string
  stack?: string
  logs?: string[]
}

export function sanitizeCrashText(input: string, maxLength: number): string {
  let value = input
    .replace(ANSI_PATTERN, '')
    .replace(/\r\n/g, '\n')
    .replace(CONTROL_PATTERN, '')

  for (const [pattern, replacement] of SECRET_PATTERNS) {
    value = value.replace(pattern, replacement)
  }

  value = value.replace(/\/Users\/[^/\s]+/g, '~').replace(/[A-Za-z]:\\Users\\[^\\\s]+/g, '~')
  return value.trim().slice(0, maxLength)
}

export function createCrashId(): string {
  const source = globalThis.crypto?.randomUUID?.().replace(/-/g, '').toUpperCase()
  const fallback = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`
  return `TRM-${(source || fallback).slice(0, 8)}`
}

function normalizeCrashId(value: unknown): string {
  return typeof value === 'string' && /^TRM-[A-F0-9]{6,12}$/.test(value) ? value : createCrashId()
}

function normalizeDate(value: unknown): string {
  if (typeof value === 'string') {
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  }
  return new Date().toISOString()
}

export function createCrashReport(input: CrashReportInput): CrashReport {
  return {
    schemaVersion: 1,
    id: normalizeCrashId(input.id),
    createdAt: normalizeDate(input.createdAt),
    appVersion: sanitizeCrashText(input.appVersion || 'unknown', 64),
    electronVersion: sanitizeCrashText(input.electronVersion || 'unknown', 64),
    platform: sanitizeCrashText(input.platform || 'unknown', 32),
    arch: sanitizeCrashText(input.arch || 'unknown', 32),
    osRelease: sanitizeCrashText(input.osRelease || 'unknown', 160),
    process: input.process,
    failureType: sanitizeCrashText(input.failureType, 120),
    reason: input.reason ? sanitizeCrashText(input.reason, 120) : undefined,
    exitCode: Number.isFinite(input.exitCode) ? input.exitCode : undefined,
    message: input.message ? sanitizeCrashText(input.message, 2000) : undefined,
    stack: input.stack ? sanitizeCrashText(input.stack, 8000) : undefined,
    logs: (input.logs || [])
      .slice(-50)
      .map((line) => sanitizeCrashText(String(line), 800))
      .filter(Boolean)
  }
}

export function normalizeCrashReport(raw: unknown): CrashReport | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const processValue = record.process
  if (processValue !== 'renderer' && processValue !== 'main' && processValue !== 'react') return null

  return createCrashReport({
    id: typeof record.id === 'string' ? record.id : undefined,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : undefined,
    appVersion: typeof record.appVersion === 'string' ? record.appVersion : undefined,
    electronVersion: typeof record.electronVersion === 'string' ? record.electronVersion : undefined,
    platform: typeof record.platform === 'string' ? record.platform : undefined,
    arch: typeof record.arch === 'string' ? record.arch : undefined,
    osRelease: typeof record.osRelease === 'string' ? record.osRelease : undefined,
    process: processValue,
    failureType: typeof record.failureType === 'string' ? record.failureType : 'unknown',
    reason: typeof record.reason === 'string' ? record.reason : undefined,
    exitCode: typeof record.exitCode === 'number' ? record.exitCode : undefined,
    message: typeof record.message === 'string' ? record.message : undefined,
    stack: typeof record.stack === 'string' ? record.stack : undefined,
    logs: Array.isArray(record.logs) ? record.logs.filter((line): line is string => typeof line === 'string') : []
  })
}
