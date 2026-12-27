/**
 * SDKWork IAM integration plugin, browser half: provides the `ctx.iam`
 * service (auth controller over the generated app client + settings mirror
 * + presentation dispatch), binds the settings-menu account seam to the IAM
 * session (`ctx.account.setSource`), registers the account app mode (rail
 * entry + full-page auth page), hosts the modal sign-in surface on the
 * frame's floating overlay, and contributes the credential fixes a Chat
 * failure row offers (sign in, or open the BirdCoder card on the Models page).
 * The `ui-sdkwork-iam` settings scope (base URL, app id, presentation, QR/OAuth
 * toggles) lands from the Host settings document.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls ctx.slots and the client runtime's Context face into this program.
import type {} from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the rail seat + mode.page slot declarations.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
// Type-only: pulls the shell.overlay slot declaration.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls ctx.configForms into this program.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls ctx.account (the settings-menu seam) into this program.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-settings-menu/client'
// Type-only: pulls the Chat failure row's action seat into this program.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { AccountRuntime } from '@deepseek-ai/dsh-client-ui-sdkwork-settings-menu/client'
import type { ILayout } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
// Type-only: pulls ctx.env into this program.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
// Type-only: pulls ctx.theme into this program.
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import { readOemShowApiKeyEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
// Type-only: pulls ctx.remote and the credentials namespace into this program.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { UI_IAM_NAMESPACE, type UiIamSettings } from '../iam-settings.ts'
import { createIamAccountSource } from './account-source.ts'
import { createIamUiStore } from './iam-ui-store.ts'
import { createIamSignOutStore } from './iam-sign-out-store.ts'
import { IamService, type IamProfileSnapshot } from './iam-service.ts'
import { provideSdkworkTokenManager } from './sdkwork-token-manager-service.ts'
import { startRelayCredentialMirror } from './relay-credential.ts'
import { RelayProviderHint, RELAY_PROVIDER, type RelayProviderHintInjected } from './RelayProviderHint.tsx'
import {
  ModelSettingsFixLink, SignInFixLink, type ModelSettingsFixInjected, type SignInFixInjected,
} from './MissingCredentialActions.tsx'
import { AccountModePage, toSdkworkLocale, type AccountModePageInjected } from './AccountModePage.tsx'
import { readDesktopSignInPage } from './desktop-sign-in-page.ts'
import { SignInOverlay, type SignInOverlayInjected } from './SignInOverlay.tsx'
import { SignOutConfirmDialog, type SignOutConfirmDialogInjected } from './SignOutConfirmDialog.tsx'
import { en, zh, type UiIamKey } from './locales.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * The SDKWork credential transport every SDKWork-backed surface shares.
     *
     * Read-only from a consumer: call the manager's own methods to read tokens.
     * Only this package writes credentials, through `syncSdkworkGlobalTokenManager`.
     */
    sdkworkTokenManager: import('@sdkwork/sdk-common').AuthTokenManager
  }
}

export type {
  EnterpriseSeatAssignment,
  EnterpriseSeatPool,
  EnterpriseSeatProfile,
  EnterpriseSeatSource,
  IamProfileSnapshot,
  IamSignOutConfirmActions,
} from './iam-service.ts'

export {
  AuthenticatedModeShell,
  type AuthenticatedModeShellProps,
} from './AuthenticatedModeShell.tsx'
export {
  AuthenticatedSdkworkModePage,
  type AuthenticatedSdkworkModePageInjected,
  type AuthenticatedSdkworkModePageProps,
} from './AuthenticatedSdkworkModePage.tsx'
export {
  injectAuthenticatedModePage,
  type AuthenticatedModeGate,
} from './authenticated-mode.ts'
export {
  createSignInRequestInterceptor,
  isUserInitiatedRequest,
  requiresSignedInSession,
  SdkworkSignInRequiredError,
  type SignInRequirementRule,
  type SdkworkSignInRequirement,
} from './sign-in-requirement.ts'
export { IamService } from './iam-service.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The ui-sdkwork-iam plugin's copy (rail entry, account page, modal host). */
    uiIam: UiIamKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'uiIam'

/** Services required by the ui-sdkwork-iam plugin (cordis fiber inject). */
export const inject = ['slots', 'locale', 'configForms', 'layout', 'account', 'env', 'theme']

/**
 * Register the ui-sdkwork-iam dictionaries, the IAM service, the account seam
 * binding, the account mode, and the modal host, each once its slot
 * declaration is on the ledger.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-iam: dictionaries')

  const scope = ctx.configForms.get<UiIamSettings>(UI_IAM_NAMESPACE)
  const layout = ctx.get('layout') as ILayout
  const account = ctx.get('account') as AccountRuntime
  const env = ctx.get('env') as EnvService
  const theme = ctx.get('theme') as ThemeRuntime
  const localeOf = (): string => toSdkworkLocale(ctx.locale.getSnapshot().active)

  const service = new IamService(scope, env, layout)
  ctx.provide('iam', service)
  // The credential transport every SDKWork surface shares. Publishing it here is
  // what lets those surfaces read it through `ctx.sdkworkTokenManager` instead of
  // runtime-importing this feature package, which the client-bundle purity gate
  // rejects and `packages/client/AGENTS.md` forbids.
  ctx.effect(
    () => provideSdkworkTokenManager((name, value) => ctx.provide(name, value)),
    'ui-sdkwork-iam: shared SDKWork token manager',
  )
  // The service owns the desktop login flow's deep-link listener and timer; a
  // reloaded plugin must release them instead of leaving a second listener
  // that answers the same callback.
  ctx.effect(() => () => { service.dispose() }, 'ui-sdkwork-iam: service teardown')
  // A launch with no desktop shell writes no `<DSH_HOME>/iam` session file, so
  // the signed-in token has to reach the Host through the credential plane for
  // the relay to authenticate. Scoped inject: the welcome window and any
  // composition without the Remote service keep their login surface and simply
  // skip the mirror.
  ctx.inject(['remote', 'remote.credentials'], (connected) => {
    connected.effect(() => startRelayCredentialMirror({
      authToken: () => service.authToken(),
      subscribe: listener => service.onAuthToken(listener),
      credentials: connected.remote.credentials,
    }), 'ui-sdkwork-iam: relay session credential mirror')
  })
  account.setSource(createIamAccountSource(service))

  // Restore a stored session once the environment reports a base URL. Retries
  // until the controller finishes bootstrap so a late env projection or a
  // transient validation failure does not strand the user signed out. The
  // welcome's one-shot sign-in request is answered only after restore settles:
  // an already signed-in launch must not raise the login surface.
  let restoring: Promise<void> | undefined
  const tryBootstrap = (): void => {
    if (!service.isConfigured()) return
    const answerPending = (): void => { void service.startPendingSignIn() }
    if (service.controller.getState().isBootstrapped) { answerPending(); return }
    // One restore at a time: an environment change during bootstrap joins it.
    const pending = restoring ?? service.bootstrap()
    restoring = pending
    const settle = (): void => {
      if (restoring === pending) restoring = undefined
      answerPending()
    }
    void pending.then(settle, settle)
  }
  tryBootstrap()
  ctx.effect(() => env.subscribe(tryBootstrap), 'ui-sdkwork-iam: session bootstrap')

  // The sign-in overlay owns the modal state; the service receives that
  // store's bound actions when the entry mounts (see the registration below),
  // so a request recorded earlier has a surface to present.
  const uiStore = createIamUiStore()

  // The account mode page: full-page auth while signed out, the account
  // summary while signed in, the config notice while unconfigured.
  ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: 'account',
    locale: NS,
    inject: (): AccountModePageInjected => ({
      mode: 'account',
      controller: service.controller,
      runtimeConfig: service.authRuntimeConfig(),
      // The page's sign-out gesture asks the service, which raises the same
      // confirmation the settings surfaces use instead of ending the session
      // on the first click.
      onSignOut: () => { service.requestSignOut() },
      openEnterpriseCertification: () => { service.openEnterpriseCertification() },
      locale: localeOf(),
      hooks: {
        available: {
          getSnapshot: () => service.isConfigured(),
          subscribe: listener => service.subscribe(listener),
        },
        authState: {
          getSnapshot: () => service.controller.getState(),
          subscribe: listener => service.controller.subscribe(listener),
        },
        profile: {
          getSnapshot: () => service.profileSnapshot(),
          subscribe: listener => service.subscribe(listener),
        },
        theme: {
          getSnapshot: () => theme.getTheme(),
          subscribe: listener => ctx.on('theme/change', listener),
        },
      },
    }),
  }, AccountModePage))

  // The modal sign-in host on the frame's floating layer: renders while the
  // shared store says open, nothing otherwise (the layer stays click-through).
  // Unconfigured it renders the configuration notice, so the settings-menu
  // gesture always lands in a dialog.
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'iam-sign-in',
    locale: NS,
    store: uiStore,
    inject: (actions): SignInOverlayInjected => {
      // The store's bound actions exist only after this entry rendered, so the
      // service may present through them from this point on. A launch request
      // or a failed cold-start callback recorded before the mount is answered
      // here, after the surface can actually open; deferring past the render
      // keeps store writes out of React's render phase.
      queueMicrotask(() => {
        service.attachModal({
          openEntry: actions.openEntry,
          openLogin: actions.openLogin,
          openBrowser: actions.openBrowser,
          close: actions.closeModal,
        })
        tryBootstrap()
      })
      return {
        controller: service.controller,
        onClose: () => { service.dismissSignIn() },
        // The entry's Sign in runs the configured gesture: the browser
        // hand-off by default, the in-app method form when configured.
        onStartLogin: () => { service.startSignIn() },
        // The quiet link under the column, shown only while Sign in hands off
        // to the browser: the old in-app login form stays one gesture away.
        onStartInAppLogin: () => { service.openSignInMethods() },
        onRetryBrowser: () => { service.startBrowserSignIn() },
        // A plain browser page has no key page to open, and the deployment
        // keeps the API-key fallback hidden unless it opts in.
        ...readDesktopSignInPage() === undefined || !readOemShowApiKeyEntry()
          ? {}
          : { startApiKey: () => { void service.openApiKeyPage() } },
        locale: localeOf(),
        runtimeConfig: service.authRuntimeConfig(),
        dismissSignInNotice: (id) => { service.dismissSignInNotice(id) },
        hooks: {
          configured: {
            getSnapshot: () => service.isConfigured(),
            subscribe: listener => service.subscribe(listener),
          },
          theme: {
            getSnapshot: () => theme.getTheme(),
            subscribe: listener => ctx.on('theme/change', listener),
          },
          browserFailed: {
            getSnapshot: () => service.browserSignInFailed(),
            subscribe: listener => service.subscribe(listener),
          },
          browserFailure: {
            getSnapshot: () => service.browserSignInFailure(),
            subscribe: listener => service.subscribe(listener),
          },
          browserHandoff: {
            getSnapshot: () => service.usesBrowserHandoff(),
            subscribe: listener => service.subscribe(listener),
          },
          browserLink: {
            // The waiting attempt's authorize URL for the manual fallback; empty
            // once the flow settles, so a spent state is never offered again.
            getSnapshot: () => service.browserSignInUrl() ?? '',
            subscribe: listener => service.subscribe(listener),
          },
          signInNotice: {
            // A browser login that finished while the dialog was closed: the
            // host shows the confirmation instead of reopening the surface.
            getSnapshot: () => service.signInNotice(),
            subscribe: listener => service.subscribe(listener),
          },
        },
      }
    },
  }, SignInOverlay))

  // The sign-out confirmation host: the question every sign-out gesture raises
  // (the settings popover footer row and the 个人主页 section). It is a seat of
  // its own rather than a step of the sign-in store because the two surfaces
  // never open together and a session end must not inherit sign-in state.
  const signOutStore = createIamSignOutStore()
  let boundSignOut: BoundActions<typeof signOutStore> | undefined
  service.attachSignOutConfirm({
    open: () => { boundSignOut?.open() },
    close: () => { boundSignOut?.close() },
  })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'iam-sign-out',
    locale: NS,
    store: signOutStore,
    inject: (actions): SignOutConfirmDialogInjected => {
      boundSignOut = actions
      return {
        onCancel: () => { service.dismissSignOut() },
        onConfirm: () => { service.confirmSignOut() },
        hooks: {
          profile: {
            getSnapshot: (): IamProfileSnapshot => service.profileSnapshot(),
            subscribe: listener => service.subscribe(listener),
          },
        },
      }
    },
  }, SignOutConfirmDialog))

  // The BirdCoder provider card's sign-in notice: the relay's credential is the
  // signed-in Auth Token, so an unconfigured card is waiting on a login rather
  // than on a key stored elsewhere. Registered for the llm-pi-ai family and
  // inert on every other route; the card's own API-key field remains the
  // override path. A composition with no Models section simply never declares
  // this slot, and `slots.inject` waits.
  ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
    name: 'settings.models.provider-card',
    key: 'llm-pi-ai',
    locale: NS,
    inject: (): RelayProviderHintInjected => ({
      requestSignIn: () => service.requestSignIn(),
      signedIn: () => service.isSignedIn(),
    }),
  }, RelayProviderHint))

  // The Chat failure row's credential fixes: the sentence the row already
  // renders names both repairs, so each phrase becomes the gesture instead of
  // the row growing a separate action strip. Sign in raises the product entry
  // modal (the relay then uses the signed-in Auth Token); Configure opens
  // Settings → Models on the BirdCoder card to store a key there. The settings
  // shell provides the deep-link service; a composition without it keeps the
  // plain sentence, since there is no Models page to open either.
  ctx.slots.inject('conversation.chat.turn-error.sign-in', () => ctx.slots.register({
    name: 'conversation.chat.turn-error.sign-in',
    inject: (): SignInFixInjected => ({
      signIn: () => { service.openSignInOverlay() },
      hooks: {
        signedIn: {
          getSnapshot: () => service.isSignedIn(),
          subscribe: listener => service.subscribe(listener),
        },
      },
    }),
  }, SignInFixLink))
  ctx.slots.inject('conversation.chat.turn-error.model-settings', () => ctx.slots.register({
    name: 'conversation.chat.turn-error.model-settings',
    inject: (): ModelSettingsFixInjected => ({
      configure: () => {
        ctx.get('settingsMenu')?.openSection('models', { focusProvider: RELAY_PROVIDER })
      },
    }),
  }, ModelSettingsFixLink))
}
