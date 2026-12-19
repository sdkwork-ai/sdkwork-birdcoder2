/**
 * Image generation mode plugin, browser half: registers its rail entry into
 * the keyed `mode.rail.entry` seat (declared by ui-sdkwork-app-modes' rail shell)
 * and the SDKWork Agents creative (生成) page into the keyed `mode.page` seat
 * (declared by ui-layout's frame), both keyed by the `image` mode id. The
 * host adapter is configured from the shared environment, IAM, and locale
 * services before the embedded {@link CreativeView} can mount.
 *
 * The page states its sign-in requirement before it renders anything: signed
 * out, it shows its own notice instead of the creative surface, and the host
 * adapter still holds any session-bearing request that a session ending
 * mid-page would otherwise send anonymously.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the rail-entry slot contract (ui-sdkwork-app-modes' declaration) and
// the AppModeId vocabulary (ui-layout's frame contract).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls ctx.locale (locale Context merge) into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls ctx.env and ctx.iam into this program.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import { getGenerationsAppSdkClient } from '@sdkwork/agents-pc-core/sdk/generationsAppSdkClient'
import { injectAuthenticatedModePage } from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type { CreativeHostIam } from './creativeHost.ts'
import { configureCreativeHost } from './creativeHost.ts'
import { runGenerationCapability } from './generationCapabilityBridge.ts'
import { ImageGenerationsPage, type ImageGenerationsPageInjected } from './GenerationsPage.tsx'
import { ImageGenerationsRailEntry, type ImageGenerationsRailEntryInjected } from './RailEntry.tsx'
import { en, zh, type ImageGenerationsKey } from './locales.ts'

export type {
  ImageGenerationsPageInjected, ImageGenerationsPageProps,
} from './GenerationsPage.tsx'
export type {
  ImageGenerationsRailEntryInjected, ImageGenerationsRailEntryProps,
} from './RailEntry.tsx'
export { createCreativeInterceptors } from './creativeHost.ts'
export type {
  CreativeHostAdapter,
  CreativeHostEnvironment,
  CreativeHostIam,
  CreativeHostLocale,
  CreativeHostRuntime,
  CreativeHostSession,
  ConfigureCreativeHostOptions,
} from './creativeHost.ts'
export type { ImageGenerationsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The image generation mode's copy (rail entry + page). */
    generationsImage: ImageGenerationsKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'generationsImage'

/** Services required by the image generation mode plugin. */
export const inject = ['slots', 'locale', 'env', 'iam', 'theme', 'remote', 'sdkworkTokenManager']

/**
 * Register the creative host adapter, rail entry, and page.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-generations-image: dictionaries')
  const adapter = configureCreativeHost({
    env: ctx.get('env') as EnvService,
    iam: ctx.get('iam') as CreativeHostIam,
    locale: ctx.locale,
    theme: {
      getColorScheme: () => (ctx.get('theme') as ThemeRuntime).getTheme().active.colorScheme,
      subscribe: listener => ctx.on('theme/change', listener),
    },
    tokenManager: ctx.sdkworkTokenManager,
  })
  ctx.effect(() => () => { adapter.dispose() }, 'ui-sdkwork-generations-image: SDKWork creative host adapter')

  ctx.effect(() => ctx.remote.$on('sdkwork-capability/request', request => runGenerationCapability(request, {
    isSignedIn: () => (ctx.get('iam') as CreativeHostIam).controller.getState().session !== null,
    getClient: () => getGenerationsAppSdkClient(),
  })), 'ui-sdkwork-generations-image: Skill capability bridge')

  ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: 'image',
    locale: NS,
    inject: (): ImageGenerationsRailEntryInjected => ({ mode: 'image' }),
  }, ImageGenerationsRailEntry))

  ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: 'image',
    locale: NS,
    inject: (): ImageGenerationsPageInjected => injectAuthenticatedModePage(ctx, 'image'),
  }, ImageGenerationsPage))
}
