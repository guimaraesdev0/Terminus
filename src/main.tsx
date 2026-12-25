import './tauriBridge'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { applyTheme, loadTheme } from './theme/Default.ts'
import { I18nProvider } from './i18n'
import { ErrorBoundary } from './components/errors/ErrorBoundary.tsx'
import { installCrashLogBuffer } from './utils/crashLogBuffer.ts'

installCrashLogBuffer()

async function bootstrap() {
  const themePromise = loadTheme()
  const versionPromise = (async () => {
    try {
      const version = await (window as any).systemInfo.getVersion()
      const info = await (window as any).systemInfo.getInfo()
      ;(window as any).appVersion = version
      ;(window as any).sysInfo = info
    } catch (err) {
      console.error('Failed to fetch version or system info', err)
      ;(window as any).appVersion = '0.0.1'
      ;(window as any).sysInfo = { platform: 'unknown', arch: 'unknown' }
    }
  })()

  const [theme] = await Promise.all([themePromise, versionPromise])
  applyTheme(theme)

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <I18nProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </I18nProvider>
    </React.StrictMode>,
  )
}

bootstrap()

// Use contextBridge
window.ipcRenderer.on('main-process-message', (_event, message) => {
  console.log(message)
})
