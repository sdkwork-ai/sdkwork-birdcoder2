// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusComposerWhenReady } from '../src/client/composer-focus.ts'

afterEach(() => { document.body.innerHTML = '' })

describe('focusComposerWhenReady', () => {
  it('waits for the Session composer card, then focuses it and stops', () => {
    const card = document.createElement('div')
    const input = document.createElement('input')
    card.append(input)
    document.body.append(card)
    const queue: (() => void)[] = []
    const focus = vi.fn(() => { input.focus() })
    let ready = false
    focusComposerWhenReady({
      isCurrent: () => true,
      card: () => (ready ? card : null),
      focus,
      schedule: (callback) => { queue.push(callback) },
    })

    queue.shift()?.()
    expect(focus).not.toHaveBeenCalled()

    ready = true
    queue.shift()?.()
    expect(focus).toHaveBeenCalledOnce()
    expect(queue).toHaveLength(0)
  })

  it('stops when another Session became current before the card landed', () => {
    const queue: (() => void)[] = []
    const focus = vi.fn()
    let current = true
    focusComposerWhenReady({
      isCurrent: () => current,
      card: () => null,
      focus,
      schedule: (callback) => { queue.push(callback) },
    })

    current = false
    queue.shift()?.()
    expect(focus).not.toHaveBeenCalled()
    expect(queue).toHaveLength(0)
  })

  it('stops when navigation is disposed before the card lands', () => {
    const queue: (() => void)[] = []
    const focus = vi.fn()
    focusComposerWhenReady({
      isCurrent: () => true,
      aborted: () => true,
      card: () => null,
      focus,
      schedule: (callback) => { queue.push(callback) },
    })

    queue.shift()?.()
    expect(queue).toHaveLength(0)
    expect(focus).not.toHaveBeenCalled()
  })

  it('retries a card that did not take focus until the deadline', () => {
    const card = document.createElement('div')
    const focus = vi.fn()
    const queue: (() => void)[] = []
    let now = 0
    focusComposerWhenReady({
      isCurrent: () => true,
      card: () => card,
      focus,
      now: () => now,
      limitMs: 10,
      schedule: (callback) => { queue.push(callback) },
    })

    queue.shift()?.()
    expect(focus).toHaveBeenCalledOnce()
    expect(queue).toHaveLength(1)
    now = 10
    queue.shift()?.()
    expect(focus).toHaveBeenCalledTimes(2)
    expect(queue).toHaveLength(0)
  })
})
