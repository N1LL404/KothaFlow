import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('KothaFlow renderer error', error, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="fatal-screen">
          <div className="fatal-mark" aria-hidden="true">
            !
          </div>
          <h1>KothaFlow needs to restart</h1>
          <p>
            The interface encountered an unexpected error. Your recordings and prompts are safe on
            this device.
          </p>
          <button className="button button-primary" onClick={() => window.location.reload()}>
            Reload KothaFlow
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
