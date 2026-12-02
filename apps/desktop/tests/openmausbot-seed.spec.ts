import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BIRDCODER_CLI_ENV,
  BIRDCODER_DEFAULT_CLI,
  BIRDCODER_INSTANCE_ID,
  BIRDCODER_PROVIDER_ICON,
  seedBirdCoderProvider,
} from '../src/openmausbot/seed.ts'

const created: string[] = []

function dataDirectory(config?: unknown): string {
  const directory = mkdtempSync(join(tmpdir(), 'omb-seed-test-'))
  created.push(directory)
  if (config !== undefined) writeFileSync(join(directory, 'config.json'), JSON.stringify(config), 'utf8')
  return directory
}

function stored(directory: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')) as Record<string, unknown>
}

const reports: string[] = []
const report = (message: string): void => { reports.push(message) }

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
  reports.length = 0
})

describe('seedBirdCoderProvider', () => {
  it('adds BirdCoder first, with its own name, icon and command', () => {
    const directory = dataDirectory({
      instances: { grok: { driver: 'grok' } },
      live: { provider: 'custom' },
    })
    expect(seedBirdCoderProvider({ dataDirectory: directory, environment: {}, report })).toBe(true)
    const config = stored(directory)
    const instances = config.instances as Record<string, Record<string, unknown>>
    // First key: the list the application renders leads with it.
    expect(Object.keys(instances)[0]).toBe(BIRDCODER_INSTANCE_ID)
    expect(instances.grok).toEqual({ driver: 'grok' })
    expect(instances[BIRDCODER_INSTANCE_ID]).toMatchObject({
      driver: 'customAcp',
      displayName: 'BirdCoder',
      access: 'custom',
      icon: { kind: 'custom', dataUrl: BIRDCODER_PROVIDER_ICON },
      config: { cli: BIRDCODER_DEFAULT_CLI },
    })
    // Settings this module does not own survive the write.
    expect(config.live).toEqual({ provider: 'custom' })
  })

  it('keeps an instance the person already configured', () => {
    const directory = dataDirectory({
      instances: { [BIRDCODER_INSTANCE_ID]: { driver: 'customAcp', config: { cli: 'my-own acp' } } },
    })
    expect(seedBirdCoderProvider({ dataDirectory: directory, environment: {}, report })).toBe(false)
    const instances = stored(directory).instances as Record<string, unknown>
    expect(instances[BIRDCODER_INSTANCE_ID]).toEqual({ driver: 'customAcp', config: { cli: 'my-own acp' } })
  })

  it('takes the command from the environment', () => {
    const directory = dataDirectory()
    seedBirdCoderProvider({
      dataDirectory: directory,
      environment: { [BIRDCODER_CLI_ENV]: '  birdcoder acp  ' },
      report,
    })
    const instances = stored(directory).instances as Record<string, { config: { cli: string } }>
    expect(instances[BIRDCODER_INSTANCE_ID]?.config.cli).toBe('birdcoder acp')
  })

  it('writes a configuration file that did not exist yet', () => {
    const directory = dataDirectory()
    expect(seedBirdCoderProvider({ dataDirectory: directory, environment: {}, report })).toBe(true)
    expect(Object.keys(stored(directory))).toContain('instances')
  })

  it('leaves a configuration it cannot parse untouched', () => {
    const directory = dataDirectory()
    writeFileSync(join(directory, 'config.json'), '{ not json', 'utf8')
    expect(seedBirdCoderProvider({ dataDirectory: directory, environment: {}, report })).toBe(false)
    expect(readFileSync(join(directory, 'config.json'), 'utf8')).toBe('{ not json')
    expect(reports.join(' ')).toContain('left config.json alone')
  })
})
