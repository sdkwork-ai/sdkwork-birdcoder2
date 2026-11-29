// WORKSPACE-PATH:allow-fixture: fixtures name a foreign checkout root, drive, or home directory to exercise path handling,
// so the literal is the value under assertion rather than a binding this build resolves
type ExecFileCallback = (
  error: (Error & { code?: string | number }) | null,
  stdout: string,
  stderr: string,
) => void
type ExecFileMock = (
  command: string,
  args: readonly string[],
  options: { encoding: string; signal: AbortSignal; windowsHide: boolean },
  callback: ExecFileCallback,
) => void

const { execFileMock, spawnMock } = vi.hoisted(() => ({ execFileMock: vi.fn<ExecFileMock>(), spawnMock: vi.fn() }))

vi.mock('node:child_process', () => ({ execFile: execFileMock, spawn: spawnMock }))

import { EventEmitter } from 'node:events'
import { release as osRelease } from 'node:os'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canOpenNativePath, openNativePath, openNativeTerminal, openNativeTextFile,
  type PathOpenerLauncher, type PathOpenerRunner,
} from '../src/native-path-opener.ts'

const signal = () => new AbortController().signal

/**
 * A launched window process: the launcher's promise settles from these events,
 * exactly as `spawn` reports them.
 */
class FakeLaunchedProcess extends EventEmitter {
  readonly unref = vi.fn()
}

/** One launch boundary that records its calls and counts as opened. */
const launchRecorder = (): ReturnType<typeof vi.fn<PathOpenerLauncher>> => vi.fn<PathOpenerLauncher>(async () => {})

describe('native path opener', () => {
  it('opens with macOS open(1)', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    await openNativePath('/Users/test/file.txt', signal(), { platform: 'darwin', run })
    expect(run).toHaveBeenCalledWith('open', ['/Users/test/file.txt'], expect.any(AbortSignal), 'hidden')
  })

  it('bypasses macOS file associations for text documents', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    await openNativeTextFile('/Users/test/settings.yaml', signal(), { platform: 'darwin', run })
    expect(run).toHaveBeenCalledWith('open', ['-t', '/Users/test/settings.yaml'], expect.any(AbortSignal), 'hidden')
  })

  it('uses the Linux desktop association for text documents', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    await openNativeTextFile('/tmp/settings.yaml', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: {}, run,
    })
    expect(run).toHaveBeenCalledWith('xdg-open', ['/tmp/settings.yaml'], expect.any(AbortSignal), 'hidden')
  })

  it.each([
    ['distribution marker', { WSL_DISTRO_NAME: 'Ubuntu' }, '6.8.0-generic'],
    ['interop marker', { WSL_INTEROP: '/run/WSL/123_interop' }, '6.8.0-generic'],
    ['kernel release', {}, '5.15.153.1-microsoft-standard-WSL2'],
  ])('hands WSL text documents to the Windows desktop from the %s', async (_label, env, osRelease) => {
    const requestSignal = signal()
    const run = vi.fn<PathOpenerRunner>(async command => command === 'wslpath'
      ? { stdout: '\\\\wsl.localhost\\Ubuntu\\home\\test user\\settings.yaml\r\n', stderr: '' }
      : { stdout: '', stderr: '' })
    await openNativeTextFile('/home/test user/settings.yaml', requestSignal, {
      platform: 'linux', osRelease, env, run,
    })
    expect(run.mock.calls).toEqual([
      ['wslpath', ['-w', '/home/test user/settings.yaml'], requestSignal, 'hidden'],
      [
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          "Invoke-Item -LiteralPath '\\\\wsl.localhost\\Ubuntu\\home\\test user\\settings.yaml'",
        ],
        requestSignal,
        'hidden',
      ],
    ])
  })

  it('rejects an empty WSL path translation before invoking Windows', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '\r\n', stderr: '' }))
    await expect(openNativeTextFile('/home/test/settings.yaml', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: { WSL_DISTRO_NAME: 'Ubuntu' }, run,
    })).rejects.toThrow('wslpath returned no Windows path')
    expect(run).toHaveBeenCalledOnce()
  })

  it('does not invoke Windows when the request aborts during WSL path translation', async () => {
    const abort = new AbortController()
    const run = vi.fn<PathOpenerRunner>(async () => {
      abort.abort(new Error('closed'))
      return { stdout: '\\\\wsl.localhost\\Ubuntu\\home\\test\\settings.yaml\n', stderr: '' }
    })
    await expect(openNativeTextFile('/home/test/settings.yaml', abort.signal, {
      platform: 'linux', osRelease: '6.8.0-generic', env: { WSL_DISTRO_NAME: 'Ubuntu' }, run,
    })).rejects.toThrow('closed')
    expect(run).toHaveBeenCalledOnce()
  })

  it('opens with Windows Invoke-Item and escapes single quotes', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    await openNativePath("C:\\work\\o'reilly.txt", signal(), { platform: 'win32', run })
    expect(run).toHaveBeenCalledWith(
      'powershell.exe',
      ['-NoProfile', '-Command', "Invoke-Item -LiteralPath 'C:\\work\\o''reilly.txt'"],
      expect.any(AbortSignal),
      'hidden',
    )
  })

  it('uses the Windows desktop association for text documents', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    await openNativeTextFile('C:\\work\\settings.yaml', signal(), { platform: 'win32', run })
    expect(run).toHaveBeenCalledWith(
      'powershell.exe',
      ['-NoProfile', '-Command', "Invoke-Item -LiteralPath 'C:\\work\\settings.yaml'"],
      expect.any(AbortSignal),
      'hidden',
    )
  })

  it('opens with Linux xdg-open', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    await openNativePath('/tmp/a.txt', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic',
      env: { WSL_DISTRO_NAME: '', WSL_INTEROP: '' }, run,
    })
    expect(run).toHaveBeenCalledWith('xdg-open', ['/tmp/a.txt'], expect.any(AbortSignal), 'hidden')
  })

  it('rejects unsupported platforms', async () => {
    await expect(openNativePath('/x', signal(), { platform: 'freebsd' as NodeJS.Platform }))
      .rejects.toThrow('unsupported on freebsd')
  })

  it('opens a terminal with macOS Terminal.app in the target directory', async () => {
    const launch = launchRecorder()
    await openNativeTerminal('/Users/test/work', signal(), { platform: 'darwin', launch })
    expect(launch).toHaveBeenCalledWith('open', ['-a', 'Terminal', '/Users/test/work'], expect.any(AbortSignal))
  })

  it('opens a Windows terminal in PowerShell 7 when it is installed', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    const launch = launchRecorder()
    await openNativeTerminal('C:\\work\\alpha', signal(), { platform: 'win32', run, launch })
    expect(run.mock.calls).toEqual([['where.exe', ['pwsh.exe'], expect.any(AbortSignal), 'hidden']])
    // `start` gives the shell its own console; `/D` hands over the directory
    // without a command string for cmd to re-parse.
    expect(launch.mock.calls).toEqual([
      ['cmd.exe', ['/c', 'start', '', '/D', 'C:\\work\\alpha', 'pwsh.exe', '-NoExit'], expect.any(AbortSignal)],
    ])
  })

  it('opens a Windows terminal in Windows PowerShell when PowerShell 7 is absent', async () => {
    const run = vi.fn<PathOpenerRunner>(async (command, args) => {
      if (command === 'where.exe' && args[0] === 'pwsh.exe') throw Object.assign(new Error('not found'), { code: 1 })
      return { stdout: '', stderr: '' }
    })
    const launch = launchRecorder()
    await openNativeTerminal('C:\\work\\alpha', signal(), { platform: 'win32', run, launch })
    expect(run.mock.calls).toEqual([
      ['where.exe', ['pwsh.exe'], expect.any(AbortSignal), 'hidden'],
      ['where.exe', ['powershell.exe'], expect.any(AbortSignal), 'hidden'],
    ])
    expect(launch.mock.calls).toEqual([
      ['cmd.exe', ['/c', 'start', '', '/D', 'C:\\work\\alpha', 'powershell.exe', '-NoExit'], expect.any(AbortSignal)],
    ])
  })

  it('opens Windows Terminal when no PowerShell resolves', async () => {
    const run = vi.fn<PathOpenerRunner>(async (command, args) => {
      if (command !== 'where.exe') return { stdout: '', stderr: '' }
      if (args[0] === 'wt.exe') return { stdout: 'C:\\WindowsApps\\wt.exe\r\n', stderr: '' }
      throw Object.assign(new Error('not found'), { code: 1 })
    })
    const launch = launchRecorder()
    await openNativeTerminal('C:\\work\\alpha', signal(), { platform: 'win32', run, launch })
    expect(run.mock.calls).toEqual([
      ['where.exe', ['pwsh.exe'], expect.any(AbortSignal), 'hidden'],
      ['where.exe', ['powershell.exe'], expect.any(AbortSignal), 'hidden'],
      ['where.exe', ['wt.exe'], expect.any(AbortSignal), 'hidden'],
    ])
    expect(launch.mock.calls).toEqual([['wt.exe', ['-d', 'C:\\work\\alpha'], expect.any(AbortSignal)]])
  })

  it('falls back to the classic console when no PowerShell or Windows Terminal resolves', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => {
      throw Object.assign(new Error('not found'), { code: 1 })
    })
    const launch = launchRecorder()
    await openNativeTerminal('C:\\work\\alpha', signal(), { platform: 'win32', run, launch })
    expect(run.mock.calls).toEqual([
      ['where.exe', ['pwsh.exe'], expect.any(AbortSignal), 'hidden'],
      ['where.exe', ['powershell.exe'], expect.any(AbortSignal), 'hidden'],
      ['where.exe', ['wt.exe'], expect.any(AbortSignal), 'hidden'],
    ])
    expect(launch.mock.calls).toEqual([
      ['cmd.exe', ['/c', 'start', '', '/D', 'C:\\work\\alpha', 'cmd.exe'], expect.any(AbortSignal)],
    ])
  })

  it('hands a Windows directory cmd would re-parse to Start-Process', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    const launch = launchRecorder()
    await openNativeTerminal("C:\\work\\R&D o'reilly", signal(), { platform: 'win32', run, launch })
    // `cmd /c start` would split at `&`; the shell's own Start-Process keeps the
    // directory one literal value.
    expect(launch.mock.calls).toEqual([[
      'pwsh.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Start-Process -FilePath 'pwsh.exe' -ArgumentList '-NoExit' -WorkingDirectory 'C:\\work\\R&D o''reilly'",
      ],
      expect.any(AbortSignal),
    ]])
  })

  it('does not open a terminal when the request aborts during the PowerShell probe', async () => {
    const abort = new AbortController()
    const run = vi.fn<PathOpenerRunner>(async () => {
      abort.abort(new Error('closed'))
      throw new Error('where.exe refused')
    })
    const launch = launchRecorder()
    await expect(openNativeTerminal('C:\\work\\alpha', abort.signal, { platform: 'win32', run, launch }))
      .rejects.toThrow('closed')
    expect(run).toHaveBeenCalledOnce()
    expect(launch).not.toHaveBeenCalled()
  })

  it('opens a Linux terminal via xdg-terminal-exec in the target directory', async () => {
    const launch = launchRecorder()
    await openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: {}, launch,
    })
    // xdg-terminal-exec takes a command, never the directory: the launch's own
    // working directory is what puts the shell there.
    expect(launch.mock.calls).toEqual([['xdg-terminal-exec', [], expect.any(AbortSignal), '/home/u/work']])
  })

  it('walks the Linux terminal chain past each missing emulator', async () => {
    const launch = vi.fn<PathOpenerLauncher>(async (command) => {
      if (command === 'xdg-terminal-exec' || command === 'kgx' || command === 'gnome-terminal') {
        throw Object.assign(new Error(`${command}: not found`), { code: 'ENOENT' })
      }
    })
    await openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: {}, launch,
    })
    expect(launch.mock.calls.map(call => [call[0], call[1]])).toEqual([
      ['xdg-terminal-exec', []],
      ['kgx', ['--working-directory=/home/u/work']],
      ['gnome-terminal', ['--working-directory=/home/u/work']],
      ['konsole', ['--workdir', '/home/u/work']],
    ])
  })

  it('honors $TERMINAL on Linux between the freedesktop resolver and the chain', async () => {
    const launch = vi.fn<PathOpenerLauncher>(async (command) => {
      if (command !== 'kitty') throw Object.assign(new Error(`${command}: not found`), { code: 'ENOENT' })
    })
    await openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: { TERMINAL: 'kitty' }, launch,
    })
    expect(launch.mock.calls.map(call => call[0])).toEqual(['xdg-terminal-exec', 'kitty'])
    expect(launch.mock.calls[1]).toEqual(['kitty', [], expect.any(AbortSignal), '/home/u/work'])
  })

  it('reports the last Linux terminal failure when no emulator opens', async () => {
    const launch = vi.fn<PathOpenerLauncher>(async () => {
      throw Object.assign(new Error('no display'), { code: 'ENOENT' })
    })
    await expect(openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: {}, launch,
    })).rejects.toThrow('no display')
  })

  it('hands a WSL terminal open to the Windows desktop through wslpath', async () => {
    const run = vi.fn<PathOpenerRunner>(async command => command === 'wslpath'
      ? { stdout: 'C:\\work\\alpha\r\n', stderr: '' }
      : { stdout: '', stderr: '' })
    const launch = launchRecorder()
    await openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '5.15.153.1-microsoft-standard-WSL2', env: {}, run, launch,
    })
    expect(run).toHaveBeenCalledWith('wslpath', ['-w', '/home/u/work'], expect.any(AbortSignal), 'hidden')
    // The Windows desktop takes the translated path through the same
    // PowerShell-first terminal opener a native win32 host uses.
    expect(launch.mock.calls).toEqual([
      ['cmd.exe', ['/c', 'start', '', '/D', 'C:\\work\\alpha', 'pwsh.exe', '-NoExit'], expect.any(AbortSignal)],
    ])
  })

  it('rejects terminal open on unsupported platforms', async () => {
    await expect(openNativeTerminal('/x', signal(), { platform: 'freebsd' as NodeJS.Platform }))
      .rejects.toThrow('unsupported on freebsd')
  })

  it('uses the current process platform when no platform override is supplied', async () => {
    const run = vi.fn<PathOpenerRunner>(async () => ({ stdout: '', stderr: '' }))
    await openNativePath('/tmp/platform-default.txt', signal(), {
      osRelease: '6.8.0-generic', env: {}, run,
    })
    const expected = process.platform === 'win32'
      ? 'powershell.exe'
      : process.platform === 'linux'
        ? 'xdg-open'
        : 'open'
    expect(run.mock.calls[0]?.[0]).toBe(expected)
  })

  it('samples ambient WSL markers and kernel release when no fact overrides are supplied', async () => {
    const ambientWsl = [process.env.WSL_DISTRO_NAME, process.env.WSL_INTEROP]
      .some(value => value !== undefined && value !== '')
      || osRelease().toLowerCase().includes('microsoft')
    const run = vi.fn<PathOpenerRunner>(async command => command === 'wslpath'
      ? { stdout: 'C:\\settings.yaml\n', stderr: '' }
      : { stdout: '', stderr: '' })
    await openNativePath('/tmp/ambient-facts.yaml', signal(), { platform: 'linux', run })
    expect(run.mock.calls[0]?.[0]).toBe(ambientWsl ? 'wslpath' : 'xdg-open')
  })

  it('runs the default command adapter without a shell and preserves command failures', async () => {
    execFileMock.mockImplementationOnce((_command, _args, _options, callback) => {
      callback(null, '', '')
    })
    await openNativePath('/tmp/default.txt', signal(), { platform: 'darwin' })
    const [command, args, options] = execFileMock.mock.calls[0]!
    expect(command).toBe('open')
    expect(args).toEqual(['/tmp/default.txt'])
    expect(options.encoding).toBe('utf8')
    expect(options.windowsHide).toBe(true)
    expect(options.signal).toBeInstanceOf(AbortSignal)

    const commandError = Object.assign(new Error('open failed'), { code: 1 })
    execFileMock.mockImplementationOnce((_command, _args, _options, callback) => {
      callback(commandError, 'partial output', 'failure details')
    })
    await expect(openNativePath('/tmp/missing.txt', signal(), { platform: 'darwin' })).rejects.toMatchObject({
      message: 'open failed', cause: commandError, code: 1,
      stdout: 'partial output', stderr: 'failure details',
    })
  })
})

describe('terminal launch', () => {
  /** Every child the default launcher spawned, in launch order. */
  const launched: FakeLaunchedProcess[] = []

  beforeEach(() => {
    launched.length = 0
    spawnMock.mockReset()
    spawnMock.mockImplementation(() => {
      const child = new FakeLaunchedProcess()
      launched.push(child)
      return child
    })
  })

  it('launches the terminal without capturing the stdio it keeps open', async () => {
    const opening = openNativeTerminal('/Users/test/work', signal(), { platform: 'darwin' })
    // The terminal holds these handles for its whole lifetime: piping them
    // would leave the request pending until the user closed that window.
    expect(spawnMock).toHaveBeenCalledExactlyOnceWith(
      'open', ['-a', 'Terminal', '/Users/test/work'],
      { detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true },
    )
    launched[0]!.emit('exit', 0, null)
    await expect(opening).resolves.toBeUndefined()
  })

  it('launches in the target directory for a terminal with no switch of its own', async () => {
    const opening = openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: {},
    })
    // Default launcher: the first candidate is the freedesktop resolver, which
    // opens its shell in the launch directory.
    expect(spawnMock).toHaveBeenCalledExactlyOnceWith('xdg-terminal-exec', [], {
      cwd: '/home/u/work', detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true,
    })
    launched[0]!.emit('exit', 0, null)
    await expect(opening).resolves.toBeUndefined()
  })

  it('counts a terminal that is still running as opened', async () => {
    vi.useFakeTimers()
    try {
      const opening = openNativeTerminal('/home/u/work', signal(), {
        platform: 'linux', osRelease: '6.8.0-generic', env: {},
      })
      await vi.advanceTimersByTimeAsync(600)
      await expect(opening).resolves.toBeUndefined()
      // The window outlives the request, so the launch is left unrefed.
      expect(launched[0]!.unref).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a launcher that cannot spawn', async () => {
    spawnMock.mockImplementation(() => {
      const child = new FakeLaunchedProcess()
      launched.push(child)
      queueMicrotask(() => { child.emit('error', Object.assign(new Error('spawn xterm ENOENT'), { code: 'ENOENT' })) })
      return child
    })
    // Every candidate refuses to spawn, and the chain still reports why.
    await expect(openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: {},
    })).rejects.toMatchObject({ code: 'ENOENT' })
    expect(launched.length).toBeGreaterThan(1)
  })

  it('reports a launcher that exits with a refusal before opening a window', async () => {
    spawnMock.mockImplementation(() => {
      const child = new FakeLaunchedProcess()
      launched.push(child)
      queueMicrotask(() => { child.emit('exit', 3, null) })
      return child
    })
    await expect(openNativeTerminal('/home/u/work', signal(), {
      platform: 'linux', osRelease: '6.8.0-generic', env: {},
    })).rejects.toThrow('exited with code 3')
  })

  it('stops waiting when the caller aborts before the window is counted', async () => {
    const abort = new AbortController()
    const opening = openNativeTerminal('/home/u/work', abort.signal, {
      platform: 'linux', osRelease: '6.8.0-generic', env: {},
    })
    abort.abort(new Error('closed'))
    await expect(opening).rejects.toThrow('closed')
  })

  it('refuses an already aborted request without launching', async () => {
    const abort = new AbortController()
    abort.abort(new Error('closed'))
    await expect(openNativeTerminal('/home/u/work', abort.signal, {
      platform: 'linux', osRelease: '6.8.0-generic', env: {},
    })).rejects.toThrow('closed')
    expect(spawnMock).not.toHaveBeenCalled()
  })
})

describe('browser-renderable documents', () => {
  const LS_PLIST = `{
    LSHandlers = (
        {
            LSHandlerPreferredVersions =             {
                LSHandlerRoleAll = "-";
            };
            LSHandlerRoleAll = "com.google.chrome";
            LSHandlerURLScheme = https;
        }
    );
}`

  it('opens a page with the default browser rather than the .html handler on darwin', async () => {
    const calls: { command: string; args: readonly string[] }[] = []
    const run = async (command: string, args: readonly string[]) => {
      calls.push({ command, args })
      return { stdout: command === 'defaults' ? LS_PLIST : '', stderr: '' }
    }
    await openNativePath('/w/page.html', new AbortController().signal, { platform: 'darwin', run })
    // A developer who bound .html to an editor still gets a rendered page.
    expect(calls.map(c => [c.command, ...c.args])).toEqual([
      ['defaults', 'read', 'com.apple.LaunchServices/com.apple.launchservices.secure'],
      ['open', '-b', 'com.google.chrome', '/w/page.html'],
    ])
  })

  it('leaves every other document to the default application', async () => {
    const calls: string[][] = []
    const run = async (command: string, args: readonly string[]) => {
      calls.push([command, ...args])
      return { stdout: '', stderr: '' }
    }
    await openNativePath('/w/report.md', new AbortController().signal, { platform: 'darwin', run })
    // No LaunchServices read at all: markdown is not a browser document.
    expect(calls).toEqual([['open', '/w/report.md']])
  })

  it('falls back to the default application when no browser can be named', async () => {
    // LaunchServices has no https record (a fresh account), so the system's
    // own content-type choice is the best answer available.
    const calls: string[][] = []
    const run = async (command: string, args: readonly string[]) => {
      calls.push([command, ...args])
      if (command === 'defaults') throw new Error('domain not found')
      return { stdout: '', stderr: '' }
    }
    await openNativePath('/w/page.html', new AbortController().signal, { platform: 'darwin', run })
    expect(calls).toEqual([
      ['defaults', 'read', 'com.apple.LaunchServices/com.apple.launchservices.secure'],
      ['open', '/w/page.html'],
    ])

    // A record without an https handler is the same answer.
    const bare: string[][] = []
    await openNativePath('/w/page.html', new AbortController().signal, {
      platform: 'darwin',
      run: async (command, args) => {
        bare.push([command, ...args])
        return { stdout: '{ LSHandlers = ( ); }', stderr: '' }
      },
    })
    expect(bare[1]).toEqual(['open', '/w/page.html'])
  })

  it('honors $BROWSER on linux and leaves windows to its association', async () => {
    const linux: string[][] = []
    await openNativePath('/w/page.html', new AbortController().signal, {
      platform: 'linux',
      osRelease: '6.8.0-generic',
      env: { BROWSER: 'firefox' },
      run: async (command, args) => { linux.push([command, ...args]); return { stdout: '', stderr: '' } },
    })
    expect(linux).toEqual([['firefox', '/w/page.html']])

    // Unset $BROWSER: xdg-open's association is the fallback.
    const bare: string[][] = []
    await openNativePath('/w/page.html', new AbortController().signal, {
      platform: 'linux',
      osRelease: '6.8.0-generic',
      env: {},
      run: async (command, args) => { bare.push([command, ...args]); return { stdout: '', stderr: '' } },
    })
    expect(bare).toEqual([['xdg-open', '/w/page.html']])

    // Windows names no browser without the UserChoice registry.
    const win: string[][] = []
    await openNativePath('C:\\w\\page.html', new AbortController().signal, {
      platform: 'win32',
      run: async (command, args) => { win.push([command, ...args]); return { stdout: '', stderr: '' } },
    })
    expect(win[0]?.[0]).toBe('powershell.exe')
  })

  it('hands browser-renderable WSL paths to the Windows desktop', async () => {
    const calls: string[][] = []
    await openNativePath('/home/test/page.html', new AbortController().signal, {
      platform: 'linux',
      osRelease: '5.15.153.1-microsoft-standard-WSL2',
      env: { BROWSER: 'firefox' },
      run: async (command, args) => {
        calls.push([command, ...args])
        return {
          stdout: command === 'wslpath' ? 'C:\\workspace\\page.html\n' : '',
          stderr: '',
        }
      },
    })
    expect(calls).toEqual([
      ['wslpath', '-w', '/home/test/page.html'],
      [
        'powershell.exe',
        '-NoProfile',
        '-Command',
        "Invoke-Item -LiteralPath 'C:\\workspace\\page.html'",
      ],
    ])
  })
})

describe('canOpenNativePath', () => {
  it('always answers yes where the desktop is part of the platform', () => {
    expect(canOpenNativePath({ platform: 'darwin', env: {} })).toBe(true)
    expect(canOpenNativePath({ platform: 'win32', env: {} })).toBe(true)
  })

  it('requires a display server or WSL interop on linux', () => {
    const linux = { platform: 'linux' as const, osRelease: '6.8.0-generic' }
    // Headless is the case the capability exists for: `xdg-open` would spawn
    // into nothing, so a surface should show the path as text instead.
    expect(canOpenNativePath({ ...linux, env: {} })).toBe(false)
    expect(canOpenNativePath({ ...linux, env: { DISPLAY: ':0' } })).toBe(true)
    expect(canOpenNativePath({ ...linux, env: { WAYLAND_DISPLAY: 'wayland-0' } })).toBe(true)
    expect(canOpenNativePath({
      platform: 'linux', osRelease: '5.15.153.1-microsoft-standard-WSL2', env: {},
    })).toBe(true)
  })

  it('answers no on a platform the opener does not support', () => {
    expect(canOpenNativePath({ platform: 'freebsd', env: {} })).toBe(false)
  })

  it('samples the ambient environment when no override is supplied', () => {
    const env = process.env
    const marked = (value: string | undefined): boolean => value !== undefined && value !== ''
    const expected = marked(env.WSL_DISTRO_NAME) || marked(env.WSL_INTEROP)
      || marked(env.DISPLAY) || marked(env.WAYLAND_DISPLAY)

    expect(canOpenNativePath({ platform: 'linux', osRelease: '6.8.0-generic' })).toBe(expected)
  })
})
