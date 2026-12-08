import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from './app'

describe('prompt editor history', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useAppStore.setState({
      prompt: '',
      promptUndo: [],
      promptRedo: [],
      recordingState: 'idle',
      errorCode: null,
      errorMessage: null
    })
  })

  it('supports undo and redo across generated prompts', () => {
    const store = useAppStore.getState()
    store.applyGeneratedPrompt('First prompt')
    store.applyGeneratedPrompt('Second prompt')
    useAppStore.getState().undoPrompt()
    expect(useAppStore.getState().prompt).toBe('First prompt')
    useAppStore.getState().redoPrompt()
    expect(useAppStore.getState().prompt).toBe('Second prompt')
  })

  it('groups rapid typing into a single undo step', () => {
    useAppStore.getState().applyGeneratedPrompt('Base')
    useAppStore.getState().editPrompt('Base edited')
    useAppStore.getState().editPrompt('Base edited again')
    vi.advanceTimersByTime(750)
    useAppStore.getState().editPrompt('Base edited a third time')
    expect(useAppStore.getState().prompt).toBe('Base edited a third time')

    useAppStore.getState().undoPrompt()
    expect(useAppStore.getState().prompt).toBe('Base edited again')
    useAppStore.getState().undoPrompt()
    expect(useAppStore.getState().prompt).toBe('Base')
    useAppStore.getState().redoPrompt()
    expect(useAppStore.getState().prompt).toBe('Base edited again')
  })

  it('does not create undo steps for identical edits', () => {
    useAppStore.getState().applyGeneratedPrompt('Stable prompt')
    useAppStore.getState().editPrompt('Stable prompt')
    expect(useAppStore.getState().promptUndo).toEqual([])
  })
})
