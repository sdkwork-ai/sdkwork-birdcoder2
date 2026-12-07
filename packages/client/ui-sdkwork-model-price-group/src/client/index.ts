/**
 * Model price-group plugin, browser half: one row in the model list's detail
 * panel and the quick pick it opens beside the panel. Both describe the model
 * the detail panel is previewing — the row carries it, and the picker receives
 * it as the pane's `target` — and only appear for the BirdCoder relay
 * provider, where the CloudRouter app-api can answer which account groups
 * serve the model.
 *
 * The plugin owns no Host state: the generated CloudRouter app client talks to
 * the app-api from the browser with the shared IAM credential transport, so a
 * selection is persisted on the user's account and survives restarts.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-model-price-group
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import { ModelPriceGroupPane } from './ModelPriceGroupPane.tsx'
import { ModelPriceGroupRow } from './ModelPriceGroupRow.tsx'
import { ModelPriceGroupService } from './model-price-groups.ts'
import type { ModelPriceGroupInjected } from './face.ts'
import { en, NS, zh } from './locales.ts'
import type { PriceGroupKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Model price-group picker copy. */
    'model-price-group': PriceGroupKey
  }
}

/** Required services for the locale, the app-api adapter, and the menu slots. */
export const inject = ['slots', 'locale', 'env', 'iam', 'sdkworkTokenManager']

/**
 * Register the dictionaries, the app-api adapter, and the model-menu
 * contributions.
 * @param ctx - Client Context carrying the declared services.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-model-price-group: dictionaries')

  const service = new ModelPriceGroupService({
    env: ctx.get('env'),
    iam: ctx.get('iam'),
    tokenManager: ctx.sdkworkTokenManager,
  })
  ctx.effect(() => () => { service.dispose() }, 'ui-sdkwork-model-price-group: app-api adapter')

  // One stable face: the components' load/select identities are effect
  // dependencies, so a per-render object would restart the read on every
  // re-render (and loop while the read is failing).
  const face: ModelPriceGroupInjected = {
    hooks: { priceGroup: service.state },
    load: (model) => { void service.ensure(model) },
    select: async ({ model, groupCode }) => {
      try {
        await service.select(model, groupCode)
        return null
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    },
  }

  ctx.slots.inject('conversation.input.model.details', () => ctx.slots.register({
    name: 'conversation.input.model.details',
    id: 'model-price-group',
    locale: NS,
    inject: () => face,
  }, ModelPriceGroupRow))

  ctx.slots.inject('conversation.input.model.detail.flyout', () => ctx.slots.register({
    name: 'conversation.input.model.detail.flyout',
    key: 'model-price-group',
    locale: NS,
    inject: () => face,
  }, ModelPriceGroupPane))
}
