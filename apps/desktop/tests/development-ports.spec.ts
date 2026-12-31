import { createServer } from 'node:net'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND_DIRECTORY, readBrandManifest } from '../scripts/brand-manifest.mjs'
import { developmentLanePorts, lanePortInUseError, probeLoopbackPort } from '../scripts/development-ports.ts'

describe('lanePortInUseError', () => {
  it('names the lane, the port, and why the launch must not continue', () => {
    const error = lanePortInUseError('online', 19389)
    expect(error.message).toMatch(/online lane web port 19389 is already in use by a process this launch does not own/u)
    expect(error.message).toMatch(/attaches to the older Host/u)
  })

  it('reports the development lane separately', () => {
    expect(lanePortInUseError('development', 19388).message).toMatch(/development lane web port 19388/u)
  })
})

describe('developmentLanePorts', () => {
  it('derives each brand lane and its inspectors from the brand port block', () => {
    const birdcoder = readBrandManifest(join(BRAND_DIRECTORY, 'birdcoder.json'))
    expect(developmentLanePorts(birdcoder)).toEqual({
      web: { development: 19388, online: 19389 },
      inspectors: {
        development: { main: 19390, renderer: 19391, host: 19392 },
        online: { main: 19393, renderer: 19394, host: 19395 },
      },
    })
    const aidaxuesheng = readBrandManifest(join(BRAND_DIRECTORY, 'aidaxuesheng.json'))
    expect(developmentLanePorts(aidaxuesheng)).toEqual({
      web: { development: 19401, online: 19402 },
      inspectors: {
        development: { main: 19403, renderer: 19404, host: 19405 },
        online: { main: 19406, renderer: 19407, host: 19408 },
      },
    })
  })

  it('keeps every brand port block disjoint across installed shells and source lanes', () => {
    const brands = ['birdcoder', 'aidaxuesheng'].map(key => readBrandManifest(join(BRAND_DIRECTORY, `${key}.json`)))
    const ports = brands.flatMap((brand) => {
      const lanes = developmentLanePorts(brand)
      return [
        brand.desktop.webPort,
        lanes.web.development,
        lanes.web.online,
        lanes.inspectors.development.main,
        lanes.inspectors.development.renderer,
        lanes.inspectors.development.host,
        lanes.inspectors.online.main,
        lanes.inspectors.online.renderer,
        lanes.inspectors.online.host,
      ]
    })
    expect(ports).toHaveLength(18)
    expect(new Set(ports).size).toBe(ports.length)
  })
})

describe('probeLoopbackPort', () => {
  it('detects a served loopback port and a released one', async () => {
    const server = createServer()
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen({ port: 0, host: '127.0.0.1', exclusive: true }, () => { resolve() })
    })
    const address = server.address()
    if (address === null || typeof address === 'string') {
      server.close()
      throw new Error('test server has no TCP address')
    }
    try {
      await expect(probeLoopbackPort(address.port)).resolves.toBe(true)
    } finally {
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
    await expect(probeLoopbackPort(address.port)).resolves.toBe(false)
  })
})
