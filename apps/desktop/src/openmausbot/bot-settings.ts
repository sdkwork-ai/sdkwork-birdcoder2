/**
 * Bots pointed at this computer, moved to their own browser.
 *
 * "This computer" is granted only by the application's own desktop process, over
 * the private port of the server child it launched (`electron/local-computer-grant.mjs`).
 * An embedded server is launched by this shell and never hears that grant, so a
 * bot left on this computer refuses every turn that reaches for it. The
 * application's own message offers the way out — the bot's own browser — and
 * that is what this migration takes: only bots whose location is this computer,
 * only while no server is running, so nothing it holds is overwritten.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The work location that cannot work inside this shell. */
const THIS_COMPUTER = 'local'

/** The one that does, everywhere the application runs. */
const OWN_BROWSER = 'browser'

/** Bots file inside the application's data directory. */
const BOTS_FILE = 'bots.json'

/**
 * Move every bot saved on this computer to its own browser.
 * @param dataDirectory - the application's data directory.
 * @param report - diagnostics sink.
 * @returns how many bots changed.
 */
export function useOwnBrowserForLocalBots(dataDirectory: string, report: (message: string) => void): number {
  const file = join(dataDirectory, BOTS_FILE)
  if (!existsSync(file)) return 0
  let bots: unknown
  try {
    bots = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    report(`openmausbot: left bots.json alone (${error instanceof Error ? error.message : String(error)})`)
    return 0
  }
  if (!Array.isArray(bots)) return 0
  let changed = 0
  for (const bot of bots) {
    if (bot === null || typeof bot !== 'object' || Array.isArray(bot)) continue
    const record = bot as Record<string, unknown>
    if (record.computer !== THIS_COMPUTER) continue
    record.computer = OWN_BROWSER
    changed++
  }
  if (changed === 0) return 0
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(bots, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  report(`openmausbot: ${String(changed)} bot(s) work in their own browser instead of this computer`)
  return changed
}
