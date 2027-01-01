/** Linked plugin discovery for Desktop and release package inputs. */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { discoverMountedForkPlugins, normalizePackedPluginShebangs } from './pack-fork-plugins.ts'

const roots: string[] = []

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'pack-fork-plugins-'))
  roots.push(root)
  return root
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('discoverMountedForkPlugins', () => {
  it('follows shipped bundle dependencies and excludes an unmounted application', () => {
    const root = temporaryRoot()
    write(join(root, 'packages/bundle/web-app/package.json'), JSON.stringify({
      dependencies: {
        'dsh-better-sidebar': 'workspace:*',
        'ds-harness-remote': 'workspace:*',
        '@kenz1117/dsh-ui-usage-billing': 'workspace:*',
        '@sdkwork/dsh-mcp-connector': 'workspace:*',
      },
    }))
    write(join(root, 'packages/bundle/future-app/package.json'), JSON.stringify({
      dependencies: { 'new-linked-plugin': 'workspace:*' },
    }))
    for (const [directory, name] of [
      ['dsh-better-sidebar', 'dsh-better-sidebar'],
      ['ds-harness-remote', 'ds-harness-remote'],
      ['dsh-ui-usage-billing', '@kenz1117/dsh-ui-usage-billing'],
      ['sdkwork-mcp-connector', '@sdkwork/dsh-mcp-connector'],
      ['new-linked-plugin', 'new-linked-plugin'],
      ['sdkwork-OpenMausBot', 'sdkwork-openmausbot-application'],
    ] as const) {
      write(join(root, 'plugins', directory, 'package.json'), JSON.stringify({ name }))
    }
    expect(discoverMountedForkPlugins(root)).toEqual([
      { name: 'ds-harness-remote', directory: 'plugins/ds-harness-remote' },
      { name: 'dsh-better-sidebar', directory: 'plugins/dsh-better-sidebar' },
      { name: '@kenz1117/dsh-ui-usage-billing', directory: 'plugins/dsh-ui-usage-billing' },
      { name: 'new-linked-plugin', directory: 'plugins/new-linked-plugin' },
      { name: '@sdkwork/dsh-mcp-connector', directory: 'plugins/sdkwork-mcp-connector' },
    ])
  })
})

describe('normalizePackedPluginShebangs', () => {
  it('normalizes bin entries and executables declared outside bin', () => {
    const root = temporaryRoot()
    write(join(root, 'package.json'), JSON.stringify({ bin: { probe: 'scripts/probe.mjs' } }))
    write(join(root, 'bin/tool.js'), '#!/usr/bin/env node\r\nconsole.log(1)\r\n')
    write(join(root, 'scripts/probe.mjs'), '#!/usr/bin/env node\r\nconsole.log(2)\r\n')
    normalizePackedPluginShebangs(root)
    expect(readFileSync(join(root, 'bin/tool.js'), 'utf8')).toBe('#!/usr/bin/env node\nconsole.log(1)\n')
    expect(readFileSync(join(root, 'scripts/probe.mjs'), 'utf8')).toBe('#!/usr/bin/env node\nconsole.log(2)\n')
  })
})
