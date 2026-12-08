import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, statSync, truncateSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { app } from 'electron'
import type { BackendInfo } from '../shared/types'

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('Could not allocate a local backend port.'))
        return
      }
      const port = address.port
      server.close((error) => {
        if (error) reject(error)
        else resolve(port)
      })
    })
  })
}

function rotateLogIfLarge(path: string): void {
  try {
    if (existsSync(path) && statSync(path).size > 8 * 1024 * 1024) {
      truncateSync(path, 0)
    }
  } catch {
    // Logging must never prevent startup.
  }
}

export class BackendController {
  private process: ChildProcess | null = null
  private info: BackendInfo | null = null
  private startPromise: Promise<BackendInfo> | null = null
  private stopping = false
  private readonly dataDir: string
  private readonly logPath: string

  constructor(dataDir: string, logPath: string) {
    this.dataDir = dataDir
    this.logPath = logPath
  }

  start(): Promise<BackendInfo> {
    if (this.startPromise) return this.startPromise
    this.startPromise = this.startInternal()
    return this.startPromise
  }

  private async startInternal(): Promise<BackendInfo> {
    const port = await findFreePort()
    const token = randomBytes(48).toString('base64url')
    const backendDataDir = join(this.dataDir, 'backend')
    mkdirSync(backendDataDir, { recursive: true })
    mkdirSync(join(this.dataDir, 'logs'), { recursive: true })
    rotateLogIfLarge(this.logPath)

    const devRoot = app.getAppPath()
    const isPackaged = app.isPackaged
    const executable = isPackaged
      ? join(process.resourcesPath, 'backend', 'kothaflow-backend.exe')
      : process.platform === 'win32'
        ? join(devRoot, 'backend', '.venv', 'Scripts', 'python.exe')
        : join(devRoot, 'backend', '.venv', 'bin', 'python')
    const args = isPackaged ? [] : [join(devRoot, 'backend', 'run.py')]
    const cwd = isPackaged ? join(process.resourcesPath, 'backend') : join(devRoot, 'backend')

    if (!existsSync(executable)) {
      throw new Error(
        isPackaged
          ? `The local speech service is missing from the installer: ${executable}`
          : 'Python backend is not installed. Run `npm run backend:install` first.'
      )
    }

    this.info = {
      baseUrl: `http://127.0.0.1:${port}`,
      token,
      logPath: this.logPath,
      isDev: !isPackaged
    }

    const logStream = createWriteStream(this.logPath, { flags: 'a' })
    const writeLog = (prefix: string, chunk: Buffer): void => {
      const text = chunk.toString('utf8')
      logStream.write(text)
      if (!isPackaged) {
        const stream = prefix === 'ERR' ? process.stderr : process.stdout
        stream.write(text)
      }
    }
    logStream.write(
      `\n\n=== KothaFlow backend ${new Date().toISOString()} ===\n` +
        `executable=${executable}\ncwd=${cwd}\nport=${port}\n`
    )

    try {
      const child = spawn(executable, args, {
        cwd,
        windowsHide: true,
        env: {
          ...process.env,
          KOTHAFLOW_HOST: '127.0.0.1',
          KOTHAFLOW_PORT: String(port),
          KOTHAFLOW_TOKEN: token,
          KOTHAFLOW_DATA_DIR: backendDataDir,
          KOTHAFLOW_LOG_LEVEL: isPackaged ? 'warning' : 'info',
          PYTHONUTF8: '1',
          PYTHONUNBUFFERED: '1',
          PYTHONIOENCODING: 'utf-8',
          HF_HUB_DISABLE_TELEMETRY: '1',
          HF_HUB_DISABLE_SYMLINKS_WARNING: '1'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      this.process = child
      child.stdout.on('data', (chunk: Buffer) => writeLog('OUT', chunk))
      child.stderr.on('data', (chunk: Buffer) => writeLog('ERR', chunk))
      child.on('error', (error) => {
        logStream.write(`\nBackend process error: ${error.stack || error.message}\n`)
      })
      child.on('exit', (code, signal) => {
        this.process = null
        logStream.write(
          `\nBackend exited code=${String(code)} signal=${String(signal)} stopping=${this.stopping}\n`
        )
        logStream.end()
      })
    } catch (error) {
      logStream.write(`\nBackend failed to start: ${String(error)}\n`)
      logStream.end()
      throw error
    }

    return this.info
  }

  async getInfo(): Promise<BackendInfo> {
    if (!this.startPromise) throw new Error('The local backend has not started.')
    return this.startPromise
  }

  async stop(): Promise<void> {
    this.stopping = true
    const child = this.process
    if (!child || child.killed) return
    this.process = null
    try {
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore'
        })
      } else {
        child.kill('SIGTERM')
      }
    } catch {
      try {
        child.kill('SIGKILL')
      } catch {
        // The process may already be gone.
      }
    }
  }
}
