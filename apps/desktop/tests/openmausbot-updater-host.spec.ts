import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DesktopUpdateState } from '../src/ipc.ts'
import { createUpdaterHost, toUpdaterState, type UpdateCoordinatorLike } from '../src/openmausbot/updater-host.ts'

const created: string[] = []

function prefsFile(): string {
  const directory = mkdtempSync(join(tmpdir(), 'omb-updater-host-'))
  created.push(directory)
  return join(directory, 'prefs.json')
}

function coordinator(states: DesktopUpdateState[]): UpdateCoordinatorLike & { calls: string[] } {
  const calls: string[] = []
  let index = 0
  const next = (): DesktopUpdateState => {
    const state = states[Math.min(index, states.length - 1)]!
    index++
    return state
  }
  return {
    calls,
    get state() { calls.push('state'); return next() },
    revision: 7,
    check: async (manual) => { calls.push(`check:${String(manual)}`); return next() },
    download: async () => next(),
    install: async (wanted, revision) => { calls.push(`install:${wanted}:${String(revision)}`); return next() },
  }
}

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
})

describe('toUpdaterState', () => {
  it('maps every phase the coordinator reports, and keeps its details', () => {
    expect(toUpdaterState({ phase: 'idle' })).toEqual({ status: 'idle' })
    expect(toUpdaterState({ phase: 'available', version: '0.3.0' })).toEqual({ status: 'ready', version: '0.3.0' })
    expect(toUpdaterState({ phase: 'verifying', percent: 90 })).toEqual({ status: 'downloading', percent: 90 })
    expect(toUpdaterState({ phase: 'error', message: 'no space' })).toEqual({ status: 'error', reason: 'no space' })
  })
})

describe('createUpdaterHost', () => {
  it('checks manually, installs the downloaded release, and keeps the two preferences', async () => {
    const coordinatorLike = coordinator([{ phase: 'available', version: '0.3.0' }])
    const file = prefsFile()
    const { host, preferences } = createUpdaterHost(coordinatorLike, file)
    expect(await host.check()).toEqual({ status: 'ready', version: '0.3.0' })
    await host.install()
    await host.setAutomatic(false)
    await host.seen('0.3.0')
    expect(coordinatorLike.calls).toEqual(['check:true', 'state', 'install:0.3.0:7'])
    expect(preferences()).toEqual({ automatic: false, seen: '0.3.0' })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ automatic: false, seen: '0.3.0' })
  })

  it('refuses to install when nothing was downloaded', async () => {
    const { host } = createUpdaterHost(coordinator([{ phase: 'idle' }]), prefsFile())
    await expect(host.install()).rejects.toThrow('no downloaded release')
  })
})
