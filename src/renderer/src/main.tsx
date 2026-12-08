import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/noto-sans-bengali'
import './styles/tokens.css'
import './styles/global.css'
import './styles/app.css'
import './styles/studio.css'
import './styles/pages.css'
import './styles/overlay.css'
import { App } from './App'
import { OverlayApp } from './OverlayApp'
import { ErrorBoundary } from './components/ErrorBoundary'

const isOverlay = new URLSearchParams(window.location.search).get('view') === 'overlay'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isOverlay ? <OverlayApp /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>
)
