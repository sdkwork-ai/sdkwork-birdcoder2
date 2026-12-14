# Agent Note: the Windows shared Computer Use service starts outside the application directory

Status: implemented

English | [中文](2026-12-08-windows-cua-service-holds-install-directory.zh.md)

## Problem

The Windows installer replaces the application directory by renaming it — `MoveFileExW` onto `$INSTDIR.old-{GUID}`, with the old tree retained until promotion succeeds — so every file the application owns must be replaceable while setup runs. An in-place upgrade of the installed Desktop application failed that rename with Windows error 5 (access denied) on `D:\programs\birdcoder` → `D:\programs\birdcoder.old-{FCC71153-…}`, recorded the same error for all ten attempts over roughly fourteen seconds, and restored the intact directory.

The holder was an orphaned `dsh-cua-windows.exe` running `--shared-server`, reparented to Explorer: the Host had exited, and the shared service stays alive across Host exits by design, serving its remaining connections and then idling for the connect timeout. `ShellBroker.Launch` passed the helper's own folder as `lpDirectory`, so that process's working directory was inside the directory being renamed.

Windows refuses to rename a directory that contains a live process's working directory. On Windows 11 (10.0.26300) the three candidate holders were separated: a process whose working directory is inside the tree makes the ancestor rename fail and the same rename succeeds once it exits; an open file handle inside the tree fails it with access denied; a process whose image is merely mapped from the tree does not block the rename at all. The service held the first — and, as a later recurrence showed, more than that.

The same failure returned on 2026-12-12 against a build that already started the service in `%LOCALAPPDATA%`: ten attempts over fourteen seconds reported error 5 again, with the directory restored. A stopped working directory was therefore not a sufficient fix. Measured again on the shipped helper, a shared server started outside the tree still refuses the ancestor rename while it serves: the .NET Framework loader keeps every managed assembly it loaded from the payload directory open — `CuaProtocol.dll`, `System.CommandLine.dll`, `System.Memory.dll` and the satellite resources — for the service's lifetime. An open file anywhere in the tree refuses the ancestor rename with error 5 even when it is opened with delete sharing, so the mapped image exemption does not extend to those assemblies. `NativeServer.Run` also held its own executable open for read while it hashed it, for the whole server lifetime, which is a second holder of the same kind.

The installer's precondition could not see it. `customCheckAppRunning` asks whether `$INSTDIR\birdcoder.exe` is running, which is the application's own executable and not the helpers it leaves behind, so setup proceeded to a rename it could not perform and reported the Windows error instead of a cause.

## Decision

The shared service starts in a per-user directory that no installation owns: `%LOCALAPPDATA%`, or the temporary directory when that is unavailable. `SharedRuntime.Connect` passes that directory through `Process.Start` instead of deriving it from the executable path, so nothing in the service resolves relative paths inside the tree.

The service no longer outlives the application that owns it. The helper gained `--stop-shared-server`, which connects to the service's pipe, verifies that the pipe's server runs this build's own bytes, ends it, and waits for its exit; running it with nothing to stop succeeds. The Desktop shell runs that mode after the Host has stopped in both the ordinary quit and the installation handoff that ends in one, bounded by a deadline, and reports no failure, because a quit must not depend on cleanup that can no longer help it. Nothing the service loaded from the application directory remains open when setup renames the tree.

`NativeServer.Run` hashes the executable identity and closes the image before serving, so the server does not add a reader of its own to the directory.

Setup no longer depends on the application being the only owner of the tree. Immediately before the replacement, the installer calls a new `window-frame.dll` entry, `InstallerStopDirectoryProcesses`, which terminates every process whose executable lives inside `$INSTDIR` and appends each one to the operation log the failure report already carries. The application executable is excluded and a running application still stops the installation, as before. A helper left behind by an older build — including the build that has no quit-time stop, which is exactly the build an upgrade has to replace — therefore cannot refuse the rename anymore.

The application launch path keeps its old behavior: `launchApp` still derives the target application's own folder, because starting someone else's application in that application's directory is the ShellExecute semantic, and that directory is not ours to replace.

One lifetime detail is unchanged: the service still idles for the connect timeout between connections, so a Host restart within one application run keeps the warm service it was designed around.

## Alternatives considered

**End the service when its last client disconnects.** The idle window is what makes a Host restart cheap, and the Desktop application's quit already ends the service, which is the case that must leave the directory replaceable.

**Run the helper from a copy outside the tree.** The service identity is the digest of its bytes, so a faithful copy keeps the runtime key, the pipe name and `VerifyServer` in step; but a second payload adds a refresh, cleanup and provenance surface to everything that ships and signs the helper, and the quit-time stop already leaves the directory free without moving the code the application owns.

**Detect install-directory processes in the installer and ask the reader to close them.** The helper has no window and no tray entry to close, so the message could only ask the reader to wait out an idle window they cannot see. Detection remains a useful diagnostic for processes the installer cannot explain, but it cannot be the fix for this one.

**Copy the helper into a per-user cache directory and run it there.** The executable's own path is part of the service identity — the `--runtime-key` digest check, the pipe name derived from that digest, and `VerifyServer`'s confirmation that the pipe's server runs this build — so a second copy multiplies what those checks must keep in step, and a stale cache copy would compete with the installed one.

**Have the installer terminate whatever runs from the install directory.** A shared service can be serving another Host, and the existing gate deliberately stops the installation instead of killing a running application. Destroying a process the reader did not ask to stop is a worse outcome than a stopped upgrade.

## Consequences

- An in-place upgrade no longer fails while the service is alive: quitting the application, including the installation handoff, stops it and waits for the exit before setup renames the tree.
- The service's working directory is `%LOCALAPPDATA%` (or the temporary directory). Nothing in the service resolves a relative path today — the exception log already writes beside the executable through `AppContext.BaseDirectory` — and future code must keep resolving paths that way rather than from the current directory.
- A service shared with another Host when the Desktop application quits is stopped too, so that other Host loses Computer Use and must select its applications again. A quit that leaves the directory occupied is the worse outcome for the product.
- Setup stops the application's own processes that run from `$INSTDIR` right before the rename, so a leftover helper from an earlier build no longer fails the upgrade. A process that is not the application's own — an editor or a scanner holding a file in the tree — still fails the rename, and the report names the operation, the paths and the error.
- The installer's gate still knows only the application executable. A different process that holds a working directory or an open file inside the install tree still fails the rename, and the failure report names the operation, the paths and the error rather than the holder.
- Verification: the rename denial and its candidate holders were reproduced on Windows 11 10.0.26300 (working directory inside the tree, open file inside the tree, mapped image inside the tree). Against a rebuilt helper started in its own copy, the ancestor rename returned error 5 while it served, `--stop-shared-server` exited 0 in about a quarter second and the same rename then succeeded, and a second stop with nothing running exited 0. `apps/desktop/tests/computer-use-service.spec.ts` covers the quit-time stop invocation. For the installer, an NSIS build of the production macros ran twice against the same holder — a copy of `cmd.exe` started from the target directory — with the previous script and with this one: the previous script exhausted ten attempts (`backup: Windows error: 32`) and exited 2, while this one exited 0, stopped the holder, and logged `stopped: …\holder.exe`. The directory smoke gains a `tree-holder` case for that scenario.

## Related

- [Shared native CUA process with Agent-scoped state](../../archived/architecture/2026-10-09-cua-shared-native-helper.md) — owns the service lifetime and the launch-through-the-shell rule this note keeps.
- [Electron Desktop packaging and updates](../../archived/architecture/2026-08-25-electron-desktop-packaging-and-updates.md) — owns the replace-by-rename installation this note protects.
