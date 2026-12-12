/** Stop the Computer Use helper that outlives the Desktop Host, so nothing keeps the application directory open. */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** How long the helper may take to stop the shared service and observe its exit. */
const STOP_DEADLINE_MS = 5_000

/** Extra time the shell allows the stop helper before it kills it. */
const STOP_SETTLE_MS = 5_000

/**
 * Resolve the bundled Windows Computer Use helper for one payload root.
 * @param nativeRoot - `resources/app.asar.unpacked` of the packaged application.
 * @param architecture - Node architecture of the running process.
 * @returns Absolute path of the helper executable.
 */
export function computerUseHelperPath(nativeRoot: string, architecture: string): string {
  return join(nativeRoot, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-cua-windows',
    'native', 'bin', `win-${architecture}`, 'dsh-cua-windows.exe')
}

/**
 * Stop the shared Computer Use service this build started.
 *
 * The service deliberately outlives its Host and keeps that build's assemblies open from the
 * application directory. Windows refuses to rename a directory holding an open file, so the
 * installer cannot replace the tree — including the silent upgrade that quits the application —
 * while the service still serves it. Quitting the application therefore stops the service and
 * waits for the helper to confirm the exit before the directory is handed to setup.
 *
 * @param nativeRoot - Payload root that contains the installed helper.
 * @param architecture - Node architecture of the running process.
 * @returns Whether a service was stopped; an absent payload or an already stopped service is `false`,
 * and no failure rejects, because a quit must not depend on cleanup that can no longer help it.
 */
export async function stopComputerUseService(nativeRoot: string, architecture: string): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const helper = computerUseHelperPath(nativeRoot, architecture)
  if (!existsSync(helper)) return false
  return await new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (stopped: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(stopped)
    }
    const child = spawn(helper, ['--stop-shared-server', '--connect-timeout-ms', String(STOP_DEADLINE_MS)], {
      stdio: 'ignore', windowsHide: true,
    })
    const timer = setTimeout(() => { child.kill(); finish(false) }, STOP_DEADLINE_MS + STOP_SETTLE_MS)
    child.once('error', () => { finish(false) })
    child.once('exit', (code) => { finish(code === 0) })
  })
}
