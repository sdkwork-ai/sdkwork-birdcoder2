/**
 * Cross-platform native path and text-document openers used by the local GUI
 * carrier.
 *
 * The default intent prefers the default browser for documents it renders when
 * the platform can name one, then falls back to the default application. WSL
 * translates every path for the Windows desktop instead of assuming a Linux
 * GUI. The text-editor intent never consults the browser.
 *
 * The terminal intent launches a process that outlives the request instead of
 * running a command to completion, because a terminal holds its launcher's
 * stdio for as long as it stays open: a captured launch would keep the request
 * pending until the user closed that terminal. Windows prefers PowerShell,
 * then Windows Terminal, then the classic console; macOS opens Terminal.app;
 * Linux walks the terminal emulators a desktop is installed with. WSL hands
 * the translated path to the Windows chain.
 */

import { spawn } from 'node:child_process'
import { release as osRelease } from 'node:os'
import { extname } from 'node:path'
import { runNativeCommand, type NativeCommandRunner } from '@deepseek-ai/dsh-native-command'

/** Testable command boundary; native implementations never invoke a shell. */
export type PathOpenerRunner = NativeCommandRunner

/**
 * Launch one process that owns a window of its own (a terminal emulator or its
 * launcher).
 *
 * Unlike {@link PathOpenerRunner}, this boundary captures no stdio: the
 * terminal keeps the launcher's handles for its whole lifetime, so a piped
 * launch would hold the caller open until the user closed that terminal.
 */
export type PathOpenerLauncher = (
  command: string,
  args: readonly string[],
  signal: AbortSignal,
  /** Launch directory; a terminal opens there when it has no switch of its own. */
  cwd?: string,
) => Promise<void>

// FORK DIVERGENCE: every command this module runs through the shared runner
// passes `'hidden'`. The shared runner took no such argument before an earlier
// runner change and hard-coded `windowsHide: true`, so `'hidden'` is exactly
// the behaviour this module shipped; the terminal path below launches through
// its own window launcher instead of the runner, because the terminal owns the
// launcher's handles and only an ignored-stdio launch lets the request answer
// while that window stays open. Upstream's relocated copy marks its single
// `explorer.exe` launch `'visible'`, where hiding would hide the folder window
// itself — no call here launches Explorer directly.

/** Injectable platform facts for deterministic adapter tests. */
export interface PathOpenerInternals {
  platform?: NodeJS.Platform
  /** Kernel release override used to distinguish WSL from desktop Linux. */
  osRelease?: string
  /** Environment used for WSL markers and the desktop Linux browser convention. */
  env?: NodeJS.ProcessEnv
  run?: PathOpenerRunner
  /** Window launcher used by the terminal intent. */
  launch?: PathOpenerLauncher
}

/** Documents a browser renders, as opposed to ones an editor merely edits. */
const BROWSER_DOCUMENTS = new Set(['.html', '.htm', '.xhtml', '.svg'])

/**
 * The macOS bundle registered for `https` — the default browser, as
 * LaunchServices records it. The nested version dict is stripped first
 * because it carries its own `LSHandlerRoleAll`.
 */
function macBundleForHttps(plist: string): string | undefined {
  const stripped = plist.replace(/LSHandlerPreferredVersions\s*=\s*\{[^}]*\};/g, '')
  const block = /\{[^{}]*LSHandlerURLScheme\s*=\s*"?https"?;[^{}]*\}/.exec(stripped)?.[0]
  if (block === undefined) return undefined
  return /LSHandlerRoleAll\s*=\s*"?([\w.-]+)"?;/.exec(block)?.[1]
}

/**
 * Open one browser-renderable document with the default browser.
 * @returns true when a browser took it; false when this platform cannot name
 * one, or naming it failed — the caller then uses the default application.
 */
async function openInBrowser(
  path: string, signal: AbortSignal, platform: NodeJS.Platform,
  run: PathOpenerRunner, env: NodeJS.ProcessEnv,
): Promise<boolean> {
  if (platform === 'darwin') {
    let bundle: string | undefined
    try {
      const { stdout } = await run(
        'defaults', ['read', 'com.apple.LaunchServices/com.apple.launchservices.secure'], signal, 'hidden')
      bundle = macBundleForHttps(stdout)
    } catch {
      // No LaunchServices record (a fresh account never changed a default):
      // the content-type handler is then the system's own choice anyway.
      return false
    }
    if (bundle === undefined) return false
    await run('open', ['-b', bundle, path], signal, 'hidden')
    return true
  }
  if (platform === 'linux') {
    // $BROWSER is the portable convention; desktop-entry resolution through
    // xdg-settings needs a launcher this package has no business shipping.
    const browser = env.BROWSER
    if (browser === undefined || browser === '') return false
    await run(browser, [path], signal, 'hidden')
    return true
  }
  // Windows names no browser without reading the UserChoice registry, and its
  // .html association is the browser in the ordinary case.
  return false
}

/** Native path-open intent; macOS distinguishes text editing from file association. */
type PathOpenIntent = 'default' | 'text-editor' | 'terminal'

/**
 * Windows terminal hosts in preference order: PowerShell 7+ where the user
 * installed it, then the Windows PowerShell 5.1 every supported Windows
 * carries. Windows Terminal and the classic console are the fallbacks for an
 * image that resolves no PowerShell.
 */
const WINDOWS_POWERSHELL_HOSTS = ['pwsh.exe', 'powershell.exe'] as const

/**
 * Characters `cmd.exe` re-reads as command syntax. A directory carrying one
 * cannot cross `cmd /c start` as a single argv entry: the shell splits or
 * expands it, so that directory takes PowerShell's own `Start-Process` instead.
 */
const CMD_METACHARACTERS = /[&|<>^%()]/

/**
 * How long a launched terminal must survive to count as having opened. A
 * launcher that hands its window to an already-running server exits at once;
 * an emulator that owns its window keeps running past this window.
 */
const TERMINAL_LAUNCH_WATCH_MS = 500

/** PowerShell single-quoted literal (doubles embedded quotes). */
function powershellLiteral(path: string): string {
  return `'${path.replace(/'/g, "''")}'`
}

/** The caller's abort reason, or one this module owns. */
function terminalAbortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('terminal launch was aborted')
}

/**
 * Launch one window-owning process (a terminal emulator or its launcher).
 *
 * The child captures no stdio: a terminal keeps the launcher's handles for as
 * long as it stays open, so a piped launch would hold the request open until the
 * user closed that window — an `execFile`-shaped launcher never settles at all.
 * Success is decoupled from exit for the same reason: the watch window counts a
 * terminal that is still running as opened, while a launcher that exits 0 has
 * handed its window to a server process. Only a spawn failure or an early
 * nonzero exit — the launcher refusing the request — rejects.
 *
 * Outside Windows the child leaves this process's session so the terminal
 * outlives the harness. A detached Windows child has no console at all, and one
 * launcher here needs a console of its own — PowerShell's `Start-Process`, the
 * route a directory `cmd.exe` would re-parse takes — so Windows launches stay in
 * this session; the terminals there are created by `start`, which owns its own.
 * Hiding the launcher's own console is what keeps the invocation from flashing a
 * second window: the console `start` or `Start-Process` creates for the terminal
 * is a fresh one, so it stays visible.
 */
const launchTerminalProcess: PathOpenerLauncher = (command, args, signal, cwd) => {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      ...(cwd === undefined ? {} : { cwd }),
      detached: process.platform !== 'win32',
      stdio: 'ignore',
      windowsHide: true,
    })
    let settled = false
    const settle = (outcome: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(watch)
      signal.removeEventListener('abort', onAbort)
      child.unref()
      outcome()
    }
    const watch = setTimeout(() => { settle(resolve) }, TERMINAL_LAUNCH_WATCH_MS)
    const onAbort = (): void => { settle(() => { reject(terminalAbortReason(signal)) }) }
    signal.addEventListener('abort', onAbort, { once: true })
    child.once('error', (error: Error) => { settle(() => { reject(error) }) })
    child.once('exit', (code, signalName) => {
      if (code === 0) {
        settle(resolve)
        return
      }
      settle(() => {
        reject(new Error(`${command} exited with code ${String(code)}, signal ${String(signalName)}`))
      })
    })
  })
}

/** Whether one environment marker is set to a non-empty value. */
function present(value: string | undefined): boolean {
  return value !== undefined && value !== ''
}

/** Distinguish WSL from desktop Linux using its process and kernel markers. */
function isWsl(internals: PathOpenerInternals): boolean {
  const env = internals.env ?? process.env
  if (present(env.WSL_DISTRO_NAME) || present(env.WSL_INTEROP)) return true
  return (internals.osRelease ?? osRelease()).toLowerCase().includes('microsoft')
}

/** Open one Windows-resolvable path through its registered desktop application. */
async function openWindowsPath(path: string, signal: AbortSignal, run: PathOpenerRunner): Promise<void> {
  await run('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Invoke-Item -LiteralPath ${powershellLiteral(path)}`,
  ], signal, 'hidden')
}

/** Translate a WSL path before handing it to the Windows desktop. */
async function openWslPath(path: string, signal: AbortSignal, run: PathOpenerRunner): Promise<void> {
  const translated = await run('wslpath', ['-w', path], signal, 'hidden')
  signal.throwIfAborted()
  const windowsPath = translated.stdout.replace(/[\r\n]+$/, '')
  if (windowsPath === '') throw new Error('wslpath returned no Windows path')
  await openWindowsPath(windowsPath, signal, run)
}

/**
 * Linux terminals in preference order, each with the working-directory argument
 * its own CLI defines. The freedesktop resolver and `$TERMINAL` are tried
 * before this list and start their shell in the launch directory instead.
 */
const LINUX_TERMINALS: readonly {
  readonly command: string
  readonly args: (path: string) => readonly string[]
}[] = [
  { command: 'kgx', args: path => [`--working-directory=${path}`] },
  { command: 'gnome-terminal', args: path => [`--working-directory=${path}`] },
  { command: 'konsole', args: path => ['--workdir', path] },
  { command: 'xfce4-terminal', args: path => [`--working-directory=${path}`] },
  { command: 'mate-terminal', args: path => [`--working-directory=${path}`] },
  { command: 'lxterminal', args: path => [`--working-directory=${path}`] },
  { command: 'tilix', args: path => [`--working-directory=${path}`] },
  { command: 'terminator', args: path => [`--working-directory=${path}`] },
  { command: 'kitty', args: path => ['--directory', path] },
  { command: 'alacritty', args: path => ['--working-directory', path] },
  { command: 'wezterm', args: path => ['start', '--cwd', path] },
  { command: 'foot', args: path => [`--working-directory=${path}`] },
  { command: 'urxvt', args: path => ['-cd', path] },
  { command: 'xterm', args: () => [] },
]

/** One terminal launch candidate: executable plus argv. */
interface TerminalCandidate {
  readonly command: string
  readonly args: readonly string[]
}

/**
 * Linux terminal candidates in preference order: the freedesktop resolver, the
 * `$TERMINAL` convention, then the emulators a desktop normally carries.
 * @param path - directory the terminal must open in.
 * @param env - environment carrying `$TERMINAL`.
 * @returns the candidates, most preferred first.
 */
function linuxTerminalCandidates(path: string, env: NodeJS.ProcessEnv): TerminalCandidate[] {
  const configured = env.TERMINAL
  return [
    // `xdg-terminal-exec` takes the command to run, not the directory: with no
    // command it opens the user's configured terminal in the launch directory.
    { command: 'xdg-terminal-exec', args: [] },
    ...(configured === undefined || configured === '' ? [] : [{ command: configured, args: [] }]),
    ...LINUX_TERMINALS.map(terminal => ({ command: terminal.command, args: terminal.args(path) })),
  ]
}

/**
 * Open one directory in a new Linux terminal window.
 *
 * A candidate this host does not carry fails at spawn with `ENOENT`, so walking
 * the chain is the probe: the first installed terminal takes the window and the
 * remaining candidates stay untouched.
 * @param path - directory the terminal must open in.
 * @param signal - caller lifetime; abort stops the chain.
 * @param env - environment carrying `$TERMINAL`.
 * @param launch - window launcher.
 */
async function openLinuxTerminal(
  path: string, signal: AbortSignal, env: NodeJS.ProcessEnv, launch: PathOpenerLauncher,
): Promise<void> {
  let failure: Error = new Error('no terminal emulator is installed on this Linux host')
  for (const candidate of linuxTerminalCandidates(path, env)) {
    try {
      await launch(candidate.command, candidate.args, signal, path)
      return
    } catch (error: unknown) {
      signal.throwIfAborted()
      failure = error instanceof Error ? error : new Error(String(error))
    }
  }
  throw failure
}

/** Open one directory in a new system terminal window. */
async function openTerminalIn(
  path: string,
  signal: AbortSignal,
  platform: NodeJS.Platform,
  run: PathOpenerRunner,
  launch: PathOpenerLauncher,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  if (platform === 'darwin') {
    // Terminal.app resolves a directory path argument to its initial cwd.
    await launch('open', ['-a', 'Terminal', path], signal)
    return
  }
  if (platform === 'win32') {
    await openWindowsTerminal(path, signal, run, launch)
    return
  }
  if (platform === 'linux') {
    await openLinuxTerminal(path, signal, env, launch)
    return
  }
  throw new Error(`native terminal opener is unsupported on ${platform}`)
}

/**
 * Whether one executable resolves on this Windows host. `where.exe` reports a
 * miss through its exit status (1), so absence is a false answer rather than a
 * failed command; an aborted request stops the probe instead of reading as
 * absence, because the caller's next step is another process launch.
 */
async function windowsCommandExists(
  command: string,
  signal: AbortSignal,
  run: PathOpenerRunner,
): Promise<boolean> {
  try {
    await run('where.exe', [command], signal, 'hidden')
    return true
  } catch {
    // A probe miss is this function's own negative answer; an absent `where.exe`
    // or a refused spawn answers the same way and lands on the cmd fallback.
    signal.throwIfAborted()
    return false
  }
}

/** The PowerShell host to open Windows terminals with, or undefined when none is installed. */
async function firstWindowsPowerShellHost(
  signal: AbortSignal,
  run: PathOpenerRunner,
): Promise<string | undefined> {
  for (const host of WINDOWS_POWERSHELL_HOSTS) {
    if (await windowsCommandExists(host, signal, run)) return host
  }
  return undefined
}

/**
 * Open one PowerShell window whose initial directory is the given path.
 *
 * `cmd /c start` is the fast route: `start` gives the shell a console window of
 * its own (a console child spawned directly inherits this process's hidden one)
 * and its `/D` hands the directory over as a start directory instead of as a
 * command string. That route re-parses the directory, though, so a path with
 * shell syntax takes PowerShell's own `Start-Process`, which receives it as one
 * literal working directory.
 * @param host - resolved PowerShell host executable.
 * @param path - Windows-resolvable directory.
 * @param signal - caller lifetime; abort stops the launch.
 * @param launch - window launcher.
 */
async function openWindowsPowerShellWindow(
  host: string, path: string, signal: AbortSignal, launch: PathOpenerLauncher,
): Promise<void> {
  if (CMD_METACHARACTERS.test(path)) {
    await launch(host, [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Start-Process -FilePath ${powershellLiteral(host)} -ArgumentList '-NoExit' -WorkingDirectory ${powershellLiteral(path)}`,
    ], signal)
    return
  }
  await launch('cmd.exe', ['/c', 'start', '', '/D', path, host, '-NoExit'], signal)
}

/**
 * Open one Windows-resolvable directory in a new Windows terminal window.
 *
 * PowerShell leads because it is the shell a Windows session expects; an image
 * that resolves no PowerShell falls back to Windows Terminal, and one with
 * neither drops to the classic console. `start` is what gives the fallback
 * console a window of its own, and its `/D` hands the directory over as a start
 * directory instead of as a command string for a shell to re-parse.
 * @param path - Windows-resolvable directory.
 * @param signal - caller lifetime; abort stops the probe or launch.
 * @param run - command runner used to probe installed hosts.
 * @param launch - window launcher.
 */
async function openWindowsTerminal(
  path: string, signal: AbortSignal, run: PathOpenerRunner, launch: PathOpenerLauncher,
): Promise<void> {
  const host = await firstWindowsPowerShellHost(signal, run)
  if (host !== undefined) {
    await openWindowsPowerShellWindow(host, path, signal, launch)
    return
  }
  if (await windowsCommandExists('wt.exe', signal, run)) {
    // Windows Terminal opens its own default profile in that directory.
    await launch('wt.exe', ['-d', path], signal)
    return
  }
  await launch('cmd.exe', ['/c', 'start', '', '/D', path, 'cmd.exe'], signal)
}

/** Dispatch one shell-free platform command for the requested open intent. */
async function openNativePathWithIntent(
  path: string,
  signal: AbortSignal,
  intent: PathOpenIntent,
  internals: PathOpenerInternals = {},
): Promise<void> {
  const platform = internals.platform ?? process.platform
  const run = internals.run ?? runNativeCommand
  const launch = internals.launch ?? launchTerminalProcess
  const env = internals.env ?? process.env
  const wsl = platform === 'linux' && isWsl(internals)

  if (intent === 'terminal') {
    if (platform === 'linux' && wsl) {
      const translated = await run('wslpath', ['-w', path], signal, 'hidden')
      signal.throwIfAborted()
      const windowsPath = translated.stdout.replace(/[\r\n]+$/, '')
      if (windowsPath === '') throw new Error('wslpath returned no Windows path')
      await openWindowsTerminal(windowsPath, signal, run, launch)
      return
    }
    await openTerminalIn(path, signal, platform, run, launch, env)
    return
  }

  if (!wsl && intent === 'default' && BROWSER_DOCUMENTS.has(extname(path).toLowerCase())
    && await openInBrowser(path, signal, platform, run, env)) return

  if (platform === 'darwin') {
    await run('open', intent === 'text-editor' ? ['-t', path] : [path], signal, 'hidden')
    return
  }

  if (platform === 'win32') {
    await openWindowsPath(path, signal, run)
    return
  }

  if (platform === 'linux') {
    if (wsl) {
      await openWslPath(path, signal, run)
      return
    }
    await run('xdg-open', [path], signal, 'hidden')
    return
  }

  throw new Error(`native path opener is unsupported on ${platform}`)
}

/**
 * Whether {@link openNativePath} plausibly reaches a desktop on this host.
 *
 * macOS and Windows always carry a desktop opener; Linux does when it is WSL
 * (the Windows desktop takes the path) or a display server is announced.
 * A headless or containerised Linux host answers false, which is what lets a
 * surface show a path as text instead of offering a button that would spawn
 * `xdg-open` into nothing.
 * @param internals - platform and environment seam for deterministic tests.
 * @returns true when handing a path to the native opener can work at all.
 */
export function canOpenNativePath(internals: PathOpenerInternals = {}): boolean {
  const platform = internals.platform ?? process.platform
  if (platform === 'darwin' || platform === 'win32') return true
  if (platform !== 'linux') return false
  const env = internals.env ?? process.env
  return isWsl(internals) || present(env.DISPLAY) || present(env.WAYLAND_DISPLAY)
}

/**
 * Open a filesystem path with the operating system's default application, or
 * with the default browser when the path names a document a browser renders.
 * @param path - absolute or host-resolvable path (caller owns resolution).
 * @param signal - caller/connection lifetime; abort terminates the native command.
 * @param internals - Platform, environment, and runner hooks for deterministic tests.
 */
export function openNativePath(
  path: string,
  signal: AbortSignal,
  internals: PathOpenerInternals = {},
): Promise<void> {
  return openNativePathWithIntent(path, signal, 'default', internals)
}

/**
 * Open a text document for editing; macOS bypasses the file-type association
 * so a YAML association with a browser cannot consume the gesture.
 * @param path - absolute or host-resolvable text-document path.
 * @param signal - caller/connection lifetime; abort terminates the native command.
 * @param internals - Platform and runner hooks for deterministic tests.
 */
export function openNativeTextFile(
  path: string,
  signal: AbortSignal,
  internals: PathOpenerInternals = {},
): Promise<void> {
  return openNativePathWithIntent(path, signal, 'text-editor', internals)
}

/**
 * Open a new system terminal window whose initial working directory is the
 * given path, and answer once that window has been launched rather than when it
 * closes. Cross-platform: Windows opens PowerShell 7 or Windows PowerShell 5.1
 * where either resolves, falling back to Windows Terminal and then the classic
 * console on an image that carries neither; macOS opens Terminal.app; Linux
 * walks `xdg-terminal-exec`, `$TERMINAL`, and the desktop terminal emulators in
 * turn; and WSL translates the path to the Windows desktop.
 * @param path - absolute or host-resolvable directory path (caller owns resolution).
 * @param signal - caller/connection lifetime; abort stops the probe or the launch.
 * @param internals - Platform, environment, runner, and launcher hooks for deterministic tests.
 */
export function openNativeTerminal(
  path: string,
  signal: AbortSignal,
  internals: PathOpenerInternals = {},
): Promise<void> {
  return openNativePathWithIntent(path, signal, 'terminal', internals)
}
