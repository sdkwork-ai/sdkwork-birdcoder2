import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { markNoticeSeen, markNoticeShown, readNoticeState } from '../src/openmausbot/notices.ts'

const created: string[] = []
const TODAY = '2026-12-04'

function file(): string {
  const directory = mkdtempSync(join(tmpdir(), 'omb-notices-'))
  created.push(directory)
  return join(directory, 'notices.json')
}

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
})

describe('notices', () => {
  it('starts empty, and remembers what was seen', () => {
    const path = file()
    expect(readNoticeState(path, TODAY)).toEqual({ seen: [], shownToday: false })
    expect(markNoticeSeen(path, 'release-1', TODAY).seen).toEqual(['release-1'])
    expect(readNoticeState(path, TODAY).seen).toEqual(['release-1'])
    // Seeing it twice keeps one entry.
    markNoticeSeen(path, 'release-1', TODAY)
    expect(readNoticeState(path, TODAY).seen).toEqual(['release-1'])
  })

  it('counts the first showing as today only', () => {
    const path = file()
    expect(markNoticeShown(path, TODAY).shownToday).toBe(true)
    expect(readNoticeState(path, TODAY).shownToday).toBe(true)
    expect(readNoticeState(path, '2026-12-05').shownToday).toBe(false)
  })

  it('leaves a file it cannot read as empty, without throwing', () => {
    const path = file()
    writeFileSync(path, '{ not json', 'utf8')
    expect(readNoticeState(path, TODAY)).toEqual({ seen: [], shownToday: false })
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
  })
})
