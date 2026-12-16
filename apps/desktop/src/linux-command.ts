/** A user-installed CLI follows the same persistent AppImage link as the desktop entry. */
import { readlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { CommandInstallationError, type FileCommandInstallation } from './command-installation.ts'

/**
 * Build the user command without persisting an AppImage mount or consulting the terminal's XDG environment.
 * @param home - Home directory of the desktop user.
 * @param image - Running outer AppImage.
 * @param dataHome - XDG data directory at registration time.
 * @param operation - Inspection reports a missing or occupied launcher, installation requires it, and removal ignores it.
 * @returns Locations and the Bash script for the command transaction.
 */
export async function linuxCommandOptions(home: string, image: string | undefined, dataHome: string | undefined,
  operation: string,
  identity: { readonly executableName: string; readonly commandName: string; readonly displayName?: string }
    = { executableName: 'deepseek-harness', commandName: 'dsh', displayName: 'DeepSeek Harness' },
): Promise<FileCommandInstallation & { registrationError?: 'ENOENT' | 'EINVAL' }> {
  const data = dataHome && isAbsolute(dataHome) ? dataHome : join(home, '.local', 'share')
  const launcher = join(data, identity.executableName, 'launch')
  const commandName = identity.commandName
  const displayName = identity.displayName ?? commandName
  let registrationError: 'ENOENT' | 'EINVAL' | undefined
  let target: string | undefined
  if (operation !== 'remove') {
    try {
      target = await readlink(launcher)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'EINVAL'))) throw error
      registrationError = error.code
      if (operation === 'install') {
        throw new CommandInstallationError(error.code === 'EINVAL' ? 'ELAUNCHERCONFLICT' : 'ENOREGISTRATION', launcher)
      }
    }
  }
  if (operation === 'install' && (!image || !isAbsolute(image) || target !== image)) {
    throw new CommandInstallationError('ESTALE', 'The desktop entry does not point to this AppImage.')
  }
  // A separate session keeps group signals from unmounting files while the CLI shuts down.
  // The CLI replaces Bash without changing PID. The kernel terminates the mount owner when that PID exits.
  const script = `#!/bin/bash
image='${launcher.replaceAll("'", "'\\''")}'
if [[ ! -x "$image" ]]; then
  echo '${commandName}: AppImage unavailable. Launch ${displayName} from its new location or repair the command.' >&2
  exit 127
fi
set +m
coproc { exec /usr/bin/env -u APPIMAGE_EXTRACT_AND_RUN -u TARGET_APPIMAGE --default-signal=TERM /usr/bin/setsid /usr/bin/setpriv --pdeathsig TERM -- "$image" --appimage-mount; }
if ! IFS= read -r -t 10 mount <&"$COPROC" || [[ "$mount" != /* || ! -x "$mount/resources/runtime/cli/bin/${commandName}" ]]; then
  echo '${commandName}: Cannot mount the AppImage or find its CLI. Check FUSE and util-linux, then repair the command.' >&2
  exit 126
fi
exec "$mount/resources/runtime/cli/bin/${commandName}" "$@"
`
  return { destination: join(home, '.local', 'bin', commandName), launcher, script, commandName,
    ...registrationError ? { registrationError } : {} }
}
