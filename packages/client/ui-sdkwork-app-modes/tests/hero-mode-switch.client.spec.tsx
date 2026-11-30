// @vitest-environment jsdom
/**
 * Hero scene-switcher spec: the connected segmented pill bar renders one
 * scene per chip in order, keeps Code as the resting staging, and stages on
 * click without navigating — the frame mode must never be touched from the
 * pills, and the Code surface carries no sign-in gate: a staged scene's
 * destination page states its own requirement. (The staged scene's skill tags
 * live below the composer card; see scene-skill-tags.client.spec.tsx.) The
 * pills are optional chrome: the General settings page's scene-switcher row
 * can hide them, which the seat store mirrors.
 */
import { describe, expect, it } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore as createRuntimeSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { HeroModeSwitch, type HeroModeSwitchProps } from '../src/client/HeroModeSwitch.tsx'
import { createHeroSceneStore } from '../src/client/hero-scene-store.ts'
import { createSettingsToggleStore } from '../src/client/settings-toggle-store.ts'
const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

/** Locale seat stand-in: keys render verbatim so assertions read the contract. */
const t = ((key: string) => key) as HeroModeSwitchProps['t']

/** Empty global standard-kit hooks (the switcher reads neither). */
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = sel => sel({ activePanelId: null, selectedEntryId: null })

/** Empty root standard-kit hooks (the switcher reads none). */
function emptySessions() {
  return bindSnapshotSelector(createRuntimeSnapshotStore<SessionListState>(
    { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createRuntimeSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

function mount(value: boolean | undefined = true) {
  const scene = createHeroSceneStore()
  const store = createSettingsToggleStore().create()
  store.actions.sync({ value, writable: true, revision: 0 })
  const view = render(
    <HeroModeSwitch
      {...allowAllAccess}
      {...responsiveHooks()}
      {...themeHooks()}
      useContextMenu={contextMenuHook()}
      useSessions={emptySessions()}
      useWorkspaces={emptyWorkspaces()}
      useSessionStatus={useSessionStatus}
      useSessionRetainInfo={() => undefined}
      usePanelInfo={usePanelInfo}
      useResource={useResource}
      useStore={bindSnapshotSelector(store)}
      actions={store.actions}
      scene={scene}
      t={t}
    />,
  )
  return { view, scene, store }
}

describe('HeroModeSwitch', () => {
  it('renders one chip per scene in order, with Code staged and the others not', () => {
    const { view } = mount()
    const pills = [...view.container.querySelectorAll('[data-scene-pills] > button')]
    expect(pills.map(p => p.textContent)).toEqual([
      'heroSwitch.code', 'heroSwitch.video', 'heroSwitch.document',
    ])
    expect(pills.map(p => p.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false'])
    // The resting staging carries the active chrome; idle chips do not.
    expect(pills[0].className).toContain('active')
    expect(pills[1].className).not.toContain('active')
    // The group announces itself for assistive tech.
    expect(view.container.querySelector('[data-scene-pills]')!.getAttribute('aria-label')).toBe('heroSwitch.group')
  })

  it('stages a scene on click without switching the frame mode', () => {
    const { view, scene } = mount()
    const pills = () => [...view.container.querySelectorAll('[data-scene-pills] > button')]
    fireEvent.click(pills()[1]) // video
    // Staging is store state, not navigation: the selection moves on screen.
    expect(scene.get()).toBe('video')
    expect(pills().map(p => p.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false'])
    expect(pills()[1].className).toContain('active')
    fireEvent.click(pills()[2]) // document
    expect(scene.get()).toBe('document')
    fireEvent.click(pills()[0]) // back to code — the resting scene
    expect(scene.get()).toBe('code')
  })

  it('renders nothing when the scene-switcher preference is off', () => {
    const { view } = mount(false)
    expect(view.container.querySelector('[data-scene-pills]')).toBeNull()
  })

  it('keeps rendering while the scope has no value yet (the shipped default)', () => {
    const { view } = mount(undefined)
    expect(view.container.querySelector('[data-scene-pills]')).not.toBeNull()
  })

  it('follows a live preference change without a remount', () => {
    const { view, store } = mount(true)
    expect(view.container.querySelector('[data-scene-pills]')).not.toBeNull()

    act(() => { store.actions.sync({ value: false, writable: true, revision: 1 }) })
    expect(view.container.querySelector('[data-scene-pills]')).toBeNull()

    act(() => { store.actions.sync({ value: true, writable: true, revision: 2 }) })
    expect(view.container.querySelector('[data-scene-pills]')).not.toBeNull()
  })
})
