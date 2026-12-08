export type PromptMode =
  | 'raw'
  | 'clean'
  | 'professional'
  | 'developer'
  | 'detailed'
  | 'english'
  | 'bangla'
  | 'custom'

export type OutputLanguage = 'auto' | 'en' | 'bn'
export type LanguageMode = 'bn' | 'banglish' | 'mixed' | 'auto' | 'en'
export type RecordingMode = 'hold' | 'toggle'
export type ComputeDevice = 'cpu' | 'cuda' | 'auto'
export type ComputeType = 'int8' | 'int8_float16' | 'float16' | 'float32'

export interface AppSettings {
  recording_mode: RecordingMode
  language_mode: LanguageMode
  prompt_mode: PromptMode
  output_language: OutputLanguage
  microphone_id: string
  overlay_enabled: boolean
  silence_auto_stop: boolean
  silence_duration_ms: number
  silence_threshold: number
  max_recording_seconds: number
  save_audio: boolean
  dictionary_enabled: boolean
  bn_model: string
  general_model: string
  compute_device: ComputeDevice
  compute_type: ComputeType
  beam_size: number
  llm_base_url: string
  llm_model: string
  llm_temperature: number
  llm_timeout_seconds: number
  custom_instruction: string
  system_prompt: string
}

export interface PublicAppSettings extends AppSettings {
  has_api_key: boolean
  api_key_source: 'custom' | 'builtin' | 'none'
  builtin_key_available: boolean
  custom_key_saved: boolean
  custom_key_active: boolean
  secure_storage_available: boolean
  llm_provider: string
  llm_external: boolean
  llm_ready: boolean
}

export interface LlmDefaults {
  base_url: string
  model: string
  label: string
  note: string
  provider: string
}

export interface LlmRecommendedModel {
  id: string
  label: string
  note: string
}

export interface ProviderModel {
  id: string
  label: string
  note: string
  recommended: boolean
}

export interface ProviderModelsResponse {
  models: ProviderModel[]
  count: number
  provider: string
  base_url: string
  key_source: 'custom' | 'builtin' | 'none'
}

export interface PromptModeInfo {
  id: PromptMode
  label: string
  description: string
}

export interface ModelPreset {
  repo: string
  label: string
  kind: 'bangla' | 'general'
  note: string
}

export interface ModelStatus {
  repo: string
  cached: boolean
  size_bytes: number
  local: boolean
  loaded?: boolean
}

export interface BootstrapResponse {
  version: string
  settings: PublicAppSettings
  prompt_modes: PromptModeInfo[]
  default_system_prompt: string
  model_presets: ModelPreset[]
  model_status: {
    bangla: ModelStatus
    general: ModelStatus
  }
  preset_status: Record<string, ModelStatus>
  llm_defaults: LlmDefaults
  llm_recommended_models: LlmRecommendedModel[]
  shortcuts: {
    record: string
    cancel: string
  }
  data_summary: DataSummary
}

export interface LlmSettingsResponse {
  base_url: string
  provider: string
  model: string
  external: boolean
  has_api_key: boolean
  secure_storage_available: boolean
  ready: boolean
}

export type JobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'error'
  | 'cancelled'

export type JobStage =
  | 'queued'
  | 'starting'
  | 'preparing'
  | 'loading_model'
  | 'transcribing'
  | 'correcting'
  | 'enhancing'
  | 'saving'
  | 'completed'
  | 'partial'
  | 'cancelling'
  | 'cancelled'
  | 'failed'

export interface JobRecord {
  id: string
  kind: 'transcribe' | 'enhance'
  status: JobStatus
  stage: JobStage
  progress: number | null
  message: string
  transcript: string
  enhanced_prompt: string | null
  error_code: string | null
  error_message: string | null
  history_id: string | null
  mode: PromptMode
  output_language: OutputLanguage
  language_mode: LanguageMode
  duration_ms: number | null
  created_at: string
  updated_at: string
  external_service: string | null
}

export interface HistoryEntry {
  id: string
  created_at: string
  updated_at: string
  mode: PromptMode
  output_language: OutputLanguage
  language_mode: LanguageMode
  raw_transcript: string
  enhanced_prompt: string | null
  duration_ms: number | null
  has_audio: boolean
  asr_model: string | null
  enhancement_model: string | null
  error_code: string | null
}

export interface DictionaryEntry {
  id: string
  term: string
  aliases: string[]
  category: 'Technical' | 'Product' | 'Company' | 'Personal' | 'Other'
  created_at: string
  updated_at: string
}

export interface DataSummary {
  history_count: number
  dictionary_count: number
  audio_count: number
  save_audio?: boolean
  data_dir?: string
}

export interface ApiErrorShape {
  detail?: string | { code?: string; message?: string }
  message?: string
}

export interface BackendInfo {
  baseUrl: string
  token: string
  logPath: string
  isDev: boolean
}

export interface AppInfo {
  version: string
  platform: string
  isPackaged: boolean
  dataDir: string
  logPath: string
  hotkeysRegistered: boolean
  shortcuts: {
    record: string
    cancel: string
  }
}

export interface PasteResult {
  ok: boolean
  mode: 'pasted' | 'copied'
  message: string
}

export type OverlayPhase =
  | 'recording'
  | 'processing'
  | 'ready'
  | 'partial'
  | 'error'

export interface OverlayState {
  phase: OverlayPhase
  headline: string
  detail: string
  durationMs: number
  levels: number[]
  transcript?: string
  prompt?: string | null
  progress?: number | null
  canInsert: boolean
  externalService?: string | null
}

export type OverlayAction =
  | 'cancel'
  | 'stop'
  | 'copy'
  | 'insert'
  | 'dismiss'
  | 'retry'
  | 'open-app'

export interface OverlayActionPayload {
  action: OverlayAction
  text?: string
  source?: 'overlay'
}

export interface WindowState {
  maximized: boolean
}

export interface ShortcutRegistrationStatus {
  registered: boolean
  record: string
  cancel: string
}

export interface KothaFlowBridge {
  app: {
    getInfo: () => Promise<AppInfo>
  }
  backend: {
    getInfo: () => Promise<BackendInfo>
  }
  window: {
    minimize: () => void
    toggleMaximize: () => void
    close: () => void
    isMaximized: () => Promise<boolean>
    onWindowState: (callback: (state: WindowState) => void) => () => void
  }
  clipboard: {
    writeText: (text: string) => Promise<void>
  }
  prompt: {
    paste: (text: string) => Promise<PasteResult>
  }
  overlay: {
    show: (state: OverlayState) => void
    update: (state: OverlayState) => void
    hide: () => void
    getState: () => Promise<OverlayState | null>
    onState: (callback: (state: OverlayState) => void) => () => void
    sendAction: (payload: OverlayActionPayload) => void
    onAction: (callback: (payload: OverlayActionPayload) => void) => () => void
  }
  shortcuts: {
    onPressed: (callback: () => void) => () => void
    onReleased: (callback: () => void) => () => void
    onCancel: (callback: () => void) => () => void
  }
  shell: {
    openDataFolder: () => Promise<void>
  }
}

declare global {
  interface Window {
    kothaflow: KothaFlowBridge
  }
}
