// @vitest-environment jsdom
/**
 * Whole-client boot over the real web-app browser roster: both provider
 * Factories register unconditionally, and auto occupies the flows from the boot advertisement.
 */
import { afterEach, expect, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'

const test = createClientTest({ roster: webApp })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const HOLES = [
  'conversation.hero.workspace.directoryFlow', 'sidebar.workspaces.directoryFlow', 'workspace.picker.directoryFlow',
] as const
const FACTORIES = ['directory.browser.web', 'directory.browser.native'] as const

// FORK DIVERGENCE: this file's first test pays the whole roster's module
// transform (every browser row is imported inside it), and the fork's roster
// carries ~50 more client rows than upstream's plus one third-party IM bundle
// reached through the vitest alias — 60 s of transform alone on Windows, before
// the boot. The boot itself is ~15 s here and each later test reuses the graph,
// so only the first case needs the wider budget.
test('both provider Factories register with no backend mounted and no advertisement; no hole is occupied', async ({ start }) => {
  const client = await start()
  for (const name of FACTORIES) {
    expect(client.ctx.slots.snapshot(`factory:${name}`)).toMatchObject([{ type: 'factory', name, scope: 'root' }])
  }
  expect(client.ctx.slots.snapshot('factory:directory.browser')).toEqual([])
  for (const hole of HOLES) expect(client.ctx.slots.entries(hole)).toEqual([])
}, 240_000)

test('a native boot advertisement registers the unified Factory and occupies all three holes over the always-registered providers', async ({ start }) => {
  vi.stubGlobal('__DSH_DIRECTORY_PICKER_BACKEND__', { kind: 'native' })
  const client = await start()
  for (const name of [...FACTORIES, 'directory.browser']) {
    expect(client.ctx.slots.snapshot(`factory:${name}`)).toMatchObject([{ type: 'factory', name, scope: 'root' }])
  }
  for (const hole of HOLES) expect(client.ctx.slots.entries(hole)).toHaveLength(1)
}, 60_000)

test('an unknown advertised kind occupies nothing while both providers stay registered', async ({ start }) => {
  vi.stubGlobal('__DSH_DIRECTORY_PICKER_BACKEND__', { kind: 'future-interaction' })
  const client = await start()
  for (const name of FACTORIES) {
    expect(client.ctx.slots.snapshot(`factory:${name}`)).toMatchObject([{ type: 'factory', name, scope: 'root' }])
  }
  expect(client.ctx.slots.snapshot('factory:directory.browser')).toEqual([])
  for (const hole of HOLES) expect(client.ctx.slots.entries(hole)).toEqual([])
}, 60_000)
