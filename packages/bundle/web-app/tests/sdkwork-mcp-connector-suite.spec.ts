/**
 * The built-in MCP connector keeps its own `node:test` suite beside the plugin
 * (`plugins/sdkwork-mcp-connector/tests`). Those files exercise the cloud
 * catalog transport, paging, the Host tool-name adapter and the browser plugin
 * apply path — contracts the Vitest suite here cannot import directly without
 * duplicating. Run the whole plugin suite from this CI-visible place so a
 * connector regression fails the repository's unit lane.
 */
import { execFile } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)

describe('sdkwork-mcp-connector plugin suite', () => {
  it('passes every plugin node:test regression', async () => {
    const root = join(import.meta.dirname, '../../../..')
    const testsDirectory = join(root, 'plugins', 'sdkwork-mcp-connector', 'tests')
    const files = readdirSync(testsDirectory)
      .filter(name => name.endsWith('.test.mjs'))
      .sort()
      .map(name => join(testsDirectory, name))
    expect(files.length).toBeGreaterThan(0)

    try {
      await execFileAsync(process.execPath, ['--test', ...files], {
        cwd: root,
        maxBuffer: 32 * 1024 * 1024,
        timeout: 120_000,
      })
    } catch (error: unknown) {
      const failure = error as { stdout?: string; stderr?: string; message?: string }
      throw new Error(
        'sdkwork-mcp-connector node:test suites failed\n'
        + `${failure.stdout ?? ''}\n${failure.stderr ?? ''}\n${failure.message ?? ''}`,
      )
    }
  }, 180_000)
})
