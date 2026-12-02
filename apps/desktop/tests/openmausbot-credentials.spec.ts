import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearProviderKeys, instanceForSlot, saveProviderKey } from '../src/openmausbot/credentials.ts'

const created: string[] = []

function dataDirectory(config: unknown): string {
  const directory = mkdtempSync(join(tmpdir(), 'omb-credentials-test-'))
  created.push(directory)
  writeFileSync(join(directory, 'config.json'), JSON.stringify(config), 'utf8')
  return directory
}

function stored(directory: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')) as Record<string, unknown>
}

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
})

describe('saveProviderKey', () => {
  it('writes the key on the named instance, keeping the rest of its config', () => {
    const directory = dataDirectory({
      instances: {
        birdcoder: { driver: 'openai-compat', config: { url: 'https://api.birdcoder.com/v1', apiKeyEnv: 'BIRDCODER_API_KEY' } },
      },
    })
    expect(saveProviderKey(directory, 'birdcoder', 'sk-test')).toBe(true)
    const instances = stored(directory).instances as Record<string, { config: Record<string, unknown> }>
    expect(instances.birdcoder?.config).toEqual({
      url: 'https://api.birdcoder.com/v1',
      apiKeyEnv: 'BIRDCODER_API_KEY',
      key: 'sk-test',
    })
  })

  it('ignores an instance that is not configured, and a file it cannot read', () => {
    const directory = dataDirectory({ instances: {} })
    expect(saveProviderKey(directory, 'missing', 'sk')).toBe(false)
    writeFileSync(join(directory, 'config.json'), '{ not json', 'utf8')
    expect(saveProviderKey(directory, 'missing', 'sk')).toBe(false)
  })
})

describe('clearProviderKeys', () => {
  it('removes every key and leaves the providers otherwise intact', () => {
    const directory = dataDirectory({
      instances: {
        a: { driver: 'openai-compat', config: { url: 'u', key: 'k1' } },
        b: { driver: 'openai-compat', config: { url: 'v', key: 'k2' } },
        c: { driver: 'customAcp', config: { cli: 'x' } },
      },
    })
    expect(clearProviderKeys(directory)).toBe(2)
    const instances = stored(directory).instances as Record<string, { config: Record<string, unknown> }>
    expect(instances.a?.config).toEqual({ url: 'u' })
    expect(instances.c?.config).toEqual({ cli: 'x' })
  })
})

describe('instanceForSlot', () => {
  it('names the instance a slot refers to, and nothing for an empty slot', () => {
    expect(instanceForSlot(' birdcoder ')).toBe('birdcoder')
    expect(instanceForSlot('')).toBeUndefined()
  })
})
