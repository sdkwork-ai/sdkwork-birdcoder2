import { expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import {
  ModelPriceGroupService,
  effectiveMultiplierLabel,
  multiplierLabel,
  normalizeMultiplier,
  pinnedGroupOf,
  vendorCodeOf,
  type PriceGroupApi,
  type PriceGroupOption,
  type PriceGroupState,
} from '../src/client/model-price-groups.ts'

function api(overrides: Partial<PriceGroupApi> = {}): PriceGroupApi {
  return {
    listGroups: vi.fn(async () => [
      { code: 'cheap', name: 'Cheap pool', multiplier: '1.00', isDefault: true, selected: true },
      { code: 'premium', name: 'Premium pool', multiplier: '1.50', isDefault: false, selected: false },
    ]),
    listDefaults: vi.fn(async () => []),
    saveDefault: vi.fn(async () => {}),
    ...overrides,
  }
}

const env = { apiBaseUrl: () => 'https://api.birdcoder.com', accessToken: () => '' }
const iam = { controller: { getState: () => ({ session: { authToken: 'a', accessToken: 'b' } }) } }

it('derives the vendor segment and the explicit model rule', () => {
  expect(vendorCodeOf('deepseek/deepseek-flash')).toBe('deepseek')
  expect(vendorCodeOf('standalone')).toBe('')
  expect(vendorCodeOf('/leading')).toBe('')
  expect(pinnedGroupOf([
    { scope: 'vendor' as const, vendorCode: 'deepseek', model: '', modality: 'text', accountGroupCode: 'vendor-pool', accountGroupId: '1', accountGroupName: 'V', priority: 0 },
    { scope: 'model' as const, vendorCode: '', model: 'deepseek/deepseek-flash', modality: 'text', accountGroupCode: 'cheap', accountGroupId: '2', accountGroupName: 'C', priority: 0 },
  ], 'deepseek/deepseek-flash')).toBe('cheap')
  expect(pinnedGroupOf([], 'deepseek/deepseek-flash')).toBeNull()
})

it('loads the groups and the user rule once per model', async () => {
  const transport = api()
  const service = new ModelPriceGroupService({ env, iam, tokenManager: createTokenManager(), createApi: () => transport })
  const state = await service.ensure('deepseek/deepseek-flash')
  expect(transport.listGroups).toHaveBeenCalledWith('deepseek/deepseek-flash')
  expect(state).toMatchObject({
    status: 'ready',
    model: 'deepseek/deepseek-flash',
    pinned: null,
    saving: false,
    groups: [
      { code: 'cheap', name: 'Cheap pool', multiplier: '1.00', isDefault: true, selected: true },
      { code: 'premium', name: 'Premium pool', multiplier: '1.50', isDefault: false, selected: false },
    ],
  })
  await service.ensure('deepseek/deepseek-flash')
  expect(transport.listGroups).toHaveBeenCalledTimes(1)
})

it('reports the stored model rule as the pinned group', async () => {
  const service = new ModelPriceGroupService({
    env,
    iam,
    tokenManager: createTokenManager(),
    createApi: () => api({
      listDefaults: async () => [
        { scope: 'model' as const, vendorCode: '', model: 'deepseek/deepseek-flash', modality: 'text', accountGroupCode: 'premium', accountGroupId: '2', accountGroupName: 'Premium pool', priority: 0 },
      ],
    }),
  })
  expect(await service.ensure('deepseek/deepseek-flash')).toMatchObject({ pinned: 'premium' })
})

it('pins one group with the vendor segment and clears with an empty list', async () => {
  const ids: { model: string; vendorCode: string; accountGroups: readonly string[] }[] = []
  const service = new ModelPriceGroupService({
    env,
    iam,
    tokenManager: createTokenManager(),
    createApi: () => api({
      saveDefault: async (input) => { ids.push(input) },
    }),
  })
  await service.select('deepseek/deepseek-flash', 'premium')
  expect(ids[0]).toEqual({ model: 'deepseek/deepseek-flash', vendorCode: 'deepseek', accountGroups: ['premium'] })
  await service.select('deepseek/deepseek-flash', null)
  expect(ids[1]).toEqual({ model: 'deepseek/deepseek-flash', vendorCode: 'deepseek', accountGroups: [] })
  expect(service.state.getSnapshot().saving).toBe(false)
})

it('clears the saving flag and keeps the failure on a rejected write', async () => {
  const service = new ModelPriceGroupService({
    env,
    iam,
    tokenManager: createTokenManager(),
    createApi: () => api({
      saveDefault: async () => { throw new Error('group is not available to this user') },
      listDefaults: async () => [],
    }),
  })
  await expect(service.select('deepseek/deepseek-flash', 'premium')).rejects.toThrow('group is not available to this user')
  expect(service.state.getSnapshot()).toMatchObject({ saving: false, error: 'group is not available to this user' })
})

it('drops the result of a superseded model load', async () => {
  const first = Promise.withResolvers<readonly PriceGroupOption[]>()
  const service = new ModelPriceGroupService({
    env,
    iam,
    tokenManager: createTokenManager(),
    createApi: () => api({
      listGroups: model => model === 'old/model' ? first.promise : Promise.resolve([
        { code: 'new', name: 'New pool', multiplier: '1.00', isDefault: false, selected: true },
      ]),
    }),
  })
  const oldLoad = service.ensure('old/model')
  await service.ensure('new/model')
  first.resolve([{ code: 'old', name: 'Old pool', multiplier: '2.00', isDefault: true, selected: true }])
  await oldLoad
  expect(service.state.getSnapshot()).toMatchObject({ model: 'new/model', status: 'ready', pinned: null })
  expect(service.state.getSnapshot().groups.map(group => group.code)).toEqual(['new'])
})

it('surfaces a failed read and retries it', async () => {
  let calls = 0
  const service = new ModelPriceGroupService({
    env,
    iam,
    tokenManager: createTokenManager(),
    createApi: () => api({
      listGroups: async () => {
        calls += 1
        if (calls === 1) throw new Error('offline')
        return [{ code: 'cheap', name: 'Cheap pool', multiplier: '1.00', isDefault: true, selected: true }]
      },
    }),
  })
  expect(await service.ensure('deepseek/deepseek-flash')).toMatchObject({ status: 'failed', error: 'offline' })
  expect(await service.refresh('deepseek/deepseek-flash')).toMatchObject({ status: 'ready' })
})

it('refuses work after disposal and ignores late results', async () => {
  const pending = Promise.withResolvers<never[]>()
  const service = new ModelPriceGroupService({
    env,
    iam,
    tokenManager: createTokenManager(),
    createApi: () => api({ listGroups: async () => pending.promise }),
  })
  const load = service.ensure('deepseek/deepseek-flash')
  service.dispose()
  pending.resolve([])
  await expect(load).resolves.toMatchObject({ model: 'deepseek/deepseek-flash' })
  expect(await service.ensure('deepseek/deepseek-flash')).toBeUndefined()
  await expect(service.select('deepseek/deepseek-flash', null)).rejects.toThrow('disposed')
})

it('keeps only plain positive multipliers from the catalog row', () => {
  expect(normalizeMultiplier('1.00')).toBe('1.00')
  expect(normalizeMultiplier(' 1.5 ')).toBe('1.5')
  expect(normalizeMultiplier('12')).toBe('12')
  expect(normalizeMultiplier(undefined)).toBeNull()
  expect(normalizeMultiplier('')).toBeNull()
  expect(normalizeMultiplier('0')).toBeNull()
  expect(normalizeMultiplier('0.00')).toBeNull()
  expect(normalizeMultiplier('-1.5')).toBeNull()
  expect(normalizeMultiplier('1,5')).toBeNull()
  expect(normalizeMultiplier('one')).toBeNull()
  expect(normalizeMultiplier('1e3')).toBeNull()
})

it('prints the 倍率 with one decimal, like the console', () => {
  expect(multiplierLabel('1')).toBe('×1.0')
  expect(multiplierLabel('1.00')).toBe('×1.0')
  expect(multiplierLabel('1.50')).toBe('×1.5')
  expect(multiplierLabel('1.25')).toBe('×1.3')
  expect(multiplierLabel('2')).toBe('×2.0')
  expect(multiplierLabel(null)).toBeNull()
})

it('describes the 倍率 of whichever group the model actually routes to', async () => {
  const service = new ModelPriceGroupService({
    env,
    iam,
    tokenManager: createTokenManager(),
    createApi: () => api({
      listDefaults: async () => [
        { scope: 'model' as const, vendorCode: '', model: 'deepseek/deepseek-flash', modality: 'text', accountGroupCode: 'premium', accountGroupId: '2', accountGroupName: 'Premium pool', priority: 0 },
      ],
    }),
  })
  expect(effectiveMultiplierLabel(service.state.getSnapshot())).toBeNull()
  await service.ensure('deepseek/deepseek-flash')
  // Pinned to premium, so the row quotes premium's 倍率 rather than the default's.
  expect(effectiveMultiplierLabel(service.state.getSnapshot())).toBe('×1.5')
})

it('falls back to the effective default group when nothing is pinned', () => {
  const cheap: PriceGroupOption = { code: 'cheap', name: 'Cheap pool', multiplier: '1.00', isDefault: true, selected: true }
  const premium: PriceGroupOption = { code: 'premium', name: 'Premium pool', multiplier: '1.50', isDefault: false, selected: false }
  const base: PriceGroupState = {
    status: 'ready',
    model: 'deepseek/deepseek-flash',
    groups: [cheap, premium],
    pinned: null,
    saving: false,
    error: null,
  }
  expect(effectiveMultiplierLabel(base)).toBe('×1.0')
  // The account marked the group as selected: that is the one to quote.
  expect(effectiveMultiplierLabel({ ...base, groups: [{ ...cheap, selected: false }, premium] })).toBe('×1.0')
  // Nothing selected and nothing marked default: no group to quote.
  expect(effectiveMultiplierLabel({ ...base, groups: [{ ...cheap, isDefault: false, selected: false }, premium] })).toBeNull()
  // A pinned group wins over the default, whichever group it is.
  expect(effectiveMultiplierLabel({ ...base, pinned: 'premium' })).toBe('×1.5')
  expect(effectiveMultiplierLabel({ ...base, pinned: 'gone' })).toBeNull()
  // The catalog priced nothing: no number rather than an invented ×1.0.
  expect(effectiveMultiplierLabel({ ...base, groups: [{ ...cheap, multiplier: null }, premium] })).toBeNull()
})
