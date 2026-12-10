// @vitest-environment jsdom
/** Assets page mounts the SDKWork Agents assets (资产) surface. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { createSnapshotStore, type SessionListState } from '@deepseek-ai/dsh-client-runtime/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { AssetsPage, type AssetsPageProps } from '../src/client/AssetsPage.tsx'

/** Signed-in gate stub: the page mount never opens the overlay in specs. */
const authGate = {
  isSignedIn: () => true,
  openSignInOverlay: () => {},
  subscribe: () => () => {},
}


vi.mock('../src/client/assetsHost.ts', () => ({
  AssetsApp: () => <div data-testid="sdkwork-assets-app" />,
}))

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {},
    jobsBySession: {}, currentAddress: undefined,
  }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

const t = ((key: string) => key) as AssetsPageProps['t']
const standard = {
  authGate, useSessions: emptySessions(), useWorkspaces: emptyWorkspaces() }

afterEach(cleanup)

describe('AssetsPage', () => {
  it('marks the assets page and mounts the embedded SDKWork assets surface', () => {
    const { container, getByTestId } = render(
      <AssetsPage {...standard} mode="assets" t={t} />,
    )
    const page = container.querySelector('[data-mode-page="assets"]')!
    expect(page.getAttribute('data-mode')).toBe('assets')
    expect(page.getAttribute('data-assets-surface')).toBe('sdkwork')
    expect(getByTestId('sdkwork-assets-app')).toBeTruthy()
  })

  it('prevents the embedded category strip from scrolling vertically', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'packages/client/ui-sdkwork-generations-assets/src/client/AssetsPage.module.css'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')
    const selector = "[data-sdk-surface='agents-assets'] [role='tablist']"
    const start = css.indexOf(selector)
    const open = css.indexOf('{', start)
    const end = css.indexOf('}', open)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(open).toBeGreaterThan(start)
    expect(end).toBeGreaterThan(open)
    const rule = css.slice(start, end + 1)
    expect(rule).toContain('overflow-y: hidden')
    expect(rule).toContain('padding-bottom: 12px')
    expect(rule).toContain('margin-bottom: -12px')
  })
})
