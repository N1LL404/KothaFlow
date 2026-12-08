import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Check,
  ChevronDown,
  CircleAlert,
  Headphones,
  KeyRound,
  LockKeyhole,
  Mic2,
  RefreshCw,
  RotateCcw,
  Save,
  ServerCog,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  Zap
} from 'lucide-react'
import type {
  AppSettings,
  ComputeDevice,
  ComputeType,
  LanguageMode,
  OutputLanguage,
  PromptMode,
  ProviderModel,
  PublicAppSettings,
  RecordingMode
} from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { PrivacyBadge } from '../components/PrivacyBadge'
import { SelectMenu } from '../components/SelectMenu'
import { ConfirmDialog } from '../components/Modal'
import { Spinner } from '../components/Spinner'
import {
  LANGUAGE_LABELS,
  OUTPUT_LANGUAGE_LABELS,
  PROMPT_MODE_LABELS,
  classNames,
  formatBytes
} from '../lib/format'
import { api } from '../lib/api'
import { listMicrophones } from '../lib/recorder'
import { useAppStore } from '../store/app'

type EditableSettings = Omit<AppSettings, 'custom_instruction'>

const languageOptions = (Object.keys(LANGUAGE_LABELS) as LanguageMode[]).map((value) => ({
  value,
  label: LANGUAGE_LABELS[value]
}))
const modeOptions = (Object.keys(PROMPT_MODE_LABELS) as PromptMode[]).map((value) => ({
  value,
  label: PROMPT_MODE_LABELS[value]
}))
const outputOptions = (Object.keys(OUTPUT_LANGUAGE_LABELS) as OutputLanguage[]).map((value) => ({
  value,
  label: OUTPUT_LANGUAGE_LABELS[value]
}))
const computeDeviceOptions: Array<{ value: ComputeDevice; label: string }> = [
  { value: 'cpu', label: 'CPU' },
  { value: 'auto', label: 'Automatic' },
  { value: 'cuda', label: 'NVIDIA CUDA' }
]
const computeTypeOptions: Array<{ value: ComputeType; label: string; description?: string }> = [
  { value: 'int8', label: 'Int8', description: 'Best CPU balance' },
  { value: 'int8_float16', label: 'Int8 + FP16', description: 'Fast on CUDA' },
  { value: 'float16', label: 'FP16', description: 'CUDA only' },
  { value: 'float32', label: 'FP32', description: 'Most compatible' }
]
const sensitivityOptions = [
  { value: 'high', label: 'Soft voice', threshold: 0.007 },
  { value: 'balanced', label: 'Balanced', threshold: 0.012 },
  { value: 'room', label: 'Noisy room', threshold: 0.024 }
] as const

function settingsToForm(settings: PublicAppSettings): EditableSettings {
  const {
    has_api_key,
    api_key_source,
    builtin_key_available,
    custom_key_saved,
    custom_key_active,
    secure_storage_available,
    llm_provider,
    llm_external,
    llm_ready,
    ...rest
  } = settings
  return rest
}

function Toggle({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={classNames('toggle', checked && 'is-on')}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-thumb" aria-hidden="true" />
    </button>
  )
}

function SettingRow({
  label,
  description,
  children,
  stacked = false
}: {
  label: string
  description: string
  children: React.ReactNode
  stacked?: boolean
}): React.JSX.Element {
  return (
    <div className={classNames('setting-row', stacked && 'is-stacked')}>
      <div className="setting-copy">
        <span className="setting-label">{label}</span>
        <p>{description}</p>
      </div>
      <div className="setting-control">{children}</div>
    </div>
  )
}

function Section({
  id,
  icon: Icon,
  title,
  description,
  children
}: {
  id: string
  icon: typeof Mic2
  title: string
  description: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-card" id={id}>
      <header className="settings-card-header">
        <span className="settings-card-icon">
          <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      <div className="settings-card-body">{children}</div>
    </section>
  )
}

export function SettingsPage(): React.JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const currentCustomInstruction = useAppStore((state) => state.customInstruction)
  const appInfo = useAppStore((state) => state.appInfo)
  const dataSummary = useAppStore((state) => state.dataSummary)
  const defaultSystemPrompt = useAppStore((state) => state.defaultSystemPrompt)
  const modelPresets = useAppStore((state) => state.modelPresets)
  const presetStatus = useAppStore((state) => state.presetStatus)
  const llmDefaults = useAppStore((state) => state.llmDefaults)
  const llmRecommendedModels = useAppStore((state) => state.llmRecommendedModels)
  const saveSettingsPatch = useAppStore((state) => state.saveSettingsPatch)
  const refreshModelStatus = useAppStore((state) => state.refreshModelStatus)
  const refreshDataSummary = useAppStore((state) => state.refreshDataSummary)
  const notify = useAppStore((state) => state.notify)

  const [form, setForm] = useState<EditableSettings | null>(settings ? settingsToForm(settings) : null)
  const [apiKey, setApiKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<string | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([])
  const [micLoading, setMicLoading] = useState(false)
  const [micError, setMicError] = useState<string | null>(null)
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false)
  const [clearHistoryBusy, setClearHistoryBusy] = useState(false)
  const [modelsRefreshing, setModelsRefreshing] = useState(false)
  const [savedFlash, setSavedFlash] = useState(false)
  const [providerModels, setProviderModels] = useState<ProviderModel[]>([])
  const [providerModelsLoading, setProviderModelsLoading] = useState(false)
  const [providerModelsError, setProviderModelsError] = useState<string | null>(null)

  useEffect(() => {
    if (!settings) return
    setForm(settingsToForm(settings))
    setApiKey('')
    setClearKey(false)
  }, [settings])

  useEffect(() => {
    let active = true
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((devices) => {
        if (!active) return
        setMicrophones(devices.filter((device) => device.kind === 'audioinput'))
      })
      .catch(() => undefined)
    void refreshModelStatus()
    return () => {
      active = false
    }
  }, [refreshModelStatus])

  const isDirty = useMemo(() => {
    if (!settings || !form) return false
    return (
      JSON.stringify(settingsToForm(settings)) !== JSON.stringify(form) ||
      Boolean(apiKey.trim()) ||
      clearKey
    )
  }, [apiKey, clearKey, form, settings])

  const update = <K extends keyof EditableSettings>(key: K, value: EditableSettings[K]): void => {
    setForm((current) => (current ? { ...current, [key]: value } : current))
    if (key === 'llm_base_url' || key === 'llm_model') {
      setProviderModels([])
      setProviderModelsError(null)
    }
    setTestResult(null)
    setTestError(null)
    setSaveError(null)
  }

  const microphonesReady = microphones.some((device) => Boolean(device.label))
  const microphoneOptions = [
    { value: 'default', label: 'System default' },
    ...microphones.map((device, index) => ({
      value: device.deviceId,
      label: device.label || `Microphone ${index + 1}`
    }))
  ]
  if (form && !microphoneOptions.some((option) => option.value === form.microphone_id)) {
    microphoneOptions.push({ value: form.microphone_id, label: 'Saved microphone' })
  }

  const enableMicrophoneLabels = async (): Promise<void> => {
    setMicLoading(true)
    setMicError(null)
    try {
      const devices = await listMicrophones()
      setMicrophones(devices)
      if (!devices.length) setMicError('No microphone was found on this system.')
    } catch (error) {
      setMicError(error instanceof Error ? error.message : 'Could not access the microphone list.')
    } finally {
      setMicLoading(false)
    }
  }

  const buildPatch = (): Record<string, unknown> | null => {
    if (!form) return null
    if (!form.system_prompt.trim() || form.system_prompt.trim().length < 20) {
      setSaveError('The enhancement system prompt must be at least 20 characters.')
      return null
    }
    const patch: Record<string, unknown> = {
      recording_mode: form.recording_mode,
      language_mode: form.language_mode,
      prompt_mode: form.prompt_mode,
      output_language: form.output_language,
      microphone_id: form.microphone_id,
      overlay_enabled: form.overlay_enabled,
      silence_auto_stop: form.silence_auto_stop,
      silence_duration_ms: form.silence_duration_ms,
      silence_threshold: form.silence_threshold,
      max_recording_seconds: form.max_recording_seconds,
      save_audio: form.save_audio,
      dictionary_enabled: form.dictionary_enabled,
      bn_model: form.bn_model.trim(),
      general_model: form.general_model.trim(),
      compute_device: form.compute_device,
      compute_type: form.compute_type,
      beam_size: form.beam_size,
      llm_base_url: form.llm_base_url.trim(),
      llm_model: form.llm_model.trim(),
      llm_temperature: form.llm_temperature,
      llm_timeout_seconds: form.llm_timeout_seconds,
      system_prompt: form.system_prompt.trim(),
      custom_instruction: currentCustomInstruction
    }
    if (apiKey.trim()) patch.api_key = apiKey.trim()
    if (clearKey) patch.clear_api_key = true
    return patch
  }

  const persist = async (options: { quiet?: boolean } = {}): Promise<boolean> => {
    if (!isDirty && options.quiet === undefined) {
      notify('No changes to save.')
      return true
    }
    const patch = buildPatch()
    if (!patch) return false
    setSaving(true)
    setSaveError(null)
    try {
      await saveSettingsPatch(patch)
      setApiKey('')
      setClearKey(false)
      setSavedFlash(true)
      window.setTimeout(() => setSavedFlash(false), 1800)
      if (!options.quiet) notify('Settings saved.', 'success')
      await Promise.all([refreshModelStatus(), refreshDataSummary()])
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save settings.'
      setSaveError(message)
      if (!options.quiet) notify(message, 'error')
      return false
    } finally {
      setSaving(false)
    }
  }

  const saveAndTest = async (): Promise<void> => {
    setTesting(true)
    setTestError(null)
    setTestResult(null)
    try {
      const savedOk = await persist({ quiet: true })
      if (!savedOk) {
        setTestError('Save the enhancement settings before testing the connection.')
        return
      }
      const result = await api.testLLM()
      setTestResult(
        `Connected to ${result.provider} with ${result.model} in ${result.latency_ms} ms.${
          result.external ? ' The transcript will leave this device for this step.' : ''
        }`
      )
      notify('Enhancement connection is working.', 'success')
    } catch (error) {
      setTestError(error instanceof Error ? error.message : 'The connection test failed.')
    } finally {
      setTesting(false)
    }
  }

  const refreshModels = async (): Promise<void> => {
    setModelsRefreshing(true)
    await refreshModelStatus()
    setModelsRefreshing(false)
  }

  const applyNvidiaDefault = (): void => {
    if (!llmDefaults) return
    setForm((current) =>
      current
        ? {
            ...current,
            llm_base_url: llmDefaults.base_url,
            llm_model: llmDefaults.model
          }
        : current
    )
    setProviderModels([])
    setProviderModelsError(null)
    setTestResult(null)
    setTestError(null)
    setSaveError(null)
  }

  const loadProviderModels = async (): Promise<void> => {
    setProviderModelsLoading(true)
    setProviderModelsError(null)
    try {
      const saved = await persist({ quiet: true })
      if (!saved) {
        setProviderModelsError('Save the provider settings before loading models.')
        return
      }
      const response = await api.listLLMModels()
      setProviderModels(
        [...response.models].sort(
          (left, right) => Number(right.recommended) - Number(left.recommended)
        )
      )
      if (!response.models.length) {
        setProviderModelsError('No models were returned by this provider.')
      }
    } catch (error) {
      setProviderModelsError(
        error instanceof Error ? error.message : 'Could not load provider models.'
      )
    } finally {
      setProviderModelsLoading(false)
    }
  }

  const clearHistory = async (): Promise<void> => {
    setClearHistoryBusy(true)
    try {
      const result = await api.clearHistory()
      await refreshDataSummary()
      setClearHistoryOpen(false)
      notify(`${result.removed} ${result.removed === 1 ? 'note' : 'notes'} cleared.`, 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not clear history.', 'error')
    } finally {
      setClearHistoryBusy(false)
    }
  }

  if (!form || !settings) return <></>

  const usingNvidiaEndpoint = (() => {
    try {
      return new URL(form.llm_base_url).hostname.toLowerCase() === 'integrate.api.nvidia.com'
    } catch {
      return false
    }
  })()
  const usingNvidiaDefault =
    Boolean(llmDefaults) &&
    form.llm_base_url === llmDefaults?.base_url &&
    form.llm_model === llmDefaults?.model
  const providerModelOptions = providerModels.map((model) => ({
    value: model.id,
    label: model.recommended ? `${model.label} · recommended` : model.label || model.id,
    description:
      model.note ||
      (model.recommended
        ? 'Recommended NVIDIA free chat model.'
        : 'Provider model ID; this endpoint may be an embedding, safety or utility model.')
  }))
  if (!providerModelOptions.some((option) => option.value === form.llm_model)) {
    providerModelOptions.unshift({ value: form.llm_model, label: form.llm_model, description: '' })
  }

  const activeSensitivity =
    sensitivityOptions.reduce((closest, option) =>
      Math.abs(option.threshold - form.silence_threshold) <
      Math.abs(closest.threshold - form.silence_threshold)
        ? option
        : closest
    , sensitivityOptions[0]!).value
  const banglaPresets = modelPresets.filter((preset) => preset.kind === 'bangla')
  const generalPresets = modelPresets.filter((preset) => preset.kind === 'general')
  const bnPreset = banglaPresets.find((preset) => preset.repo === form.bn_model)
  const generalPreset = generalPresets.find((preset) => preset.repo === form.general_model)
  const bnStatus = presetStatus[form.bn_model]
  const generalStatus = presetStatus[form.general_model]
  const computeTypeFiltered = computeTypeOptions

  return (
    <div className="page-enter settings-page">
      <PageHeader
        title="Settings"
        subtitle="Tune how KothaFlow listens, recognizes, and structures your words."
        actions={
          <div className="page-header-group">
            <PrivacyBadge />
            {savedFlash && (
              <span className="saved-flash">
                <Check size={13} strokeWidth={2} aria-hidden="true" />
                Saved
              </span>
            )}
          </div>
        }
      />

      <div className="settings-layout">
        <nav className="settings-index" aria-label="Settings sections">
          <a href="#dictation" onClick={(event) => { event.preventDefault(); document.getElementById('dictation')?.scrollIntoView({ behavior: 'smooth' }) }}>Dictation</a>
          <a href="#microphone" onClick={(event) => { event.preventDefault(); document.getElementById('microphone')?.scrollIntoView({ behavior: 'smooth' }) }}>Microphone</a>
          <a href="#recognition" onClick={(event) => { event.preventDefault(); document.getElementById('recognition')?.scrollIntoView({ behavior: 'smooth' }) }}>Speech recognition</a>
          <a href="#enhancement" onClick={(event) => { event.preventDefault(); document.getElementById('enhancement')?.scrollIntoView({ behavior: 'smooth' }) }}>Prompt enhancement</a>
          <a href="#privacy" onClick={(event) => { event.preventDefault(); document.getElementById('privacy')?.scrollIntoView({ behavior: 'smooth' }) }}>Privacy & data</a>
          <a href="#about" onClick={(event) => { event.preventDefault(); document.getElementById('about')?.scrollIntoView({ behavior: 'smooth' }) }}>About</a>
        </nav>

        <div className="settings-sections">
          <Section
            id="dictation"
            icon={Activity}
            title="Dictation"
            description="How the global shortcut behaves and when a recording finishes on its own."
          >
            <SettingRow
              label="Shortcut behavior"
              description="Hold is push-to-talk: recording ends when you release. Toggle starts and stops with each press."
            >
              <div className="segment-control settings-segment">
                {(['hold', 'toggle'] as RecordingMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={classNames('segment', form.recording_mode === mode && 'is-selected')}
                    aria-pressed={form.recording_mode === mode}
                    onClick={() => update('recording_mode', mode)}
                  >
                    {mode === 'hold' ? 'Hold to talk' : 'Toggle'}
                  </button>
                ))}
              </div>
            </SettingRow>
            <SettingRow
              label="Default spoken language"
              description="Bangla and Banglish force Bengali recognition. Mixed and auto let the model decide."
            >
              <SelectMenu
                value={form.language_mode}
                options={languageOptions}
                onChange={(value) => update('language_mode', value)}
                align="right"
                ariaLabel="Default spoken language"
              />
            </SettingRow>
            <SettingRow
              label="Default prompt mode"
              description="The structure used for a new recording. You can change it in Studio at any time."
            >
              <SelectMenu
                value={form.prompt_mode}
                options={modeOptions}
                onChange={(value) => update('prompt_mode', value)}
                align="right"
                ariaLabel="Default prompt mode"
              />
            </SettingRow>
            <SettingRow
              label="Default output language"
              description="English and Bangla prompt modes always use their own language."
            >
              <SelectMenu
                value={form.output_language}
                options={outputOptions}
                onChange={(value) => update('output_language', value)}
                align="right"
                ariaLabel="Default output language"
              />
            </SettingRow>
            <SettingRow
              label="Floating recording overlay"
              description="Keep a small live widget above other windows while dictating."
            >
              <Toggle
                checked={form.overlay_enabled}
                onChange={(next) => update('overlay_enabled', next)}
                label="Show floating recording overlay"
              />
            </SettingRow>
            <SettingRow
              label="Stop after a pause"
              description="Finish automatically when you stop speaking. This prevents silent tails in the recording."
            >
              <Toggle
                checked={form.silence_auto_stop}
                onChange={(next) => update('silence_auto_stop', next)}
                label="Automatically stop after silence"
              />
            </SettingRow>
            <SettingRow
              label="Pause length"
              description={`Finish after ${(form.silence_duration_ms / 1000).toFixed(1)} seconds of quiet.`}
            >
              <div className="range-control">
                <input
                  type="range"
                  min={800}
                  max={6000}
                  step={100}
                  value={form.silence_duration_ms}
                  onChange={(event) => update('silence_duration_ms', Number(event.target.value))}
                  disabled={!form.silence_auto_stop}
                  aria-label="Pause length before stopping"
                />
                <span>{(form.silence_duration_ms / 1000).toFixed(1)}s</span>
              </div>
            </SettingRow>
            <SettingRow
              label="Microphone sensitivity"
              description="Raise this in a noisy room; lower it for a soft voice so speech is detected reliably."
            >
              <div className="segment-control settings-segment">
                {sensitivityOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={classNames('segment', activeSensitivity === option.value && 'is-selected')}
                    aria-pressed={activeSensitivity === option.value}
                    onClick={() => update('silence_threshold', option.threshold)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </SettingRow>
            <SettingRow
              label="Maximum length"
              description="Long recordings are stopped automatically, even if you keep speaking."
            >
              <label className="inline-field">
                <input
                  className="number-field"
                  type="number"
                  min={15}
                  max={900}
                  step={15}
                  aria-label="Maximum recording length in seconds"
                  value={form.max_recording_seconds}
                  onChange={(event) =>
                    update(
                      'max_recording_seconds',
                      Math.min(900, Math.max(15, Number(event.target.value) || 15))
                    )
                  }
                />
                <span>seconds</span>
              </label>
            </SettingRow>
            <SettingRow
              label="Use personal dictionary"
              description="Apply only the aliases you explicitly saved and guide prompt enhancement with your preferred spellings."
            >
              <Toggle
                checked={form.dictionary_enabled}
                onChange={(next) => update('dictionary_enabled', next)}
                label="Use personal dictionary"
              />
            </SettingRow>
          </Section>

          <Section
            id="microphone"
            icon={Mic2}
            title="Microphone"
            description="Choose the input KothaFlow should use. The system default follows Windows."
          >
            <SettingRow
              label="Input device"
              description={
                microphonesReady
                  ? 'The selected microphone is used for every new recording.'
                  : 'Allow microphone access to see device names on this device.'
              }
              stacked
            >
              <SelectMenu
                value={form.microphone_id}
                options={microphoneOptions}
                onChange={(value) => update('microphone_id', value)}
                align="right"
                ariaLabel="Microphone input device"
              />
              <div className="inline-actions">
                <button
                  className="button button-secondary button-small"
                  onClick={() => void enableMicrophoneLabels()}
                  disabled={micLoading}
                >
                  {micLoading ? <Spinner size={14} /> : <Headphones size={14} strokeWidth={1.8} aria-hidden="true" />}
                  Check microphones
                </button>
                {!microphonesReady && (
                  <span className="inline-hint">Windows may ask for permission.</span>
                )}
              </div>
              {micError && <div className="form-error">{micError}</div>}
            </SettingRow>
          </Section>

          <Section
            id="recognition"
            icon={ServerCog}
            title="Speech recognition"
            description="Local Faster-Whisper and Silero VAD. Models download once and stay in your app data."
          >
            <SettingRow
              label="Bengali speech model"
              description="Used for Bangla, Banglish, and mixed notes. A Bengali fine-tune is strongly recommended."
              stacked
            >
              <div className="model-field">
                <input
                  className="text-field code-field"
                  list="bn-model-presets"
                  value={form.bn_model}
                  onChange={(event) => update('bn_model', event.target.value)}
                  spellCheck={false}
                  aria-label="Bengali speech model repository"
                />
                <datalist id="bn-model-presets">
                  {banglaPresets.map((preset) => (
                    <option key={preset.repo} value={preset.repo}>
                      {preset.label}
                    </option>
                  ))}
                </datalist>
                <div className="model-meta">
                  <span className="model-name">{bnPreset?.label ?? 'Custom CTranslate2 model'}</span>
                  <span className={classNames('model-state', bnStatus?.cached && 'is-ready')}>
                    {bnStatus?.loaded
                      ? 'Loaded'
                      : bnStatus?.cached
                        ? `Ready on device${bnStatus.size_bytes ? ` · ${formatBytes(bnStatus.size_bytes)}` : ''}`
                        : 'Downloads on first use'}
                  </span>
                </div>
                {bnPreset?.note && <p className="field-hint">{bnPreset.note}</p>}
              </div>
            </SettingRow>

            <SettingRow
              label="General speech model"
              description="Used for English and auto-detected notes. Mixed notes use the Bengali model above."
              stacked
            >
              <div className="model-field">
                <input
                  className="text-field code-field"
                  list="general-model-presets"
                  value={form.general_model}
                  onChange={(event) => update('general_model', event.target.value)}
                  spellCheck={false}
                  aria-label="General speech model repository"
                />
                <datalist id="general-model-presets">
                  {generalPresets.map((preset) => (
                    <option key={preset.repo} value={preset.repo}>
                      {preset.label}
                    </option>
                  ))}
                </datalist>
                <div className="model-meta">
                  <span className="model-name">{generalPreset?.label ?? 'Custom CTranslate2 model'}</span>
                  <span className={classNames('model-state', generalStatus?.cached && 'is-ready')}>
                    {generalStatus?.loaded
                      ? 'Loaded'
                      : generalStatus?.cached
                        ? `Ready on device${generalStatus.size_bytes ? ` · ${formatBytes(generalStatus.size_bytes)}` : ''}`
                        : 'Downloads on first use'}
                  </span>
                </div>
                {generalPreset?.note && <p className="field-hint">{generalPreset.note}</p>}
              </div>
              <button
                className="text-action model-refresh"
                onClick={() => void refreshModels()}
                disabled={modelsRefreshing}
              >
                {modelsRefreshing ? (
                  <Spinner size={13} />
                ) : (
                  <RefreshCw size={13} strokeWidth={1.8} aria-hidden="true" />
                )}
                Refresh model status
              </button>
            </SettingRow>

            <SettingRow
              label="Compute device"
              description="CPU is the most reliable. CUDA requires the CUDA 12 and cuDNN 9 runtimes."
            >
              <SelectMenu
                value={form.compute_device}
                options={computeDeviceOptions}
                onChange={(value) => {
                  update('compute_device', value)
                  if (value === 'cpu' && ['float16', 'int8_float16'].includes(form.compute_type)) {
                    update('compute_type', 'int8')
                  }
                }}
                align="right"
                ariaLabel="Speech compute device"
              />
            </SettingRow>

            <SettingRow
              label="Compute precision"
              description="Int8 gives the best speed-to-accuracy balance on CPU."
            >
              <SelectMenu
                value={form.compute_type}
                options={computeTypeFiltered}
                onChange={(value) => update('compute_type', value)}
                align="right"
                ariaLabel="Speech compute precision"
              />
            </SettingRow>

            <SettingRow
              label="Beam size"
              description="Higher values can improve recognition but take longer. Five is a sensible default."
            >
              <label className="inline-field">
                <input
                  className="number-field"
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Speech recognition beam size"
                  value={form.beam_size}
                  onChange={(event) =>
                    update('beam_size', Math.min(10, Math.max(1, Number(event.target.value) || 5)))
                  }
                />
                <span>beams</span>
              </label>
            </SettingRow>
          </Section>

          <Section
            id="enhancement"
            icon={Sparkles}
            title="Prompt enhancement"
            description="The LLM engine reads the transcript and shapes it. Audio never leaves this device for enhancement."
          >
            <div className="builtin-provider-card">
              <span className="builtin-provider-icon">
                <Zap size={18} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <div className="builtin-provider-copy">
                <div className="builtin-provider-title">
                  <span>KothaFlow default</span>
                  <span className="builtin-tag">
                    {llmDefaults?.provider ?? 'NVIDIA'} · fastest tested
                  </span>
                </div>
                <strong>{llmDefaults?.label ?? 'Nemotron 3.5 Bolt'}</strong>
                <p>
                  {llmDefaults?.note ??
                    'The fastest tested free chat model for KothaFlow prompt enhancement.'}
                </p>
                <small>
                  {settings.api_key_source === 'builtin'
                    ? 'Built-in NVIDIA developer key is active.'
                    : settings.api_key_source === 'custom'
                      ? 'Your saved custom key overrides the built-in key.'
                      : 'A built-in NVIDIA key is included; add a custom key only if you prefer your own.'}{' '}
                  NVIDIA hosted developer endpoints are free for prototyping with rate limits;
                  production use requires an NVIDIA AI Enterprise license.
                </small>
              </div>
              <button
                className="button button-secondary button-small"
                onClick={applyNvidiaDefault}
                disabled={usingNvidiaDefault}
              >
                {usingNvidiaDefault ? 'Default selected' : 'Use fastest default'}
              </button>
            </div>

            <div className="engine-note">
              <span className="engine-note-icon">
                {settings.llm_external ? <ServerCog size={17} strokeWidth={1.7} aria-hidden="true" /> : <LockKeyhole size={17} strokeWidth={1.7} aria-hidden="true" />}
              </span>
              <div>
                <strong>{settings.llm_provider}</strong>
                <p>
                  {settings.llm_external
                    ? 'External service. Only the raw transcript is sent, never audio. Every enhancement run is a separate network request.'
                    : 'Local or loopback endpoint. No transcript leaves this machine for enhancement.'}
                </p>
              </div>
            </div>

            <SettingRow
              label="API base URL"
              description="Defaults to NVIDIA's OpenAI-compatible NIM endpoint. You can use DeepSeek, OpenAI, OpenRouter or a local server instead."
              stacked
            >
              <input
                className="text-field code-field"
                value={form.llm_base_url}
                onChange={(event) => update('llm_base_url', event.target.value)}
                placeholder="https://integrate.api.nvidia.com/v1"
                spellCheck={false}
                inputMode="url"
                aria-label="Prompt enhancement API base URL"
              />
              {!usingNvidiaEndpoint && (
                <span className="inline-hint">
                  The built-in key only applies to NVIDIA&apos;s endpoint. A custom key is
                  required for other remote providers.
                </span>
              )}
            </SettingRow>

            <SettingRow
              label="Model"
              description="The exact model ID expected by the provider. KothaFlow defaults to a fast free NVIDIA model."
              stacked
            >
              <input
                className="text-field code-field"
                value={form.llm_model}
                onChange={(event) => update('llm_model', event.target.value)}
                placeholder="nvidia/nemotron-3.5-bolt-e4b"
                spellCheck={false}
                aria-label="Prompt enhancement model"
              />
              {usingNvidiaEndpoint && llmRecommendedModels.length > 0 && (
                <div className="recommended-models">
                  <span className="field-label">Recommended free chat models</span>
                  <div className="model-chip-row">
                    {llmRecommendedModels.map((model) => (
                      <button
                        key={model.id}
                        type="button"
                        className={classNames(
                          'model-chip',
                          form.llm_model === model.id && 'is-selected'
                        )}
                        title={model.note}
                        onClick={() => update('llm_model', model.id)}
                      >
                        {model.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </SettingRow>

            <SettingRow
              label="Provider model catalog"
              description="Load the model IDs currently exposed by the saved provider. NVIDIA Developer Program hosted models are free to prototype, with rate limits."
              stacked
            >
              <div className="inline-actions">
                <button
                  className="button button-secondary button-small"
                  onClick={() => void loadProviderModels()}
                  disabled={providerModelsLoading || saving}
                >
                  {providerModelsLoading ? (
                    <Spinner size={14} />
                  ) : (
                    <RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />
                  )}
                  Save & load available models
                </button>
                {providerModels.length > 0 && (
                  <span className="inline-hint">{providerModels.length} models loaded</span>
                )}
              </div>
              {providerModelsError && <div className="form-error">{providerModelsError}</div>}
              {providerModels.length > 0 && (
                <SelectMenu
                  label="Choose a provider model"
                  value={form.llm_model}
                  options={providerModelOptions}
                  onChange={(value) => update('llm_model', value)}
                  align="left"
                  className="provider-model-select"
                />
              )}
              <span className="inline-hint">
                Some provider IDs are embedding, safety or utility models rather than chat models.
                Test a model after selecting it.
              </span>
            </SettingRow>

            <SettingRow
              label="API key"
              description="A built-in NVIDIA developer key is included for the default provider. A key you save here overrides it and is stored in Windows Credential Manager."
              stacked
            >
              <div className="secret-field">
                <KeyRound size={16} strokeWidth={1.8} aria-hidden="true" />
                <input
                  className="text-field code-field"
                  type="password"
                  autoComplete="off"
                  aria-label="Prompt enhancement API key"
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value)
                    if (event.target.value) setClearKey(false)
                    setTestResult(null)
                    setTestError(null)
                  }}
                  placeholder={
                    settings.api_key_source === 'builtin'
                      ? 'Built-in NVIDIA key active — paste a custom key to override'
                      : settings.api_key_source === 'custom'
                        ? 'Custom key saved — enter a new key to replace it'
                        : 'Paste your API key'
                  }
                  disabled={!settings.secure_storage_available && !clearKey}
                />
              </div>
              <div className="inline-actions">
                {settings.custom_key_saved && !clearKey ? (
                  <button
                    className="text-action muted-action"
                    onClick={() => {
                      setApiKey('')
                      setClearKey(true)
                    }}
                    type="button"
                  >
                    Remove saved custom key
                  </button>
                ) : settings.custom_key_saved && clearKey ? (
                  <button
                    className="text-action"
                    type="button"
                    onClick={() => setClearKey(false)}
                  >
                    Keep saved key
                  </button>
                ) : settings.api_key_source === 'builtin' ? (
                  <span className="inline-hint">
                    Built-in NVIDIA developer key active. Save a custom key to override it.
                  </span>
                ) : (
                  <span className="inline-hint">
                    Remote endpoints require a key. Local endpoints may run without one.
                  </span>
                )}
                {!settings.secure_storage_available && (
                  <span className="inline-error">
                    Secure storage is unavailable. A key cannot be saved safely.
                  </span>
                )}
              </div>
              {clearKey && (
                <span className="inline-hint is-warning">
                  The custom key will be removed when you save. On NVIDIA&apos;s endpoint, the
                  built-in key takes over.
                </span>
              )}
              {settings.builtin_key_available && !usingNvidiaEndpoint && (
                <span className="inline-hint">
                  The built-in key is only used with the NVIDIA endpoint above.
                </span>
              )}
            </SettingRow>

            <div className="test-row">
              <div className="test-copy">
                <span className="setting-label">Connection</span>
                <p>Save the current endpoint, then make one small test request.</p>
              </div>
              <button
                className="button button-secondary button-small"
                onClick={() => void saveAndTest()}
                disabled={testing || saving}
              >
                {testing ? <Spinner size={14} /> : <ServerCog size={14} strokeWidth={1.8} aria-hidden="true" />}
                Save & test
              </button>
            </div>
            {testResult && (
              <div className="test-result is-success">
                <Check size={15} strokeWidth={2} aria-hidden="true" />
                {testResult}
              </div>
            )}
            {testError && (
              <div className="test-result is-error">
                <CircleAlert size={15} strokeWidth={1.8} aria-hidden="true" />
                {testError}
              </div>
            )}

            <details className="advanced-panel">
              <summary>
                <span>
                  Enhancement controls
                  <small>Temperature, timeout and the system prompt</small>
                </span>
                <ChevronDown size={16} strokeWidth={1.8} aria-hidden="true" />
              </summary>
              <div className="advanced-body">
                <SettingRow
                  label="Creativity"
                  description="Lower is more faithful. KothaFlow should not embellish requirements."
                >
                  <div className="range-control">
                    <input
                      type="range"
                      min={0}
                      max={0.8}
                      step={0.05}
                      aria-label="Prompt enhancement creativity"
                      value={form.llm_temperature}
                      onChange={(event) => update('llm_temperature', Number(event.target.value))}
                    />
                    <span>{form.llm_temperature.toFixed(2)}</span>
                  </div>
                </SettingRow>
                <SettingRow
                  label="Request timeout"
                  description="Seconds to wait for the LLM before returning the transcript safely."
                >
                  <label className="inline-field">
                    <input
                      className="number-field"
                      type="number"
                      min={20}
                      max={240}
                      step={10}
                      aria-label="Prompt enhancement request timeout in seconds"
                      value={form.llm_timeout_seconds}
                      onChange={(event) =>
                        update(
                          'llm_timeout_seconds',
                          Math.min(240, Math.max(20, Number(event.target.value) || 90))
                        )
                      }
                    />
                    <span>seconds</span>
                  </label>
                </SettingRow>
                <div className="prompt-editor-setting">
                  <div className="prompt-editor-heading">
                    <div>
                      <span className="setting-label">System prompt</span>
                      <p>
                        The core transformation contract. Mode-specific output rules are added
                        separately, along with a non-negotiable preservation guard.
                      </p>
                    </div>
                    <button
                      className="text-action"
                      onClick={() => update('system_prompt', defaultSystemPrompt)}
                    >
                      <RotateCcw size={13} strokeWidth={1.8} aria-hidden="true" />
                      Restore default
                    </button>
                  </div>
                  <textarea
                    className="system-prompt-editor"
                    value={form.system_prompt}
                    onChange={(event) => update('system_prompt', event.target.value)}
                    spellCheck={false}
                    aria-label="Enhancement system prompt"
                  />
                </div>
              </div>
            </details>
          </Section>

          <Section
            id="privacy"
            icon={ShieldCheck}
            title="Privacy & data"
            description="KothaFlow is local-first. You decide what is retained and when an API is used."
          >
            <SettingRow
              label="Retain original audio"
              description="Save the source WAV with each history entry. Off by default. You can still keep transcripts and prompts."
            >
              <Toggle
                checked={form.save_audio}
                onChange={(next) => update('save_audio', next)}
                label="Retain original audio in history"
              />
            </SettingRow>
            <div className="privacy-facts">
              <div className="privacy-fact">
                <Volume2 size={16} strokeWidth={1.8} aria-hidden="true" />
                <div>
                  <strong>Audio processing</strong>
                  <p>Faster-Whisper and Silero VAD run on this device. Audio is never uploaded.</p>
                </div>
              </div>
              <div className="privacy-fact">
                <ServerCog size={16} strokeWidth={1.8} aria-hidden="true" />
                <div>
                  <strong>Prompt enhancement</strong>
                  <p>
                    {settings.llm_external
                      ? `Only the transcript is sent to ${settings.llm_provider}. Choose Raw mode to avoid the call.`
                      : 'Uses your configured local endpoint. No external API is contacted.'}
                  </p>
                </div>
              </div>
              <div className="privacy-fact">
                <KeyRound size={16} strokeWidth={1.8} aria-hidden="true" />
                <div>
                  <strong>Credentials</strong>
                  <p>API keys live in Windows Credential Manager, not the database.</p>
                </div>
              </div>
            </div>
            <div className="data-row">
              <div>
                <span className="setting-label">Local data</span>
                <p>
                  {dataSummary
                    ? `${dataSummary.history_count} notes · ${dataSummary.audio_count} recordings · ${dataSummary.dictionary_count} dictionary terms`
                    : 'Local history and dictionary'}
                </p>
                <code className="data-path">{dataSummary?.data_dir || appInfo?.dataDir || ''}</code>
              </div>
              <div className="inline-actions">
                <button
                  className="button button-secondary button-small"
                  onClick={() => void window.kothaflow.shell.openDataFolder()}
                >
                  Open folder
                </button>
                <button
                  className="button button-secondary button-small danger-text"
                  onClick={() => setClearHistoryOpen(true)}
                  disabled={!dataSummary?.history_count}
                >
                  <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                  Clear history
                </button>
              </div>
            </div>
          </Section>

          <Section
            id="about"
            icon={ShieldCheck}
            title="About KothaFlow"
            description="Bangla-first dictation and prompt shaping for Windows."
          >
            <div className="about-grid">
              <div>
                <span className="about-label">Version</span>
                <span>{appInfo?.version ?? '1.0.0'}</span>
              </div>
              <div>
                <span className="about-label">Shortcuts</span>
                <span>
                  {appInfo?.shortcuts.record ?? 'Ctrl+Shift+Space'} to dictate ·{' '}
                  {appInfo?.shortcuts.cancel ?? 'Ctrl+Shift+X'} to cancel
                </span>
              </div>
              <div>
                <span className="about-label">Background behavior</span>
                <span>The close button keeps KothaFlow in the tray. Quit from the tray menu.</span>
              </div>
              <div>
                <span className="about-label">Privacy</span>
                <span>Local speech recognition · API keys protected by Windows.</span>
              </div>
            </div>
            {!appInfo?.hotkeysRegistered && (
              <div className="form-error">
                Windows did not let KothaFlow reserve one of its global shortcuts. Another app may
                already be using Ctrl+Shift+Space or Ctrl+Shift+X.
              </div>
            )}
          </Section>

          <div className="settings-savebar">
            <div>
              {saveError ? (
                <span className="inline-error">{saveError}</span>
              ) : (
                <span className="settings-save-state">
                  {isDirty ? 'Unsaved changes' : 'All changes saved'}
                </span>
              )}
            </div>
            <div className="inline-actions">
              <button
                className="button button-secondary"
                onClick={() => {
                  if (settings) setForm(settingsToForm(settings))
                  setApiKey('')
                  setClearKey(false)
                  setSaveError(null)
                  setTestError(null)
                  setTestResult(null)
                }}
                disabled={!isDirty || saving}
              >
                Discard
              </button>
              <button
                className="button button-primary"
                onClick={() => void persist()}
                disabled={saving || !isDirty}
              >
                {saving ? <Spinner size={14} /> : <Save size={14} strokeWidth={1.8} aria-hidden="true" />}
                Save settings
              </button>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={clearHistoryOpen}
        title="Clear local history?"
        description={`This permanently removes ${dataSummary?.history_count ?? 0} notes and any retained audio. Dictionary terms and settings are kept.`}
        confirmLabel="Clear history"
        destructive
        busy={clearHistoryBusy}
        onClose={() => setClearHistoryOpen(false)}
        onConfirm={() => void clearHistory()}
      />
    </div>
  )
}
