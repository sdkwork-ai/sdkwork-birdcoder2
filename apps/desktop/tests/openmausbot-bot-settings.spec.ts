import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { useOwnBrowserForLocalBots } from '../src/openmausbot/bot-settings.ts'

const created: string[] = []
const reports: string[] = []

function dataDirectory(bots?: unknown): string {
  const directory = mkdtempSync(join(tmpdir(), 'omb-bots-test-'))
  created.push(directory)
  if (bots !== undefined) writeFileSync(join(directory, 'bots.json'), JSON.stringify(bots), 'utf8')
  return directory
}

const report = (message: string): void => { reports.push(message) }

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
  reports.length = 0
})

describe('useOwnBrowserForLocalBots', () => {
  it('moves the bots saved on this computer, and leaves every other one alone', () => {
    const directory = dataDirectory([
      { id: 'a', name: 'Inbox', computer: 'local' },
      { id: 'b', name: 'Ziggy', computer: 'browser' },
      { id: 'c', name: 'Nova' },
    ])
    expect(useOwnBrowserForLocalBots(directory, report)).toBe(1)
    const bots = JSON.parse(readFileSync(join(directory, 'bots.json'), 'utf8')) as Array<Record<string, unknown>>
    expect(bots.map(bot => bot.computer)).toEqual(['browser', 'browser', undefined])
    expect(reports.join(' ')).toContain('1 bot(s) work in their own browser')
  })

  it('writes nothing when no bot is on this computer', () => {
    const directory = dataDirectory([{ id: 'b', computer: 'browser' }])
    const before = readFileSync(join(directory, 'bots.json'), 'utf8')
    expect(useOwnBrowserForLocalBots(directory, report)).toBe(0)
    expect(readFileSync(join(directory, 'bots.json'), 'utf8')).toBe(before)
  })

  it('keeps its hands off a file it cannot read', () => {
    const directory = dataDirectory()
    writeFileSync(join(directory, 'bots.json'), '{ not json', 'utf8')
    expect(useOwnBrowserForLocalBots(directory, report)).toBe(0)
    expect(readFileSync(join(directory, 'bots.json'), 'utf8')).toBe('{ not json')
    expect(reports.join(' ')).toContain('left bots.json alone')
  })
})
