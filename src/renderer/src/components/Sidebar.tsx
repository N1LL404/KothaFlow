import {
  AudioLines,
  BookOpenText,
  Clock3,
  Keyboard,
  LockKeyhole,
  SlidersHorizontal
} from 'lucide-react'
import { useAppStore, type View } from '../store/app'
import { classNames } from '../lib/format'

const navItems: Array<{
  id: View
  label: string
  icon: typeof AudioLines
}> = [
  { id: 'studio', label: 'Studio', icon: AudioLines },
  { id: 'history', label: 'History', icon: Clock3 },
  { id: 'dictionary', label: 'Dictionary', icon: BookOpenText },
  { id: 'settings', label: 'Settings', icon: SlidersHorizontal }
]

export function Sidebar(): React.JSX.Element {
  const view = useAppStore((state) => state.view)
  const setView = useAppStore((state) => state.setView)
  const recordingState = useAppStore((state) => state.recordingState)
  const shortcuts = useAppStore((state) => state.shortcuts)
  const dataSummary = useAppStore((state) => state.dataSummary)

  const isLive = recordingState === 'starting' || recordingState === 'recording'
  const isWorking = recordingState === 'processing'

  return (
    <aside className="sidebar">
      <nav className="sidebar-nav" aria-label="Primary navigation">
        {navItems.map((item) => {
          const Icon = item.icon
          const active = view === item.id
          return (
            <button
              key={item.id}
              className={classNames('nav-item', active && 'is-active')}
              onClick={() => setView(item.id)}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
              title={item.label}
            >
              <span className="nav-icon">
                <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
                {item.id === 'studio' && (isLive || isWorking) && (
                  <span className={classNames('nav-live-dot', isWorking && 'is-working')} />
                )}
              </span>
              <span className="nav-label">{item.label}</span>
              {item.id === 'history' && dataSummary && dataSummary.history_count > 0 && (
                <span className="nav-count">{dataSummary.history_count}</span>
              )}
            </button>
          )
        })}
      </nav>

      <div className="sidebar-spacer" />

      <div className="shortcut-card">
        <div className="shortcut-title">
          <Keyboard size={15} strokeWidth={1.8} aria-hidden="true" />
          <span>Dictate anywhere</span>
        </div>
        <div className="key-row" aria-label={`Global shortcut ${shortcuts.record}`}>
          <kbd>Ctrl</kbd>
          <span>+</span>
          <kbd>Shift</kbd>
          <span>+</span>
          <kbd>Space</kbd>
        </div>
        <p>Hold or toggle from any application.</p>
      </div>

      <div
        className="privacy-foot"
        role="note"
        aria-label="Audio and notes stay on this device."
        title="Audio and notes stay on this device."
      >
        <LockKeyhole size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>Audio and notes stay on this device.</span>
      </div>
    </aside>
  )
}
