/**
 * Which desktop notices the person has seen, kept beside the shell's data.
 *
 * The application's own shell remembers this per launch; the integration keeps it
 * on disk so a notice dismissed once stays dismissed, and answers the page's
 * three paths (`state`, `seen`, `shown`) from that one record.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

/** The record the page reads. */
export interface NoticeState {
  /** Ids the person has seen. */
  readonly seen: readonly string[]
  /** Whether the first showing of today has passed. */
  readonly shownToday: boolean
}

/** Ids kept at most; a longer history would only grow the file. */
const MAX_SEEN = 200

/**
 * Read the saved notice state.
 * @param file - the record's path.
 * @param today - the day the "shown today" flag refers to, `YYYY-MM-DD`.
 * @returns the state in effect today.
 */
export function readNoticeState(file: string, today: string): NoticeState {
  const empty: NoticeState & { shownOn?: string } = { seen: [], shownToday: false, shownOn: today }
  if (!existsSync(file)) return { seen: empty.seen, shownToday: false }
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return { seen: [], shownToday: false }
    const record = parsed as Record<string, unknown>
    const seen = Array.isArray(record.seen)
      ? record.seen.filter((id): id is string => typeof id === 'string' && id !== '')
      : []
    return { seen, shownToday: record.shownOn === today }
  } catch {
    return { seen: [], shownToday: false }
  }
}

/**
 * Remember one notice as seen.
 * @param file - the record's path.
 * @param id - the notice's id.
 * @param today - today's day, `YYYY-MM-DD`.
 * @returns the state after the change.
 */
export function markNoticeSeen(file: string, id: string, today: string): NoticeState {
  const current = readNoticeState(file, today)
  const seen = current.seen.includes(id) ? current.seen : [...current.seen, id].slice(-MAX_SEEN)
  write(file, { seen, shownOn: readShownOn(file) ?? today })
  return { ...current, seen }
}

/**
 * Remember that today's first showing has passed.
 * @param file - the record's path.
 * @param today - today's day, `YYYY-MM-DD`.
 * @returns the state after the change.
 */
export function markNoticeShown(file: string, today: string): NoticeState {
  const current = readNoticeState(file, today)
  write(file, { seen: current.seen, shownOn: today })
  return { ...current, shownToday: true }
}

/** The day a previous "shown" recorded, when the file still carries one. */
function readShownOn(file: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return undefined
    const shown = (parsed as Record<string, unknown>).shownOn
    return typeof shown === 'string' ? shown : undefined
  } catch {
    return undefined
  }
}

/** Write the record, keeping the shape the reader expects. */
function write(file: string, value: { seen: readonly string[]; shownOn: string }): void {
  writeFileSync(file, `${JSON.stringify({ seen: value.seen, shownOn: value.shownOn })}\n`, 'utf8')
}
