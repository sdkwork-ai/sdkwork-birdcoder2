// @vitest-environment jsdom
/**
 * Message action row ordering: the row seats plugin controls at named
 * positions, and a trailing contribution lands after the branch (share)
 * control — never ahead of the copy control.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'

import { MessageIconActions } from '../src/client/chat/MessageIconActions.tsx'

afterEach(() => { cleanup() })

/** Minimal translate seat: echoes the key so the row's own labels identify it. */
const t = ((key: string) => key) as unknown as Parameters<typeof MessageIconActions>[0]['t']

describe('MessageIconActions ordering', () => {
  it('seats trailing actions after the branch control and before the clock', () => {
    const view = render(
      <MessageIconActions
        text="hello"
        time={1_700_000_000_000}
        clock="end"
        onBranch={() => {}}
        leadingActions={<button type="button" aria-label="leading" />}
        extraActions={<button type="button" aria-label="extra" />}
        trailingActions={<button type="button" aria-label="trailing" />}
        usageAction={<span>usage</span>}
        t={t}
      />,
    )

    const row = view.container.firstElementChild as HTMLElement
    const labels = [...row.querySelectorAll('button')]
      .map(button => button.getAttribute('aria-label') ?? '')

    // Positions are asserted by index: the row's own controls report their
    // locale keys through the echoing `t` seat above.
    expect(labels[0]).toBe('leading')
    expect(labels[1]).toBe('copy')
    expect(labels[2]).toBe('extra')
    expect(labels[3]).toBe('message.branch')
    expect(labels[4]).toBe('trailing')
  })

  it('omits the trailing seat entirely when no contribution is registered', () => {
    const view = render(
      <MessageIconActions
        text="hello"
        clock="end"
        t={t}
      />,
    )
    const row = view.container.firstElementChild as HTMLElement
    expect(row.querySelectorAll('button')).toHaveLength(1)
  })
})
