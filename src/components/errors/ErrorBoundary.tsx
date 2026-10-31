import React from 'react'
import { CrashFallback } from './CrashFallback'
import { getRecentCrashLogs } from '../../utils/crashLogBuffer'
import { createCrashReport, type CrashReport } from '../../utils/crashReport'

interface ErrorBoundaryState {
  hasError: boolean
  report: CrashReport | null
  savedPath: string | null
  saveState: 'idle' | 'saving' | 'saved' | 'error'
}

interface SaveCrashReportResult {
  success: boolean
  path?: string
}

export class ErrorBoundary extends React.Component<React.PropsWithChildren, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    report: null,
    savedPath: null,
    saveState: 'idle'
  }

  private report: CrashReport | null = null

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const systemInfo = (window as Window & {
      appVersion?: string
      sysInfo?: { platform?: string; arch?: string; release?: string; electron?: string }
    }).sysInfo

    const report = createCrashReport({
      appVersion: (window as Window & { appVersion?: string }).appVersion,
      electronVersion: systemInfo?.electron,
      platform: systemInfo?.platform,
      arch: systemInfo?.arch,
      osRelease: systemInfo?.release,
      process: 'react',
      failureType: 'react-error-boundary',
      message: error.message,
      stack: `${error.stack || error.message}\n\nComponent stack:${info.componentStack || ''}`,
      logs: getRecentCrashLogs()
    })

    this.report = report
    this.setState({ hasError: true, report })
    void this.saveReport()
  }

  private saveReport = async (): Promise<void> => {
    if (!this.report) return
    const api = (window as Window & {
      systemInfo?: { saveCrashReport?: (report: CrashReport) => Promise<SaveCrashReportResult> }
    }).systemInfo

    if (!api?.saveCrashReport) {
      this.setState({ saveState: 'error' })
      return
    }

    this.setState({ saveState: 'saving' })
    try {
      const result = await api.saveCrashReport(this.report)
      this.setState({
        savedPath: result.success ? result.path || null : null,
        saveState: result.success ? 'saved' : 'error'
      })
    } catch {
      this.setState({ saveState: 'error' })
    }
  }

  private reportBug = (): void => {
    if (!this.report) return
    const api = (window as Window & {
      systemInfo?: { openFeedback?: (kind: string, crashId?: string) => Promise<boolean> }
    }).systemInfo
    void api?.openFeedback?.('bug', this.report.id)
  }

  private reload = (): void => {
    window.location.reload()
  }

  private retry = (): void => {
    this.report = null
    this.setState({ hasError: false, report: null, savedPath: null, saveState: 'idle' })
  }

  render(): React.ReactNode {
    if (!this.state.hasError || !this.state.report) return this.props.children

    return (
      <CrashFallback
        report={this.state.report}
        savedPath={this.state.savedPath}
        saveState={this.state.saveState}
        onReload={this.reload}
        onRetry={this.retry}
        onSave={() => void this.saveReport()}
        onReport={this.reportBug}
      />
    )
  }
}
