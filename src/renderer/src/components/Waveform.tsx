import { classNames } from '../lib/format'

interface WaveformProps {
  levels: number[]
  tone?: 'light' | 'dark'
  className?: string
  idleLabel?: boolean
}

export function Waveform({
  levels,
  tone = 'light',
  className,
  idleLabel = false
}: WaveformProps): React.JSX.Element {
  const hasSignal = levels.some((level) => level > 0.015)
  return (
    <div
      className={classNames('waveform', `waveform-${tone}`, !hasSignal && 'is-quiet', className)}
      aria-hidden="true"
      data-idle-label={idleLabel || undefined}
    >
      {levels.map((level, index) => {
        const boosted = Math.pow(level, 0.72)
        const height = hasSignal ? Math.max(4, Math.round(boosted * 100)) : 4
        return (
          <span
            key={index}
            className="wave-bar"
            style={{ height: `${height}%`, transitionDelay: `${(index % 7) * 6}ms` }}
          />
        )
      })}
    </div>
  )
}
