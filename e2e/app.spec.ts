import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page
} from '@playwright/test'

const execFileAsync = promisify(execFile)

const ROOT = resolve(__dirname, '..')
const FIXTURE = resolve(__dirname, 'fixtures', 'bangla-sample.wav')
const MODEL_CACHE =
  process.env.KOTHAFLOW_E2E_MODEL_CACHE ??
  join(process.env.LOCALAPPDATA ?? '', 'KothaFlow Dev', 'backend', 'models')
const BN_MODEL_PATH = process.env.KOTHAFLOW_E2E_BN_MODEL ?? ''
const LIVE_NVIDIA = process.env.KOTHAFLOW_E2E_LIVE_NVIDIA === '1'

const MOCK_PROMPT =
  'Mock KothaFlow prompt\n\nObjective: Build a Next.js and TypeScript dashboard using a REST API.'

let server: http.Server | null = null
let llmBaseUrl = ''

test.beforeAll(async () => {
  server = http.createServer((_request, response) => {
    const body = JSON.stringify({
      choices: [{ message: { role: 'assistant', content: MOCK_PROMPT } }]
    })
    response.writeHead(200, {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body)
    })
    response.end(body)
  })
  await new Promise<void>((resolvePromise) => {
    server?.listen(0, '127.0.0.1', () => resolvePromise())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Mock server failed.')
  llmBaseUrl = `http://127.0.0.1:${address.port}/v1`
})

test.afterAll(async () => {
  await new Promise<void>((resolvePromise) => server?.close(() => resolvePromise()))
})

async function waitForView(
  app: ElectronApplication,
  view: 'main' | 'overlay',
  timeout = 45_000
): Promise<Page> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const page = app.windows().find((window) => {
      try {
        return new URL(window.url()).searchParams.get('view') === view
      } catch {
        return false
      }
    })
    if (page) return page
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150))
  }
  throw new Error(`Could not find the ${view} window. Open pages: ${app.windows().map((w) => w.url())}`)
}

async function launchKothaFlow(
  dataDir: string,
  options: { fakeAudio?: boolean; modelCache?: string } = {}
): Promise<{ app: ElectronApplication; page: Page }> {
  mkdirSync(dataDir, { recursive: true })
  const args = [
    '.',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required'
  ]
  if (options.fakeAudio) args.push(`--use-file-for-fake-audio-capture=${FIXTURE}`)
  const app = await electron.launch({
    args,
    cwd: ROOT,
    env: {
      ...process.env,
      KOTHAFLOW_APP_DATA_DIR: dataDir,
      ...(options.modelCache ? { KOTHAFLOW_MODEL_CACHE_DIR: options.modelCache } : {}),
      HF_HUB_DISABLE_SYMLINKS_WARNING: '1'
    }
  })
  const page = await waitForView(app, 'main')
  await page.waitForSelector('.app-frame', { timeout: 70_000 })
  await expect(page.getByRole('heading', { name: 'Studio', level: 1 })).toBeVisible({
    timeout: 30_000
  })
  return { app, page }
}

async function shutdown(app: ElectronApplication, dataDir: string): Promise<void> {
  await app.close().catch(() => undefined)
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 700))
  if (!process.env.KOTHAFLOW_E2E_KEEP_DATA) {
    rmSync(dataDir, { recursive: true, force: true })
  }
}

async function isOverlayVisible(app: ElectronApplication): Promise<boolean> {
  return await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((candidate) =>
      candidate.webContents.getURL().includes('view=overlay')
    )
    return window?.isVisible() ?? false
  })
}

async function isMainFocused(app: ElectronApplication): Promise<boolean> {
  return await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((candidate) =>
      candidate.webContents.getURL().includes('view=main')
    )
    return window?.isFocused() ?? false
  })
}

async function sendPhysicalChord(chord: 'record' | 'cancel'): Promise<void> {
  await execFileAsync('powershell.exe', [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    resolve(__dirname, 'send-chord.ps1'),
    '-Chord',
    chord
  ])
}

async function expectNoSeriousA11yViolations(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  const serious = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  if (serious.length) {
    console.log(`A11y ${label}`, JSON.stringify(serious, null, 2))
  }
  expect(serious, `${label} should have no serious accessibility violations`).toEqual([])
}

async function configureForSpeech(page: Page): Promise<void> {
  const result = await page.evaluate(
    async ({ baseUrl, bnModel, liveNvidia }) => {
      const info = await window.kothaflow.backend.getInfo()
      const response = await fetch(`${info.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${info.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          prompt_mode: 'professional',
          output_language: liveNvidia ? 'bn' : 'auto',
          language_mode: 'bn',
          silence_auto_stop: false,
          max_recording_seconds: 300,
          ...(liveNvidia
            ? {}
            : {
                llm_base_url: baseUrl,
                llm_model: 'mock-model'
              }),
          dictionary_enabled: true,
          save_audio: true,
          ...(bnModel ? { bn_model: bnModel } : {})
        })
      })
      if (!response.ok) throw new Error(await response.text())
      return await response.json()
    },
    { baseUrl: llmBaseUrl, bnModel: BN_MODEL_PATH, liveNvidia: LIVE_NVIDIA }
  )
  if (LIVE_NVIDIA) {
    expect(result.has_api_key).toBe(true)
    expect(result.api_key_source).toBe('builtin')
    expect(result.llm_provider).toBe('NVIDIA')
  } else {
    expect(result.llm_provider).toBe('local model')
  }
  await page.reload()
  await page.waitForSelector('.app-frame', { timeout: 30_000 })
  await expect(
    page.getByText(LIVE_NVIDIA ? 'Transcripts → NVIDIA' : 'Local transcription', {
      exact: true
    })
  ).toBeVisible()
}

test('shell, navigation, accessibility and visual states', async ({}, testInfo) => {
  const dataDir = join(testInfo.outputDir, 'e2e-ui-data')
  rmSync(dataDir, { recursive: true, force: true })
  const { app, page } = await launchKothaFlow(dataDir)

  try {
    await expect(page.locator('.privacy-badge')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible()
    const overlay = await waitForView(app, 'overlay')
    await expect(overlay.getByText('KothaFlow', { exact: true })).toBeVisible()
    const overlayVisible = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) =>
        candidate.webContents.getURL().includes('view=overlay')
      )
      return window?.isVisible() ?? null
    })
    expect(overlayVisible).toBe(false)
    await expectNoSeriousA11yViolations(page, 'studio')
    await page.screenshot({ path: testInfo.outputPath('studio-empty.png'), fullPage: false })

    await page.getByRole('button', { name: 'History' }).click()
    await expect(page.getByRole('heading', { name: 'History', level: 1 })).toBeVisible()
    await expectNoSeriousA11yViolations(page, 'history')
    await page.screenshot({ path: testInfo.outputPath('history-empty.png') })

    await page.getByRole('button', { name: 'Dictionary' }).click()
    await expect(page.getByRole('heading', { name: 'Dictionary', level: 1 })).toBeVisible()
    await page.getByRole('button', { name: 'Add term' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectNoSeriousA11yViolations(page, 'dictionary modal')
    await page.getByRole('button', { name: 'Close dialog' }).click()
    await page.screenshot({ path: testInfo.outputPath('dictionary-empty.png') })

    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Speech recognition' })).toBeVisible()
    await expectNoSeriousA11yViolations(page, 'settings')
    await page.screenshot({ path: testInfo.outputPath('settings.png'), fullPage: true })

    await page.getByRole('button', { name: 'Studio' }).click()
    await expect(page.getByRole('heading', { name: 'Studio', level: 1 })).toBeVisible()

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((candidate) => candidate.webContents.getURL().includes('view=main'))
        ?.setSize(960, 700)
    })
    await page.waitForTimeout(350)
    const horizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
    expect(horizontalOverflow).toBeLessThanOrEqual(1)
    await page.screenshot({ path: testInfo.outputPath('studio-compact.png') })

    const a11y = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button'))
      return {
        nameless: buttons.filter(
          (button) =>
            !button.getAttribute('aria-label') &&
            !button.textContent?.trim() &&
            !button.querySelector('[aria-label]')
        ).length,
        focusable: document.querySelectorAll('.record-button').length,
        lang: document.documentElement.lang
      }
    })
    expect(a11y.nameless).toBe(0)
    expect(a11y.focusable).toBe(1)
    expect(a11y.lang).toBe('en')
  } finally {
    await shutdown(app, dataDir)
  }
})

test('global shortcut works while KothaFlow is in the background and cancellation is immediate', async ({}, testInfo) => {
  const dataDir = join(testInfo.outputDir, 'e2e-hotkey-data')
  rmSync(dataDir, { recursive: true, force: true })
  const { app, page } = await launchKothaFlow(dataDir)
  const overlay = await waitForView(app, 'overlay')

  try {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((candidate) => candidate.webContents.getURL().includes('view=main'))
        ?.hide()
    })
    await expect.poll(() => isMainFocused(app), { timeout: 5_000 }).toBe(false)
    await page.waitForTimeout(300)

    await sendPhysicalChord('record')
    await expect.poll(() => isOverlayVisible(app), { timeout: 15_000 }).toBe(true)
    await expect(overlay.getByText('Listening', { exact: true })).toBeVisible({
      timeout: 15_000
    })
    await overlay.screenshot({ path: testInfo.outputPath('overlay-recording.png') })

    await sendPhysicalChord('cancel')
    await expect.poll(() => isOverlayVisible(app), { timeout: 10_000 }).toBe(false)
    await expect(page.locator('.record-stage')).not.toHaveClass(/is-live/, { timeout: 10_000 })
    await expect(page.locator('.stage-status')).toContainText('Ready', { timeout: 10_000 })
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) =>
        candidate.webContents.getURL().includes('view=main')
      )
      window?.show()
    })
    await shutdown(app, dataDir)
  }
})

test('loads available NVIDIA models with the built-in provider key', async ({}, testInfo) => {
  test.skip(!LIVE_NVIDIA, 'Set KOTHAFLOW_E2E_LIVE_NVIDIA=1 and provide the built-in test key.')
  const dataDir = join(testInfo.outputDir, 'e2e-model-catalog-data')
  rmSync(dataDir, { recursive: true, force: true })
  const { app, page } = await launchKothaFlow(dataDir)

  try {
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
    await expect(
      page.getByText('Built-in NVIDIA developer key is active.', { exact: false })
    ).toBeVisible()
    await page.locator('#enhancement').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await page
      .locator('.builtin-provider-card')
      .screenshot({ path: testInfo.outputPath('default-provider-card.png') })

    await page
      .getByRole('button', { name: 'Save & load available models' })
      .click({ timeout: 15_000 })
    await expect(page.getByText(/\d+ models loaded/)).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('Choose a provider model')).toBeVisible()
    await page.waitForTimeout(300)
    await page.screenshot({ path: testInfo.outputPath('provider-models-section.png') })
    await page.getByRole('button', { name: /Choose a provider model/ }).click()
    await expect(page.getByRole('option', { name: /Nemotron 3.5 Bolt/ })).toBeVisible({
      timeout: 10_000
    })
    await page.waitForTimeout(300)
    await page.screenshot({ path: testInfo.outputPath('provider-models.png') })
  } finally {
    await shutdown(app, dataDir)
  }
})

test('records Bangla audio, transcribes locally, and enhances with the configured LLM', async ({}, testInfo) => {
  test.setTimeout(600_000)
  test.skip(process.env.KOTHAFLOW_E2E_SPEECH !== '1', 'Set KOTHAFLOW_E2E_SPEECH=1 to run model-backed speech test.')
  const modelBin = join(MODEL_CACHE, 'models--SayedShaun--bengali-whisper-medium-ct2')
  test.skip(
    !BN_MODEL_PATH && !existsSync(modelBin),
    `Bengali model not found at ${BN_MODEL_PATH || MODEL_CACHE}`
  )

  const dataDir = join(testInfo.outputDir, 'e2e-speech-data')
  rmSync(dataDir, { recursive: true, force: true })
  const { app, page } = await launchKothaFlow(dataDir, {
    fakeAudio: true,
    modelCache: MODEL_CACHE
  })

  try {
    await configureForSpeech(page)

    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.locator('.record-stage')).toHaveClass(/is-live/, { timeout: 20_000 })
    await page.waitForTimeout(9_500)
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.locator('.record-stage')).toHaveClass(/is-processing/, {
      timeout: 20_000
    })

    const promptEditor = page.getByLabel('Enhanced prompt')
    await expect(promptEditor).toBeVisible({ timeout: 300_000 })
    if (LIVE_NVIDIA) {
      await expect
        .poll(async () => (await promptEditor.inputValue()).trim().length, { timeout: 90_000 })
        .toBeGreaterThan(40)
      const livePrompt = await promptEditor.inputValue()
      expect(livePrompt).toMatch(/Next\.js|REST|TypeScript/i)
      console.log('LIVE_NVIDIA_PROMPT\n' + livePrompt)
    } else {
      await expect(promptEditor).toHaveValue(MOCK_PROMPT, { timeout: 20_000 })
    }
    const expectedPrompt = await promptEditor.inputValue()

    const transcript = await page.getByLabel('Original transcription').inputValue()
    expect(transcript.trim().length).toBeGreaterThan(5)
    expect(transcript).toMatch(/ড্যাশবোর্ড|ডেটা|বানাতে/u)
    await expect(page.getByText('Prompt ready', { exact: true })).toBeVisible({
      timeout: 30_000
    })
    await page.getByRole('button', { name: 'Copy prompt' }).click()
    const clipboardText = await app.evaluate(({ clipboard }) => clipboard.readText())
    expect(clipboardText).toBe(expectedPrompt)
    await page.getByRole('button', { name: 'Dismiss message' }).click()
    await page.screenshot({ path: testInfo.outputPath('studio-complete.png') })

    const overlay = await waitForView(app, 'overlay')
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) =>
        candidate.webContents.getURL().includes('view=overlay')
      )
      window?.showInactive()
    })
    await expect(overlay.getByText('Prompt ready')).toBeVisible({ timeout: 10_000 })
    await expect(overlay.getByRole('button', { name: 'Insert' })).toBeVisible()
    await overlay.screenshot({ path: testInfo.outputPath('overlay-ready.png') })

    await page.getByRole('button', { name: 'History' }).click()
    await expect(page.locator('.history-item')).toHaveCount(1)
    await page.locator('.history-item').first().click()
    await expect(page.getByLabel('Enhanced prompt', { exact: true })).toHaveValue(expectedPrompt)
    await expect(page.locator('.saved-audio audio')).toBeVisible({ timeout: 15_000 })
    const detailOverflow = await page.evaluate(() => {
      const pane = document.querySelector('.history-detail-pane')
      return pane ? pane.scrollWidth - pane.clientWidth : 0
    })
    expect(detailOverflow).toBeLessThanOrEqual(1)
    await page.screenshot({ path: testInfo.outputPath('history-filled.png') })
  } finally {
    await shutdown(app, dataDir)
  }
})
