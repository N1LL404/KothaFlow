import { useEffect, useState } from 'react'
import {
  Check,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Square,
  X
} from 'lucide-react'
import type { OverlayAction, OverlayState } from '@shared/types'
import { BrandMark } from './components/BrandMark'
import { Waveform } from './components/Waveform'
import { classNames, formatDuration, previewText } from './lib/format'

type Feedback = { tone: 'success' | 'default' | 'error'; message: string } | null

export function OverlayApp(): React.JSX.Element {
  const [state, setState] = useState<OverlayState | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.documentElement.classList.add('overlay-document')
    const bridge = window.kothaflow
    if (!bridge) return
    let active = true
    void bridge.overlay.getState().then((next) => {
      if (active && next) setState(next)
    })
    const dispose = bridge.overlay.onState((next) => {
      setState(next)
      setBusy(false)
    })
    return () => {
      active = false
      dispose()
      document.documentElement.classList.remove('overlay-document')
    }
  }, [])

  useEffect(() => {
    setFeedback(null)
    setBusy(false)
  }, [state?.phase, state?.headline])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && state) {
        event.preventDefault()
        send(state.phase === 'recording' || state.phase === 'processing' ? 'cancel' : 'dismiss')
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [state])

  if (!state) {
    return (
      <div className="overlay-window">
        <div className="overlay-panel overlay-loading">
          <BrandMark size={18} />
          <span>KothaFlow</span>
        </div>
      </div>
    )
  }

  const send = (action: OverlayAction): void => {
    window.kothaflow?.overlay.sendAction({ action, source: 'overlay' })
  }

  const copyPrompt = async (): Promise<void> => {
    if (!state.prompt) return
    setBusy(true)
    try {
      await window.kothaflow.clipboard.writeText(state.prompt)
      setFeedback({ tone: 'success', message: 'Copied to the clipboard.' })
      send('copy')
    } catch {
      setFeedback({ tone: 'error', message: 'Could not copy the prompt.' })
    } finally {
      setBusy(false)
    }
  }

  const insertPrompt = async (): Promise<void> => {
    if (!state.prompt) return
    setBusy(true)
    try {
      const result = await window.kothaflow.prompt.paste(state.prompt)
      setFeedback({ tone: result.mode === 'pasted' ? 'success' : 'default', message: result.message })
      if (result.mode === 'pasted') {
        window.setTimeout(() => send('dismiss'), 900)
      }
    } catch {
      setFeedback({ tone: 'error', message: 'Could not send the prompt. It is safe in the app.' })
    } finally {
      setBusy(false)
    }
  }

  const close = (): void => {
    if (state.phase === 'recording' || state.phase === 'processing') send('cancel')
    else send('dismiss')
  }

  const isLive = state.phase === 'recording'
  const isProcessing = state.phase === 'processing'
  const isReady = state.phase === 'ready'
  const canAct = Boolean(state.prompt?.trim())
  const canRetry = Boolean(state.transcript?.trim())
  const detail = state.detail || ''
  const transcriptLine =
    (isProcessing || isLive) && state.transcript
      ? previewText(state.transcript, 96)
      : ''

  return (
    <div className="overlay-window">
      <section
        className={classNames('overlay-panel', `overlay-phase-${state.phase}`)}
        aria-label="KothaFlow recording"
      >
        <header className="overlay-top">
          <span className="overlay-brand">
            <BrandMark size={16} />
            <span>KothaFlow</span>
            <span className={classNames('overlay-live', isLive && 'is-live')} aria-hidden="true" />
            <span className="overlay-phase-label">
              {isLive
                ? 'Recording'
                : isProcessing
                  ? 'Working'
                  : isReady
                    ? 'Ready'
                    : state.phase === 'partial'
                      ? 'Transcript saved'
                      : 'Needs attention'}
            </span>
          </span>
          <span className="overlay-duration">
            {isLive || isReady ? formatDuration(state.durationMs) : ''}
          </span>
          <button className="overlay-close" onClick={close} aria-label="Close recording widget">
            <X size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </header>

        <div className="overlay-main">
          <div className="overlay-copy">
            <h1>{state.headline}</h1>
            {transcriptLine ? (
              <p className="overlay-transcript" title={state.transcript}>
                {transcriptLine}
              </p>
            ) : (
              <p title={detail}>{detail}</p>
            )}
            {feedback?.tone === 'error' && <p className="overlay-error">{feedback.message}</p>}
          </div>
          <div className="overlay-wave-wrap">
            <Waveform levels={state.levels} tone="dark" className="overlay-wave" />
          </div>
        </div>

        <footer className="overlay-footer">
          <div className="overlay-progress-wrap">
            {isProcessing ? (
              <>
                <div className="overlay-progress" aria-hidden="true">
                  <span
                    className={classNames(
                      'overlay-progress-fill',
                      typeof state.progress !== 'number' && 'is-indeterminate'
                    )}
                    style={
                      typeof state.progress === 'number'
                        ? { width: `${Math.max(3, Math.min(100, state.progress))}%` }
                        : undefined
                    }
                  />
                </div>
                <span className="overlay-hint">
                  {typeof state.progress === 'number'
                    ? `${state.progress}%`
                    : 'This can take a moment'}
                </span>
              </>
            ) : (
              <span className="overlay-hint">
                {feedback?.message ||
                  (isLive
                    ? 'Ctrl+Shift+X to cancel'
                    : isReady
                      ? 'Paste into the app you were using'
                      : state.phase === 'error'
                        ? 'Open KothaFlow for details'
                        : 'The transcript is saved locally')}
              </span>
            )}
          </div>
          <div className="overlay-actions">
            {isLive && (
              <>
                <button className="overlay-button overlay-button-quiet" onClick={() => send('cancel')}>
                  Cancel
                </button>
                <button className="overlay-button overlay-button-solid" onClick={() => send('stop')}>
                  <Square size={13} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  Stop
                </button>
              </>
            )}
            {isProcessing && (
              <button className="overlay-button overlay-button-quiet" onClick={() => send('cancel')}>
                Cancel
              </button>
            )}
            {isReady && (
              <>
                <button
                  className="overlay-button overlay-button-quiet"
                  onClick={() => void copyPrompt()}
                  disabled={!canAct || busy}
                  title="Copy prompt"
                >
                  <Copy size={13} strokeWidth={1.9} aria-hidden="true" />
                  Copy
                </button>
                <button
                  className="overlay-button overlay-button-solid"
                  onClick={() => void insertPrompt()}
                  disabled={!canAct || busy}
                  title="Paste into the last application"
                >
                  {feedback?.tone === 'success' ? (
                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <ClipboardPaste size={14} strokeWidth={1.9} aria-hidden="true" />
                  )}
                  {busy ? 'Sending…' : 'Insert'}
                </button>
              </>
            )}
            {(state.phase === 'partial' || state.phase === 'error') && (
              <>
                <button
                  className="overlay-button overlay-button-quiet"
                  onClick={() => send('dismiss')}
                >
                  Dismiss
                </button>
                {canAct ? (
                  <button
                    className="overlay-button overlay-button-solid"
                    onClick={() => void insertPrompt()}
                    disabled={busy}
                  >
                    <ClipboardPaste size={14} strokeWidth={1.9} aria-hidden="true" />
                    Insert
                  </button>
                ) : canRetry ? (
                  <button
                    className="overlay-button overlay-button-solid"
                    onClick={() => send('retry')}
                  >
                    Retry
                  </button>
                ) : null}
                <button
                  className="overlay-open-app"
                  onClick={() => send('open-app')}
                  aria-label="Open KothaFlow"
                  title="Open KothaFlow"
                >
                  <ExternalLink size={14} strokeWidth={1.8} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </footer>
      </section>
    </div>
  )
}
