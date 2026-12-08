import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents
} from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BackendController } from './backend'
import { SHORTCUT_LABELS, WindowsIntegration } from './windows'
import type {
  AppInfo,
  BackendInfo,
  OverlayActionPayload,
  OverlayState,
  PasteResult
} from '../shared/types'

const isDev = !app.isPackaged
const localAppData =
  process.env.LOCALAPPDATA || join(process.env.USERPROFILE || app.getPath('home'), 'AppData', 'Local')
const dataRoot = process.env.KOTHAFLOW_APP_DATA_DIR
  ? resolve(process.env.KOTHAFLOW_APP_DATA_DIR)
  : join(localAppData, isDev ? 'KothaFlow Dev' : 'KothaFlow')
const backendDataDir = join(dataRoot, 'backend')
const logPath = join(dataRoot, 'logs', 'backend.log')
mkdirSync(backendDataDir, { recursive: true })
mkdirSync(join(dataRoot, 'logs'), { recursive: true })
app.setPath('userData', dataRoot)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let tray: Tray | null = null
let backend: BackendController | null = null
let windowsIntegration: WindowsIntegration | null = null
let isQuitting = false
let closeHintShown = false
let lastOverlayState: OverlayState | null = null
let overlayReady = false

function iconPath(): string {
  return isDev
    ? join(app.getAppPath(), 'resources', 'icon.png')
    : join(process.resourcesPath, 'icon.png')
}

function createMainWindow(): void {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const initialWidth = Math.min(1280, Math.max(940, workArea.width - 48))
  const initialHeight = Math.min(840, Math.max(680, workArea.height - 48))
  mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 940,
    minHeight: 680,
    center: true,
    show: false,
    frame: false,
    backgroundColor: '#f4f3f0',
    title: 'KothaFlow',
    icon: existsSync(iconPath()) ? iconPath() : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: isDev
    }
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (isDev && input.type === 'keyDown' && input.key === 'F12') {
      mainWindow?.webContents.openDevTools({ mode: 'detach' })
      event.preventDefault()
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      mainWindow?.hide()
      if (!closeHintShown && tray) {
        closeHintShown = true
        try {
          tray.displayBalloon({
            title: 'KothaFlow is still running',
            content: 'Press Ctrl+Shift+Space anywhere to dictate. Quit from the tray icon.'
          })
        } catch {
          // Balloon support varies by Windows configuration.
        }
      }
    }
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:state-changed', { maximized: true })
  })
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:state-changed', { maximized: false })
  })

  hardenWindow(mainWindow)
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (isDev && devUrl) {
    void mainWindow.loadURL(`${devUrl}?view=main`)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { view: 'main' }
    })
  }
}

function createOverlayWindow(): void {
  overlayWindow = new BrowserWindow({
    width: 470,
    height: 190,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    title: 'KothaFlow recording',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: false
    }
  })

  overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  overlayReady = false
  overlayWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    const active =
      lastOverlayState?.phase === 'recording' || lastOverlayState?.phase === 'processing'
    if (active) {
      mainWindow?.webContents.send('overlay:action-forwarded', {
        action: 'cancel',
        source: 'overlay'
      } satisfies OverlayActionPayload)
    } else {
      mainWindow?.webContents.send('overlay:action-forwarded', {
        action: 'dismiss',
        source: 'overlay'
      } satisfies OverlayActionPayload)
    }
    hideOverlay()
  })
  overlayWindow.on('closed', () => {
    overlayWindow = null
    overlayReady = false
  })
  overlayWindow.webContents.on('did-finish-load', () => {
    overlayReady = true
    if (lastOverlayState) overlayWindow?.webContents.send('overlay:state', lastOverlayState)
  })
  hardenWindow(overlayWindow)

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (isDev && devUrl) {
    void overlayWindow.loadURL(`${devUrl}?view=overlay`)
  } else {
    void overlayWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { view: 'overlay' }
    })
  }
}

function hardenWindow(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    const current = window.webContents.getURL()
    if (url !== current) event.preventDefault()
  })
}

function positionOverlay(): void {
  if (!overlayWindow) return
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  const size = overlayWindow.getSize()
  const width = size[0] ?? 470
  const height = size[1] ?? 190
  const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2)
  const y = Math.round(display.workArea.y + display.workArea.height - height - 22)
  overlayWindow.setPosition(x, y, false)
}

function showOverlay(state: OverlayState): void {
  if (!overlayWindow) return
  lastOverlayState = state
  positionOverlay()
  overlayWindow.showInactive()
  overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  if (overlayReady) overlayWindow.webContents.send('overlay:state', state)
}

function hideOverlay(): void {
  if (!overlayWindow) return
  overlayWindow.hide()
}

function showMainWindow(): void {
  if (!mainWindow) {
    createMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  if (!existsSync(iconPath())) {
    console.warn(`Tray icon missing at ${iconPath()}`)
    return
  }
  const image = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 })
  if (image.isEmpty()) return
  tray = new Tray(image)
  tray.setToolTip('KothaFlow')
  const menu = Menu.buildFromTemplate([
    { label: 'Open KothaFlow', click: () => showMainWindow() },
    { type: 'separator' },
    { label: `Dictate  ${SHORTCUT_LABELS.record}`, click: () => mainWindow?.webContents.send('shortcut:pressed') },
    {
      label: 'Quit KothaFlow',
      click: () => {
        isQuitting = true
        app.quit()
      }
    }
  ])
  tray.setContextMenu(menu)
  tray.on('click', () => showMainWindow())
}

function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const sender = event.sender as WebContents
  return sender === mainWindow?.webContents || sender === overlayWindow?.webContents
}

function isFromOverlay(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return event.sender === overlayWindow?.webContents
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function pastePrompt(text: string): Promise<PasteResult> {
  const content = String(text ?? '')
  if (!content.trim()) {
    return { ok: false, mode: 'copied', message: 'There is no prompt to paste yet.' }
  }
  if (content.length > 200_000) {
    return { ok: false, mode: 'copied', message: 'The prompt is too large to paste.' }
  }
  clipboard.writeText(content)
  await delay(40)

  const target = windowsIntegration?.getLastTarget() ?? null
  if (!target) {
    return {
      ok: true,
      mode: 'copied',
      message: 'Copied. Focus the app where you want it, then press Ctrl+V.'
    }
  }
  const pasted = windowsIntegration ? await windowsIntegration.pasteToTarget(target) : false
  if (pasted) {
    return { ok: true, mode: 'pasted', message: 'Pasted into the app you were using.' }
  }
  return {
    ok: true,
    mode: 'copied',
    message: 'Copied to the clipboard. Use Ctrl+V in your target app.'
  }
}

function registerIpc(): void {
  ipcMain.handle('backend:get-info', async (event): Promise<BackendInfo> => {
    if (!isTrustedSender(event) || !backend) throw new Error('Untrusted IPC sender.')
    return await backend.getInfo()
  })

  ipcMain.handle('app:get-info', (event): AppInfo => {
    if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.')
    return {
      version: app.getVersion(),
      platform: process.platform,
      isPackaged: app.isPackaged,
      dataDir: backendDataDir,
      logPath,
      hotkeysRegistered: windowsIntegration?.shortcutsRegistered ?? false,
      shortcuts: SHORTCUT_LABELS
    }
  })

  ipcMain.on('window:minimize', (event) => {
    if (!isTrustedSender(event)) return
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.on('window:toggle-maximize', (event) => {
    if (!isTrustedSender(event)) return
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || window === overlayWindow) return
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
  })
  ipcMain.on('window:close', (event) => {
    if (!isTrustedSender(event)) return
    if (isFromOverlay(event)) hideOverlay()
    else BrowserWindow.fromWebContents(event.sender)?.hide()
  })
  ipcMain.handle('window:is-maximized', (event): boolean => {
    if (!isTrustedSender(event)) return false
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false
  })

  ipcMain.handle('clipboard:write', async (event, text: unknown): Promise<void> => {
    if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.')
    clipboard.writeText(String(text ?? ''))
  })

  ipcMain.handle('prompt:paste', async (event, text: unknown): Promise<PasteResult> => {
    if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.')
    return pastePrompt(String(text ?? ''))
  })

  ipcMain.on('overlay:show', (event, state: OverlayState) => {
    if (event.sender !== mainWindow?.webContents) return
    if (!state || typeof state !== 'object') return
    showOverlay(state)
  })
  ipcMain.on('overlay:update', (event, state: OverlayState) => {
    if (event.sender !== mainWindow?.webContents) return
    if (!state || typeof state !== 'object') return
    lastOverlayState = state
    if (overlayReady && overlayWindow?.isVisible()) {
      overlayWindow.webContents.send('overlay:state', state)
    }
  })
  ipcMain.on('overlay:hide', (event) => {
    if (event.sender !== mainWindow?.webContents) return
    hideOverlay()
  })
  ipcMain.handle('overlay:get-state', (event): OverlayState | null => {
    if (!isTrustedSender(event)) return null
    return lastOverlayState
  })
  ipcMain.on('overlay:action', (event, payload: OverlayActionPayload) => {
    if (!isFromOverlay(event)) return
    if (!payload || typeof payload.action !== 'string') return
    const allowed = new Set([
      'cancel',
      'stop',
      'copy',
      'insert',
      'dismiss',
      'retry',
      'open-app'
    ])
    if (!allowed.has(payload.action)) return
    if (payload.action === 'open-app') {
      hideOverlay()
      showMainWindow()
      mainWindow?.webContents.send('overlay:action-forwarded', payload)
      return
    }
    if (!['copy', 'insert'].includes(payload.action)) hideOverlay()
    mainWindow?.webContents.send('overlay:action-forwarded', payload)
  })

  ipcMain.handle('shell:open-data-folder', async (event): Promise<void> => {
    if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.')
    const error = await shell.openPath(backendDataDir)
    if (error) throw new Error(error)
  })
}

function installSecurityPolicy(): void {
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const trusted =
      contents === mainWindow?.webContents || contents === overlayWindow?.webContents
    if (!trusted) {
      callback(false)
      return
    }
    if (permission === 'media') {
      const types = 'mediaTypes' in details ? details.mediaTypes ?? [] : []
      callback(types.length === 0 || types.includes('audio'))
      return
    }
    callback(false)
  })

  session.defaultSession.on('will-download', (event) => event.preventDefault())

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const isRenderer =
      details.url.startsWith('file://') ||
      details.url.startsWith('http://localhost:') ||
      details.url.startsWith('http://127.0.0.1:5173')
    if (!isRenderer) {
      callback({ responseHeaders: details.responseHeaders })
      return
    }
    const csp = isDev
      ? [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: http://localhost:* http://127.0.0.1:*",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          "media-src 'self' blob: http://127.0.0.1:*",
          "worker-src 'self' blob:",
          "connect-src 'self' http://127.0.0.1:* http://localhost:* ws://localhost:* ws://127.0.0.1:*",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'"
        ].join('; ')
      : [
          "default-src 'self'",
          "script-src 'self' blob:",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          "media-src 'self' blob: http://127.0.0.1:*",
          "worker-src 'self' blob:",
          "connect-src 'self' http://127.0.0.1:*",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'"
        ].join('; ')

    const headers = { ...(details.responseHeaders ?? {}) }
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'content-security-policy') delete headers[key]
    }
    headers['Content-Security-Policy'] = [csp]
    callback({ responseHeaders: headers })
  })
}

app.on('second-instance', () => {
  showMainWindow()
})

app.whenReady().then(async () => {
  app.setAppUserModelId('com.kothaflow.desktop')
  Menu.setApplicationMenu(null)
  installSecurityPolicy()
  registerIpc()

  backend = new BackendController(dataRoot, logPath)
  try {
    await backend.start()
  } catch (error) {
    console.error('Backend failed to start:', error)
  }

  createOverlayWindow()
  createMainWindow()
  createTray()

  windowsIntegration = new WindowsIntegration({
    onPressed: () => mainWindow?.webContents.send('shortcut:pressed'),
    onReleased: () => mainWindow?.webContents.send('shortcut:released'),
    onCancel: () => mainWindow?.webContents.send('shortcut:cancel')
  })
  windowsIntegration.init()
})

app.on('activate', () => {
  showMainWindow()
})

app.on('window-all-closed', () => {
  // The dictation hotkey requires a live renderer, so the app stays in the tray.
})

app.on('before-quit', () => {
  isQuitting = true
  windowsIntegration?.stop()
  void backend?.stop()
})

app.on('will-quit', () => {
  try {
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.destroy()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy()
  } catch {
    // ignore teardown races
  }
})
