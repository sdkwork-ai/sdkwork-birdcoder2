import { describe, expect, it } from 'vitest'
import { registerUpdaterBridge, type UpdaterHost, type UpdaterState } from '../src/openmausbot/updater-bridge.ts'

/** A registrar that records the channels a bridge registers, and can call them. */
function registrar(): {
  registered: Map<string, (...args: unknown[]) => unknown>
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => void
  remove: (channel: string) => void
} {
  const registered = new Map<string, (...args: unknown[]) => unknown>()
  return {
    registered,
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => { registered.set(channel, listener) },
    remove: (channel: string) => { registered.delete(channel) },
  }
}

function host(state: UpdaterState = { status: 'idle' }): UpdaterHost & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    check: async () => { calls.push('check'); return { status: 'ready', version: '0.3.0' } },
    install: async () => { calls.push('install') },
    setAutomatic: async (on) => { calls.push(`automatic:${String(on)}`) },
    seen: async (version) => { calls.push(`seen:${version}`) },
    state: () => { calls.push('state'); return state },
  }
}

describe('registerUpdaterBridge', () => {
  it('delegates every update path to the shell and answers its state', async () => {
    const subject = host()
    const recorder = registrar()
    const dispose = registerUpdaterBridge({ host: subject, handle: recorder.handle, remove: recorder.remove })
    expect([...recorder.registered.keys()].sort()).toEqual([
      'update:check', 'update:install', 'update:seen', 'update:set-automatic', 'update:state',
    ])
    expect(await recorder.registered.get('update:check')!()).toEqual({ status: 'ready', version: '0.3.0' })
    await recorder.registered.get('update:install')!()
    await recorder.registered.get('update:set-automatic')!(undefined, true)
    await recorder.registered.get('update:seen')!(undefined, '0.3.0')
    expect(recorder.registered.get('update:state')!()).toEqual({ status: 'idle' })
    expect(subject.calls).toEqual(['check', 'install', 'automatic:true', 'seen:0.3.0', 'state'])
    dispose()
    expect(recorder.registered.size).toBe(0)
  })

  it('ignores a seen path with no version, and a switch that is not a boolean', async () => {
    const subject = host()
    const recorder = registrar()
    registerUpdaterBridge({ host: subject, handle: recorder.handle, remove: recorder.remove })
    await recorder.registered.get('update:seen')!(undefined, undefined)
    await recorder.registered.get('update:set-automatic')!(undefined, 'yes')
    expect(subject.calls).toEqual(['automatic:false'])
  })
})
