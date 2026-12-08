import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppInfo,
  BackendInfo,
  KothaFlowBridge,
  OverlayActionPayload,
  OverlayState,
  PasteResult,
  WindowState
} from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: KothaFlowBridge = {
  app: {
    getInfo: () => ipcRenderer.invoke('app:get-info') as Promise<AppInfo>
  },
  backend: {
    getInfo: () => ipcRenderer.invoke('backend:get-info') as Promise<BackendInfo>
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized') as Promise<boolean>,
    onWindowState: (callback) =>
      subscribe<WindowState>('window:state-changed', callback)
  },
  clipboard: {
    writeText: (text) => ipcRenderer.invoke('clipboard:write', text) as Promise<void>
  },
  prompt: {
    paste: (text) => ipcRenderer.invoke('prompt:paste', text) as Promise<PasteResult>
  },
  overlay: {
    show: (state) => ipcRenderer.send('overlay:show', state),
    update: (state) => ipcRenderer.send('overlay:update', state),
    hide: () => ipcRenderer.send('overlay:hide'),
    getState: () => ipcRenderer.invoke('overlay:get-state') as Promise<OverlayState | null>,
    onState: (callback) => subscribe<OverlayState>('overlay:state', callback),
    sendAction: (payload) => ipcRenderer.send('overlay:action', payload),
    onAction: (callback) =>
      subscribe<OverlayActionPayload>('overlay:action-forwarded', callback)
  },
  shortcuts: {
    onPressed: (callback) => subscribe<void>('shortcut:pressed', () => callback()),
    onReleased: (callback) => subscribe<void>('shortcut:released', () => callback()),
    onCancel: (callback) => subscribe<void>('shortcut:cancel', () => callback())
  },
  shell: {
    openDataFolder: () => ipcRenderer.invoke('shell:open-data-folder') as Promise<void>
  }
}

contextBridge.exposeInMainWorld('kothaflow', api)
