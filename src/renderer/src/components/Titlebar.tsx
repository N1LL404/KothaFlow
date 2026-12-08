import { useEffect, useState } from 'react'
import { Minus, Square, Copy, X } from 'lucide-react'
import { useAppStore } from '../store/app'
import { BrandMark } from './BrandMark'

export function Titlebar(): React.JSX.Element {
  const [maximized, setMaximized] = useState(false)
  const bootStatus = useAppStore((state) => state.bootStatus)
  const appInfo = useAppStore((state) => state.appInfo)

  useEffect(() => {
    let dispose: (() => void) | undefined
    try {
      void window.kothaflow.window.isMaximized().then(setMaximized)
      dispose = window.kothaflow.window.onWindowState((state) => setMaximized(state.maximized))
    } catch {
      // Component preview outside Electron.
    }
    return () => dispose?.()
  }, [])

  const engineLabel =
    bootStatus === 'ready'
      ? 'Local engine'
      : bootStatus === 'loading'
        ? 'Starting engine'
        : 'Engine offline'

  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <BrandMark size={18} />
        <span className="wordmark">KothaFlow</span>
        <span className="titlebar-divider" aria-hidden="true" />
        <span className="titlebar-edition">Voice studio</span>
      </div>

      <div className="titlebar-drag" onDoubleClick={() => window.kothaflow?.window.toggleMaximize()}>
        <div className={`engine-pill engine-${bootStatus}`}>
          <span className="engine-dot" aria-hidden="true" />
          <span>{engineLabel}</span>
          {appInfo && <span className="engine-version">v{appInfo.version}</span>}
        </div>
      </div>

      <div className="window-controls">
        <button
          className="window-control"
          aria-label="Minimize window"
          onClick={() => window.kothaflow?.window.minimize()}
        >
          <Minus size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
        <button
          className="window-control"
          aria-label={maximized ? 'Restore window' : 'Maximize window'}
          onClick={() => window.kothaflow?.window.toggleMaximize()}
        >
          {maximized ? (
            <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
          ) : (
            <Square size={12.5} strokeWidth={1.8} aria-hidden="true" />
          )}
        </button>
        <button
          className="window-control window-control-close"
          aria-label="Close to tray"
          title="Close to tray"
          onClick={() => window.kothaflow?.window.close()}
        >
          <X size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}
