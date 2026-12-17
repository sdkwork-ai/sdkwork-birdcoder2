/** Transient summon failure feedback that survives leaving the market. */
import type { ReactNode } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

/** One reported summon failure; `seq` restarts repeated notifications. */
export interface SummonToastState {
  readonly message: string
  readonly seq: number
}

/** Store the summon action reports into and the shell overlay reads. */
export interface SummonToastSource {
  readonly hooks: { readonly toast: HostObservable<SummonToastState | null> }
  readonly report: (message: string) => void
  readonly dismiss: () => void
}

/**
 * Create the transient summon-failure notification source.
 * @returns the observable message with report and dismiss actions.
 */
export function createSummonToastSource(): SummonToastSource {
  const store = createSnapshotStore<SummonToastState | null>(null)
  let seq = 0
  return {
    hooks: { toast: store },
    report: (message) => {
      seq += 1
      store.set({ message, seq })
    },
    dismiss: () => { store.set(null) },
  }
}

/** Props of the frame-wide summon notification entry. */
export type SummonToastProps = PropsRuntime<'shell.overlay'>
  & InjectFace<Omit<SummonToastSource, 'report'>>

/**
 * Render one summon failure.
 * @param props - the notification hook and dismiss action.
 * @returns the transient error banner, or null.
 */
export function SummonToast({ useToast, dismiss }: SummonToastProps): ReactNode {
  const toast = useToast(current => current)
  if (toast === null) return null
  return (
    <Toast
      key={`summon-toast-${String(toast.seq)}`}
      text={toast.message}
      icon={<IconWarningOutlineRegular />}
      holdMs={6000}
      onDone={dismiss}
    />
  )
}
