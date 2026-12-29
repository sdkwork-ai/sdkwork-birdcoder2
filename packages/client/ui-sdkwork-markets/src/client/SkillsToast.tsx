/** Transient skill feedback that survives the Skills panel. */
import type { ReactNode } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

const NS = 'markets'

/** One completed skill operation worth reporting transiently. */
export type SkillsToastOutcome =
  | { readonly kind: 'added'; readonly name: string }
  | { readonly kind: 'imported'; readonly name: string }
  | { readonly kind: 'failed'; readonly detail?: string }

/** One announced outcome; `seq` restarts repeated notifications. */
export type SkillsToastState = SkillsToastOutcome & { readonly seq: number }

/** Store that the catalog reports into and the shell overlay reads. */
export interface SkillsToastSource {
  readonly hooks: { readonly toast: HostObservable<SkillsToastState | null> }
  readonly report: (outcome: SkillsToastOutcome) => void
  readonly dismiss: () => void
}

/**
 * Create the transient Skills notification source.
 * @returns the observable outcome with report and dismiss actions.
 */
export function createSkillsToastSource(): SkillsToastSource {
  const store = createSnapshotStore<SkillsToastState | null>(null)
  let seq = 0
  return {
    hooks: { toast: store },
    report: (outcome) => {
      seq += 1
      store.set({ ...outcome, seq })
    },
    dismiss: () => { store.set(null) },
  }
}

/** Props of the frame-wide Skills notification entry. */
export type SkillsToastProps = PropsRuntime<'shell.overlay'>
  & PropsLocale<typeof NS>
  & InjectFace<Omit<SkillsToastSource, 'report'>>

/**
 * Render one skill outcome.
 * @param props - the notification hook, dismiss action, and locale seat.
 * @returns the transient banner, or null.
 */
export function SkillsToast({ useToast, dismiss, t }: SkillsToastProps): ReactNode {
  const toast = useToast(current => current)
  if (toast === null) return null
  const key = `skills-toast-${String(toast.seq)}`
  if (toast.kind === 'failed') {
    const detail = toast.detail?.trim() ?? ''
    const text = detail === '' ? t('skills.catalog.addFailed') : t('install.failed', { detail })
    return <Toast key={key} text={text} icon={<IconWarningOutlineRegular />} onDone={dismiss} />
  }
  if (toast.kind === 'imported') {
    return (
      <Toast
        key={key}
        text={`${t('skills.import.installed', { name: toast.name })} · ${t('skills.catalog.restartNotice')}`}
        tone="success"
        onDone={dismiss}
      />
    )
  }
  return (
    <Toast
      key={key}
      text={t('skills.catalog.addedNotice', { name: toast.name })}
      tone="success"
      onDone={dismiss}
    />
  )
}
