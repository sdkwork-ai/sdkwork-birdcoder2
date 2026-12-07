// @vitest-environment jsdom
/**
 * The completed-Turn model label: a route reads as its recorded catalog name,
 * falls back to the provider-owned id, and never lets two providers' same-named
 * model read as one route.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { TurnModelLabel } from '../src/client/chat/TurnModelLabel.tsx'
import { modelLabelOf } from '../src/client/chat/token-format.ts'
import type { TurnTokenUsageRoute } from '../src/client/contract/chat-nodes.ts'
import { en } from '../src/client/locale.ts'

const t = makeTranslate(en, commonEn)
const route = (provider: string, model: string): TurnTokenUsageRoute => ({ provider, model })

afterEach(cleanup)

describe('TurnModelLabel', () => {
  it('names the route and carries its provider/model identity', () => {
    const view = render(<TurnModelLabel route={route('deepseek-official', 'deepseek-flash')} label="DeepSeek-V4.1-Flash" />)
    const label = view.container.querySelector<HTMLElement>('[data-turn-model]')!
    expect(label.textContent).toBe('DeepSeek-V4.1-Flash')
    expect(label.getAttribute('data-provider-id')).toBe('deepseek-official')
    expect(label.getAttribute('data-model-id')).toBe('deepseek-flash')
  })

  it('omits the identity attributes when the Turn split across routes', () => {
    const view = render(<TurnModelLabel route={undefined} label="A, B" />)
    const label = view.container.querySelector<HTMLElement>('[data-turn-model]')!
    expect(label.textContent).toBe('A, B')
    expect(label.hasAttribute('data-model-id')).toBe(false)
  })
})

describe('modelLabelOf', () => {
  it('uses the recorded catalog name when the route has one', () => {
    expect(modelLabelOf(route('deepseek-official', 'deepseek-flash'), 'DeepSeek-V4.1-Flash', t))
      .toBe('DeepSeek-V4.1-Flash')
  })

  it('falls back to the provider-owned id when no name was recorded', () => {
    expect(modelLabelOf(route('deepseek-official', 'deepseek-flash'), undefined, t)).toBe('deepseek-flash')
    // An empty name is not a name: it never renders as a blank label.
    expect(modelLabelOf(route('deepseek-official', 'deepseek-flash'), '', t)).toBe('deepseek-flash')
  })

  it('names the provider when two routes share a model id', () => {
    const official = route('deepseek-official', 'shared')
    const relay = route('relay', 'shared')
    expect(modelLabelOf(official, 'Shared', t, relay)).toBe('Shared (deepseek-official)')
    expect(modelLabelOf(relay, 'Shared', t, official)).toBe('Shared (relay)')
  })

  it('leaves a distinct route unqualified', () => {
    const official = route('deepseek-official', 'one')
    const relay = route('relay', 'two')
    expect(modelLabelOf(official, 'One', t, relay)).toBe('One')
    expect(modelLabelOf(official, undefined, t, route('relay', 'one'))).toBe('one')
  })
})
