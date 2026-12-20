// @vitest-environment jsdom

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { ModelPriceGroupPane, type ModelPriceGroupPaneProps } from '../src/client/ModelPriceGroupPane.tsx'
import { ModelPriceGroupRow, type ModelPriceGroupRowProps } from '../src/client/ModelPriceGroupRow.tsx'
import type { PriceGroupState } from '../src/client/model-price-groups.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const MODEL = 'deepseek/deepseek-flash'

const READY: PriceGroupState = {
  status: 'ready',
  model: MODEL,
  groups: [
    { code: 'cheap', name: '经济池', multiplier: '1.00', isDefault: true, selected: true },
    { code: 'premium', name: '高级池', multiplier: '1.50', isDefault: false, selected: false },
  ],
  pinned: null,
  saving: false,
  error: null,
}

function projection(provider = 'birdcoder') {
  return { lastUsed: null, next: { provider, model: MODEL } }
}

function rowProps(
  state: PriceGroupState = READY,
  provider = 'birdcoder',
  model = MODEL,
  flyout = '',
): ModelPriceGroupRowProps {
  return {
    sessionId: 's1' as never,
    useSession: () => undefined,
    useSessions: () => undefined,
    useProjection: () => projection(provider),
    usePriceGroup: (select: (value: PriceGroupState) => unknown) => select(state),
    provider,
    model,
    flyout,
    load: vi.fn(),
    select: vi.fn(async () => null),
    locked: false,
    openPane: vi.fn(),
    dismiss: vi.fn(),
    reportFailure: vi.fn(),
    t: makeTranslate(zh),
  } as unknown as ModelPriceGroupRowProps
}

function paneProps(state: PriceGroupState = READY, provider = 'birdcoder'): ModelPriceGroupPaneProps {
  const base = rowProps(state, provider) as unknown as ModelPriceGroupPaneProps
  return base
}

it('renders nothing for a provider other than the relay route', () => {
  const view = render(<ModelPriceGroupRow {...rowProps(READY, 'deepseek-official')} />)
  expect(screen.queryByRole('menuitem')).toBeNull()
  expect(view.container.textContent).toBe('')
})

it('shows the effective default, opens the picker on hover, and drills on click', async () => {
  const props = rowProps()
  render(<ModelPriceGroupRow {...props} />)
  const row = screen.getByRole('menuitem', { name: /模型价格分组/ })
  expect(row.textContent).toBe('模型价格分组经济池×1.0')
  expect(row.getAttribute('data-model-menu-pane')).toBe('model-price-group')
  // The row is the flyout's opener: the panel watches this marker for the
  // pointer, and the row reports whether its flyout is the one open.
  expect(row.getAttribute('data-model-flyout')).toBe('model-price-group')
  expect(row.getAttribute('aria-expanded')).toBe('false')
  // The read waits out the hover dwell so a sweep down the list costs nothing.
  expect(props.load).not.toHaveBeenCalled()
  await waitFor(() => { expect(props.load).toHaveBeenCalledExactlyOnceWith(MODEL) })
  fireEvent.click(row)
  expect(props.openPane).toHaveBeenCalledExactlyOnceWith({
    key: 'model-price-group',
    title: '模型价格分组',
    target: { provider: 'birdcoder', model: MODEL },
  })
})

it('reports its flyout as expanded while the panel shows it', () => {
  render(<ModelPriceGroupRow {...rowProps(READY, 'birdcoder', MODEL, 'model-price-group')} />)
  expect(screen.getByRole('menuitem').getAttribute('aria-expanded')).toBe('true')
})

it('keeps the multiplier inside the value cell so the chevron has room', () => {
  render(<ModelPriceGroupRow {...rowProps()} />)
  const row = screen.getByRole('menuitem', { name: /模型价格分组/ })
  expect(within(screen.getByText('经济池').parentElement!).getByText('×1.0')).toBeTruthy()
  expect(row.lastElementChild?.getAttribute('aria-hidden')).toBe('true')
})

it('keeps the selected group and the chevron on the row\'s single trailing line', async () => {
  // jsdom has no layout, so the one-line contract is pinned on the stylesheet
  // that lays the row out: no wrapping, the group name alone ellipsizes, and
  // the chevron never shrinks away.
  const sheet = await readFile(
    resolve(process.cwd(), 'packages/client/ui-sdkwork-model-price-group/src/client/ModelPriceGroup.module.css'),
    'utf8',
  )
  const bodyOf = (selector: string): string => {
    const start = sheet.indexOf(`${selector} {`)
    expect(start, selector).toBeGreaterThan(-1)
    return sheet.slice(start, sheet.indexOf('}', start))
  }
  expect(bodyOf('.summary')).toContain('flex-wrap: nowrap')
  expect(bodyOf('.summaryValue')).toContain('flex-wrap: nowrap')
  const group = bodyOf('.summaryGroup')
  expect(group).toContain('overflow: hidden')
  expect(group).toContain('text-overflow: ellipsis')
  expect(group).toContain('white-space: nowrap')
  expect(bodyOf('.chevron')).toContain('flex: 0 0 12px')
})

it('carries a long group name in full as the ellipsized cell\'s title', () => {
  const longName = '超级长的分组名称需要被省略为一行显示'
  const state = {
    ...READY,
    groups: READY.groups.map(group => group.code === 'cheap' ? { ...group, name: longName } : group),
  }
  render(<ModelPriceGroupRow {...rowProps(state)} />)
  const cell = screen.getByText(longName)
  expect(cell.getAttribute('title')).toBe(longName)
  // The full name stays in the row's text, so assistive technology and the
  // pick the row opens both present it untruncated.
  expect(screen.getByRole('menuitem', { name: /模型价格分组/ }).textContent).toContain(longName)
})

it('shows the pinned group and its 倍率, and blocks the picker while locked', () => {
  const props = rowProps({ ...READY, pinned: 'premium' })
  const view = render(<ModelPriceGroupRow {...props} />)
  expect(screen.getByRole('menuitem').textContent).toBe('模型价格分组高级池×1.5')
  view.rerender(<ModelPriceGroupRow {...props} locked />)
  const row = screen.getByRole('menuitem')
  expect(row.hasAttribute('disabled')).toBe(true)
  fireEvent.click(row)
  expect(props.openPane).not.toHaveBeenCalled()
})

it('holds the value while another model\'s groups are the ones loaded', () => {
  const view = render(<ModelPriceGroupRow {...rowProps({ ...READY, status: 'loading' }, 'birdcoder', 'openai/gpt-6')} />)
  expect(screen.getByRole('menuitem').textContent).toBe('模型价格分组…')
  view.rerender(<ModelPriceGroupRow {...rowProps({ ...READY, status: 'idle', model: null }, 'birdcoder', 'openai/gpt-6')} />)
  expect(screen.getByRole('menuitem').textContent).toBe('模型价格分组')
})

it('lists the inherited default and every group, checked on the pinned one', () => {
  const props = paneProps({ ...READY, pinned: 'premium' })
  render(<ModelPriceGroupPane {...props} />)
  const menu = screen.getByRole('menu', { name: '模型价格分组' })
  const options = within(menu).getAllByRole('menuitemradio')
  // Every row carries its own 倍率, the inherited row included: it quotes the
  // group the account default resolves to, which is where the choice lands.
  expect(options.map(option => option.textContent)).toEqual([
    '跟随默认分组×1.0',
    '经济池×1.0',
    '高级池×1.5',
  ])
  expect(options.map(option => option.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true'])
  expect(screen.getByText('跟随默认分组').closest('button')).toBe(options[0])
  expect(options[2].getAttribute('title')).toBe('premium')
})

it('keeps a multiplier column even for a group the catalog priced without one', () => {
  const unpriced = {
    ...READY,
    groups: [
      { code: 'cheap', name: '经济池', multiplier: '1.00', isDefault: true, selected: true },
      { code: 'legacy', name: '旧池', multiplier: null, isDefault: false, selected: false },
    ],
  }
  render(<ModelPriceGroupPane {...paneProps(unpriced)} />)
  const options = screen.getAllByRole('menuitemradio')
  expect(options.map(option => option.textContent)).toEqual(['跟随默认分组×1.0', '经济池×1.0', '旧池'])
  // The empty cell still renders, so the names and checks below it stay aligned.
  const cells = options.map(option => option.lastElementChild?.previousElementSibling?.textContent)
  expect(cells).toEqual(['×1.0', '×1.0', ''])
})

it('shows no multiplier on the row before the groups are known', () => {
  // Still reading this model's groups: the caption is pending, so there is
  // nothing to quote a 倍率 for yet. The state still names another model, which
  // is what a first load of the previewed row looks like.
  const pending = { ...READY, status: 'loading' as const, groups: [] }
  const view = render(<ModelPriceGroupRow {...rowProps(pending, 'birdcoder', 'openai/gpt-6')} />)
  expect(screen.getByRole('menuitem').textContent).toBe('模型价格分组…')
  // Loaded, but the catalog priced no group: the name stands alone.
  view.rerender(<ModelPriceGroupRow {...rowProps({ ...READY, groups: READY.groups.map(group => ({ ...group, multiplier: null })) })} />)
  expect(screen.getByRole('menuitem').textContent).toBe('模型价格分组经济池')
})

it('describes the model its opener named instead of the current selection', () => {
  const props = {
    ...paneProps(READY, 'birdcoder'),
    target: { provider: 'birdcoder', model: 'anthropic/claude-fable-5-1' },
  }
  render(<ModelPriceGroupPane {...props} />)
  expect(props.load).toHaveBeenCalledWith('anthropic/claude-fable-5-1')
})

it('saves the chosen group and dismisses the menu', async () => {
  const props = paneProps()
  render(<ModelPriceGroupPane {...props} />)
  await waitFor(() => { expect(screen.getAllByRole('menuitemradio')).toHaveLength(3) })
  fireEvent.click(screen.getByRole('menuitemradio', { name: '高级池' }))
  await waitFor(() => { expect(props.dismiss).toHaveBeenCalledOnce() })
  expect(props.select).toHaveBeenCalledExactlyOnceWith({ model: MODEL, groupCode: 'premium' })
  expect(props.reportFailure).not.toHaveBeenCalled()
})

it('clears the rule through the inherited row', async () => {
  const props = paneProps({ ...READY, pinned: 'premium' })
  render(<ModelPriceGroupPane {...props} />)
  fireEvent.click(screen.getByRole('menuitemradio', { name: '跟随默认分组' }))
  await waitFor(() => { expect(props.select).toHaveBeenCalledWith({ model: MODEL, groupCode: null }) })
  await waitFor(() => { expect(props.dismiss).toHaveBeenCalledOnce() })
})

it('reports a rejected save through the menu host and stays open', async () => {
  const props = { ...paneProps(), select: vi.fn(async () => 'group is not available to this user') }
  render(<ModelPriceGroupPane {...props} />)
  fireEvent.click(screen.getByRole('menuitemradio', { name: '高级池' }))
  await waitFor(() => { expect(props.reportFailure).toHaveBeenCalledWith(expect.stringContaining('group is not available to this user')) })
  expect(props.dismiss).not.toHaveBeenCalled()
  expect(screen.getAllByRole('menuitemradio').every(option => !option.hasAttribute('disabled'))).toBe(true)
})

it('disables every row while a save is in flight', async () => {
  let settle: (() => void) | undefined
  const props = {
    ...paneProps(),
    select: vi.fn(() => new Promise<string | null>((resolve) => { settle = () => { resolve(null) } })),
  }
  render(<ModelPriceGroupPane {...props} />)
  fireEvent.click(screen.getByRole('menuitemradio', { name: '高级池' }))
  await waitFor(() => { expect(screen.getAllByRole('menuitemradio').every(option => option.hasAttribute('disabled'))).toBe(true) })
  fireEvent.click(screen.getByRole('menuitemradio', { name: '经济池' }))
  expect(props.select).toHaveBeenCalledTimes(1)
  settle?.()
  await waitFor(() => { expect(props.dismiss).toHaveBeenCalledOnce() })
})

it('shows the loading, failed, and empty states', async () => {
  const loading = { ...READY, status: 'loading' as const, groups: [], pinned: null }
  const view = render(<ModelPriceGroupPane {...paneProps(loading)} />)
  expect(screen.getByRole('status').textContent).toBe('正在加载分组…')
  const failed = { ...READY, status: 'failed' as const, groups: [], pinned: null, error: 'offline' }
  const retryProps = paneProps(failed)
  view.rerender(<ModelPriceGroupPane {...retryProps} />)
  expect(screen.getByRole('alert').textContent).toContain('无法加载分组：offline')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(retryProps.load).toHaveBeenCalledWith(MODEL)
  const empty = { ...READY, groups: [] }
  view.rerender(<ModelPriceGroupPane {...paneProps(empty)} />)
  expect(screen.getByRole('status').textContent).toBe('当前模型没有可选分组。')
})

it('reads the previewed model again when the pointer moves to another row', async () => {
  const props = rowProps()
  const view = render(<ModelPriceGroupRow {...props} />)
  const other = 'anthropic/claude-fable-5-1'
  await waitFor(() => { expect(props.load).toHaveBeenCalledWith(MODEL) })
  view.rerender(<ModelPriceGroupRow {...props} model={other} />)
  await waitFor(() => { expect(props.load).toHaveBeenCalledWith(other) })
})

it('renders nothing when the Session is outside the relay provider', () => {
  const view = render(<ModelPriceGroupPane {...paneProps(READY, 'deepseek-official')} />)
  expect(view.container.textContent).toBe('')
})
