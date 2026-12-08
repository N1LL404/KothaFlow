import { describe, expect, it } from 'vitest'
import {
  contentContainsBangla,
  formatBytes,
  formatDuration,
  previewText,
  wordCount
} from './format'

describe('format helpers', () => {
  it('formats elapsed time consistently', () => {
    expect(formatDuration(0)).toBe('00:00')
    expect(formatDuration(9_999)).toBe('00:09')
    expect(formatDuration(61_000)).toBe('01:01')
    expect(formatDuration(3_661_000)).toBe('1:01:01')
  })

  it('counts words across Bangla, Banglish and English', () => {
    expect(wordCount('')).toBe(0)
    expect(wordCount('আমি Next.js দিয়ে app বানাবো')).toBe(5)
  })

  it('detects Bengali script without confusing Latin text', () => {
    expect(contentContainsBangla('একটি বাংলা বাক্য')).toBe(true)
    expect(contentContainsBangla('Banglish e kotha')).toBe(false)
  })

  it('shortens previews on word-safe boundaries', () => {
    const result = previewText('one two three four five six', 15)
    expect(result.length).toBeLessThanOrEqual(15)
    expect(result.endsWith('…')).toBe(true)
  })

  it('formats human-readable model sizes', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1_048_576)).toBe('1.0 MB')
    expect(formatBytes(1_500_000_000)).toContain('GB')
  })
})
