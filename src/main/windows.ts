import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut } from 'electron'

export const RECORD_SHORTCUT = 'CommandOrControl+Shift+Space'
export const CANCEL_SHORTCUT = 'CommandOrControl+Shift+X'
export const SHORTCUT_LABELS = {
  record: 'Ctrl+Shift+Space',
  cancel: 'Ctrl+Shift+X'
}

interface FocusTarget {
  hwnd: string
  pid: string
}

interface ShortcutHandlers {
  onPressed: () => void
  onReleased: () => void
  onCancel: () => void
}

function windowsPowerShellPath(): string {
  const candidate = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  return existsSync(candidate) ? candidate : 'powershell.exe'
}

function helperPath(name: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, name)
    : join(app.getAppPath(), 'resources', name)
}

function nativeHandleString(window: BrowserWindow): string {
  try {
    const buffer = window.getNativeWindowHandle()
    if (process.arch === 'x64' || process.arch === 'arm64') {
      return buffer.readBigUInt64LE(0).toString()
    }
    return buffer.readUInt32LE(0).toString()
  } catch {
    return ''
  }
}

export class WindowsIntegration {
  private monitor: ChildProcess | null = null
  private monitorBuffer = ''
  private monitorAttempts = 0
  private stopping = false
  private lastTarget: FocusTarget | null = null
  private handlers: ShortcutHandlers
  private readonly monitorScript = helperPath('hotkey-monitor.ps1')
  private readonly pasteScript = helperPath('send-paste.ps1')
  public shortcutsRegistered = false
  public monitorReady = false

  constructor(handlers: ShortcutHandlers) {
    this.handlers = handlers
  }

  init(): void {
    if (process.platform !== 'win32') {
      console.warn('Global Windows integration is only available on Windows.')
      return
    }
    this.registerShortcuts()
    this.startMonitor()
  }

  private registerShortcuts(): void {
    try {
      const recordRegistered = globalShortcut.register(RECORD_SHORTCUT, () => {
        // The key monitor owns press/release semantics. Registering here prevents
        // other applications from acting on the chord while it is used for dictation.
      })
      const cancelRegistered = globalShortcut.register(CANCEL_SHORTCUT, () => {
        // Handled by the low-level monitor so held keys and releases stay coherent.
      })
      this.shortcutsRegistered = recordRegistered && cancelRegistered
      if (!this.shortcutsRegistered) {
        console.warn(
          `Could not reserve global shortcuts (record=${recordRegistered}, cancel=${cancelRegistered}). ` +
            'The key monitor remains active, but another app may also receive the shortcut.'
        )
      }
    } catch (error) {
      this.shortcutsRegistered = false
      console.warn('Global shortcut registration failed:', error)
    }
  }

  private startMonitor(): void {
    if (!existsSync(this.monitorScript)) {
      console.error(`Hotkey helper is missing: ${this.monitorScript}`)
      return
    }
    if (this.monitor) return
    this.monitorAttempts += 1
    try {
      const child = spawn(
        windowsPowerShellPath(),
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          this.monitorScript,
          '-ParentPid',
          String(process.pid)
        ],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        }
      )
      this.monitor = child
      this.monitorBuffer = ''
      child.stdout.on('data', (chunk: Buffer) => this.handleMonitorData(chunk))
      child.stderr.on('data', (chunk: Buffer) => {
        console.warn('[hotkey helper]', chunk.toString('utf8').trim())
      })
      child.on('error', (error) => {
        console.error('Hotkey helper failed:', error)
        this.monitor = null
      })
      child.on('exit', () => {
        this.monitor = null
        this.monitorReady = false
        if (!this.stopping && this.monitorAttempts < 3) {
          setTimeout(() => this.startMonitor(), 900)
        }
      })
    } catch (error) {
      console.error('Could not start the hotkey helper:', error)
    }
  }

  private handleMonitorData(chunk: Buffer): void {
    this.monitorBuffer += chunk.toString('utf8')
    const lines = this.monitorBuffer.split(/\r?\n/)
    this.monitorBuffer = lines.pop() ?? ''
    for (const line of lines) this.handleMonitorLine(line.trim())
  }

  private handleMonitorLine(line: string): void {
    if (!line) return
    if (line === 'READY') {
      this.monitorReady = true
      this.monitorAttempts = 0
      return
    }
    if (line === 'HOTKEY_DOWN') {
      this.handlers.onPressed()
      return
    }
    if (line === 'HOTKEY_UP') {
      this.handlers.onReleased()
      return
    }
    if (line === 'CANCEL') {
      this.handlers.onCancel()
      return
    }
    if (line.startsWith('FG ')) {
      const [, hwnd, pid] = line.split(' ')
      if (!hwnd) return
      const ownHandles = new Set(
        BrowserWindow.getAllWindows().map((window) => nativeHandleString(window)).filter(Boolean)
      )
      if (!ownHandles.has(hwnd)) {
        this.lastTarget = { hwnd, pid: pid ?? '' }
      }
    }
  }

  getLastTarget(): FocusTarget | null {
    return this.lastTarget
  }

  async pasteToTarget(target: FocusTarget): Promise<boolean> {
    if (!target.hwnd || !existsSync(this.pasteScript)) return false
    return await new Promise<boolean>((resolve) => {
      let finished = false
      let output = ''
      const timer = setTimeout(() => {
        if (!finished) {
          finished = true
          try {
            child.kill()
          } catch {
            // ignore
          }
          resolve(false)
        }
      }, 6000)
      const child = spawn(
        windowsPowerShellPath(),
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          this.pasteScript,
          '-TargetHwnd',
          target.hwnd
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      )
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8')
      })
      child.stderr.on('data', (chunk: Buffer) => {
        console.warn('[paste helper]', chunk.toString('utf8').trim())
      })
      child.on('error', () => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        resolve(false)
      })
      child.on('exit', (code) => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        resolve(code === 0 && output.includes('PASTED'))
      })
    })
  }

  stop(): void {
    this.stopping = true
    globalShortcut.unregister(RECORD_SHORTCUT)
    globalShortcut.unregister(CANCEL_SHORTCUT)
    if (this.monitor) {
      try {
        this.monitor.kill()
      } catch {
        // ignore
      }
      this.monitor = null
    }
  }
}
