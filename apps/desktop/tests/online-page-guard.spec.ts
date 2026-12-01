import { describe, expect, it } from 'vitest'
import {
  BAKED_SDKWORK_ENV_GLOBAL,
  ONLINE_PAGE_ENVIRONMENT,
  assertOnlinePageBakesProduction,
  readBakedSdkworkPage,
} from '../scripts/online-page-guard.ts'

const GATEWAY = 'https://api.birdcoder.com'

/** Build a page whose only content is the baked SDKWork deployment global. */
function page(global: unknown): string {
  return `<!DOCTYPE html><html><body><script>window.${BAKED_SDKWORK_ENV_GLOBAL}=${JSON.stringify(global)}</script><div id="root"></div></body></html>`
}

const PRODUCTION_PAGE = page({
  environment: 'production',
  production: { apiBaseUrl: GATEWAY, accessToken: 'token' },
})

describe('readBakedSdkworkPage', () => {
  it('reads the tier and the active tier gateway from the built page', () => {
    expect(readBakedSdkworkPage(PRODUCTION_PAGE)).toEqual({ environment: 'production', apiBaseUrl: GATEWAY })
  })

  it('reads a flat apiBaseUrl when the tier block is absent', () => {
    const flat = page({ environment: 'production', apiBaseUrl: GATEWAY })
    expect(readBakedSdkworkPage(flat)).toEqual({ environment: 'production', apiBaseUrl: GATEWAY })
  })

  it('returns undefined when the page carries no global and refuses a broken one', () => {
    expect(readBakedSdkworkPage('<html></html>')).toBeUndefined()
    expect(() => readBakedSdkworkPage(`<script>window.${BAKED_SDKWORK_ENV_GLOBAL}={</script>`))
      .toThrow(/is not a complete object/u)
    expect(() => readBakedSdkworkPage(`<script>window.${BAKED_SDKWORK_ENV_GLOBAL}={"a":1</script>`))
      .toThrow(/is not a complete object/u)
  })
})

describe('assertOnlinePageBakesProduction', () => {
  it('accepts the production page on the production gateway, ignoring a trailing slash', () => {
    expect(assertOnlinePageBakesProduction({ html: PRODUCTION_PAGE, expectedGateway: `${GATEWAY}/` }))
      .toEqual({ environment: ONLINE_PAGE_ENVIRONMENT, apiBaseUrl: GATEWAY })
  })

  it('refuses a development page and names both tiers and gateways', () => {
    const development = page({
      environment: 'development',
      development: { apiBaseUrl: 'http://api-dev.birdcoder.com' },
    })
    expect(() => assertOnlinePageBakesProduction({ html: development, expectedGateway: GATEWAY }))
      .toThrow(/built for the development tier \(http:\/\/api-dev\.birdcoder\.com\), not production \(https:\/\/api\.birdcoder\.com\)/u)
  })

  it('refuses a production page that bakes another gateway', () => {
    const wrongGateway = page({ environment: 'production', production: { apiBaseUrl: 'https://api.sdkwork.com' } })
    expect(() => assertOnlinePageBakesProduction({ html: wrongGateway, expectedGateway: GATEWAY }))
      .toThrow(/bakes the production gateway https:\/\/api\.sdkwork\.com, not https:\/\/api\.birdcoder\.com/u)
  })

  it('refuses a page without the baked global', () => {
    expect(() => assertOnlinePageBakesProduction({ html: '<html></html>', expectedGateway: GATEWAY }))
      .toThrow(/carries no __DSH_SDKWORK_ENV__/u)
  })

  it('names the page in the diagnostic so a stale artifact is locatable', () => {
    const development = page({ environment: 'development', development: { apiBaseUrl: 'http://api-dev.birdcoder.com' } })
    expect(() => assertOnlinePageBakesProduction({
      html: development,
      expectedGateway: GATEWAY,
      pagePath: 'apps/web/dist/index.html',
    })).toThrow(/apps\/web\/dist\/index\.html/u)
  })
})
