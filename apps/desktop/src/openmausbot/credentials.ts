/**
 * Provider keys saved from the page, written where the embedded server reads them.
 *
 * The application's own shell keeps keys in the operating system's secret store
 * and hands them to the server it launched. An embedded server reads a provider's
 * key from its instance (`config.json`: `instances[id].config.key`), so that is
 * where a key saved here goes — and the server is cycled afterwards, because it
 * reads its instances at boot.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Bots file's sibling: the application's configuration. */
const CONFIG_FILE = 'config.json'

/** The provider instance a saved key belongs to, from the page's slot name. */
export function instanceForSlot(slot: string): string | undefined {
  const name = slot.trim()
  return name === '' ? undefined : name
}

/**
 * Save one provider's key on its instance.
 * @param dataDirectory - the application's data directory.
 * @param instanceId - the instance the page named.
 * @param key - the key exactly as the person entered it.
 * @returns whether the configuration changed.
 */
export function saveProviderKey(dataDirectory: string, instanceId: string, key: string): boolean {
  return editInstance(dataDirectory, (instances) => {
    const instance = instances[instanceId]
    if (instance === null || typeof instance !== 'object' || Array.isArray(instance)) return false
    const record = instance as Record<string, unknown>
    const config = record.config !== null && typeof record.config === 'object' && !Array.isArray(record.config)
      ? { ...(record.config as Record<string, unknown>) }
      : {}
    config.key = key
    record.config = config
    return true
  })
}

/**
 * Forget every provider key this integration wrote.
 * @param dataDirectory - the application's data directory.
 * @returns how many instances changed.
 */
export function clearProviderKeys(dataDirectory: string): number {
  let cleared = 0
  editInstance(dataDirectory, (instances) => {
    for (const instance of Object.values(instances)) {
      if (instance === null || typeof instance !== 'object' || Array.isArray(instance)) continue
      const record = instance as Record<string, unknown>
      const config = record.config
      if (config === null || typeof config !== 'object' || Array.isArray(config)) continue
      if (!Object.hasOwn(config, 'key')) continue
      const next = { ...(config as Record<string, unknown>) }
      delete next.key
      record.config = next
      cleared++
    }
    return cleared > 0
  })
  return cleared
}

/**
 * Read the configuration, let `edit` change its instances, and write it back when
 * the edit reports a change.
 * @param dataDirectory - the application's data directory.
 * @param edit - mutation over the instances map.
 * @returns whether the file was written.
 */
function editInstance(dataDirectory: string, edit: (instances: Record<string, unknown>) => boolean): boolean {
  const file = join(dataDirectory, CONFIG_FILE)
  if (!existsSync(file)) return false
  let config: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false
    config = parsed as Record<string, unknown>
  } catch {
    return false
  }
  const existing = config.instances
  const instances: Record<string, unknown> = existing !== null && typeof existing === 'object' && !Array.isArray(existing)
    ? { ...(existing as Record<string, unknown>) }
    : {}
  if (!edit(instances)) return false
  config.instances = instances
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  return true
}
