// @vitest-environment jsdom
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { OwnerOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate, responsiveHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { ModelDirectoryState } from '../src/client/directory.ts'
import { ModelSelect } from '../src/client/ModelSelect.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

// jsdom implements no layout, so the list's scroll-into-view needs a stub.
beforeEach(() => {
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: vi.fn() })
  onTestFinished(() => {
    if (descriptor === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    else Object.defineProperty(Element.prototype, 'scrollIntoView', descriptor)
  })
})

const t = makeTranslate(en)

function directory(): ReturnType<typeof createSnapshotStore<ModelDirectoryState>> {
  return createSnapshotStore<ModelDirectoryState>({
    current: { provider: 'relay', model: 'alpha' },
    routable: true,
    groups: [{
      id: 'relay',
      name: 'BirdCoder',
      models: [
        { id: 'alpha', name: 'Alpha', description: 'First model' },
        { id: 'beta', name: 'Beta', description: 'Second model' },
      ],
    }],
    failures: [],
    status: 'ready',
    pending: null,
    error: null,
  })
}

/** Every contribution the picker asks for, recorded so the test can assert on its owner share. */
function setup(options: { mobile?: boolean; drill?: boolean } = {}) {
  const opened: Parameters<OwnerOf<'conversation.input.model.details'>['openPane']>[0][] = []
  const owners: OwnerOf<'conversation.input.model.details'>[] = []
  const flyouts: OwnerOf<'conversation.input.model.detail.flyout'>[] = []
  const renderSlot: ComponentProps<typeof ModelSelect>['renderSlot'] = (name, owner, slotOptions) => {
    if (name === 'conversation.input.model.details') {
      const controls = owner as object as OwnerOf<'conversation.input.model.details'>
      owners.push(controls)
      return <button
        type="button"
        role="menuitem"
        data-model-menu-pane="fixture"
        // The marker the panel watches: entering this row opens the flyout.
        data-model-flyout="fixture"
        disabled={controls.locked}
        onClick={() => {
          controls.openPane({ key: 'fixture', title: 'Fixture settings', target: { provider: controls.provider, model: controls.model } })
        }}
      >Group for {controls.model}</button>
    }
    if (name === 'conversation.input.model.detail.flyout') {
      const controls = owner as object as OwnerOf<'conversation.input.model.detail.flyout'>
      flyouts.push(controls)
      expect(slotOptions?.entryKey).toBe('fixture')
      return <button type="button" role="menuitemradio" aria-checked={false}
        onClick={() => {
          controls.openPane({ key: 'fixture', title: 'Fixture settings', target: { provider: controls.provider, model: controls.model } })
        }}>
        Flyout for {controls.model}
      </button>
    }
    if (name === 'conversation.input.model.pane') {
      const controls = owner as object as OwnerOf<'conversation.input.model.pane'>
      expect(slotOptions?.entryKey).toBe('fixture')
      return <p>Pane for {controls.target?.model ?? 'none'}</p>
    }
    return slotOptions?.fallback ?? null
  }
  render(<ModelSelect {...responsiveHooks({ mobile: options.mobile ?? false })} locked={false} available
    directory={directory()} load={vi.fn()} resolveText={text => typeof text === 'string' ? text : text.en}
    select={vi.fn()} t={t} renderSlot={renderSlot} />)
  fireEvent.click(screen.getByRole('button', { name: /^Select model/ }))
  if (options.drill ?? true) fireEvent.click(screen.getByRole('menuitem', { name: /^Model/ }))
  return { owners, opened, flyouts }
}

it('describes the hovered model beside the list, with its contributed rows', () => {
  const { owners } = setup()
  expect(document.querySelector('[data-model-detail-panel]')).toBeNull()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  const panel = screen.getByRole('group', { name: 'Beta' })
  expect(panel.textContent).toContain('Second model')
  expect(panel.textContent).toContain('BirdCoder')
  expect(panel.textContent).toContain('Model IDbeta')
  expect(within(panel).getByRole('menuitem', { name: 'Group for beta' })).toBeTruthy()
  // The contribution answers for the previewed row, not the Session's selection.
  expect(owners.at(-1)).toMatchObject({ provider: 'relay', model: 'beta', locked: false })
})

it('moves the panel, and its anchor, to the row the pointer enters next', () => {
  setup()
  const alpha = screen.getByRole('menuitemradio', { name: 'Alpha' })
  const beta = screen.getByRole('menuitemradio', { name: 'Beta' })
  fireEvent.mouseEnter(alpha)
  expect(alpha.hasAttribute('data-model-detail')).toBe(true)
  expect(screen.getByRole('group', { name: 'Alpha' }).textContent).toContain('First model')
  fireEvent.mouseEnter(beta)
  expect(alpha.hasAttribute('data-model-detail')).toBe(false)
  expect(beta.hasAttribute('data-model-detail')).toBe(true)
  expect(screen.queryByRole('group', { name: 'Alpha' })).toBeNull()
})

it('opens the entered row\'s flyout beside the panel, naming the previewed model', () => {
  const { owners } = setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  const panel = screen.getByRole('group', { name: 'Beta' })
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).toBeNull()
  const row = within(panel).getByRole('menuitem', { name: 'Group for beta' })
  // The row learns whether its own flyout is the open one.
  expect(owners.at(-1)?.flyout).toBe('')
  fireEvent.mouseOver(row)
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout?.textContent).toBe('Flyout for beta')
  expect(flyout?.getAttribute('aria-label')).toBe('Quick pick for Beta')
  expect(owners.at(-1)?.flyout).toBe('fixture')
})

it('gives the flyout the previewed model, its own key, and the pane controls', () => {
  const { flyouts } = setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = flyouts.at(-1)
  expect(flyout?.flyout).toBe('fixture')
  expect(flyout?.provider).toBe('relay')
  expect(flyout?.model).toBe('beta')
  // The flyout is a pane's share: it names the model it describes and can
  // drill into the full pane for the same one.
  expect(flyout?.target).toEqual({ provider: 'relay', model: 'beta' })
  expect(typeof flyout?.openPane).toBe('function')
})

it('keeps the flyout inside the panel that scopes its anchor', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const panel = screen.getByRole('group', { name: 'Beta' })
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout).not.toBeNull()
  // The panel scopes the anchor name to its own subtree, so a flyout outside
  // that scope could not see the row it answers for and would sit at the
  // viewport's inset instead of beside the row.
  expect(panel.contains(flyout)).toBe(true)
})

it('hangs the flyout under its row, and above it only when the end is too close', async () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout).not.toBeNull()
  // jsdom resolves no layout and loads no stylesheet, so the placement is
  // asserted on the rule that produces it: an inline-end area would flip to
  // the row's START side when the row sits near the viewport's end, which
  // lands the quick pick back across the model list. The block-end area hangs
  // it under the row, and the first fallback moves it above rather than
  // sideways.
  const sheet = await readFile(
    resolve(process.cwd(), 'packages/client/ui-model-selection/src/client/ModelSelect.module.css'),
    'utf8',
  )
  const rule = sheet.slice(sheet.indexOf('.detailFlyout {'))
  expect(rule.slice(0, rule.indexOf('}'))).toContain('position-area: block-end span-inline-end')
  // An `inset` would pin the box to the viewport's own edges and override the
  // area the browser resolved.
  expect(rule.slice(0, rule.indexOf('}'))).toContain('inset: auto')
  expect(rule).toContain('--dsh-model-flyout-above')
})

it('gives the flyout the panel\'s width, so the two read as one column', async () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout).not.toBeNull()
  // The row the flyout answers for spans the panel's whole width, so a box of
  // the panel's own width lines the two up edge to edge. A narrower box would
  // hang off the panel's trailing edge as a detached strip.
  const sheet = await readFile(
    resolve(process.cwd(), 'packages/client/ui-model-selection/src/client/ModelSelect.module.css'),
    'utf8',
  )
  const widthOf = (selector: string): string | undefined => {
    const start = sheet.indexOf(`${selector} {`)
    expect(start).toBeGreaterThan(-1)
    const body = sheet.slice(start, sheet.indexOf('}', start))
    return body.match(/width:\s*([^;]+);/)?.[1].trim()
  }
  expect(widthOf('.detailFlyout')).toBe(widthOf('.detail'))
})

it('keeps the flyout open while the pointer moves inside it, and closes it on leave', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const opened = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(opened).not.toBeNull()
  const row = screen.getByRole('menuitem', { name: 'Group for beta' })
  const option = screen.getByRole('menuitemradio', { name: 'Flyout for beta' })
  const flyout = (): Element | null => document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')
  // Crossing into the flyout leaves the row, but the pointer is still inside
  // the flyout's own marker.
  fireEvent.mouseOut(row, { relatedTarget: option })
  fireEvent.mouseOver(option)
  expect(flyout()).not.toBeNull()
  // Leaving for anything else closes it, and the panel stays where it was.
  fireEvent.mouseOut(option, { relatedTarget: document.body })
  expect(flyout()).toBeNull()
  expect(screen.getByRole('group', { name: 'Beta' })).toBeTruthy()
  // A leave without a related target (jsdom reports none for a synthetic
  // event) is settled by the press that follows: it landed elsewhere, so the
  // flyout is gone before its click could act on a row the pointer left.
  fireEvent.mouseOver(row)
  expect(flyout()).not.toBeNull()
  fireEvent.mouseOut(row)
  fireEvent.mouseDown(document.body)
  expect(flyout()).toBeNull()
})

it('closes the flyout when the pointer enters a row without one', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).not.toBeNull()
  fireEvent.mouseOver(screen.getByRole('menuitemradio', { name: 'Alpha' }))
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).toBeNull()
})

it('picks from the flyout for the previewed model and closes the menu', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Flyout for beta' }))
  expect(screen.getByText('Pane for beta')).toBeTruthy()
})
it('drops the flyout when the panel follows another model', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).not.toBeNull()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Alpha' }))
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).toBeNull()
})

it('opens a pane for the previewed model, and drops the panel with it', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Group for beta' }))
  expect(screen.getByText('Pane for beta')).toBeTruthy()
  expect(document.querySelector('[data-model-detail-panel]')).toBeNull()
})

it('keeps the contributed rows in the root menu where hover does not exist', () => {
  setup({ mobile: true, drill: false })
  // The trigger opened the root pane; the current model's rows sit in it.
  expect(screen.getByRole('menuitem', { name: 'Group for alpha' })).toBeTruthy()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Group for alpha' }))
  expect(screen.getByText('Pane for alpha')).toBeTruthy()
})
