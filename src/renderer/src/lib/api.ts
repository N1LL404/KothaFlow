import type {
  AppInfo,
  BootstrapResponse,
  DataSummary,
  DictionaryEntry,
  HistoryEntry,
  JobRecord,
  OutputLanguage,
  PromptMode,
  PublicAppSettings,
  LanguageMode,
  ProviderModelsResponse
} from '@shared/types'

interface ApiErrorPayload {
  detail?: string | { code?: string; message?: string }
  message?: string
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(message: string, status = 0, code = 'request_failed') {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

function parseError(status: number, payload: unknown): ApiError {
  let message = `Request failed (${status}).`
  let code = 'request_failed'
  if (payload && typeof payload === 'object') {
    const body = payload as ApiErrorPayload
    if (typeof body.detail === 'string') message = body.detail
    else if (body.detail && typeof body.detail === 'object') {
      if (body.detail.message) message = body.detail.message
      if (body.detail.code) code = body.detail.code
    } else if (body.message) {
      message = body.message
    }
  }
  return new ApiError(message, status, code)
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface TranscriptionJobInput {
  blob: Blob
  mode: PromptMode
  outputLanguage: OutputLanguage
  languageMode: LanguageMode
  customInstruction: string
}

export interface EnhancementJobInput {
  transcript: string
  mode: PromptMode
  outputLanguage: OutputLanguage
  customInstruction: string
  historyId?: string | null
}

export class ApiClient {
  private baseUrl: string | null = null
  private token: string | null = null
  private appInfo: AppInfo | null = null
  private backendLogPath: string | null = null

  async connect(): Promise<{ bootstrap: BootstrapResponse; appInfo: AppInfo }> {
    if (!window.kothaflow) {
      throw new ApiError(
        'The KothaFlow desktop bridge is unavailable. Open this app through the desktop launcher.',
        0,
        'desktop_bridge_missing'
      )
    }
    this.appInfo = await window.kothaflow.app.getInfo()
    const info = await window.kothaflow.backend.getInfo()
    this.baseUrl = info.baseUrl
    this.token = info.token
    this.backendLogPath = info.logPath

    let healthy = false
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      if (await this.checkHealth()) {
        healthy = true
        break
      }
      await sleep(350)
    }
    if (!healthy) {
      throw new ApiError(
        `The local speech engine did not start. Check the backend log at ${this.appInfo.logPath}.`,
        0,
        'backend_unavailable'
      )
    }
    const bootstrap = await this.getBootstrap()
    return { bootstrap, appInfo: this.appInfo }
  }

  getAppInfo(): AppInfo | null {
    return this.appInfo
  }

  getBackendLogPath(): string | null {
    return this.backendLogPath
  }

  private async checkHealth(): Promise<boolean> {
    if (!this.baseUrl) return false
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 1800)
      const response = await fetch(`${this.baseUrl}/api/health`, {
        signal: controller.signal,
        cache: 'no-store'
      })
      clearTimeout(timer)
      if (!response.ok) return false
      const body = (await response.json()) as { status?: string }
      return body.status === 'ok'
    } catch {
      return false
    }
  }

  private async request<T>(path: string, init: RequestInit = {}, timeoutMs = 120_000): Promise<T> {
    if (!this.baseUrl || !this.token) {
      throw new ApiError('The local service is not connected.', 0, 'not_connected')
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${this.token}`)
    if (init.body && typeof init.body === 'string') {
      headers.set('Content-Type', 'application/json')
    }
    headers.set('Accept', 'application/json')
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: init.signal ?? controller.signal,
        cache: 'no-store'
      })
      if (!response.ok) {
        let payload: unknown = null
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
        throw parseError(response.status, payload)
      }
      if (response.status === 204) return undefined as T
      return (await response.json()) as T
    } catch (error) {
      if (error instanceof ApiError) throw error
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new ApiError('The request was cancelled.', 0, 'cancelled')
      }
      throw new ApiError(
        'The local engine is not responding. It may still be starting.',
        0,
        'network_error'
      )
    } finally {
      clearTimeout(timeout)
    }
  }

  async getBootstrap(): Promise<BootstrapResponse> {
    return this.request<BootstrapResponse>('/api/bootstrap')
  }

  async updateSettings(patch: Record<string, unknown>): Promise<PublicAppSettings> {
    return this.request<PublicAppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch)
    })
  }

  async testLLM(apiKey?: string): Promise<{
    ok: boolean
    provider: string
    model: string
    latency_ms: number
    external: boolean
  }> {
    return this.request('/api/settings/llm/test', {
      method: 'POST',
      body: JSON.stringify({ api_key: apiKey ?? null })
    })
  }

  async listLLMModels(): Promise<ProviderModelsResponse> {
    return this.request<ProviderModelsResponse>('/api/settings/llm/models')
  }

  async getModelStatus(): Promise<Record<string, unknown>> {
    return this.request('/api/models/status')
  }

  async listHistory(query = ''): Promise<{ history: HistoryEntry[]; count: number }> {
    const search = query ? `?q=${encodeURIComponent(query)}` : ''
    return this.request(`/api/history${search}`)
  }

  async getHistory(id: string): Promise<HistoryEntry> {
    return this.request(`/api/history/${encodeURIComponent(id)}`)
  }

  async updateHistory(
    id: string,
    patch: {
      raw_transcript?: string
      enhanced_prompt?: string
      mode?: PromptMode
      output_language?: OutputLanguage
    }
  ): Promise<HistoryEntry> {
    return this.request(`/api/history/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  }

  async deleteHistory(id: string): Promise<void> {
    return this.request<void>(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  async clearHistory(): Promise<{ removed: number }> {
    return this.request('/api/history', { method: 'DELETE' })
  }

  async getHistoryAudio(id: string): Promise<Blob> {
    if (!this.baseUrl || !this.token) {
      throw new ApiError('The local service is not connected.', 0, 'not_connected')
    }
    const response = await fetch(
      `${this.baseUrl}/api/history/${encodeURIComponent(id)}/audio`,
      {
        headers: { Authorization: `Bearer ${this.token}` },
        cache: 'no-store'
      }
    )
    if (!response.ok) {
      throw parseError(response.status, await response.json().catch(() => null))
    }
    return await response.blob()
  }

  async listDictionary(query = ''): Promise<{ terms: DictionaryEntry[]; count: number }> {
    const search = query ? `?q=${encodeURIComponent(query)}` : ''
    return this.request(`/api/dictionary${search}`)
  }

  async createDictionary(input: {
    term: string
    aliases: string[]
    category: DictionaryEntry['category']
  }): Promise<DictionaryEntry> {
    return this.request('/api/dictionary', {
      method: 'POST',
      body: JSON.stringify(input)
    })
  }

  async updateDictionary(
    id: string,
    input: Partial<Pick<DictionaryEntry, 'term' | 'aliases' | 'category'>>
  ): Promise<DictionaryEntry> {
    return this.request(`/api/dictionary/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input)
    })
  }

  async deleteDictionary(id: string): Promise<void> {
    return this.request<void>(`/api/dictionary/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  }

  async createTranscriptionJob(input: TranscriptionJobInput): Promise<JobRecord> {
    const form = new FormData()
    form.set('audio', input.blob, 'recording.wav')
    form.set('mode', input.mode)
    form.set('output_language', input.outputLanguage)
    form.set('language_mode', input.languageMode)
    form.set('custom_instruction', input.customInstruction)
    return this.request<JobRecord>('/api/jobs/transcribe', {
      method: 'POST',
      body: form
    })
  }

  async createEnhancementJob(input: EnhancementJobInput): Promise<JobRecord> {
    return this.request<JobRecord>('/api/jobs/enhance', {
      method: 'POST',
      body: JSON.stringify({
        transcript: input.transcript,
        mode: input.mode,
        output_language: input.outputLanguage,
        custom_instruction: input.customInstruction,
        history_id: input.historyId ?? null
      })
    })
  }

  async getJob(id: string): Promise<JobRecord> {
    return this.request<JobRecord>(`/api/jobs/${encodeURIComponent(id)}`)
  }

  async cancelJob(id: string): Promise<JobRecord> {
    return this.request<JobRecord>(`/api/jobs/${encodeURIComponent(id)}/cancel`, {
      method: 'POST'
    })
  }

  async getDataSummary(): Promise<DataSummary> {
    return this.request<DataSummary>('/api/data/summary')
  }
}

export const api = new ApiClient()
