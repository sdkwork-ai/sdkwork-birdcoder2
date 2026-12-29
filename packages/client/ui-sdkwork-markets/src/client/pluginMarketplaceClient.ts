/**
 * Marketplace client view for the SDKWork Plugins catalog.
 *
 * The member market renders the curated featured shelves maintained by the
 * enterprise console from the shelf endpoint, while the legacy featured grid is
 * gated and resolved through the `featuredOnly` plugin list. A shelf whose
 * members are not flagged `is_featured` or that fall outside the first popular
 * page would otherwise disappear from the member market. This view merges the
 * resolved shelf member records into the featured list so every visible shelf
 * renders and keeps its install actions.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/pluginMarketplaceClient
 */
import type { SdkworkPluginsAppClient } from '@sdkwork/plugins-app-sdk'
import type { MarketplaceAppClient } from '@sdkwork/plugins-pc-marketplace'

/** Maximum shelf members resolved in one concurrent `retrieve` batch. */
const SHELF_MEMBER_FETCH_BATCH = 4

/**
 * Build the marketplace page's catalog view over the generated Plugins client.
 *
 * The returned object is stable for one client instance: the marketplace page
 * keys its catalog effect by this object identity, so wrapping per render would
 * restart every catalog load.
 *
 * @param client - the generated Plugins App SDK client.
 * @returns the marketplace-facing client view.
 */
export function createMarketplaceClientView(
  client: Pick<SdkworkPluginsAppClient, 'plugins'>,
): MarketplaceAppClient {
  const { marketplace, pluginCategories, featuredShelves } = client.plugins

  const readShelfMemberKeys = async (
    options: Parameters<typeof marketplace.list>[1],
  ): Promise<readonly string[]> => {
    try {
      const page = await featuredShelves.list({ scope: 'plugin' }, options)
      return (page.items ?? []).flatMap(shelf => shelf.items.map(item => item.itemKey))
    } catch {
      // An older deployment without the shelf route keeps the `is_featured`
      // list fallback; the page also treats shelf failures as no curation.
      return []
    }
  }

  return {
    plugins: {
      marketplace: {
        list: async (params, options) => {
          const page = await marketplace.list(params, options)
          if (params?.featuredOnly !== true) return page
          const known = new Map(page.items.map(plugin => [plugin.pluginKey, plugin]))
          const missing = [...new Set(await readShelfMemberKeys(options))]
            .filter(key => !known.has(key))
          for (let offset = 0; offset < missing.length; offset += SHELF_MEMBER_FETCH_BATCH) {
            const batch = missing.slice(offset, offset + SHELF_MEMBER_FETCH_BATCH)
            const resolved = await Promise.all(batch.map(async (key) => {
              try {
                return await marketplace.retrieve(key, options)
              } catch {
                // A member removed or hidden between the shelf read and record
                // retrieval is simply dropped; the shelf's remaining members
                // still render from the records the caller can read.
                return undefined
              }
            }))
            for (const record of resolved) {
              if (record !== undefined) known.set(record.pluginKey, record)
            }
          }
          return { ...page, items: [...known.values()] }
        },
      },
      pluginCategories: {
        list: (params, options) => pluginCategories.list(params, options),
      },
      featuredShelves: {
        list: (params, options) => featuredShelves.list(params, options),
      },
    },
  }
}
