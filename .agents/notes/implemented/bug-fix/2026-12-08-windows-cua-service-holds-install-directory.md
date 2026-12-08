# Agent Note: the Windows shared Computer Use service starts outside the application directory

Status: implemented

English | [中文](2026-12-08-windows-cua-service-holds-install-directory.zh.md)

## Problem

The Windows installer replaces the application directory by renaming it — `MoveFileExW` onto `$INSTDIR.old-{GUID}`, with the old tree retained until promotion succeeds — so every file the application owns must be replaceable while setup runs. An in-place upgrade of the installed Desktop application failed that rename with Windows error 5 (access denied) on `D:\programs\birdcoder` → `D:\programs\birdcoder.old-{FCC71153-…}`, recorded the same error for all ten attempts over roughly fourteen seconds, and restored the intact directory.

The holder was an orphaned `dsh-cua-windows.exe` running `--shared-server`, reparented to Explorer: the Host had exited, and the shared service stays alive across Host exits by design, serving its remaining connections and then idling for the connect timeout. `ShellBroker.Launch` passed the helper's own folder as `lpDirectory`, so that process's working directory was inside the directory being renamed.

Windows refuses to rename a directory that contains a live process's working directory. On Windows 11 (10.0.26300) the three candidate holders were separated: a process whose working directory is inside the tree makes the ancestor rename fail with access denied and the same rename succeeds once it exits; an open file handle inside the tree fails it the same way; a process whose image is merely mapped from the tree does not block the rename at all. The service held the first — its exception log is opened and closed per write, and its image is mapped read-only.

The installer's precondition could not see it. `customCheckAppRunning` asks whether `$INSTDIR\birdcoder.exe` is running, which is the application's own executable and not the helpers it leaves behind, so setup proceeded to a rename it could not perform and reported the Windows error instead of a cause.

## Decision

The shared service starts in a per-user directory that no installation owns: `%LOCALAPPDATA%`, or the temporary directory when that is unavailable. `ShellBroker.Launch` takes the working directory as a launch parameter instead of deriving it from the executable path, and `SharedRuntime.Connect` passes that directory when it launches the service through Explorer. The application directory is therefore replaceable while the service is still alive, which is the state an upgrade most often meets.

The application launch path keeps its old behavior: `launchApp` still derives the target application's own folder, because starting someone else's application in that application's directory is the ShellExecute semantic, and that directory is not ours to replace.

The service's lifetime is unchanged. It still ends after its last connection's cleanup and still idles for the connect timeout between connections, so a Host restart keeps the warm service it was designed around; no shutdown handshake was added and no client has to know that setup is running.

## Alternatives considered

**End the service when its last client disconnects.** The idle window is what makes a Host restart cheap, and ending the service addresses only the Host-exit case: a service that is still serving another connection legitimately keeps running through an upgrade, and would still hold the directory.

**Detect install-directory processes in the installer and ask the reader to close them.** The helper has no window and no tray entry to close, so the message could only ask the reader to wait out an idle window they cannot see. Detection remains a useful diagnostic for processes the installer cannot explain, but it cannot be the fix for this one.

**Copy the helper into a per-user cache directory and run it there.** The executable's own path is part of the service identity — the `--runtime-key` digest check, the pipe name derived from that digest, and `VerifyServer`'s confirmation that the pipe's server runs this build — so a second copy multiplies what those checks must keep in step, and a stale cache copy would compete with the installed one.

**Have the installer terminate whatever runs from the install directory.** A shared service can be serving another Host, and the existing gate deliberately stops the installation instead of killing a running application. Destroying a process the reader did not ask to stop is a worse outcome than a stopped upgrade.

## Consequences

- An in-place upgrade no longer fails while the shared service is alive; the service now survives the upgrade that it used to block.
- The service's working directory is `%LOCALAPPDATA%` (or the temporary directory). Nothing in the service resolves a relative path today — the exception log already writes beside the executable through `AppContext.BaseDirectory` — and future code must keep resolving paths that way rather than from the current directory.
- The installer's gate still knows only the application executable. A different process that holds a working directory or an open file inside the install tree still fails the rename, and the failure report names the operation, the paths and the error rather than the holder.
- Verification: the rename denial and its three candidate holders were reproduced on Windows 11 10.0.26300 (working directory inside the tree, open handle inside the tree, mapped image inside the tree), and the packaged Windows desktop smoke (`packages/experimental/cua-windows/tests/desktop-smoke.mjs`) exercises shared-service startup on a real desktop.

## Related

- [Shared native CUA process with Agent-scoped state](../architecture/2026-10-09-cua-shared-native-helper.md) — owns the service lifetime and the launch-through-the-shell rule this note keeps.
- [Electron Desktop packaging and updates](../architecture/2026-08-25-electron-desktop-packaging-and-updates.md) — owns the replace-by-rename installation this note protects.
