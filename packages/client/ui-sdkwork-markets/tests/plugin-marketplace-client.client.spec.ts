import { describe, expect, it, vi } from 'vitest'
import { createMarketplaceClientView } from '../src/client/pluginMarketplaceClient.ts'

function plugin(pluginKey: string) {
  return { pluginKey, name: pluginKey }
}

describe('createMarketplaceClientView', () => {
  it('resolves curated shelf members into the featuredOnly plugin list', async () => {
    const list = vi.fn(async () => ({
      items: [plugin('flagged')],
      pageInfo: { page: 1, pageSize: 4 },
    }))
    const listFeaturedShelves = vi.fn(async () => ({
      items: [{
        shelfCode: 'shelf-main',
        scope: 'plugin',
        kind: 'collection',
        title: 'Shelf main',
        sortOrder: 0,
        items: [
          { itemKey: 'flagged', sortOrder: 0 },
          { itemKey: 'curated', sortOrder: 1 },
          { itemKey: 'removed', sortOrder: 2 },
        ],
      }],
      pageInfo: {},
    }))
    const retrieve = vi.fn(async (pluginKey: string) => {
      if (pluginKey === 'removed') throw new Error('not found')
      return plugin(pluginKey)
    })
    const view = createMarketplaceClientView({
      plugins: {
        list,
        listCategories: vi.fn(),
        listFeaturedShelves,
        retrieve,
        syncInstallation: vi.fn(),
      },
    } as never)

    const page = await view.plugins.list({ featuredOnly: true })

    expect(page.items.map(record => record.pluginKey)).toEqual(['flagged', 'curated'])
    expect(page.pageInfo).toEqual({ page: 1, pageSize: 4 })
    expect(listFeaturedShelves).toHaveBeenCalledWith({ scope: 'plugin' }, undefined)
    expect(retrieve).toHaveBeenCalledWith('curated', undefined)
    expect(retrieve).toHaveBeenCalledWith('removed', undefined)
  })

  it('leaves ordinary catalog pages on the generated client and delegates reads', async () => {
    const list = vi.fn(async () => ({ items: [plugin('alpha')], pageInfo: { page: 1 } }))
    const listCategories = vi.fn(async () => ({ items: [], pageInfo: {} }))
    const listFeaturedShelves = vi.fn(async () => ({ items: [], pageInfo: {} }))
    const retrieve = vi.fn()
    const view = createMarketplaceClientView({
      plugins: { list, listCategories, listFeaturedShelves, retrieve, syncInstallation: vi.fn() },
    } as never)

    const page = await view.plugins.list({ sort: 'usage_count_desc' })
    expect(page.items.map(record => record.pluginKey)).toEqual(['alpha'])
    expect(listFeaturedShelves).not.toHaveBeenCalled()

    await view.plugins.listCategories({ page: 1, pageSize: 200 })
    await view.plugins.listFeaturedShelves({ scope: 'plugin' })
    expect(listCategories).toHaveBeenCalledWith({ page: 1, pageSize: 200 }, undefined)
    expect(listFeaturedShelves).toHaveBeenCalledWith({ scope: 'plugin' }, undefined)
  })

  it('keeps the is_featured list when the shelf route is unavailable', async () => {
    const list = vi.fn(async () => ({ items: [plugin('alpha')], pageInfo: {} }))
    const listFeaturedShelves = vi.fn(async () => { throw new Error('404') })
    const view = createMarketplaceClientView({
      plugins: {
        list,
        listCategories: vi.fn(),
        listFeaturedShelves,
        retrieve: vi.fn(),
        syncInstallation: vi.fn(),
      },
    } as never)

    const page = await view.plugins.list({ featuredOnly: true })

    expect(page.items.map(record => record.pluginKey)).toEqual(['alpha'])
  })
})
