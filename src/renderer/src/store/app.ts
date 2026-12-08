import { create } from 'zustand'
import type {
  AppInfo,
  DataSummary,
  DictionaryEntry,
  HistoryEntry,
  JobRecord,
  LanguageMode,
  LlmDefaults,
  LlmRecommendedModel,
  ModelPreset,
  ModelStatus,
  OutputLanguage,
  OverlayActionPayload,
  OverlayState,
  PromptMode,
  PromptModeInfo,
  PublicAppSettings
} from '@shared/types'
import { api, ApiError } from '../lib/api'
import { AudioRecorder, RecorderError } from '../lib/recorder'
import {
  LANGUAGE_LABELS,
  PROMPT_MODE_LABELS,
  STAGE_LABELS,
  errorMessage,
  formatDuration
} from '../lib/format'

export type View = 'studio' | 'history' | 'dictionary' | 'settings'
export type BootStatus = 'loading' | 'ready' | 'error'
export type RecordingState =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'processing'
  | 'ready'
  | 'partial'
  | 'error'
export type ToastTone = 'default' | 'success' | 'error'

export interface Toast {
  id: number
  message: string
  tone: ToastTone
}

export interface ModelStatusResponse {
  presets: ModelPreset[]
  selected: { bangla: string; general: string }
  status: Record<string, ModelStatus>
  loaded: Array<{ repo: string; device: string; compute_type: string }>
}

export interface PromptMeta {
  mode: PromptMode
  outputLanguage: OutputLanguage
  customInstruction: string
}

interface AppState {
  bootStatus: BootStatus
  bootError: string | null
  appInfo: AppInfo | null
  settings: PublicAppSettings | null
  defaultSystemPrompt: string
  promptModes: PromptModeInfo[]
  modelPresets: ModelPreset[]
  presetStatus: Record<string, ModelStatus>
  llmDefaults: LlmDefaults | null
  llmRecommendedModels: LlmRecommendedModel[]
  dataSummary: DataSummary | null
  shortcuts: { record: string; cancel: string }
  view: View

  recordingState: RecordingState
  job: JobRecord | null
  transcript: string
  prompt: string
  mode: PromptMode
  outputLanguage: OutputLanguage
  languageMode: LanguageMode
  customInstruction: string
  promptMeta: PromptMeta | null
  transcriptLanguageMode: LanguageMode | null
  historyId: string | null
  durationMs: number
  levels: number[]
  micDeviceLabel: string | null
  errorMessage: string | null
  errorCode: string | null
  processingMessage: string
  promptUndo: string[]
  promptRedo: string[]
  toast: Toast | null

  initialize: () => Promise<void>
  setView: (view: View) => void
  refreshDataSummary: () => Promise<void>
  refreshModelStatus: () => Promise<ModelStatusResponse | null>
  saveSettingsPatch: (patch: Record<string, unknown>) => Promise<PublicAppSettings>
  applyServerSettings: (settings: PublicAppSettings) => void

  setMode: (mode: PromptMode) => void
  setOutputLanguage: (language: OutputLanguage) => void
  setLanguageMode: (language: LanguageMode) => void
  setCustomInstruction: (value: string) => void
  setTranscript: (value: string) => void

  editPrompt: (value: string) => void
  applyGeneratedPrompt: (value: string) => void
  undoPrompt: () => void
  redoPrompt: () => void
  copyPrompt: () => Promise<void>
  pastePrompt: () => Promise<void>

  startRecording: () => Promise<void>
  stopRecording: () => Promise<void>
  cancelCurrent: () => Promise<void>
  regenerate: () => Promise<void>

  handleShortcutPressed: () => void
  handleShortcutReleased: () => void
  handleCancelShortcut: () => void
  handleOverlayAction: (payload: OverlayActionPayload) => void
  hideOverlay: () => void

  loadHistoryIntoStudio: (entry: HistoryEntry) => void
  ingestDictionary: (entry: DictionaryEntry) => void
  notify: (message: string, tone?: ToastTone) => void
  dismissToast: () => void
}

const BAR_COUNT = 44
const emptyLevels = (): number[] => new Array<number>(BAR_COUNT).fill(0)
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

let initPromise: Promise<void> | null = null
let activeRecorder: AudioRecorder | null = null
let operationGeneration = 0
let overlayShown = false
let lastOverlayPush = 0
let promptGroupOpen = false
let promptGroupTimer: ReturnType<typeof setTimeout> | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null
let preferenceFlushTimer: ReturnType<typeof setTimeout> | null = null
let pendingPreferencePatch: Record<string, unknown> = {}
let stopRequestedDuringStart = false
let releaseDuringStart = false
let cancelDuringStart = false
let lastHistoryCount = 0

function hideOverlayBridge(): void {
  overlayShown = false
  try {
    window.kothaflow?.overlay.hide()
  } catch {
    // The desktop bridge can be absent in component tests.
  }
}

function pushOverlay(state: AppState, force = false): void {
  if (!state.settings?.overlay_enabled || state.recordingState === 'idle') {
    if (overlayShown) hideOverlayBridge()
    return
  }
  const now = Date.now()
  if (!force && now - lastOverlayPush < 105) return
  lastOverlayPush = now
  const overlayState = buildOverlayState(state)
  if (!overlayState) {
    if (overlayShown) hideOverlayBridge()
    return
  }
  try {
    if (!overlayShown) {
      window.kothaflow?.overlay.show(overlayState)
      overlayShown = true
    } else {
      window.kothaflow?.overlay.update(overlayState)
    }
  } catch {
    // Overlay display must never break recording.
  }
}

function buildOverlayState(state: AppState): OverlayState | null {
  if (state.recordingState === 'idle') return null
  const job = state.job
  const base = {
    durationMs: state.durationMs,
    levels: state.levels.length ? state.levels : emptyLevels(),
    transcript: job?.transcript || state.transcript,
    prompt: state.prompt || null,
    externalService: job?.external_service ?? null
  }
  if (state.recordingState === 'starting') {
    return {
      ...base,
      phase: 'processing',
      headline: 'Connecting microphone',
      detail: 'Your mic may ask for permission the first time.',
      progress: null,
      canInsert: false
    }
  }
  if (state.recordingState === 'recording') {
    const releaseHint =
      state.settings?.recording_mode === 'hold' ? 'Release to finish' : 'Press stop when finished'
    return {
      ...base,
      phase: 'recording',
      headline: 'Listening',
      detail: `${LANGUAGE_LABELS[state.languageMode]} · ${releaseHint}`,
      progress: null,
      canInsert: false
    }
  }
  if (state.recordingState === 'processing') {
    const stage = job?.stage
    const headline = stage ? STAGE_LABELS[stage] : state.processingMessage || 'Working locally'
    return {
      ...base,
      phase: 'processing',
      headline,
      detail: job?.message || state.processingMessage || 'Keep this note close — this stays local until enhancement.',
      progress: job?.progress ?? null,
      canInsert: false
    }
  }
  if (state.recordingState === 'ready') {
    return {
      ...base,
      phase: 'ready',
      headline: 'Prompt ready',
      detail: `${PROMPT_MODE_LABELS[state.mode]} · ${formatDuration(state.durationMs)}`,
      progress: 100,
      canInsert: Boolean(state.prompt.trim())
    }
  }
  if (state.recordingState === 'partial') {
    return {
      ...base,
      phase: 'partial',
      headline: 'Transcription ready',
      detail: state.errorMessage || 'The transcript is saved. Prompt enhancement needs attention.',
      progress: null,
      canInsert: Boolean(state.prompt.trim())
    }
  }
  return {
    ...base,
    phase: 'error',
    headline: 'Needs attention',
    detail: state.errorMessage || 'Something interrupted this note.',
    progress: null,
    canInsert: Boolean(state.prompt.trim())
  }
}

function enqueuePreferencePatch(patch: Record<string, unknown>): void {
  pendingPreferencePatch = { ...pendingPreferencePatch, ...patch }
  if (preferenceFlushTimer) clearTimeout(preferenceFlushTimer)
  preferenceFlushTimer = setTimeout(() => {
    const payload = pendingPreferencePatch
    pendingPreferencePatch = {}
    preferenceFlushTimer = null
    if (!Object.keys(payload).length) return
    void api.updateSettings(payload).catch((error) => {
      useAppStore.getState().notify(errorMessage(error), 'error')
    })
  }, 340)
}

function clearPromptGroupTimer(): void {
  if (promptGroupTimer) {
    clearTimeout(promptGroupTimer)
    promptGroupTimer = null
  }
  promptGroupOpen = false
}

function startPromptGroupTimer(): void {
  if (promptGroupTimer) clearTimeout(promptGroupTimer)
  promptGroupTimer = setTimeout(() => {
    promptGroupOpen = false
    promptGroupTimer = null
  }, 700)
}

function friendlyRecorderError(error: unknown): { message: string; code: string } {
  if (error instanceof RecorderError) return { message: error.message, code: error.code }
  if (error instanceof ApiError) return { message: error.message, code: error.code }
  return { message: errorMessage(error), code: 'processing_error' }
}

export const useAppStore = create<AppState>((set, get) => {
  const notify: AppState['notify'] = (message, tone = 'default') => {
    const id = Date.now() + Math.random()
    if (toastTimer) clearTimeout(toastTimer)
    set({ toast: { id, message, tone } })
    toastTimer = setTimeout(() => {
      if (useAppStore.getState().toast?.id === id) set({ toast: null })
      toastTimer = null
    }, 4200)
  }

  async function pollJob(jobId: string, generation: number): Promise<void> {
    let networkFailures = 0
    while (get().recordingState === 'processing' && generation === operationGeneration) {
      let job: JobRecord
      try {
        job = await api.getJob(jobId)
        networkFailures = 0
      } catch (error) {
        networkFailures += 1
        if (networkFailures >= 8) {
          const friendly = friendlyRecorderError(error)
          set({
            recordingState: 'error',
            errorMessage: friendly.message,
            errorCode: friendly.code,
            processingMessage: ''
          })
          pushOverlay(get(), true)
          return
        }
        await sleep(650)
        continue
      }
      if (generation !== operationGeneration) return
      set({
        job,
        transcript: job.transcript || get().transcript,
        processingMessage: job.message,
        durationMs: job.duration_ms ?? get().durationMs
      })
      pushOverlay(get(), true)

      if (job.status === 'completed') {
        clearPromptGroupTimer()
        const currentPrompt = get().prompt
        const undo = currentPrompt.trim()
          ? [...get().promptUndo, currentPrompt].slice(-40)
          : get().promptUndo
        set({
          recordingState: 'ready',
          job,
          transcript: job.transcript,
          prompt: job.enhanced_prompt ?? job.transcript,
          promptUndo: undo,
          promptRedo: [],
          historyId: job.history_id,
          durationMs: job.duration_ms ?? get().durationMs,
          errorMessage: null,
          errorCode: null,
          processingMessage: '',
          mode: job.mode,
          outputLanguage: job.output_language,
          promptMeta: {
            mode: job.mode,
            outputLanguage: job.output_language,
            customInstruction: get().customInstruction
          },
          levels: emptyLevels()
        })
        promptGroupOpen = false
        pushOverlay(get(), true)
        void get().refreshDataSummary()
        void get().refreshModelStatus()
        return
      }
      if (job.status === 'partial') {
        set({
          recordingState: 'partial',
          job,
          transcript: job.transcript || get().transcript,
          prompt: job.enhanced_prompt ?? get().prompt,
          historyId: job.history_id ?? get().historyId,
          errorMessage: job.error_message || job.message,
          errorCode: job.error_code,
          processingMessage: '',
          durationMs: job.duration_ms ?? get().durationMs,
          levels: emptyLevels()
        })
        pushOverlay(get(), true)
        void get().refreshDataSummary()
        return
      }
      if (job.status === 'error' || job.status === 'cancelled') {
        set({
          recordingState: job.status === 'cancelled' ? 'idle' : 'error',
          job,
          transcript: job.transcript || get().transcript,
          prompt: job.enhanced_prompt ?? get().prompt,
          errorMessage: job.error_message || job.message,
          errorCode: job.error_code,
          processingMessage: '',
          levels: emptyLevels()
        })
        if (job.status === 'cancelled') hideOverlayBridge()
        else pushOverlay(get(), true)
        void get().refreshDataSummary()
        return
      }
      await sleep(520)
    }
  }

  function failCurrent(message: string, code: string): void {
    set({
      recordingState: 'error',
      errorMessage: message,
      errorCode: code,
      processingMessage: '',
      levels: emptyLevels()
    })
    pushOverlay(get(), true)
  }

  async function beginRecording(): Promise<void> {
    const state = get()
    if (state.bootStatus !== 'ready' || !state.settings) return
    if (['starting', 'recording', 'processing'].includes(state.recordingState)) return
    if (!navigator.mediaDevices?.getUserMedia) {
      failCurrent('Microphone capture is unavailable on this system.', 'microphone_unsupported')
      return
    }

    operationGeneration += 1
    const generation = operationGeneration
    stopRequestedDuringStart = false
    releaseDuringStart = false
    cancelDuringStart = false
    clearPromptGroupTimer()
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }

    set({
      recordingState: 'starting',
      durationMs: 0,
      levels: emptyLevels(),
      errorMessage: null,
      errorCode: null,
      processingMessage: 'Connecting to the microphone',
      micDeviceLabel: null
    })
    pushOverlay(get(), true)

    const recorder = new AudioRecorder()
    activeRecorder = recorder
    try {
      const info = await recorder.start({
        deviceId: state.settings.microphone_id,
        silenceAutoStop: state.settings.silence_auto_stop,
        silenceDurationMs: state.settings.silence_duration_ms,
        silenceThreshold: state.settings.silence_threshold,
        maxDurationMs: state.settings.max_recording_seconds * 1000,
        onLevels: (levels, durationMs) => {
          if (generation !== operationGeneration) return
          set({ levels, durationMs })
          if (get().recordingState === 'recording') pushOverlay(get())
        },
        onAutoStop: () => {
          if (generation === operationGeneration && get().recordingState === 'recording') {
            void get().stopRecording()
          }
        },
        onDeviceLost: () => {
          if (generation !== operationGeneration || get().recordingState !== 'recording') return
          void activeRecorder?.cancel()
          activeRecorder = null
          set({
            recordingState: 'error',
            errorMessage: 'The microphone was disconnected before the note finished.',
            errorCode: 'microphone_lost',
            levels: emptyLevels()
          })
          pushOverlay(get(), true)
        }
      })
      if (generation !== operationGeneration || cancelDuringStart) {
        await recorder.cancel()
        if (activeRecorder === recorder) activeRecorder = null
        return
      }
      clearPromptGroupTimer()
      set({
        recordingState: 'recording',
        job: null,
        transcript: '',
        prompt: '',
        promptUndo: [],
        promptRedo: [],
        promptMeta: null,
        transcriptLanguageMode: null,
        historyId: null,
        durationMs: 0,
        errorMessage: null,
        errorCode: null,
        micDeviceLabel: info.deviceLabel,
        processingMessage: ''
      })
      pushOverlay(get(), true)
      if (stopRequestedDuringStart || (state.settings.recording_mode === 'hold' && releaseDuringStart)) {
        void get().stopRecording()
      }
    } catch (error) {
      if (activeRecorder === recorder) {
        await recorder.cancel()
        activeRecorder = null
      }
      if (generation !== operationGeneration || cancelDuringStart) return
      const friendly = friendlyRecorderError(error)
      failCurrent(friendly.message, friendly.code)
    }
  }

  async function stopAndProcess(): Promise<void> {
    if (get().recordingState === 'starting') {
      stopRequestedDuringStart = true
      return
    }
    if (get().recordingState !== 'recording' || !activeRecorder) return
    const state = get()
    const recorder = activeRecorder

    operationGeneration += 1
    const generation = operationGeneration
    activeRecorder = null
    set({
      recordingState: 'processing',
      job: null,
      processingMessage: 'Preparing the audio',
      levels: emptyLevels(),
      errorMessage: null,
      errorCode: null
    })
    pushOverlay(get(), true)

    let result
    try {
      result = await recorder.stop()
    } catch (error) {
      const friendly = friendlyRecorderError(error)
      failCurrent(friendly.message, friendly.code)
      return
    }
    if (!result || generation !== operationGeneration) return

    set({
      processingMessage: 'Sending audio to the local speech engine',
      durationMs: result.durationMs,
      micDeviceLabel: result.deviceLabel
    })
    pushOverlay(get(), true)

    try {
      const job = await api.createTranscriptionJob({
        blob: result.blob,
        mode: state.mode,
        outputLanguage: state.outputLanguage,
        languageMode: state.languageMode,
        customInstruction: state.customInstruction
      })
      if (generation !== operationGeneration) return
      set({
        job,
        transcript: job.transcript || '',
        transcriptLanguageMode: state.languageMode,
        processingMessage: job.message
      })
      pushOverlay(get(), true)
      void pollJob(job.id, generation)
    } catch (error) {
      if (generation !== operationGeneration) return
      const friendly = friendlyRecorderError(error)
      failCurrent(friendly.message, friendly.code)
    }
  }

  async function cancelEverything(): Promise<void> {
    operationGeneration += 1
    cancelDuringStart = true
    const status = get().recordingState
    const job = get().job
    const recorder = activeRecorder
    activeRecorder = null
    if (recorder) await recorder.cancel().catch(() => undefined)
    if (job && status === 'processing') {
      void api.cancelJob(job.id).catch(() => undefined)
    }
    set({
      recordingState: 'idle',
      job: null,
      processingMessage: '',
      levels: emptyLevels()
    })
    hideOverlayBridge()
    if (status !== 'idle') notify('Cancelled.', 'default')
  }

  async function regenerate(): Promise<void> {
    const state = get()
    if (!state.transcript.trim()) {
      notify('Record or paste a transcript before generating a prompt.', 'error')
      return
    }
    if (['starting', 'recording'].includes(state.recordingState)) {
      notify('Finish the recording before regenerating.', 'error')
      return
    }
    if (state.recordingState === 'processing') return

    operationGeneration += 1
    const generation = operationGeneration
    set({
      recordingState: 'processing',
      job: null,
      processingMessage: 'Preparing the enhanced prompt',
      errorMessage: null,
      errorCode: null
    })
    pushOverlay(get(), true)
    try {
      const job = await api.createEnhancementJob({
        transcript: state.transcript,
        mode: state.mode,
        outputLanguage: state.outputLanguage,
        customInstruction: state.customInstruction,
        historyId: state.historyId
      })
      if (generation !== operationGeneration) return
      set({
        job,
        processingMessage: job.message
      })
      pushOverlay(get(), true)
      void pollJob(job.id, generation)
    } catch (error) {
      if (generation !== operationGeneration) return
      const friendly = friendlyRecorderError(error)
      set({
        recordingState: 'error',
        errorMessage: friendly.message,
        errorCode: friendly.code,
        processingMessage: ''
      })
      pushOverlay(get(), true)
    }
  }

  return {
    bootStatus: 'loading',
    bootError: null,
    appInfo: null,
    settings: null,
    defaultSystemPrompt: '',
    promptModes: [],
    modelPresets: [],
    presetStatus: {},
    llmDefaults: null,
    llmRecommendedModels: [],
    dataSummary: null,
    shortcuts: { record: 'Ctrl+Shift+Space', cancel: 'Ctrl+Shift+X' },
    view: 'studio',

    recordingState: 'idle',
    job: null,
    transcript: '',
    prompt: '',
    mode: 'professional',
    outputLanguage: 'auto',
    languageMode: 'bn',
    customInstruction: '',
    promptMeta: null,
    transcriptLanguageMode: null,
    historyId: null,
    durationMs: 0,
    levels: emptyLevels(),
    micDeviceLabel: null,
    errorMessage: null,
    errorCode: null,
    processingMessage: '',
    promptUndo: [],
    promptRedo: [],
    toast: null,

    initialize: async () => {
      if (get().bootStatus === 'ready') return
      if (initPromise) return await initPromise
      set({ bootStatus: 'loading', bootError: null })
      initPromise = (async () => {
        try {
          const { bootstrap, appInfo } = await api.connect()
          const settings = bootstrap.settings
          lastHistoryCount = bootstrap.data_summary.history_count
          set({
            bootStatus: 'ready',
            bootError: null,
            appInfo,
            settings,
            defaultSystemPrompt: bootstrap.default_system_prompt,
            promptModes: bootstrap.prompt_modes,
            modelPresets: bootstrap.model_presets,
            presetStatus: bootstrap.preset_status,
            llmDefaults: bootstrap.llm_defaults,
            llmRecommendedModels: bootstrap.llm_recommended_models,
            dataSummary: bootstrap.data_summary,
            shortcuts: bootstrap.shortcuts,
            mode: settings.prompt_mode,
            outputLanguage: settings.output_language,
            languageMode: settings.language_mode,
            customInstruction: settings.custom_instruction
          })
        } catch (error) {
          const message =
            error instanceof ApiError ? error.message : errorMessage(error)
          set({ bootStatus: 'error', bootError: message })
        } finally {
          initPromise = null
        }
      })()
      await initPromise
    },

    setView: (view) => set({ view }),

    refreshDataSummary: async () => {
      try {
        const dataSummary = await api.getDataSummary()
        const previous = get().dataSummary
        set({ dataSummary })
        if (
          previous &&
          dataSummary.history_count > previous.history_count &&
          get().view !== 'studio'
        ) {
          // A completed background job can surface here.
          lastHistoryCount = dataSummary.history_count
        }
      } catch {
        // A summary is non-critical.
      }
    },

    refreshModelStatus: async () => {
      try {
        const response = await api.getModelStatus()
        const status = (response.status ?? {}) as Record<string, ModelStatus>
        const presets = (response.presets ?? []) as ModelPreset[]
        set({ presetStatus: status, modelPresets: presets })
        return {
          presets,
          selected: response.selected as { bangla: string; general: string },
          status,
          loaded: (response.loaded ?? []) as ModelStatusResponse['loaded']
        }
      } catch {
        return null
      }
    },

    saveSettingsPatch: async (patch) => {
      const saved = await api.updateSettings(patch)
      get().applyServerSettings(saved)
      return saved
    },

    applyServerSettings: (settings) => {
      set({
        settings,
        mode: settings.prompt_mode,
        outputLanguage: settings.output_language,
        languageMode: settings.language_mode,
        customInstruction: settings.custom_instruction
      })
      if (!settings.overlay_enabled && overlayShown) hideOverlayBridge()
    },

    setMode: (mode) => {
      const settings = get().settings
      if (!settings || get().recordingState === 'processing') return
      let outputLanguage = get().outputLanguage
      if (mode === 'english') outputLanguage = 'en'
      if (mode === 'bangla') outputLanguage = 'bn'
      const next = { ...settings, prompt_mode: mode, output_language: outputLanguage }
      set({ mode, outputLanguage, settings: next })
      enqueuePreferencePatch({ prompt_mode: mode, output_language: outputLanguage })
    },

    setOutputLanguage: (language) => {
      const settings = get().settings
      if (!settings) return
      if (get().mode === 'english' || get().mode === 'bangla') return
      set({ outputLanguage: language, settings: { ...settings, output_language: language } })
      enqueuePreferencePatch({ output_language: language })
    },

    setLanguageMode: (languageMode) => {
      const settings = get().settings
      if (!settings) return
      set({ languageMode, settings: { ...settings, language_mode: languageMode } })
      enqueuePreferencePatch({ language_mode: languageMode })
    },

    setCustomInstruction: (value) => {
      const settings = get().settings
      if (!settings) return
      set({ customInstruction: value, settings: { ...settings, custom_instruction: value } })
      enqueuePreferencePatch({ custom_instruction: value })
    },

    setTranscript: (value) => set({ transcript: value }),

    editPrompt: (value) => {
      const previous = get().prompt
      if (value === previous) return
      const updates: Partial<AppState> = { prompt: value }
      if (!promptGroupOpen) {
        updates.promptUndo = [...get().promptUndo, previous].slice(-40)
        updates.promptRedo = []
        promptGroupOpen = true
      }
      set(updates)
      startPromptGroupTimer()
    },

    applyGeneratedPrompt: (value) => {
      clearPromptGroupTimer()
      const previous = get().prompt
      const undo =
        previous.trim() && previous !== value
          ? [...get().promptUndo, previous].slice(-40)
          : get().promptUndo
      set({ prompt: value, promptUndo: undo, promptRedo: [] })
    },

    undoPrompt: () => {
      clearPromptGroupTimer()
      const undo = get().promptUndo
      if (!undo.length) return
      const previous = undo[undo.length - 1] ?? ''
      set({
        prompt: previous,
        promptUndo: undo.slice(0, -1),
        promptRedo: [get().prompt, ...get().promptRedo].slice(0, 40)
      })
    },

    redoPrompt: () => {
      clearPromptGroupTimer()
      const redo = get().promptRedo
      if (!redo.length) return
      const next = redo[0] ?? ''
      set({
        prompt: next,
        promptRedo: redo.slice(1),
        promptUndo: [...get().promptUndo, get().prompt].slice(-40)
      })
    },

    copyPrompt: async () => {
      const prompt = get().prompt.trim()
      if (!prompt) return
      try {
        await window.kothaflow.clipboard.writeText(prompt)
        notify('Prompt copied to the clipboard.', 'success')
      } catch (error) {
        notify(errorMessage(error), 'error')
      }
    },

    pastePrompt: async () => {
      const prompt = get().prompt.trim()
      if (!prompt) return
      try {
        const result = await window.kothaflow.prompt.paste(prompt)
        notify(result.message, result.mode === 'pasted' ? 'success' : 'default')
      } catch (error) {
        notify(errorMessage(error), 'error')
      }
    },

    startRecording: beginRecording,
    stopRecording: stopAndProcess,
    cancelCurrent: cancelEverything,
    regenerate,

    handleShortcutPressed: () => {
      const state = get()
      if (state.bootStatus !== 'ready') return
      if (state.recordingState === 'starting' || state.recordingState === 'processing') return
      if (state.recordingState === 'recording') {
        if (state.settings?.recording_mode === 'toggle') void get().stopRecording()
        return
      }
      void get().startRecording()
    },

    handleShortcutReleased: () => {
      const state = get()
      if (state.settings?.recording_mode !== 'hold') return
      if (state.recordingState === 'recording') void get().stopRecording()
      else if (state.recordingState === 'starting') releaseDuringStart = true
    },

    handleCancelShortcut: () => {
      const state = get()
      if (['starting', 'recording', 'processing'].includes(state.recordingState)) {
        void get().cancelCurrent()
      } else {
        hideOverlayBridge()
      }
    },

    handleOverlayAction: (payload) => {
      if (payload.action === 'cancel' || payload.action === 'stop') {
        if (payload.action === 'stop') {
          if (get().recordingState === 'recording') void get().stopRecording()
        } else {
          void get().cancelCurrent()
        }
        return
      }
      if (payload.action === 'retry') {
        void get().regenerate()
        return
      }
      if (payload.action === 'dismiss') {
        overlayShown = false
      }
    },

    hideOverlay: () => {
      hideOverlayBridge()
    },

    loadHistoryIntoStudio: (entry) => {
      if (['starting', 'recording', 'processing'].includes(get().recordingState)) {
        notify('Wait for the current note to finish first.', 'error')
        return
      }
      clearPromptGroupTimer()
      const settings = get().settings
      set({
        view: 'studio',
        recordingState: entry.enhanced_prompt ? 'ready' : 'partial',
        transcript: entry.raw_transcript,
        prompt: entry.enhanced_prompt ?? '',
        promptUndo: [],
        promptRedo: [],
        promptMeta: entry.enhanced_prompt
          ? {
              mode: entry.mode,
              outputLanguage: entry.output_language,
              customInstruction: get().customInstruction
            }
          : null,
        mode: entry.mode,
        outputLanguage: entry.output_language,
        languageMode: entry.language_mode,
        transcriptLanguageMode: entry.language_mode,
        historyId: entry.id,
        durationMs: entry.duration_ms ?? 0,
        errorMessage: entry.enhanced_prompt
          ? null
          : entry.error_code
            ? 'This note was saved with a transcript, but enhancement did not finish.'
            : 'This note has a transcript but no enhanced prompt yet. Regenerate when you are ready.',
        errorCode: entry.enhanced_prompt ? null : entry.error_code ?? 'missing_prompt',
        job: null,
        levels: emptyLevels()
      })
      hideOverlayBridge()
      if (settings) {
        set({
          settings: {
            ...settings,
            prompt_mode: entry.mode,
            output_language: entry.output_language,
            language_mode: entry.language_mode
          }
        })
        enqueuePreferencePatch({
          prompt_mode: entry.mode,
          output_language: entry.output_language,
          language_mode: entry.language_mode
        })
      }
    },

    ingestDictionary: () => {
      // Dictionary content reaches ASR and the enhancer on the next backend request.
      void get().refreshDataSummary()
    },

    notify,
    dismissToast: () => set({ toast: null })
  }
})

export function lastKnownHistoryCount(): number {
  return lastHistoryCount
}
