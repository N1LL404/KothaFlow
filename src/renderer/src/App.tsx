import { useEffect, useRef } from 'react'
import { RotateCw } from 'lucide-react'
import { BrandMark } from './components/BrandMark'
import { Sidebar } from './components/Sidebar'
import { Titlebar } from './components/Titlebar'
import { ToastViewport } from './components/ToastViewport'
import { StudioPage } from './pages/StudioPage'
import { HistoryPage } from './pages/HistoryPage'
import { DictionaryPage } from './pages/DictionaryPage'
import { SettingsPage } from './pages/SettingsPage'
import { useAppStore } from './store/app'

export function App(): React.JSX.Element {
  const initialize = useAppStore((state) => state.initialize)
  const bootStatus = useAppStore((state) => state.bootStatus)
  const bootError = useAppStore((state) => state.bootError)
  const view = useAppStore((state) => state.view)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void initialize()
  }, [initialize])

  useEffect(() => {
    const bridge = window.kothaflow
    if (!bridge) return
    const disposers = [
      bridge.shortcuts.onPressed(() => useAppStore.getState().handleShortcutPressed()),
      bridge.shortcuts.onReleased(() => useAppStore.getState().handleShortcutReleased()),
      bridge.shortcuts.onCancel(() => useAppStore.getState().handleCancelShortcut()),
      bridge.overlay.onAction((payload) => useAppStore.getState().handleOverlayAction(payload))
    ]
    return () => disposers.forEach((dispose) => dispose())
  }, [])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' })
  }, [view])

  if (bootStatus === 'loading') {
    return <StartupScreen />
  }
  if (bootStatus === 'error') {
    return <StartupError message={bootError} onRetry={() => void initialize()} />
  }

  return (
    <div className="app-frame">
      <Titlebar />
      <div className="app-body">
        <Sidebar />
        <main className="main-scroll" ref={scrollRef}>
          <div className="main-inner" key={view}>
            {view === 'studio' && <StudioPage />}
            {view === 'history' && <HistoryPage />}
            {view === 'dictionary' && <DictionaryPage />}
            {view === 'settings' && <SettingsPage />}
          </div>
        </main>
      </div>
      <ToastViewport />
    </div>
  )
}

function StartupScreen(): React.JSX.Element {
  return (
    <div className="startup-shell">
      <div className="startup-mark">
        <BrandMark size={38} />
        <div className="startup-ripple" aria-hidden="true" />
      </div>
      <div className="startup-copy">
        <h1>KothaFlow</h1>
        <p>Starting the local speech engine</p>
      </div>
      <div className="startup-progress" aria-label="Starting local engine">
        <span />
      </div>
      <p className="startup-footnote">Your audio stays on this device.</p>
    </div>
  )
}

function StartupError({
  message,
  onRetry
}: {
  message: string | null
  onRetry: () => void
}): React.JSX.Element {
  return (
    <div className="startup-shell startup-error">
      <div className="startup-mark">
        <BrandMark size={38} />
      </div>
      <div className="startup-error-copy">
        <p className="startup-eyebrow">The local engine did not start</p>
        <h1>KothaFlow could not open its speech service.</h1>
        <p className="startup-error-message">{message ?? 'An unknown startup error occurred.'}</p>
        <div className="startup-actions">
          <button className="button button-primary" onClick={onRetry}>
            <RotateCw size={15} strokeWidth={1.8} aria-hidden="true" />
            Try again
          </button>
          <button
            className="button button-secondary"
            onClick={() => void window.kothaflow?.shell.openDataFolder()}
          >
            Open app data
          </button>
        </div>
        <p className="startup-footnote">
          Logs are written to the KothaFlow data folder. No audio has been uploaded.
        </p>
      </div>
    </div>
  )
}
