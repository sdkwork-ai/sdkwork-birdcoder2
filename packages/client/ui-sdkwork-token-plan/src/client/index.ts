import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import { TokenPlanRailEntry, type TokenPlanRailEntryInjected } from './RailEntry.tsx'
import { TokenPlanPage, type TokenPlanPageInjected, type TokenPlanTheme } from './TokenPlanPage.tsx'
import { PointsRechargeDialog, type PointsRechargeDialogInjected } from './PointsRechargeDialog.tsx'
import type { EnvServiceLike } from './token-plan-service.ts'
import type { IamServiceLike } from './token-plan-service.ts'
import { TokenPlanService, computeAccountTotal } from './token-plan-service.ts'
import { SettingsMenuPlanCard, type SettingsMenuPlanInjected } from './SettingsMenuPlanCard.tsx'
import { SettingsPointsSection, type SettingsPointsSectionInjected } from './SettingsPointsSection.tsx'
import { en, zh, type TokenPlanKey } from './locales.ts'
import { createMembershipPurchase, createPointsPurchaseRequest } from './membership-purchase.ts'
import { createMembershipAvailability } from './membership-availability.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' { interface LocaleNamespaceMap { tokenPlan: TokenPlanKey } }
const NS = 'tokenPlan'
export const inject = ['slots', 'locale', 'env', 'iam', 'theme', 'layout', 'sdkworkTokenManager']
export type { TokenPlanKey, TokenPlanPageInjected, TokenPlanRailEntryInjected, TokenPlanTheme }
export type { MembershipPurchaseService, PointsPurchaseRequest } from './membership-purchase.ts'

/** Register Token Plan navigation, page, and commerce host dependencies. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-token-plan: dictionaries')
  const themeRuntime = ctx.get('theme') as ThemeRuntime
  const theme: TokenPlanTheme = {
    getColorScheme: () => themeRuntime.getTheme().active.colorScheme,
    subscribe: listener => ctx.on('theme/change', listener),
  }
  const layout = ctx.get('layout') as { setMode: (mode: 'token-plan') => void }
  const env = ctx.get('env') as EnvServiceLike
  const iam = ctx.get('iam') as IamServiceLike
  const availability = createMembershipAvailability({ env })
  ctx.effect(() => () => { availability.dispose() }, 'ui-sdkwork-token-plan: runtime availability')
  const openTokenPlan = (): void => {
    if (!availability.getSnapshot()) return
    layout.setMode('token-plan')
  }
  // The membership page is the one purchase surface. The dialog request the
  // page consumes is created here, not inside the page, so a request that
  // arrives while the mode is already open still reaches the mounted page.
  const pointsPurchase = createPointsPurchaseRequest()
  const clearPointsPurchase = (): void => { pointsPurchase.clear() }

  // The page stays registered so a direct/restored mode can explain that the
  // feature is off instead of rendering nothing. Its catalog and purchase
  // controls are gated by the same runtime flag.
  ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: 'token-plan',
    locale: NS,
    inject: (): TokenPlanPageInjected => ({
      mode: 'token-plan',
      env,
      iam,
      tokenManager: ctx.sdkworkTokenManager,
      theme,
      clearPointsPurchase,
      hooks: { pointsPurchase, membershipEnabled: availability },
    }),
  }, TokenPlanPage))

  // The settings-menu wallet card is the same commerce account shown on the
  // Token Plan page. One service instance serves the card and the purchase
  // modal across menu opens; the settings shell owns placement and passes the
  // menu's close gesture plus the purchase-modal request.
  const t = ctx.locale.bind(NS)
  const walletService = new TokenPlanService(
    env,
    iam,
    () => t('commerce.signInRequired'),
    ctx.sdkworkTokenManager,
  )
  // The top-up gesture every other surface offers: show the membership page,
  // and offer points to an account that already holds a membership (a second
  // subscription is not what a member whose quota ran out needs). The read
  // runs after the page is on screen; a failed or signed-out read leaves the
  // page on its subscription catalog.
  ctx.provide('membershipPurchase', createMembershipPurchase({
    openPage: openTokenPlan,
    readActiveMembership: async () => availability.getSnapshot()
      && (await walletService.readAccountSummary())?.active === true,
    requestPoints: () => {
      if (availability.getSnapshot()) pointsPurchase.request()
    },
  }))

  // Visibility slots are mounted only while the deployment enables membership
  // commerce. Unmounting removes the rail icon, the menu wallet card and the
  // settings navigation row rather than leaving empty seats behind.
  ctx.effect(() => {
    let disposeSurfaces: (() => void) | undefined
    const unmountSurfaces = (): void => {
      disposeSurfaces?.()
      disposeSurfaces = undefined
    }
    const mountSurfaces = (): void => {
      if (disposeSurfaces !== undefined) return
      const disposers = [
        ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
          name: 'mode.rail.entry',
          key: 'token-plan',
          locale: NS,
          inject: (): TokenPlanRailEntryInjected => ({ mode: 'token-plan' }),
        }, TokenPlanRailEntry)),
        ctx.slots.inject('settings.menu.plan', () => ctx.slots.register({
          name: 'settings.menu.plan',
          locale: NS,
          inject: (): SettingsMenuPlanInjected => ({
            signedIn: () => iam.controller.getState().session !== null,
            readSummary: () => walletService.readAccountSummary(),
            openTokenPlan,
          }),
        }, SettingsMenuPlanCard)),
        // The purchase modal the wallet card's top-up action opens. The settings
        // shell owns its visibility (the popover unmounts the card, so the modal
        // cannot live there) and the card only asks for it; the modal reads the
        // wallet header itself and re-reads it once a payment settles.
        ctx.slots.inject('settings.pointsRecharge', () => ctx.slots.register({
          name: 'settings.pointsRecharge',
          locale: NS,
          inject: (): PointsRechargeDialogInjected => ({
            // Deferred to the opening gesture: an unconfigured deployment has no
            // Order client to build, and the modal reports that instead of crashing.
            readService: () => {
              try {
                return walletService.readCommerce().recharge
              } catch {
                return undefined
              }
            },
            readBalance: () => walletService.readComputeAccount().then(computeAccountTotal),
          }),
        }, PointsRechargeDialog)),
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'points',
          order: -5,
          label: () => t('settings.nav'),
          locale: NS,
          inject: (): SettingsPointsSectionInjected => {
            const signedInSource = {
              getSnapshot: (): boolean => iam.controller.getState().session !== null,
              subscribe: (listener: () => void): (() => void) => iam.controller.subscribe(listener),
            }
            return {
              readPoints: () => walletService.readPointsSnapshot(),
              openTokenPlan,
              signIn: () => { iam.openSignIn() },
              hooks: { signedIn: signedInSource },
            }
          },
        }, SettingsPointsSection)),
      ]
      disposeSurfaces = () => {
        for (const dispose of disposers.reverse()) dispose()
      }
    }
    const syncSurfaces = (): void => {
      if (availability.getSnapshot()) mountSurfaces()
      else unmountSurfaces()
    }
    syncSurfaces()
    const offAvailability = availability.subscribe(syncSurfaces)
    return () => {
      offAvailability()
      unmountSurfaces()
    }
  }, 'ui-sdkwork-token-plan: availability-gated surfaces')
}
