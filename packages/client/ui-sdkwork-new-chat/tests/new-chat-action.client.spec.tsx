// @vitest-environment jsdom
/**
 * New Chat sidebar entry spec: the wide row renders the compose glyph with
 * its label, the collapsed rail renders the icon control only, and a click
 * starts a Session through the shell's shared New Session action.
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { NewChatAction, type NewChatActionProps } from '../src/client/NewChatAction.tsx'
const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

/** Empty global standard-kit hooks (the entry reads none). */
function emptySessions() {
  const store = createSnapshotStore<SessionListState>(
    { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} })
  return bindSnapshotSelector(store)
}

function emptyWorkspaces() {
  const store = createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  })
  return bindSnapshotSelector(store)
}

/** Empty pending-interaction source (the entry reads none). */

/** Locale seat stand-in: keys render verbatim so assertions read the contract. */
const t = ((key: string) => key) as NewChatActionProps['t']

/** The entry reads none of the standard hooks; supply empty kit. */
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = sel => sel({ activePanelId: null, selectedEntryId: null })
const standard = {
  ...allowAllAccess, ...responsiveHooks(), ...themeHooks(),
  useContextMenu: contextMenuHook(),
  startSession: () => {},
  useSessions: emptySessions(), useWorkspaces: emptyWorkspaces(),
  useSessionStatus,
  useSessionRetainInfo: () => undefined,
  usePanelInfo, useResource,
}

describe('NewChatAction', () => {
  it('renders the labeled wide row and starts a Session on click', () => {
    const startSession = vi.fn()
    const { container } = render(
      <NewChatAction {...standard} startSession={startSession} wide={true} active={false} t={t} />,
    )
    const button = container.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe('action.newChat.label')
    expect(button.textContent).toContain('action.newChat')
    expect(button.querySelector('svg')).not.toBeNull()
    fireEvent.click(button)
    expect(startSession).toHaveBeenCalledTimes(1)
  })

  it('renders the icon-only rail control when the sidebar is collapsed', () => {
    const startSession = vi.fn()
    const { container } = render(
      <NewChatAction {...standard} startSession={startSession} wide={false} active={false} t={t} />,
    )
    const button = container.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe('action.newChat.label')
    expect(button.textContent).not.toContain('action.newChat')
    fireEvent.click(button)
    expect(startSession).toHaveBeenCalledTimes(1)
  })
})
