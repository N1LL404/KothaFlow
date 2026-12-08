import { Check, Info, TriangleAlert, X } from 'lucide-react'
import { useAppStore } from '../store/app'

export function ToastViewport(): React.JSX.Element | null {
  const toast = useAppStore((state) => state.toast)
  const dismiss = useAppStore((state) => state.dismissToast)
  if (!toast) return null
  const Icon = toast.tone === 'error' ? TriangleAlert : toast.tone === 'success' ? Check : Info
  return (
    <div
      className={`toast toast-${toast.tone}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
      <span>{toast.message}</span>
      <button className="toast-close" onClick={dismiss} aria-label="Dismiss message">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  )
}
