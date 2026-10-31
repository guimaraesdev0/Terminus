import React, { useState } from 'react'
import { useI18n } from '../../i18n'
import type { CrashReport } from '../../utils/crashReport'

interface CrashFallbackProps {
  report: CrashReport
  savedPath: string | null
  saveState: 'idle' | 'saving' | 'saved' | 'error'
  onReload: () => void
  onRetry: () => void
  onSave: () => void
  onReport: () => void
}

export const CrashFallback: React.FC<CrashFallbackProps> = ({
  report,
  savedPath,
  saveState,
  onReload,
  onRetry,
  onSave,
  onReport
}) => {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)

  const copyReference = async () => {
    try {
      await navigator.clipboard.writeText(report.id)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="w-full h-full min-h-screen bg-bg text-fg flex items-center justify-center p-6">
      <section className="w-full max-w-[720px] border border-line-2 bg-panel shadow-2xl">
        <header className="flex items-center gap-3 border-b border-line px-5 py-3">
          <span className="flex h-7 w-7 items-center justify-center border border-err/40 bg-err/10 text-[15px] font-semibold text-err">
            !
          </span>
          <div className="min-w-0">
            <div className="text-[9px] uppercase tracking-[0.22em] text-err">RUNTIME ERROR</div>
            <h1 className="truncate text-[13px] font-medium tracking-wide text-fg">{t('feedback.crashTitle')}</h1>
          </div>
        </header>

        <div className="space-y-5 px-5 py-5">
          <p className="max-w-[580px] text-[11px] leading-relaxed text-fg-mid">{t('feedback.crashBody')}</p>

          <div className="flex flex-wrap items-center gap-2 border border-line bg-bg px-3 py-2">
            <span className="text-[9px] uppercase tracking-[0.18em] text-fg-dim">{t('feedback.crashId')}</span>
            <code className="text-[12px] tracking-[0.08em] text-accent">{report.id}</code>
            <button
              type="button"
              onClick={copyReference}
              className="ml-auto border border-line-2 px-2 py-1 text-[9px] uppercase tracking-[0.12em] text-fg-mid transition-colors hover:border-accent hover:text-accent"
            >
              {copied ? t('feedback.copied') : t('feedback.copyReference')}
            </button>
          </div>

          {saveState === 'saved' && (
            <p className="border border-ok/30 bg-ok/5 px-3 py-2 text-[10px] text-ok">
              {t('feedback.crashSaved')}
              {savedPath ? <span className="ml-2 break-all text-fg-dim">{savedPath}</span> : null}
            </p>
          )}
          {saveState === 'error' && (
            <p className="border border-err/30 bg-err/5 px-3 py-2 text-[10px] text-err">
              {t('feedback.crashSaveFailed')}
            </p>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={onReload}
              className="h-9 border border-accent bg-accent/10 px-3 text-[10px] uppercase tracking-[0.16em] text-accent transition-colors hover:bg-accent/20"
            >
              {t('feedback.reload')}
            </button>
            <button
              type="button"
              onClick={onRetry}
              className="h-9 border border-line-2 px-3 text-[10px] uppercase tracking-[0.16em] text-fg-mid transition-colors hover:border-fg-dim hover:text-fg"
            >
              {t('feedback.retry')}
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={saveState === 'saving'}
              className="h-9 border border-line-2 px-3 text-[10px] uppercase tracking-[0.16em] text-fg-mid transition-colors hover:border-fg-dim hover:text-fg disabled:cursor-default disabled:opacity-40"
            >
              {t('feedback.saveReport')}
            </button>
            <button
              type="button"
              onClick={onReport}
              className="h-9 border border-line-2 px-3 text-[10px] uppercase tracking-[0.16em] text-fg-mid transition-colors hover:border-accent hover:text-accent"
            >
              {t('feedback.reportBug')}
            </button>
          </div>

          <details className="border border-line bg-bg">
            <summary className="cursor-pointer select-none px-3 py-2 text-[9px] uppercase tracking-[0.16em] text-fg-dim">
              {t('feedback.details')}
            </summary>
            <div className="space-y-3 border-t border-line px-3 py-3">
              <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-[10px]">
                <dt className="text-fg-dim">Failure</dt>
                <dd className="break-all text-fg-mid">{report.failureType}</dd>
                <dt className="text-fg-dim">Process</dt>
                <dd className="text-fg-mid">{report.process}</dd>
                <dt className="text-fg-dim">Version</dt>
                <dd className="text-fg-mid">{report.appVersion}</dd>
                <dt className="text-fg-dim">Platform</dt>
                <dd className="break-all text-fg-mid">{report.platform} / {report.arch}</dd>
              </dl>
              {report.message && (
                <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words border border-line p-2 text-[10px] text-err">
                  {report.message}
                </pre>
              )}
              {report.stack && (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words border border-line p-2 text-[9px] leading-relaxed text-fg-dim">
                  {report.stack}
                </pre>
              )}
            </div>
          </details>
        </div>
      </section>
    </div>
  )
}
