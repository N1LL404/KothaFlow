import type {
  JobStage,
  LanguageMode,
  OutputLanguage,
  PromptMode,
  RecordingMode
} from '@shared/types'

export const PROMPT_MODE_LABELS: Record<PromptMode, string> = {
  raw: 'Raw transcription',
  clean: 'Clean transcription',
  professional: 'Professional prompt',
  developer: 'Developer prompt',
  detailed: 'Detailed prompt',
  english: 'English prompt',
  bangla: 'Bangla prompt',
  custom: 'Custom instructions'
}

export const PROMPT_MODE_SHORT: Record<PromptMode, string> = {
  raw: 'Raw',
  clean: 'Clean',
  professional: 'Professional',
  developer: 'Developer',
  detailed: 'Detailed',
  english: 'English',
  bangla: 'Bangla',
  custom: 'Custom'
}

export const LANGUAGE_LABELS: Record<LanguageMode, string> = {
  bn: 'Bangla',
  banglish: 'Banglish',
  mixed: 'Mixed',
  auto: 'Auto detect',
  en: 'English'
}

export const OUTPUT_LANGUAGE_LABELS: Record<OutputLanguage, string> = {
  auto: 'Match the note',
  en: 'English',
  bn: 'বাংলা'
}

export const RECORDING_MODE_LABELS: Record<RecordingMode, string> = {
  hold: 'Hold to talk',
  toggle: 'Press to start / stop'
}

export const STAGE_LABELS: Record<JobStage, string> = {
  queued: 'Waiting for the local engine',
  starting: 'Starting the local engine',
  preparing: 'Preparing the recording',
  loading_model: 'Preparing the speech model',
  transcribing: 'Listening to your speech',
  correcting: 'Repairing terminology',
  enhancing: 'Structuring the prompt',
  saving: 'Saving locally',
  completed: 'Prompt ready',
  partial: 'Transcription ready',
  cancelling: 'Cancelling',
  cancelled: 'Cancelled',
  failed: 'Needs attention'
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit'
    }).format(date)
  }
  const sameYear = date.getFullYear() === now.getFullYear()
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit'
  }).format(date)
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let index = 0
  let value = bytes
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

export function wordCount(text: string): number {
  const cleaned = text.trim()
  if (!cleaned) return 0
  return cleaned.split(/\s+/u).length
}

export function previewText(text: string, max = 130): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= max) return normalized
  return `${normalized.slice(0, max - 1).trimEnd()}…`
}

export function contentContainsBangla(text: string): boolean {
  return /[\u0980-\u09FF]/u.test(text)
}

export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000))
  if (seconds < 50) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`
  return formatTimestamp(iso)
}

export function isPromptMode(value: string): value is PromptMode {
  return value in PROMPT_MODE_LABELS
}

export function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message ?? 'Something went wrong.')
  }
  return 'Something went wrong.'
}
