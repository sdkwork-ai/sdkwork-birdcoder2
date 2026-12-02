/**
 * BirdCoder as one of the embedded application's providers.
 *
 * The application keeps its engine instances in `<data directory>/config.json`
 * and accepts a bring-your-own engine from that file alone: a `customAcp` driver
 * runs any agent CLI that speaks ACP over stdio, and an instance carries its own
 * display name, accent colour and icon (`server/config.ts` instance schema,
 * `server/drivers/acp/custom.ts`). So BirdCoder joins the provider list by
 * configuration — no copy of the application's UI is rebuilt — and the entry is
 * written first, so it leads the instances the list renders.
 *
 * The entry is written once: an existing `birdcoder` instance is left alone, so a
 * person's own command or name is never overwritten by a later launch.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BIRDCODER_PROVIDER_ICON } from './birdcoder-icon.ts'

export { BIRDCODER_PROVIDER_ICON } from './birdcoder-icon.ts'

/** The instance id the application files BirdCoder under. */
export const BIRDCODER_INSTANCE_ID = 'birdcoder'

/** Environment variable naming the ACP command BirdCoder runs. */
export const BIRDCODER_CLI_ENV = 'DSH_DESKTOP_OPENMAUSBOT_ACP_CLI'

/**
 * The command the application runs for BirdCoder when nothing overrides it.
 *
 * `dsh --profile acp` starts this product's own ACP server over stdio (see
 * `packages/acp/acp/README.md`); a deployment that ships a different launcher
 * names it with {@link BIRDCODER_CLI_ENV}.
 */
export const BIRDCODER_DEFAULT_CLI = 'dsh --profile acp'

/** The instance the application reads, as this module writes it. */
export interface BirdCoderInstance {
  readonly driver: 'customAcp'
  readonly displayName: string
  readonly icon: { readonly kind: 'custom'; readonly dataUrl: string }
  readonly access: 'custom'
  readonly config: { readonly cli: string }
}

/**
 * Build the provider instance.
 * @param cli - the ACP command the application runs.
 * @returns the instance record, ready to store under its id.
 */
export function birdCoderInstance(cli: string): BirdCoderInstance {
  return {
    driver: 'customAcp',
    displayName: 'BirdCoder',
    icon: { kind: 'custom', dataUrl: BIRDCODER_PROVIDER_ICON },
    access: 'custom',
    config: { cli },
  }
}

/** A parsed configuration file, or `undefined` when it is absent. */
function readConfig(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('openmausbot: the data directory holds a configuration that is not an object')
  }
  return parsed as Record<string, unknown>
}

/**
 * Write BirdCoder into the application's provider list.
 *
 * Runs before the server starts, because the application reads its instances at
 * boot. An existing `birdcoder` instance is kept as it stands.
 * @param options - data directory, launch environment, and the report channel.
 * @returns whether this call added the instance.
 */
export function seedBirdCoderProvider(options: {
  readonly dataDirectory: string
  readonly environment: NodeJS.ProcessEnv
  readonly report: (message: string) => void
}): boolean {
  const file = join(options.dataDirectory, 'config.json')
  let config: Record<string, unknown>
  try {
    config = readConfig(file) ?? {}
  } catch (error) {
    // A configuration this module cannot parse is the application's to repair;
    // leaving it untouched keeps the surface working with its own settings.
    options.report(`openmausbot: left config.json alone (${error instanceof Error ? error.message : String(error)})`)
    return false
  }
  const existing = config.instances
  const instances: Record<string, unknown> = existing !== null && typeof existing === 'object' && !Array.isArray(existing)
    ? { ...(existing as Record<string, unknown>) }
    : {}
  if (instances[BIRDCODER_INSTANCE_ID] !== undefined) return false
  const cli = (options.environment[BIRDCODER_CLI_ENV] ?? '').trim() || BIRDCODER_DEFAULT_CLI
  // First key in the object, so the instance leads the list the application renders.
  config.instances = { [BIRDCODER_INSTANCE_ID]: birdCoderInstance(cli), ...instances }
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  options.report(`openmausbot: added the BirdCoder provider (${cli})`)
  return true
}
