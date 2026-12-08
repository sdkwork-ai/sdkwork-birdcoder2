// The inventory store: how the panel's rows arrive, what a failed read leaves
// behind, and why a read is single-flight.

import { describe, expect, it, vi } from 'vitest'
import { createCordisInventory } from '../src/client/inventory.ts'
import type { CordisDynamicPort, CordisInventoryRow } from '../src/client/dynamic-port.ts'

const ROW = {
  id: 'dyn-1', name: 'clock', purpose: '顶栏时钟', agentId: 'sess-1', running: true,
} as unknown as CordisInventoryRow

/** A port whose inventory answer the test controls. */
function port(answer: () => Promise<readonly CordisInventoryRow[]>): { port: CordisDynamicPort; reads: () => number } {
  let reads = 0
  return {
    port: {
      inventory: () => { reads += 1; return answer() },
      stop: () => Promise.reject(new Error('unused')),
      remove: () => Promise.reject(new Error('unused')),
    },
    reads: () => reads,
  }
}

describe('reading the registry', () => {
  it('starts unread, then publishes the rows', async () => {
    const seam = port(() => Promise.resolve([ROW]))
    const inventory = createCordisInventory(seam.port, vi.fn())
    // Unread is not empty: the panel must not claim "nothing defined" before a
    // read settles.
    expect(inventory.getSnapshot()).toEqual({ rows: [], removed: new Set(), read: false })

    const seen = vi.fn()
    const off = inventory.subscribe(seen)
    inventory.refresh()
    await vi.waitFor(() => { expect(inventory.getSnapshot().read).toBe(true) })
    expect(inventory.getSnapshot().rows).toEqual([ROW])
    expect(seen).toHaveBeenCalled()

    off()
    const before = seen.mock.calls.length
    inventory.refresh()
    await vi.waitFor(() => { expect(seam.reads()).toBe(2) })
    expect(seen.mock.calls.length).toBe(before)
  })

  it('is single-flight: concurrent triggers read once', async () => {
    let release: ((rows: readonly CordisInventoryRow[]) => void) | undefined
    const seam = port(() => new Promise((resolve) => { release = resolve }))
    const inventory = createCordisInventory(seam.port, vi.fn())
    inventory.refresh()
    inventory.refresh()
    inventory.refresh()
    expect(seam.reads()).toBe(1)
    release?.([ROW])
    await vi.waitFor(() => { expect(inventory.getSnapshot().read).toBe(true) })
    // The slot frees once it settles, so the next trigger reads again.
    inventory.refresh()
    await vi.waitFor(() => { expect(seam.reads()).toBe(2) })
  })

  it('keeps the rows it had when a read fails, and says why', async () => {
    let fail = false
    const seam = port(() => (fail ? Promise.reject(new Error('socket closed')) : Promise.resolve([ROW])))
    const onError = vi.fn()
    const inventory = createCordisInventory(seam.port, onError, { retryDelaysMs: [] })
    inventory.refresh()
    await vi.waitFor(() => { expect(inventory.getSnapshot().read).toBe(true) })

    fail = true
    inventory.refresh()
    await vi.waitFor(() => { expect(inventory.getSnapshot().error).toBeDefined() })
    // Dropping the rows would turn a transient wire failure into "nothing is
    // defined", which is a different and wrong statement.
    expect(inventory.getSnapshot().rows).toEqual([ROW])
    expect(inventory.getSnapshot().read).toBe(true)
    expect(inventory.getSnapshot().error).toBe('socket closed')
    expect(onError).toHaveBeenCalled()
  })

  it('reports a non-Error rejection without inventing a message', async () => {
    const seam = port(() => Promise.reject('nope'))
    const inventory = createCordisInventory(seam.port, vi.fn(), { retryDelaysMs: [] })
    inventory.refresh()
    await vi.waitFor(() => { expect(inventory.getSnapshot().error).toBeDefined() })
    expect(inventory.getSnapshot().error).toBe('reading the cordis inventory failed')
  })

  it('forgets everything on reset, because the next host may be a new process', async () => {
    const seam = port(() => Promise.resolve([ROW]))
    const inventory = createCordisInventory(seam.port, vi.fn())
    inventory.refresh()
    await vi.waitFor(() => { expect(inventory.getSnapshot().read).toBe(true) })
    inventory.reset()
    expect(inventory.getSnapshot()).toEqual({ rows: [], removed: new Set(), read: false })
  })
})

describe('a reconnect while a read is in flight', () => {
  it('discards the previous connection’s answer and lets the fresh read through', async () => {
    // Each read gets its own resolver, so the test can settle the stale one only.
    const releases: ((rows: readonly CordisInventoryRow[]) => void)[] = []
    const seam = port(() => new Promise((resolve) => { releases.push(resolve) }))
    const inventory = createCordisInventory(seam.port, vi.fn())
    inventory.refresh()
    expect(seam.reads()).toBe(1)

    // The in-flight read belongs to the host we just left; a reset frees the slot
    // so the fresh read is not swallowed by it.
    inventory.reset()
    inventory.refresh()
    expect(seam.reads()).toBe(2)

    // The stale answer arriving late must not repopulate what reset cleared.
    releases[0]?.([ROW])
    await Promise.resolve()
    await Promise.resolve()
    expect(inventory.getSnapshot()).toEqual({ rows: [], removed: new Set(), read: false })

    // The fresh read still lands.
    releases[1]?.([ROW])
    await vi.waitFor(() => { expect(inventory.getSnapshot().read).toBe(true) })
    expect(inventory.getSnapshot().rows).toEqual([ROW])
  })

  it('swallows a stale read’s failure too, rather than blaming the new connection', async () => {
    const rejects: ((reason: unknown) => void)[] = []
    const seam = port(() => new Promise((_resolve, reject) => { rejects.push(reject) }))
    const onError = vi.fn()
    const inventory = createCordisInventory(seam.port, onError)
    inventory.refresh()
    inventory.reset()

    rejects[0]?.(new Error('socket closed'))
    await Promise.resolve()
    await Promise.resolve()
    // The failure belongs to a connection nobody is looking at any more.
    expect(onError).not.toHaveBeenCalled()
    expect(inventory.getSnapshot()).toEqual({ rows: [], removed: new Set(), read: false })
  })
})

describe('a transient carrier failure', () => {
  it('retries the opening read instead of reporting a Host that is still booting', async () => {
    // The page's first `/api` call is issued while the Host boots its plugin
    // tree; the carrier can reset it and answer the identical call a moment later.
    let calls = 0
    const seam = port(() => {
      calls += 1
      return calls === 1 ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve([ROW])
    })
    const onError = vi.fn()
    const inventory = createCordisInventory(seam.port, onError, { retryDelaysMs: [0] })
    inventory.refresh()
    await vi.waitFor(() => { expect(inventory.getSnapshot().read).toBe(true) })
    expect(seam.reads()).toBe(2)
    expect(inventory.getSnapshot().rows).toEqual([ROW])
    expect(inventory.getSnapshot().error).toBeUndefined()
    expect(onError).not.toHaveBeenCalled()
  })

  it('stays single-flight while it waits to retry', async () => {
    let calls = 0
    const seam = port(() => {
      calls += 1
      return calls === 1 ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve([ROW])
    })
    const inventory = createCordisInventory(seam.port, vi.fn(), { retryDelaysMs: [20] })
    inventory.refresh()
    await vi.waitFor(() => { expect(seam.reads()).toBe(1) })
    inventory.refresh()
    inventory.refresh()
    expect(seam.reads()).toBe(1)
    await vi.waitFor(() => { expect(inventory.getSnapshot().read).toBe(true) })
    expect(seam.reads()).toBe(2)
  })

  it('reports the failure once the retries are exhausted', async () => {
    const seam = port(() => Promise.reject(new Error('Failed to fetch')))
    const onError = vi.fn()
    const inventory = createCordisInventory(seam.port, onError, { retryDelaysMs: [0, 0] })
    inventory.refresh()
    await vi.waitFor(() => { expect(inventory.getSnapshot().error).toBeDefined() })
    expect(seam.reads()).toBe(3)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(inventory.getSnapshot().error).toBe('Failed to fetch')
    expect(inventory.getSnapshot().read).toBe(false)
  })

  it('abandons the retry when the connection is replaced', async () => {
    const seam = port(() => Promise.reject(new Error('Failed to fetch')))
    const onError = vi.fn()
    const inventory = createCordisInventory(seam.port, onError, { retryDelaysMs: [50] })
    inventory.refresh()
    await vi.waitFor(() => { expect(seam.reads()).toBe(1) })
    inventory.reset()
    await new Promise(resolve => setTimeout(resolve, 80))
    // The retry belonged to the host this page left; its timer must not outlive it.
    expect(seam.reads()).toBe(1)
    expect(onError).not.toHaveBeenCalled()
    expect(inventory.getSnapshot()).toEqual({ rows: [], removed: new Set(), read: false })
  })
})
