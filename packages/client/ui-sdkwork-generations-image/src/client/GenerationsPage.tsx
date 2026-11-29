/**
 * The image generation page: the center-column surface for the `image` mode,
 * keyed into the frame's `mode.page` slot. Mounts the SDKWork Agents creative
 * (生成) PC surface through this plugin's host adapter.
 *
 * The page states its sign-in requirement up front: generation needs a session
 * for the work it creates, so the embedded surface mounts only after IAM
 * reports signed in — signed out, the notice stands in for it and the page's
 * own sign-in button is the way into the overlay.
 */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import {
  AuthenticatedSdkworkModePage,
  type AuthenticatedSdkworkModePageInjected,
} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import { CreativeApp } from './creativeHost.ts'
import css from './GenerationsPage.module.css'

/** Injected business face: which mode this keyed entry renders. */
export interface ImageGenerationsPageInjected extends AuthenticatedSdkworkModePageInjected {
  /** The page's own mode id (the keyed registration's key). */
  mode: 'image'
}

/** Full component props: runtime share + injected mode + the locale seat. */
export type ImageGenerationsPageProps =
  PropsRuntime<'mode.page'>
  & ImageGenerationsPageInjected
  & PropsLocale<'generationsImage'>

/**
 * Render the SDKWork Agents creative (生成) page.
 * @param props - composed slot props (contract share + injected mode + locale seat).
 * @returns the page element tree.
 */
export function ImageGenerationsPage({ mode, authGate, t }: ImageGenerationsPageProps) {
  return (
    <AuthenticatedSdkworkModePage
      mode={mode}
      authGate={authGate}
      className={css.page}
      dataAttributes={{ 'data-creative-surface': 'sdkwork' }}
      title={t('auth.required.title')}
      detail={t('auth.required.detail')}
      actionLabel={t('auth.required.action')}
    >
      <CreativeApp />
    </AuthenticatedSdkworkModePage>
  )
}
