import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  AudioLines,
  Clock3,
  Copy,
  Download,
  Mic,
  Search,
  Trash2,
  Volume2
} from 'lucide-react'
import type { HistoryEntry, OutputLanguage, PromptMode } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { PrivacyBadge } from '../components/PrivacyBadge'
import { SelectMenu } from '../components/SelectMenu'
import { Spinner } from '../components/Spinner'
import { ConfirmDialog } from '../components/Modal'
import {
  LANGUAGE_LABELS,
  OUTPUT_LANGUAGE_LABELS,
  PROMPT_MODE_LABELS,
  PROMPT_MODE_SHORT,
  classNames,
  formatDuration,
  formatTimestamp,
  previewText,
  timeAgo,
  wordCount
} from '../lib/format'
import { api } from '../lib/api'
import { useAppStore } from '../store/app'

const modeOptions = (Object.keys(PROMPT_MODE_LABELS) as PromptMode[]).map((mode) => ({
  value: mode,
  label: PROMPT_MODE_LABELS[mode]
}))

const outputOptions = (Object.keys(OUTPUT_LANGUAGE_LABELS) as OutputLanguage[]).map((value) => ({
  value,
  label: OUTPUT_LANGUAGE_LABELS[value]
}))

function SavedAudio({ historyId }: { historyId: string }): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    let objectUrl: string | null = null
    setLoading(true)
    setError(null)
    void api
      .getHistoryAudio(historyId)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Audio unavailable.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [historyId])

  if (loading) {
    return (
      <div className="audio-loading">
        <Spinner size={15} />
        Loading saved recording
      </div>
    )
  }
  if (error || !url) {
    return <div className="audio-unavailable">{error || 'Saved recording unavailable.'}</div>
  }
  return (
    <div className="saved-audio">
      <span className="saved-audio-icon" aria-hidden="true">
        <Volume2 size={16} strokeWidth={1.8} />
      </span>
      <audio controls src={url} preload="metadata" aria-label="Saved original recording">
        Your browser does not support audio playback.
      </audio>
    </div>
  )
}

export function HistoryPage(): React.JSX.Element {
  const setView = useAppStore((state) => state.setView)
  const loadHistoryIntoStudio = useAppStore((state) => state.loadHistoryIntoStudio)
  const refreshDataSummary = useAppStore((state) => state.refreshDataSummary)
  const notify = useAppStore((state) => state.notify)

  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState<HistoryEntry[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [editRaw, setEditRaw] = useState('')
  const [editPrompt, setEditPrompt] = useState('')
  const [editMode, setEditMode] = useState<PromptMode>('professional')
  const [editOutput, setEditOutput] = useState<OutputLanguage>('auto')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [clearBusy, setClearBusy] = useState(false)

  const selected = entries.find((entry) => entry.id === selectedId) ?? null
  const selectedRef = useRef<HistoryEntry | null>(null)
  selectedRef.current = selected

  useEffect(() => {
    let cancelled = false
    const timeout = window.setTimeout(
      () => {
        setLoading(true)
        setLoadError(null)
        void api
          .listHistory(query)
          .then((response) => {
            if (cancelled) return
            setEntries(response.history)
            setSelectedId((current) => {
              if (current && response.history.some((entry) => entry.id === current)) return current
              return response.history[0]?.id ?? null
            })
          })
          .catch((error: unknown) => {
            if (!cancelled) {
              setLoadError(error instanceof Error ? error.message : 'Could not load your history.')
            }
          })
          .finally(() => {
            if (!cancelled) setLoading(false)
          })
      },
      query ? 240 : 0
    )
    return () => {
      cancelled = true
      window.clearTimeout(timeout)
    }
  }, [query, reloadKey])

  useEffect(() => {
    if (!selected) {
      setEditRaw('')
      setEditPrompt('')
      return
    }
    setEditRaw(selected.raw_transcript)
    setEditPrompt(selected.enhanced_prompt ?? '')
    setEditMode(selected.mode)
    setEditOutput(selected.output_language)
    setSaveError(null)
  }, [selected?.id, selected?.updated_at])

  const dirty =
    Boolean(selected) &&
    (editRaw !== selected?.raw_transcript ||
      editPrompt !== (selected?.enhanced_prompt ?? '') ||
      editMode !== selected?.mode ||
      editOutput !== selected?.output_language)

  const promptWouldBeEmpty = Boolean(selected?.enhanced_prompt) && !editPrompt.trim()

  const copy = async (text: string, label: string): Promise<void> => {
    if (!text.trim()) return
    try {
      await window.kothaflow.clipboard.writeText(text)
      notify(`${label} copied.`, 'success')
    } catch {
      notify('Could not copy to the clipboard.', 'error')
    }
  }

  const save = useCallback(async (): Promise<HistoryEntry | null> => {
    const current = selectedRef.current
    if (!current || saving) return current
    if (!editRaw.trim()) {
      setSaveError('The original transcription cannot be empty.')
      return null
    }
    if (promptWouldBeEmpty) {
      setSaveError('The prompt cannot be blank while saving this edit.')
      return null
    }
    const patch: {
      raw_transcript?: string
      enhanced_prompt?: string
      mode?: PromptMode
      output_language?: OutputLanguage
    } = {}
    if (editRaw.trim() !== current.raw_transcript) patch.raw_transcript = editRaw.trim()
    if (editPrompt.trim() && editPrompt.trim() !== (current.enhanced_prompt ?? '')) {
      patch.enhanced_prompt = editPrompt.trim()
    }
    if (editMode !== current.mode) patch.mode = editMode
    if (editOutput !== current.output_language) patch.output_language = editOutput
    if (!Object.keys(patch).length) return current
    setSaving(true)
    setSaveError(null)
    try {
      const updated = await api.updateHistory(current.id, patch)
      setEntries((previous) => previous.map((entry) => (entry.id === updated.id ? updated : entry)))
      notify('History updated.', 'success')
      return updated
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save changes.')
      return null
    } finally {
      setSaving(false)
    }
  }, [editMode, editOutput, editPrompt, editRaw, notify, promptWouldBeEmpty, saving])

  const openInStudio = async (): Promise<void> => {
    if (!selected) return
    const latest = dirty ? await save() : selected
    if (latest) loadHistoryIntoStudio(latest)
  }

  const remove = async (): Promise<void> => {
    if (!deleteTarget) return
    setClearBusy(true)
    try {
      await api.deleteHistory(deleteTarget)
      setEntries((previous) => previous.filter((entry) => entry.id !== deleteTarget))
      setSelectedId((current) => (current === deleteTarget ? null : current))
      setDeleteTarget(null)
      notify('History entry deleted.', 'success')
      void refreshDataSummary()
      setReloadKey((value) => value + 1)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete the entry.', 'error')
    } finally {
      setClearBusy(false)
    }
  }

  const clearAll = async (): Promise<void> => {
    setClearBusy(true)
    try {
      const result = await api.clearHistory()
      setEntries([])
      setSelectedId(null)
      setClearOpen(false)
      notify(`${result.removed} ${result.removed === 1 ? 'entry' : 'entries'} cleared.`, 'success')
      void refreshDataSummary()
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not clear history.', 'error')
    } finally {
      setClearBusy(false)
    }
  }

  return (
    <div className="page-enter history-page">
      <PageHeader
        title="History"
        subtitle="Transcripts and prompts stay on this device. Search, refine, or bring a note back."
        actions={
          <div className="page-header-group">
            <PrivacyBadge />
            <span className="count-chip">
              {entries.length} {entries.length === 1 ? 'note' : 'notes'}
            </span>
            <button
              className="text-action muted-action"
              onClick={() => setClearOpen(true)}
              disabled={!entries.length}
            >
              Clear all
            </button>
          </div>
        }
      />

      <div className="history-layout">
        <section className="history-list-pane" aria-label="Saved notes">
          <label className="search-field">
            <Search size={16} strokeWidth={1.8} aria-hidden="true" />
            <span className="sr-only">Search history</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search transcripts and prompts"
              type="search"
            />
            {loading && <Spinner size={14} />}
          </label>

          <div className="history-list">
            {loadError ? (
              <div className="pane-message">
                <strong>Could not load history</strong>
                <p>{loadError}</p>
                <button
                  className="button button-secondary button-small"
                  onClick={() => setReloadKey((value) => value + 1)}
                >
                  Try again
                </button>
              </div>
            ) : !loading && !entries.length ? (
              <div className="pane-message pane-empty">
                <span className="empty-round">
                  <Clock3 size={19} strokeWidth={1.7} aria-hidden="true" />
                </span>
                <strong>{query ? 'No notes match that search' : 'Your notes will collect here'}</strong>
                <p>
                  {query
                    ? 'Try a different phrase or clear the search.'
                    : 'Every recording and prompt is saved locally, ready to reuse.'}
                </p>
                {!query && (
                  <button className="button button-secondary button-small" onClick={() => setView('studio')}>
                    <Mic size={14} strokeWidth={1.8} aria-hidden="true" />
                    Open Studio
                  </button>
                )}
              </div>
            ) : (
              entries.map((entry) => {
                const active = entry.id === selectedId
                return (
                  <button
                    key={entry.id}
                    className={classNames('history-item', active && 'is-active')}
                    onClick={() => setSelectedId(entry.id)}
                    aria-current={active ? 'true' : undefined}
                  >
                    <div className="history-item-top">
                      <span className="history-item-mode">{PROMPT_MODE_SHORT[entry.mode]}</span>
                      <span className="history-item-time" title={formatTimestamp(entry.created_at)}>
                        {timeAgo(entry.created_at)}
                      </span>
                    </div>
                    <span className="history-item-preview">
                      {previewText(entry.enhanced_prompt || entry.raw_transcript, 112)}
                    </span>
                    <div className="history-item-meta">
                      <span>{LANGUAGE_LABELS[entry.language_mode]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{entry.duration_ms ? formatDuration(entry.duration_ms) : 'Text note'}</span>
                      {entry.has_audio && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="audio-flag">
                            <Volume2 size={12} strokeWidth={1.8} aria-hidden="true" />
                            Audio
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </section>

        <section className="history-detail-pane" aria-label="Selected note">
          {!selected ? (
            <div className="detail-empty">
              <span className="empty-round large">
                <AudioLines size={27} strokeWidth={1.4} aria-hidden="true" />
              </span>
              <h2>{loading ? 'Opening your notes…' : 'Select a note to revisit it'}</h2>
              <p>
                Search what you said, polish the prompt, play the original audio when it was
                retained, or move it back into Studio.
              </p>
            </div>
          ) : (
            <>
              <header className="detail-header">
                <div>
                  <div className="detail-eyebrow">
                    <span>{formatTimestamp(selected.created_at)}</span>
                    <span className="meta-dot" aria-hidden="true" />
                    <span>{PROMPT_MODE_LABELS[editMode]}</span>
                    {selected.duration_ms ? (
                      <>
                        <span className="meta-dot" aria-hidden="true" />
                        <span>{formatDuration(selected.duration_ms)}</span>
                      </>
                    ) : null}
                  </div>
                  <h2>{previewText(selected.enhanced_prompt || selected.raw_transcript, 86)}</h2>
                </div>
                <div className="detail-header-actions">
                  <button
                    className="icon-button"
                    onClick={() => void openInStudio()}
                    aria-label="Open in Studio"
                    title="Open in Studio"
                    disabled={saving}
                  >
                    <ArrowUpRight size={17} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                  <button
                    className="icon-button icon-button-danger"
                    onClick={() => setDeleteTarget(selected.id)}
                    aria-label="Delete note"
                    title="Delete note"
                  >
                    <Trash2 size={16} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </div>
              </header>

              {selected.has_audio ? (
                <div className="audio-block">
                  <span className="audio-block-label">Original recording</span>
                  <SavedAudio historyId={selected.id} />
                </div>
              ) : (
                <div className="audio-off-note">
                  <AudioLines size={14} strokeWidth={1.8} aria-hidden="true" />
                  Audio was not retained for this note. The text is complete.
                </div>
              )}

              <div className="history-editors">
                <div className="history-field">
                  <div className="history-field-header">
                    <label htmlFor="history-original">Original transcription</label>
                    <button
                      className="text-action"
                      onClick={() => void copy(editRaw, 'Original transcription')}
                      disabled={!editRaw.trim()}
                    >
                      <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
                      Copy
                    </button>
                  </div>
                  <textarea
                    id="history-original"
                    className="history-textarea"
                    value={editRaw}
                    onChange={(event) => setEditRaw(event.target.value)}
                    spellCheck={false}
                  />
                  <span className="history-field-meta">{wordCount(editRaw)} words</span>
                </div>

                <div className="history-field history-field-prompt">
                  <div className="history-field-header">
                    <label htmlFor="history-prompt">Enhanced prompt</label>
                    <button
                      className="text-action"
                      onClick={() => void copy(editPrompt, 'Prompt')}
                      disabled={!editPrompt.trim()}
                    >
                      <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
                      Copy
                    </button>
                  </div>
                  <textarea
                    id="history-prompt"
                    className="history-textarea prompt-history-textarea"
                    value={editPrompt}
                    onChange={(event) => setEditPrompt(event.target.value)}
                    placeholder="This note was saved without an enhanced prompt."
                    spellCheck={false}
                  />
                  <span className="history-field-meta">{wordCount(editPrompt)} words</span>
                </div>
              </div>

              <div className="history-edit-settings">
                <SelectMenu
                  label="Mode"
                  value={editMode}
                  options={modeOptions}
                  onChange={setEditMode}
                  align="left"
                />
                <SelectMenu
                  label="Output language"
                  value={editOutput}
                  options={outputOptions}
                  onChange={setEditOutput}
                  align="left"
                />
                <div className="history-save-area">
                  {saveError && <span className="inline-error">{saveError}</span>}
                  {promptWouldBeEmpty && !saveError && (
                    <span className="inline-hint">The prompt cannot be blank.</span>
                  )}
                  <button
                    className="button button-primary button-small"
                    onClick={() => void save()}
                    disabled={!dirty || saving || promptWouldBeEmpty}
                  >
                    {saving ? <Spinner size={14} /> : <Download size={14} strokeWidth={1.8} aria-hidden="true" />}
                    Save changes
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this note?"
        description="The transcript, prompt and any saved audio for this note will be removed from this device."
        confirmLabel="Delete note"
        destructive
        busy={clearBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void remove()}
      />
      <ConfirmDialog
        open={clearOpen}
        title="Clear all history?"
        description="Every transcript, prompt and retained recording will be permanently removed from this device. Your dictionary and settings stay intact."
        confirmLabel="Clear all history"
        destructive
        busy={clearBusy}
        onClose={() => setClearOpen(false)}
        onConfirm={() => void clearAll()}
      />
    </div>
  )
}
