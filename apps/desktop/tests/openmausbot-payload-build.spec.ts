import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The build module resolves its build root at import time, so the root is set before
 * it loads; a spec that let it default would write into the checkout.
 */
const BUILD_ROOT = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-payload-build-'))
process.env.DSH_DESKTOP_BUILD_ROOT = BUILD_ROOT

const { assembleOpenMausBotPayload, buildOpenMausBotPayload } =
  await import('../scripts/build-openmausbot-payload.ts')

/**
 * Create one throwaway application checkout holding the named files.
 * @param files - paths relative to the checkout root, each written with its own content.
 * @param contents - content keyed by the same relative path.
 * @returns the absolute checkout root.
 */
function checkoutRoot(files: readonly string[], contents: Readonly<Record<string, string>> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-checkout-'))
  for (const file of files) {
    const path = join(root, file)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, contents[file] ?? '')
  }
  return root
}

/** A checkout that has already run the application's own build. */
function builtCheckout(): string {
  return checkoutRoot(
    ['package.json', join('dist', 'index.html'), join('dist-server', 'desktop-entry.mjs'), join('skills', 'mail.md')],
    { 'package.json': JSON.stringify({ name: 'openmausbot', version: '0.1.193' }) },
  )
}

describe('assembleOpenMausBotPayload', () => {
  it('lays the checkout build out as the payload the shell reads', () => {
    const built = assembleOpenMausBotPayload({
      checkout: builtCheckout(),
      destination: join(BUILD_ROOT, 'assembled'),
      version: '0.1.193',
      commit: 'abc123',
    })
    expect(built).toEqual({ directory: join(BUILD_ROOT, 'assembled'), version: '0.1.193' })
    expect(readFileSync(join(built.directory, 'server', 'desktop-entry.mjs'), 'utf8')).toBe('')
    expect(readFileSync(join(built.directory, 'ui', 'index.html'), 'utf8')).toBe('')
    expect(readFileSync(join(built.directory, 'skills', 'mail.md'), 'utf8')).toBe('')
    expect(JSON.parse(readFileSync(join(built.directory, 'payload.json'), 'utf8'))).toEqual({
      formatVersion: 1,
      version: '0.1.193',
      commit: 'abc123',
    })
  })

  it('replaces a previous payload instead of merging into it', () => {
    const destination = join(BUILD_ROOT, 'replaced')
    assembleOpenMausBotPayload({ checkout: builtCheckout(), destination, version: '0.1.193', commit: 'abc123' })
    writeFileSync(join(destination, 'stale.txt'), 'old')
    assembleOpenMausBotPayload({ checkout: builtCheckout(), destination, version: '0.1.194', commit: 'def456' })
    expect(readdirSync(destination)).not.toContain('stale.txt')
  })

  it('refuses a checkout whose server was never bundled', () => {
    const checkout = checkoutRoot(['package.json', join('dist', 'index.html')])
    expect(() => assembleOpenMausBotPayload({
      checkout,
      destination: join(BUILD_ROOT, 'no-server'),
      version: '0.1.193',
      commit: 'abc123',
    })).toThrow('carries no server/desktop-entry.mjs')
  })

  it('refuses a checkout whose UI was never built', () => {
    const checkout = checkoutRoot(['package.json', join('dist-server', 'desktop-entry.mjs')])
    expect(() => assembleOpenMausBotPayload({
      checkout,
      destination: join(BUILD_ROOT, 'no-ui'),
      version: '0.1.193',
      commit: 'abc123',
    })).toThrow('carries no built ui/index.html')
  })
})

describe('buildOpenMausBotPayload', () => {
  it('installs a checkout that was never installed, then builds it in order', () => {
    const checkout = builtCheckout()
    const calls: string[] = []
    const output = buildOpenMausBotPayload({
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
      DSH_DESKTOP_OPENMAUSBOT_CHECKOUT: checkout,
    }, {
      installed: () => false,
      run: (command) => { calls.push(command.join(' ')) },
      commit: () => 'abc123',
    })
    expect(calls).toEqual([
      'pnpm install --frozen-lockfile --allow-build core-js --allow-build workerd',
      'pnpm run build',
      'pnpm run build:server',
    ])
    expect(output?.directory).toBe(join(BUILD_ROOT, 'targets', 'win-x64', 'openmausbot-payload'))
    expect(output?.version).toBe('0.1.193')
  })

  it('builds an installed checkout without installing it again', () => {
    const calls: string[] = []
    buildOpenMausBotPayload({
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
      DSH_DESKTOP_OPENMAUSBOT_CHECKOUT: builtCheckout(),
    }, {
      installed: () => true,
      run: (command) => { calls.push(command.join(' ')) },
      commit: () => 'abc123',
    })
    expect(calls).toEqual(['pnpm run build', 'pnpm run build:server'])
  })

  it('carries nothing when the build turns the payload off', () => {
    expect(buildOpenMausBotPayload({
      DSH_DESKTOP_OPENMAUSBOT_BUILD: '0',
      DSH_DESKTOP_OPENMAUSBOT_CHECKOUT: builtCheckout(),
    }, {
      installed: () => true,
      run: () => { throw new Error('must not run') },
      commit: () => 'abc123',
    })).toBeUndefined()
  })

  it('names the missing checkout instead of shipping a package without Bot mode', () => {
    expect(() => buildOpenMausBotPayload({
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
      DSH_DESKTOP_OPENMAUSBOT_CHECKOUT: join(BUILD_ROOT, 'absent'),
    }, {
      installed: () => true,
      run: () => { throw new Error('must not run') },
      commit: () => 'abc123',
    })).toThrow('git submodule update --init plugins/sdkwork-OpenMausBot')
  })
})
