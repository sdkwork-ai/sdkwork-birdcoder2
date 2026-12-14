/**
 * execa-backed synchronous command helpers, split from `process.ts`: `attempt`
 * needs execa because the release steps invoke `npm` and `pnpm`, whose Windows
 * shims are `.cmd` batch files that `spawnSync` cannot start without a shell.
 * Keeping that dependency out of `process.ts` lets `scripts/cua-helper`'s
 * helpers — which import `isEntry` from there — load under plain Node in a
 * directory with no `node_modules` (`build-inputs.spec.ts`), while the release
 * scripts that actually run commands import this module.
 */

import { execaSync } from 'execa'
import type { CommandResult, RunOptions } from './process.ts'

/**
 * Run a command and capture its output without judging the exit status.
 * @param command - executable name.
 * @param args - command arguments.
 * @param options - working directory and environment.
 * @returns The exit status and captured streams.
 */
export function attempt(command: string, args: readonly string[], options: RunOptions = {}): CommandResult {
  const result = execaSync(command, [...args], {
    reject: false,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
  })
  return { status: result.exitCode ?? null, stdout: result.stdout, stderr: result.stderr }
}

/**
 * Run a command, then return its trimmed standard output, failing on a
 * non-zero exit with the full captured streams.
 * @param command - executable name.
 * @param args - command arguments.
 * @param options - working directory and environment.
 * @returns The trimmed standard output.
 */
export function capture(command: string, args: readonly string[], options: RunOptions = {}): string {
  const result = attempt(command, args, options)
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${String(result.status)}:\n${result.stdout}\n${result.stderr}`)
  }
  return result.stdout.trim()
}
