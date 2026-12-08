import {
  ArrowDownToLine,
  AudioLines,
  CircleAlert,
  ClipboardPaste,
  Copy,
  Mic,
  RefreshCw,
  Redo2,
  Settings2,
  Sparkles,
  Square,
  Undo2
} from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import { PrivacyBadge } from '../components/PrivacyBadge'
import { SelectMenu } from '../components/SelectMenu'
import { Spinner } from '../components/Spinner'
import { Waveform } from '../components/Waveform'
import {
  LANGUAGE_LABELS,
  OUTPUT_LANGUAGE_LABELS,
  PROMPT_MODE_LABELS,
  STAGE_LABELS,
  classNames,
  formatDuration,
  wordCount
} from '../lib/format'
import { useAppStore } from '../store/app'
import type {
  LanguageMode,
  OutputLanguage,
  PromptMode,
  PublicAppSettings
} from '@shared/types'

function statusLabel(state: string): string {
  switch (state) {
    case 'starting':
      return 'Opening microphone'
    case 'recording':
      return 'Recording'
    case 'processing':
      return 'Processing'
    case 'ready':
      return 'Prompt ready'
    case 'partial':
      return 'Needs attention'
    case 'error':
      return 'Needs attention'
    default:
      return 'Ready'
  }
}

function Stage({
  settings,
  recordingState,
  durationMs,
  levels,
  job,
  languageMode,
  processingMessage,
  micDeviceLabel
}: {
  settings: PublicAppSettings
  recordingState: string
  durationMs: number
  levels: number[]
  job: ReturnType<typeof useAppStore.getState>['job']
  languageMode: LanguageMode
  processingMessage: string
  micDeviceLabel: string | null
}): React.JSX.Element {
  const startRecording = useAppStore((state) => state.startRecording)
  const stopRecording = useAppStore((state) => state.stopRecording)
  const cancelCurrent = useAppStore((state) => state.cancelCurrent)
  const isRecording = recordingState === 'recording'
  const isStarting = recordingState === 'starting'
  const isProcessing = recordingState === 'processing'
  const isBusy = isStarting || isProcessing
  const headline =
    isRecording
      ? 'Listening.'
      : isStarting
        ? 'One moment.'
        : isProcessing
          ? job?.message || processingMessage || 'Working through your note.'
          : recordingState === 'ready'
            ? 'Your prompt is ready.'
            : recordingState === 'partial'
              ? 'The transcript is safe.'
              : recordingState === 'error'
                ? 'That note needs another look.'
                : 'Say it naturally.'
  const subline =
    isRecording
      ? settings.recording_mode === 'hold'
        ? 'Keep talking, then release the shortcut to finish.'
        : 'Speak naturally. Use the button or shortcut again to stop.'
      : isStarting
        ? 'Connecting to your microphone.'
        : isProcessing
          ? 'Local transcription runs first. Prompt structure comes next.'
          : recordingState === 'ready'
            ? 'Review the result, refine a line, then send it on.'
            : recordingState === 'partial'
              ? 'Edit the transcript or retry the prompt step below.'
              : recordingState === 'error'
                ? 'Check the message below. Nothing is sent unless you retry.'
                : 'Talk through the feature, the fix, the idea. Bangla, Banglish, or English.'

  const modeHint = settings.recording_mode === 'hold' ? 'Hold to talk' : 'Press to toggle'
  const stageLabel = statusLabel(recordingState)
  const displayDuration = isRecording || recordingState === 'ready' || recordingState === 'partial'
    ? durationMs
    : 0

  const onRecord = (): void => {
    if (isRecording) void stopRecording()
    else if (isBusy) void cancelCurrent()
    else void startRecording()
  }

  return (
    <section className={classNames('record-stage', isRecording && 'is-live', isBusy && 'is-processing')}>
      <div className="stage-topline">
        <span className="stage-status" role="status" aria-label={`Status: ${stageLabel}`}>
          <span className={classNames('status-dot', isRecording && 'is-live')} aria-hidden="true" />
          <span>{stageLabel}</span>
        </span>
        <div className="stage-shortcut">
          <span>{modeHint}</span>
          <span className="stage-shortcut-divider" aria-hidden="true" />
          <kbd>Ctrl</kbd>
          <span className="plus">+</span>
          <kbd>Shift</kbd>
          <span className="plus">+</span>
          <kbd>Space</kbd>
        </div>
      </div>

      <div className="stage-main">
        <div className="stage-copy">
          <div className="stage-kicker">
            {settings.llm_external && settings.has_api_key ? (
              <>
                <Sparkles size={14} strokeWidth={1.8} aria-hidden="true" />
                Bangla voice to prompt
              </>
            ) : (
              <>
                <AudioLines size={14} strokeWidth={1.8} aria-hidden="true" />
                Bangla voice to prompt
              </>
            )}
          </div>
          <h2>{headline}</h2>
          <p>{subline}</p>
          <p className="stage-bangla" lang="bn">
            বাংলায় বলুন। ইংরেজিতে হোক বা মিশিয়ে — যা স্বাভাবিক লাগে।
          </p>
        </div>

        <div className="record-zone">
          <div className={classNames('record-rings', isRecording && 'is-live')} aria-hidden="true">
            <span />
            <span />
          </div>
          <button
            className={classNames('record-button', isRecording && 'is-stop', isBusy && 'is-busy')}
            onClick={onRecord}
            aria-label={
              isRecording
                ? 'Stop recording'
                : isBusy
                  ? 'Cancel current note'
                  : 'Start recording'
            }
            title={isRecording ? 'Stop recording' : isBusy ? 'Cancel' : 'Start recording'}
          >
            {isRecording ? (
              <Square size={24} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            ) : isBusy ? (
              <Spinner size={24} />
            ) : (
              <Mic size={28} strokeWidth={1.6} aria-hidden="true" />
            )}
          </button>
          <div className="record-timer" aria-live="off">
            {formatDuration(displayDuration)}
          </div>
          <div className="record-caption">
            {isRecording
              ? micDeviceLabel || 'Microphone live'
              : isBusy
                ? 'Click to cancel'
                : 'Click, or use the shortcut'}
          </div>
        </div>
      </div>

      <div className="stage-wave-row">
        <div className="stage-language">
          <span className="language-dot" aria-hidden="true" />
          {LANGUAGE_LABELS[languageMode]}
        </div>
        <Waveform
          levels={isRecording ? levels : levels.length ? new Array(levels.length).fill(0) : []}
          tone="dark"
          className="stage-wave"
        />
        <div className="stage-privacy">
          {job?.external_service ? `${job.external_service} enhancement` : 'Audio stays local'}
        </div>
      </div>
    </section>
  )
}

function PromptControls({
  disabled,
  mode,
  languageMode,
  outputLanguage,
  customInstruction,
  processing,
  canRegenerate
}: {
  disabled: boolean
  mode: PromptMode
  languageMode: LanguageMode
  outputLanguage: OutputLanguage
  customInstruction: string
  processing: boolean
  canRegenerate: boolean
}): React.JSX.Element {
  const promptModes = useAppStore((state) => state.promptModes)
  const setMode = useAppStore((state) => state.setMode)
  const setLanguageMode = useAppStore((state) => state.setLanguageMode)
  const setOutputLanguage = useAppStore((state) => state.setOutputLanguage)
  const setCustomInstruction = useAppStore((state) => state.setCustomInstruction)
  const regenerate = useAppStore((state) => state.regenerate)

  const modeOptions = (
    promptModes.length
      ? promptModes
      : (Object.keys(PROMPT_MODE_LABELS) as PromptMode[]).map((id) => ({
          id,
          label: PROMPT_MODE_LABELS[id],
          description: ''
        }))
  ).map((option) => ({
    value: option.id,
    label: option.label,
    description: option.description || undefined
  }))

  const languageOptions = (Object.keys(LANGUAGE_LABELS) as LanguageMode[]).map((value) => ({
    value,
    label: LANGUAGE_LABELS[value]
  }))

  const forcedOutput = mode === 'english' ? 'en' : mode === 'bangla' ? 'bn' : null
  const customMissing = mode === 'custom' && !customInstruction.trim()

  return (
    <div className="control-stack">
      <section className="prompt-controls" aria-label="Prompt settings">
        <div className="control-group spoken-control">
          <SelectMenu
            label="Spoken language"
            value={languageMode}
            options={languageOptions}
            onChange={setLanguageMode}
            disabled={disabled}
            variant="inline"
            ariaLabel="Spoken language"
          />
        </div>
        <span className="control-divider" aria-hidden="true" />
        <div className="control-group mode-control">
          <SelectMenu
            label="Prompt mode"
            value={mode}
            options={modeOptions}
            onChange={setMode}
            disabled={disabled}
            variant="inline"
            ariaLabel="Prompt mode"
          />
        </div>
        <span className="control-divider" aria-hidden="true" />
        <div className="control-group output-control">
          <span className="field-label">Output language</span>
          <div className="segment-control" aria-label="Output language">
            {(['auto', 'en', 'bn'] as OutputLanguage[]).map((language) => {
              const selected = forcedOutput ? forcedOutput === language : outputLanguage === language
              return (
                <button
                  key={language}
                  type="button"
                  className={classNames('segment', selected && 'is-selected')}
                  aria-pressed={selected}
                  disabled={disabled || Boolean(forcedOutput)}
                  onClick={() => setOutputLanguage(language)}
                >
                  {OUTPUT_LANGUAGE_LABELS[language]}
                </button>
              )
            })}
          </div>
        </div>
        <div className="control-actions">
          <button
            className="button button-dark button-regenerate"
            onClick={() => void regenerate()}
            disabled={disabled || !canRegenerate || customMissing}
            title={
              customMissing
                ? 'Add a custom instruction first'
                : 'Regenerate with the current mode'
            }
          >
            {processing ? (
              <Spinner size={15} />
            ) : (
              <RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />
            )}
            <span>Regenerate</span>
          </button>
        </div>
      </section>

      {mode === 'custom' && (
        <label className="custom-instruction">
          <span className="custom-instruction-label">
            Custom instruction
            <span>Formatting and style only. Technical details stay intact.</span>
          </span>
          <input
            className="text-field"
            value={customInstruction}
            onChange={(event) => setCustomInstruction(event.target.value)}
            placeholder="e.g. Make this a concise implementation brief with acceptance criteria."
            disabled={disabled}
            maxLength={4000}
          />
          {customMissing && (
            <span className="field-hint is-warning">Add an instruction to generate this mode.</span>
          )}
        </label>
      )}
    </div>
  )
}

function CopyButton({
  text,
  label = 'Copy'
}: {
  text: string
  label?: string
}): React.JSX.Element {
  const notify = useAppStore((state) => state.notify)
  const copy = async (): Promise<void> => {
    if (!text.trim()) return
    try {
      await window.kothaflow.clipboard.writeText(text)
      notify('Copied to the clipboard.', 'success')
    } catch {
      notify('Could not copy to the clipboard.', 'error')
    }
  }
  return (
    <button
      className="icon-button"
      onClick={() => void copy()}
      disabled={!text.trim()}
      aria-label={`${label} text`}
      title={`${label} text`}
    >
      <Copy size={15} strokeWidth={1.8} aria-hidden="true" />
    </button>
  )
}

function StatusNotice({
  state,
  errorCode,
  errorMessage
}: {
  state: string
  errorCode: string | null
  errorMessage: string | null
}): React.JSX.Element | null {
  const setView = useAppStore((app) => app.setView)
  const regenerate = useAppStore((app) => app.regenerate)
  const startRecording = useAppStore((app) => app.startRecording)
  const canRetry = useAppStore((app) => Boolean(app.transcript.trim()))
  if (state !== 'partial' && state !== 'error') return null
  const isConfigError = [
    'llm_not_configured',
    'llm_auth_error',
    'secure_storage_error',
    'custom_instruction_required'
  ].includes(errorCode ?? '')
  const isMicrophoneError = (errorCode ?? '').startsWith('microphone')
  const title =
    state === 'partial'
      ? 'Transcription saved. The prompt step needs attention.'
      : isMicrophoneError
        ? 'The microphone needs attention.'
        : 'This note could not finish.'
  return (
    <div className="status-notice" role="alert">
      <span className="notice-icon" aria-hidden="true">
        <CircleAlert size={17} strokeWidth={1.8} />
      </span>
      <div className="notice-body">
        <strong>{title}</strong>
        <p>{errorMessage || 'Try again in a moment.'}</p>
      </div>
      <div className="notice-actions">
        {isConfigError && (
          <button className="button button-secondary button-small" onClick={() => setView('settings')}>
            <Settings2 size={14} strokeWidth={1.8} aria-hidden="true" />
            Open settings
          </button>
        )}
        {isMicrophoneError ? (
          <button
            className="button button-secondary button-small"
            onClick={() => void startRecording()}
          >
            <Mic size={14} strokeWidth={1.8} aria-hidden="true" />
            Try again
          </button>
        ) : (
          <button
            className="button button-secondary button-small"
            onClick={() => void regenerate()}
            disabled={!canRetry}
          >
            <RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />
            Retry prompt
          </button>
        )}
      </div>
    </div>
  )
}

function EmptyTranscript({ state }: { state: string }): React.JSX.Element {
  return (
    <div className="panel-empty">
      <span className="empty-icon">
        {state === 'processing' ? <Spinner size={20} /> : <AudioLines size={20} strokeWidth={1.7} />}
      </span>
      <div>
        <strong>{state === 'processing' ? 'Listening for words' : 'Your words will land here'}</strong>
        <p>
          {state === 'processing'
            ? 'Live text appears as the local speech engine recognizes it.'
            : 'Record a note and the original transcription appears in this panel.'}
        </p>
      </div>
    </div>
  )
}

function PromptEmpty({
  state,
  mode,
  llmReady,
  currentStage,
  errorCode
}: {
  state: string
  mode: PromptMode
  llmReady: boolean
  currentStage: string | undefined
  errorCode: string | null
}): React.JSX.Element {
  const setView = useAppStore((app) => app.setView)
  const processing = state === 'processing'
  if (mode !== 'raw' && !llmReady) {
    return (
      <div className="panel-empty">
        <span className="empty-icon">
          <Sparkles size={20} strokeWidth={1.7} />
        </span>
        <div>
          <strong>Connect a prompt model</strong>
          <p>
            Raw transcription works now. Add a DeepSeek key or a local OpenAI-compatible endpoint
            to structure the prompt.
          </p>
          <button className="text-action" onClick={() => setView('settings')}>
            Set up enhancement
            <ArrowDownToLine size={13} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </div>
    )
  }
  if (processing) {
    return (
      <div className="panel-empty">
        <span className="empty-icon">
          <Spinner size={20} />
        </span>
        <div>
          <strong>{currentStage ? STAGE_LABELS[currentStage as keyof typeof STAGE_LABELS] : 'Structuring your prompt'}</strong>
          <p>The prompt will appear here as soon as the local engine has a result.</p>
        </div>
      </div>
    )
  }
  if (errorCode) {
    return (
      <div className="panel-empty">
        <span className="empty-icon">
          <CircleAlert size={20} strokeWidth={1.7} />
        </span>
        <div>
          <strong>The transcript is intact</strong>
          <p>Retry the prompt step above. No requirements were invented or lost.</p>
        </div>
      </div>
    )
  }
  return (
    <div className="panel-empty">
      <span className="empty-icon">
        <Sparkles size={20} strokeWidth={1.7} />
      </span>
      <div>
        <strong>One clear, structured prompt</strong>
        <p>
          Thought, requirements and constraints are organized here — ready to copy or paste into
          the app you are working in.
        </p>
      </div>
    </div>
  )
}

export function StudioPage(): React.JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const recordingState = useAppStore((state) => state.recordingState)
  const job = useAppStore((state) => state.job)
  const transcript = useAppStore((state) => state.transcript)
  const prompt = useAppStore((state) => state.prompt)
  const mode = useAppStore((state) => state.mode)
  const outputLanguage = useAppStore((state) => state.outputLanguage)
  const languageMode = useAppStore((state) => state.languageMode)
  const transcriptLanguageMode = useAppStore((state) => state.transcriptLanguageMode)
  const customInstruction = useAppStore((state) => state.customInstruction)
  const durationMs = useAppStore((state) => state.durationMs)
  const levels = useAppStore((state) => state.levels)
  const processingMessage = useAppStore((state) => state.processingMessage)
  const micDeviceLabel = useAppStore((state) => state.micDeviceLabel)
  const errorCode = useAppStore((state) => state.errorCode)
  const errorMessage = useAppStore((state) => state.errorMessage)
  const promptUndo = useAppStore((state) => state.promptUndo)
  const promptRedo = useAppStore((state) => state.promptRedo)
  const promptMeta = useAppStore((state) => state.promptMeta)
  const editPrompt = useAppStore((state) => state.editPrompt)
  const undoPrompt = useAppStore((state) => state.undoPrompt)
  const redoPrompt = useAppStore((state) => state.redoPrompt)
  const copyPrompt = useAppStore((state) => state.copyPrompt)
  const pastePrompt = useAppStore((state) => state.pastePrompt)
  const regenerate = useAppStore((state) => state.regenerate)

  if (!settings) return <></>

  const busy = ['starting', 'recording', 'processing'].includes(recordingState)
  const hasPrompt = Boolean(prompt.trim())
  const hasTranscript = Boolean(transcript.trim())
  const processingJob = recordingState === 'processing'
  const regenerateProcessing = processingJob && job?.kind === 'enhance'
  const effectiveOutput = mode === 'english' ? 'en' : mode === 'bangla' ? 'bn' : outputLanguage
  const promptSettingsChanged =
    hasPrompt &&
    Boolean(promptMeta) &&
    (promptMeta?.mode !== mode ||
      (mode !== 'raw' && promptMeta?.outputLanguage !== effectiveOutput) ||
      (mode === 'custom' &&
        promptMeta?.mode === 'custom' &&
        promptMeta.customInstruction !== customInstruction.trim()))
  const displayedPromptMode = promptMeta?.mode ?? mode

  return (
    <div className="studio-page page-enter">
      <PageHeader
        title="Studio"
        subtitle="Speak it in Bangla, Banglish, or English. Leave with a prompt that holds the detail."
        actions={<PrivacyBadge />}
      />

      <Stage
        settings={settings}
        recordingState={recordingState}
        durationMs={durationMs}
        levels={levels}
        job={job}
        languageMode={languageMode}
        processingMessage={processingMessage}
        micDeviceLabel={micDeviceLabel}
      />

      <PromptControls
        disabled={busy}
        mode={mode}
        languageMode={languageMode}
        outputLanguage={outputLanguage}
        customInstruction={customInstruction}
        processing={Boolean(regenerateProcessing)}
        canRegenerate={hasTranscript && !busy}
      />

      <StatusNotice state={recordingState} errorCode={errorCode} errorMessage={errorMessage} />

      <div className="prompt-grid">
        <section className="prompt-panel" aria-labelledby="original-title">
          <header className="panel-header">
            <div className="panel-title-group">
              <span className="panel-kicker">Original</span>
              <h3 id="original-title">What KothaFlow heard</h3>
            </div>
            <div className="panel-header-actions">
              <span className="meta-chip">
                {LANGUAGE_LABELS[transcriptLanguageMode ?? languageMode]}
              </span>
              <CopyButton text={transcript} label="Copy original" />
            </div>
          </header>
          <div className="panel-body">
            {hasTranscript ? (
              <textarea
                className="transcript-editor"
                value={transcript}
                readOnly
                aria-label="Original transcription"
                spellCheck={false}
              />
            ) : (
              <EmptyTranscript state={recordingState} />
            )}
          </div>
          <footer className="panel-footer">
            <span>{wordCount(transcript)} words</span>
            <span className="footer-dot" aria-hidden="true" />
            <span>{formatDuration(durationMs)}</span>
            <span className="footer-spacer" />
            <span className="footer-note">
              {hasTranscript ? 'Local speech recognition' : 'Nothing recorded yet'}
            </span>
          </footer>
        </section>

        <section className="prompt-panel prompt-panel-output" aria-labelledby="prompt-title">
          <header className="panel-header">
            <div className="panel-title-group">
              <span className="panel-kicker">Enhanced</span>
              <h3 id="prompt-title">
                The prompt
                <span className="panel-mode-tag">{PROMPT_MODE_LABELS[displayedPromptMode]}</span>
              </h3>
            </div>
            <div className="panel-header-actions">
              {promptSettingsChanged && (
                <button
                  className="panel-regenerate-note"
                  onClick={() => void regenerate()}
                  disabled={busy}
                  title="The selected mode or language changed. Regenerate to apply it."
                >
                  <RefreshCw size={12} strokeWidth={1.8} aria-hidden="true" />
                  Regenerate to apply
                </button>
              )}
              <button
                className="icon-button"
                onClick={undoPrompt}
                disabled={!promptUndo.length || busy}
                aria-label="Undo prompt edit"
                title="Undo"
              >
                <Undo2 size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                className="icon-button"
                onClick={redoPrompt}
                disabled={!promptRedo.length || busy}
                aria-label="Redo prompt edit"
                title="Redo"
              >
                <Redo2 size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="panel-body">
            {hasPrompt ? (
              <textarea
                className="prompt-editor"
                value={prompt}
                onChange={(event) => editPrompt(event.target.value)}
                aria-label="Enhanced prompt"
                spellCheck={false}
              />
            ) : (
              <PromptEmpty
                state={recordingState}
                mode={mode}
                llmReady={settings.llm_ready || mode === 'raw'}
                currentStage={job?.stage}
                errorCode={errorCode}
              />
            )}
          </div>
          <footer className="panel-footer panel-footer-actions">
            <span>{wordCount(prompt)} words</span>
            <span className="footer-spacer" />
            <button
              className="button button-secondary button-small"
              onClick={() => void pastePrompt()}
              disabled={!hasPrompt || busy}
              title="Copy and paste into the app you were just using"
            >
              <ClipboardPaste size={15} strokeWidth={1.8} aria-hidden="true" />
              Paste to app
            </button>
            <button
              className="button button-primary button-small"
              onClick={() => void copyPrompt()}
              disabled={!hasPrompt || busy}
            >
              <Copy size={15} strokeWidth={1.8} aria-hidden="true" />
              Copy prompt
            </button>
          </footer>
        </section>
      </div>
    </div>
  )
}
