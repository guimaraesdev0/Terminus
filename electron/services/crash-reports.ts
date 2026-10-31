import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createCrashReport,
  normalizeCrashReport,
  type CrashProcess,
  type CrashReport
} from '../../src/utils/crashReport'

const MAX_STORED_REPORTS = 20

export function getCrashReportDirectory(): string {
  return path.join(app.getPath('userData'), 'crash-reports')
}

function pruneCrashReports(directory: string): void {
  try {
    const files = fs
      .readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const fullPath = path.join(directory, name)
        return { fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs }
      })
      .sort((left, right) => right.mtimeMs - left.mtimeMs)

    for (const file of files.slice(MAX_STORED_REPORTS)) {
      fs.rmSync(file.fullPath, { force: true })
    }
  } catch {
    // Retention cleanup must never block report persistence.
  }
}

export function writeCrashReport(report: CrashReport, targetPath?: string): string {
  const destination = targetPath || path.join(
    getCrashReportDirectory(),
    `${report.createdAt.replace(/[:.]/g, '-')}-${report.id}.json`
  )

  if (!targetPath) fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.writeFileSync(destination, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  if (!targetPath) pruneCrashReports(path.dirname(destination))
  return destination
}

export function persistCrashReport(raw: unknown): { success: boolean; path?: string; error?: string } {
  const report = normalizeCrashReport(raw)
  if (!report) return { success: false, error: 'Invalid crash report payload' }

  try {
    return { success: true, path: writeCrashReport(report) }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Could not save crash report' }
  }
}

export function createMainCrashReport(
  processType: CrashProcess,
  failureType: string,
  error: unknown,
  metadata: { reason?: string; exitCode?: number } = {}
): CrashReport {
  const message = error instanceof Error ? error.message : String(error)
  const stack = error instanceof Error ? error.stack : undefined

  return createCrashReport({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    process: processType,
    failureType,
    reason: metadata.reason,
    exitCode: metadata.exitCode,
    message,
    stack
  })
}
