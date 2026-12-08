import { Cloud, LockKeyhole, SlidersHorizontal } from 'lucide-react'
import { useAppStore } from '../store/app'

export function PrivacyBadge(): React.JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const setView = useAppStore((state) => state.setView)
  if (!settings) return <span />
  const externalActive = settings.llm_external && settings.has_api_key
  const llmOff = !settings.llm_ready
  return (
    <button
      className={`privacy-badge ${externalActive ? 'is-external' : ''}`}
      onClick={() => setView('settings')}
      title="Review where your audio and transcript are processed"
    >
      {externalActive ? (
        <Cloud size={14} strokeWidth={1.8} aria-hidden="true" />
      ) : llmOff ? (
        <SlidersHorizontal size={14} strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <LockKeyhole size={14} strokeWidth={1.8} aria-hidden="true" />
      )}
      <span>
        {externalActive
          ? `Transcripts → ${settings.llm_provider}`
          : llmOff
            ? 'Enhancement not configured'
            : 'Local transcription'}
      </span>
    </button>
  )
}
