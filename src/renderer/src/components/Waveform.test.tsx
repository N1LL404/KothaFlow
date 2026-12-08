import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Waveform } from './Waveform'

describe('Waveform', () => {
  it('renders a quiet baseline when there is no signal', () => {
    const { container } = render(<Waveform levels={new Array(12).fill(0)} />)
    const bars = container.querySelectorAll('.wave-bar')
    expect(bars).toHaveLength(12)
    expect(container.querySelector('.waveform')).toHaveClass('is-quiet')
    bars.forEach((bar) => expect(bar).toHaveStyle({ height: '4%' }))
  })

  it('uses measured levels when audio is present', () => {
    const levels = new Array(12).fill(0).map((_, index) => (index + 1) / 12)
    const { container } = render(<Waveform levels={levels} tone="dark" />)
    const bars = Array.from(container.querySelectorAll<HTMLElement>('.wave-bar'))
    expect(bars[0]?.style.height).not.toBe(bars[11]?.style.height)
    expect(container.querySelector('.waveform')).not.toHaveClass('is-quiet')
  })

  it('is decorative for assistive technology', () => {
    const { container } = render(<Waveform levels={[0.4, 0.6]} />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true')
  })
})
