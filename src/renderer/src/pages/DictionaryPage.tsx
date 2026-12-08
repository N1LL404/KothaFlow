import { useEffect, useMemo, useState } from 'react'
import {
  BookOpenText,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Tags,
  Trash2
} from 'lucide-react'
import type { DictionaryEntry } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { PrivacyBadge } from '../components/PrivacyBadge'
import { Modal, ConfirmDialog } from '../components/Modal'
import { SelectMenu } from '../components/SelectMenu'
import { Spinner } from '../components/Spinner'
import { classNames } from '../lib/format'
import { api } from '../lib/api'
import { useAppStore } from '../store/app'

type Category = DictionaryEntry['category']

const categories: Category[] = ['Technical', 'Product', 'Company', 'Personal', 'Other']
const categoryOptions = categories.map((category) => ({ value: category, label: category }))

interface EditorState {
  id: string | null
  term: string
  aliases: string
  category: Category
}

const emptyEditor: EditorState = {
  id: null,
  term: '',
  aliases: '',
  category: 'Technical'
}

export function DictionaryPage(): React.JSX.Element {
  const notify = useAppStore((state) => state.notify)
  const refreshDataSummary = useAppStore((state) => state.refreshDataSummary)

  const [terms, setTerms] = useState<DictionaryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<EditorState>(emptyEditor)
  const [editorOpen, setEditorOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DictionaryEntry | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const load = async (): Promise<void> => {
    setLoading(true)
    setLoadError(null)
    try {
      const response = await api.listDictionary()
      setTerms(response.terms)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load your dictionary.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const visibleTerms = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return terms
    return terms.filter((entry) =>
      [entry.term, entry.category, ...entry.aliases]
        .join(' ')
        .toLocaleLowerCase()
        .includes(needle)
    )
  }, [query, terms])

  const openCreate = (): void => {
    setEditor(emptyEditor)
    setFormError(null)
    setEditorOpen(true)
  }

  const openEdit = (entry: DictionaryEntry): void => {
    setEditor({
      id: entry.id,
      term: entry.term,
      aliases: entry.aliases.join(', '),
      category: entry.category
    })
    setFormError(null)
    setEditorOpen(true)
  }

  const saveTerm = async (): Promise<void> => {
    const term = editor.term.trim()
    if (!term) {
      setFormError('Add the exact spelling KothaFlow should use.')
      return
    }
    const aliases = Array.from(
      new Set(
        editor.aliases
          .split(/[,\n]/u)
          .map((alias) => alias.trim())
          .filter(Boolean)
      )
    ).slice(0, 12)
    setSaving(true)
    setFormError(null)
    try {
      if (editor.id) {
        const updated = await api.updateDictionary(editor.id, {
          term,
          aliases,
          category: editor.category
        })
        setTerms((previous) => previous.map((entry) => (entry.id === updated.id ? updated : entry)))
        notify('Dictionary term updated.', 'success')
      } else {
        const created = await api.createDictionary({ term, aliases, category: editor.category })
        setTerms((previous) => [...previous, created])
        notify(`${created.term} added to the dictionary.`, 'success')
      }
      setEditorOpen(false)
      void refreshDataSummary()
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save this term.')
    } finally {
      setSaving(false)
    }
  }

  const deleteTerm = async (): Promise<void> => {
    if (!deleteTarget) return
    setDeleteBusy(true)
    try {
      await api.deleteDictionary(deleteTarget.id)
      setTerms((previous) => previous.filter((entry) => entry.id !== deleteTarget.id))
      notify(`${deleteTarget.term} removed.`, 'success')
      setDeleteTarget(null)
      void refreshDataSummary()
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not remove the term.', 'error')
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="page-enter dictionary-page">
      <PageHeader
        title="Dictionary"
        subtitle="Teach the recognizer the names you use, without changing what you meant."
        actions={
          <div className="page-header-group">
            <PrivacyBadge />
            <span className="count-chip">{terms.length} terms</span>
            <button className="button button-primary button-small" onClick={openCreate}>
              <Plus size={15} strokeWidth={1.9} aria-hidden="true" />
              Add term
            </button>
          </div>
        }
      />

      <div className="dictionary-explainer">
        <span className="explainer-icon">
          <BookOpenText size={18} strokeWidth={1.7} aria-hidden="true" />
        </span>
        <div>
          <strong>The words that matter, heard correctly.</strong>
          <p>
            Add a canonical spelling and, if useful, the way it is often misheard. KothaFlow uses
            exact aliases for conservative correction and gives the term to prompt enhancement. It
            never guesses at similar-sounding words.
          </p>
        </div>
        <span className="explainer-tag">
          <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
          Used on next run
        </span>
      </div>

      <section className="dictionary-surface">
        <div className="dictionary-toolbar">
          <label className="search-field dictionary-search">
            <Search size={16} strokeWidth={1.8} aria-hidden="true" />
            <span className="sr-only">Search dictionary</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search terms and categories"
            />
          </label>
          <span className="dictionary-hint">
            <Tags size={14} strokeWidth={1.8} aria-hidden="true" />
            Aliases are case-insensitive
          </span>
        </div>

        {loading ? (
          <div className="dictionary-loading">
            <Spinner size={18} />
            Loading your vocabulary
          </div>
        ) : loadError ? (
          <div className="pane-message dictionary-message">
            <strong>Could not load the dictionary</strong>
            <p>{loadError}</p>
            <button className="button button-secondary button-small" onClick={() => void load()}>
              Try again
            </button>
          </div>
        ) : !visibleTerms.length ? (
          <div className="pane-message dictionary-message">
            <span className="empty-round">
              <BookOpenText size={20} strokeWidth={1.6} aria-hidden="true" />
            </span>
            <strong>{query ? 'No terms match that search' : 'Add the first name you want kept exact'}</strong>
            <p>
              {query
                ? 'Try a broader word, or add a new term for it.'
                : 'Company names, APIs, libraries, people and the technical words you say often.'}
            </p>
            {!query && (
              <button className="button button-secondary button-small" onClick={openCreate}>
                <Plus size={14} strokeWidth={1.9} aria-hidden="true" />
                Add a term
              </button>
            )}
          </div>
        ) : (
          <div className="dictionary-table" role="table" aria-label="Personal dictionary">
            <div className="dictionary-row dictionary-row-head" role="row">
              <span role="columnheader">Term</span>
              <span role="columnheader">Likely hearing</span>
              <span role="columnheader">Category</span>
              <span aria-hidden="true" />
            </div>
            {visibleTerms.map((entry) => (
              <div className="dictionary-row" role="row" key={entry.id}>
                <div className="dictionary-term" role="cell">
                  <span className={classNames('term-avatar', `category-${entry.category.toLowerCase()}`)}>
                    {entry.term.slice(0, 1).toLocaleUpperCase()}
                  </span>
                  <span>{entry.term}</span>
                </div>
                <div className="dictionary-aliases" role="cell">
                  {entry.aliases.length ? (
                    entry.aliases.map((alias) => (
                      <span className="alias-chip" key={alias}>
                        {alias}
                      </span>
                    ))
                  ) : (
                    <span className="muted-placeholder">No aliases</span>
                  )}
                </div>
                <div role="cell">
                  <span className="category-chip">{entry.category}</span>
                </div>
                <div className="dictionary-row-actions" role="cell">
                  <button
                    className="icon-button"
                    onClick={() => openEdit(entry)}
                    aria-label={`Edit ${entry.term}`}
                    title="Edit term"
                  >
                    <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                  <button
                    className="icon-button icon-button-danger"
                    onClick={() => setDeleteTarget(entry)}
                    aria-label={`Delete ${entry.term}`}
                    title="Delete term"
                  >
                    <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Modal
        open={editorOpen}
        onClose={() => {
          if (!saving) setEditorOpen(false)
        }}
        title={editor.id ? 'Edit dictionary term' : 'Add a dictionary term'}
        description="KothaFlow will prefer this exact spelling on the next recording."
        footer={
          <>
            <button
              className="button button-secondary"
              onClick={() => setEditorOpen(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button className="button button-primary" onClick={() => void saveTerm()} disabled={saving}>
              {saving ? <Spinner size={14} /> : null}
              {editor.id ? 'Save term' : 'Add term'}
            </button>
          </>
        }
      >
        <form
          className="modal-form"
          onSubmit={(event) => {
            event.preventDefault()
            void saveTerm()
          }}
        >
          <label className="form-field">
            <span className="field-label">Exact term or name</span>
            <input
              className="text-field"
              value={editor.term}
              onChange={(event) => setEditor((current) => ({ ...current, term: event.target.value }))}
              placeholder="e.g. Next.js, shadcn/ui, Ayesha Rahman"
              autoFocus
              maxLength={120}
            />
            <span className="field-hint">The spelling that should appear in the final prompt.</span>
          </label>
          <label className="form-field">
            <span className="field-label">Likely hearing or misspelling</span>
            <input
              className="text-field"
              value={editor.aliases}
              onChange={(event) =>
                setEditor((current) => ({ ...current, aliases: event.target.value }))
              }
              placeholder="e.g. next js, nextjs"
              maxLength={600}
            />
            <span className="field-hint">
              Separate aliases with commas. Only these exact forms are corrected.
            </span>
          </label>
          <div className="form-field">
            <SelectMenu
              label="Category"
              value={editor.category}
              options={categoryOptions}
              onChange={(value) => setEditor((current) => ({ ...current, category: value }))}
            />
          </div>
          {formError && <div className="form-error">{formError}</div>}
          <button type="submit" className="sr-only" tabIndex={-1}>
            Save
          </button>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove ${deleteTarget?.term ?? 'this term'}?`}
        description="It will no longer guide recognition or prompt enhancement. Existing history stays intact."
        confirmLabel="Remove term"
        destructive
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void deleteTerm()}
      />
    </div>
  )
}
