/**
 * Plugin wiring: `apply` resolves the live services, starts the controller, and
 * stops it with the fiber.
 */

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../src/index.ts'

describe('birdcoder-account plugin', () => {
  it('provisions from the session through the injected services', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-birdcoder-plugin-'))
    onTestFinished(() => rm(dir, { recursive: true, force: true }))
    await mkdir(join(dir, 'iam'), { recursive: true })
    const sessionFile = join(dir, 'iam', 'session.json')
    const stateFile = join(dir, 'iam', 'marker.json')
    await writeFile(sessionFile, JSON.stringify({ authToken: 'auth-token' }), 'utf8')

    const stored: string[] = []
    const updates: unknown[] = []
    let descriptors = [{
      ns: 'llm-pi-ai',
      autoGenerate: false,
      schema: {},
      revision: 0,
      applies: 'live',
      value: {},
      user: {},
    }]
    const ctx = new Context()
    ctx.provide('credentials', {
      describe: async () => ({ configured: stored.length > 0, writable: true }),
      resolve: async () => stored.length === 0 ? undefined : { value: stored[0]!, source: 'file' },
      set: async (_ref: string, value: string) => { stored.push(value) },
      unset: async () => {},
    } as never)
    ctx.provide('settings', {
      describe: () => descriptors,
      update: async (_ns: string, patch: unknown) => {
        updates.push(patch)
        const section = patch as Record<string, unknown>
        descriptors = [{ ...descriptors[0]!, value: section, user: section }]
      },
      mutate: async () => {},
    } as never)
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
      saveSelection: async () => {},
    } as never)
    ctx.provide('llm', {
      listModels: async (provider: string) => provider === 'birdcoder'
        ? [{ id: 'deepseek/deepseek-v4-flash' }]
        : [],
    } as never)
    const fiber = ctx.plugin(plugin, {
      sessionFile,
      stateFile,
      credentialRef: 'BIRDCODER_API_KEY',
      sessionCredentialRef: 'BIRDCODER_AUTH_TOKEN',
      settingsNs: 'llm-pi-ai',
      pollIntervalMs: 0,
    })
    await fiber
    await vi.waitFor(() => { expect(stored).toEqual(['auth-token']) })
    expect(updates).toEqual([{
      providers: { birdcoder: { apiKeyEnv: 'BIRDCODER_API_KEY' } },
    }])
    await fiber.dispose()
  })

  it('keeps the full build-time relay seed by default instead of applying the three-model web surface', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-birdcoder-plugin-'))
    onTestFinished(() => rm(dir, { recursive: true, force: true }))
    await mkdir(join(dir, 'iam'), { recursive: true })
    const sessionFile = join(dir, 'iam', 'session.json')
    await writeFile(sessionFile, JSON.stringify({ authToken: 'auth-token', accessToken: 'access-token' }), 'utf8')
    await writeFile(join(dir, 'iam', 'frontend-model-config.json'), JSON.stringify({
      version: 1,
      savedAt: '2026-12-30T00:00:00.000Z',
      source: 'https://api.birdcoder.com/app/v3/api/ai/frontend_config',
      document: {
        revision: 1,
        channels: [{
          channelCode: 'llm',
          enabled: true,
          sortOrder: 10,
          capabilityCodes: ['chat'],
          models: [
            { catalogKey: 'deepseek/deepseek-flash', visible: true, sortOrder: 10 },
            { catalogKey: 'deepseek/deepseek-v4-pro', visible: true, sortOrder: 20 },
            { catalogKey: 'anthropic/claude-opus-5', visible: true, sortOrder: 30 },
          ],
        }],
      },
    }), 'utf8')

    const policies: Array<{ provider: string; policy: unknown }> = []
    const ctx = new Context()
    ctx.on('llm/model-exposure-policy', (provider, policy) => { policies.push({ provider, policy }) })
    ctx.provide('credentials', {
      describe: async () => ({ configured: false, writable: true }),
      resolve: async () => undefined,
      set: async () => {},
      unset: async () => {},
    } as never)
    ctx.provide('settings', {
      describe: () => [],
      update: async () => {},
      mutate: async () => {},
    } as never)
    const fiber = ctx.plugin(plugin, {
      sessionFile,
      stateFile: join(dir, 'iam', 'marker.json'),
      credentialRef: 'BIRDCODER_API_KEY',
      sessionCredentialRef: 'BIRDCODER_AUTH_TOKEN',
      settingsNs: 'llm-pi-ai',
      pollIntervalMs: 0,
    })
    await fiber
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(policies).toEqual([])
    expect(plugin.Config({}).modelCatalogEnabled).toBe(false)
    await fiber.dispose()
  })

  it('provisions a browser sign-in the moment its credential reference is written', async () => {
    // A launch with no desktop shell has no session file; the client writes the
    // signed-in token through the credential plane and that committed write is
    // what makes the relay usable without waiting for the next poll.
    const dir = await mkdtemp(join(tmpdir(), 'dsh-birdcoder-plugin-'))
    onTestFinished(() => rm(dir, { recursive: true, force: true }))
    const sessionSecret = 'header.payload.signature'
    const stored = new Map<string, string>()
    const ctx = new Context()
    ctx.provide('credentials', {
      describe: async (ref: string) => ({ configured: stored.has(ref), writable: true }),
      resolve: async (ref: string) => {
        const value = stored.get(ref)
        return value === undefined ? undefined : { value, source: 'file' }
      },
      set: async (ref: string, value: string) => { stored.set(ref, value) },
      unset: async (ref: string) => { stored.delete(ref) },
    } as never)
    ctx.provide('settings', {
      describe: () => [{
        ns: 'llm-pi-ai',
        autoGenerate: false,
        schema: {},
        revision: 0,
        applies: 'live',
        value: {},
        user: {},
      }],
      update: async () => {},
      mutate: async () => {},
    } as never)
    const fiber = ctx.plugin(plugin, {
      sessionFile: join(dir, 'iam', 'session.json'),
      stateFile: join(dir, 'iam', 'marker.json'),
      credentialRef: 'BIRDCODER_API_KEY',
      sessionCredentialRef: 'BIRDCODER_AUTH_TOKEN',
      settingsNs: 'llm-pi-ai',
      pollIntervalMs: 0,
    })
    await fiber

    stored.set('BIRDCODER_AUTH_TOKEN', sessionSecret)
    ctx.emit('credentials/reference-updated', 'BIRDCODER_AUTH_TOKEN' as never)
    await vi.waitFor(() => { expect(stored.get('BIRDCODER_API_KEY')).toBe(sessionSecret) })

    stored.delete('BIRDCODER_AUTH_TOKEN')
    ctx.emit('credentials/reference-updated', 'BIRDCODER_AUTH_TOKEN' as never)
    await vi.waitFor(() => { expect(stored.has('BIRDCODER_API_KEY')).toBe(false) })
    await fiber.dispose()
  })
})
