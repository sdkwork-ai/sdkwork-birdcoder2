// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusComposerWhenReady } from '../src/client/composerFocus.ts'

afterEach(() => { document.body.innerHTML = '' })

describe('focusComposerWhenReady', () => {
  it('waits for the session composer card, then focuses it and stops', () => {
    const card = document.createElement('div')
    const input = document.createElement('input')
    card.append(input)
    document.body.append(card)
    const queue: (() => void)[] = []
    const focus = vi.fn(() => { input.focus() })
    let ready = false
    focusComposerWhenReady({
      sessionId: 'session-1',
      isCurrent: () => true,
      card: () => (ready ? card : null),
      focus,
      now: () => 0,
      schedule: (callback) => { queue.push(callback) },
      limitMs: 100,
    })
    expect(focus).not.toHaveBeenCalled()
    expect(queue).toHaveLength(1)

    ready = true
    queue.shift()?.()
    expect(focus).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(input)
    expect(queue).toHaveLength(0)
  })

  it('stops when another conversation became current before the card landed', () => {
    const queue: (() => void)[] = []
    const focus = vi.fn()
    let current = true
    focusComposerWhenReady({
      sessionId: 'session-1',
      isCurrent: () => current,
      card: () => null,
      focus,
      now: () => 0,
      schedule: (callback) => { queue.push(callback) },
    })
    current = false
    queue.shift()?.()
    expect(focus).not.toHaveBeenCalled()
    expect(queue).toHaveLength(0)
  })

  it('gives up at the bounded deadline when focus never lands in the card', () => {
    const card = document.createElement('div')
    const queue: (() => void)[] = []
    let now = 0
    const focus = vi.fn()
    focusComposerWhenReady({
      sessionId: 'session-1',
      isCurrent: () => true,
      card: () => card,
      focus,
      now: () => now,
      schedule: (callback) => { queue.push(callback) },
      limitMs: 100,
    })
    queue.shift()?.()
    expect(focus).toHaveBeenCalledTimes(1)
    expect(queue).toHaveLength(1)
    now = 101
    queue.shift()?.()
    expect(focus).toHaveBeenCalledTimes(2)
    expect(queue).toHaveLength(0)
  })
})
