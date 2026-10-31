import { ipcRenderer, contextBridge } from 'electron'
const listeners = new Map<string, Map<Parameters<typeof ipcRenderer.on>[1], Parameters<typeof ipcRenderer.on>[1]>>()

// --------- Expose some API to the Renderer process ---------
contextBridge.exposeInMainWorld('ipcRenderer', {
  on(...args: Parameters<typeof ipcRenderer.on>) {
    const [channel, listener] = args
    let channelListeners = listeners.get(channel)
    if (!channelListeners) { channelListeners = new Map(); listeners.set(channel, channelListeners) }
    if (channelListeners.has(listener)) return
    const wrapped: Parameters<typeof ipcRenderer.on>[1] = (event, ...payload) => listener(event, ...payload)
    channelListeners.set(listener, wrapped)
    ipcRenderer.on(channel, wrapped)
  },
  off(...args: Parameters<typeof ipcRenderer.off>) {
    const [channel, listener] = args
    const channelListeners = listeners.get(channel)
    const wrapped = channelListeners?.get(listener)
    ipcRenderer.off(channel, wrapped || listener)
    channelListeners?.delete(listener)
    if (channelListeners?.size === 0) listeners.delete(channel)
  },
  send(...args: Parameters<typeof ipcRenderer.send>) {
    const [channel, ...omit] = args
    return ipcRenderer.send(channel, ...omit)
  },
  invoke(...args: Parameters<typeof ipcRenderer.invoke>) {
    const [channel, ...omit] = args
    return ipcRenderer.invoke(channel, ...omit)
  },
})

contextBridge.exposeInMainWorld('systemInfo', {
  getInfo: () => ipcRenderer.invoke('get-system-info'),
  getVersion: () => ipcRenderer.invoke('get-version'),
  getMemoryUsage: () => ipcRenderer.invoke('get-memory-usage'),
  openFeedback: (kind: 'bug' | 'suggestion' | 'portal', crashId?: string) =>
    ipcRenderer.invoke('open-feedback', kind, crashId),
  saveCrashReport: (report: unknown) => ipcRenderer.invoke('save-crash-report', report)
})
