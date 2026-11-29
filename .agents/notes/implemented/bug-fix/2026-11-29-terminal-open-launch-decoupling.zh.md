# Agent Note：终端打开不是一次被捕获的命令

Status: implemented

[English](2026-11-29-terminal-open-launch-decoupling.md) | 中文

## 问题

`host.openTerminal`——工作区与会话行菜单里的**在终端打开**——在 Windows 上从不返回。宿主侧打开器把启动器交给共享的 `execFile` 边界（[native-path-opener.ts](../../../../packages/host/apiproxy/src/native-path-opener.ts)），该边界用管道捕获 stdout/stderr，并在子进程的 `close` 事件上结算请求。终端会继承启动器的句柄，并在这扇窗口整个生命周期内持有它们，于是 `cmd.exe /c start … pwsh.exe -NoExit` 在约 30 ms 后就退出了，而它启动的 `pwsh` 孙进程仍握着管道两端：`close` 永不触发，promise 永不结算，`/api` 请求一直挂起，行菜单的结果提示也永不出现。终端窗口其实已经打开，但这一击看起来是死的。

在把 Windows Terminal 设为默认终端应用的 Windows 11 上实测：旧启动器在 6 秒后 `execFile` 回调仍未触发，且终端进程仍在运行；新启动器经 `cmd /c start` 在 122 ms 内应答，经 `Start-Process` 在 413 ms 内应答，两种路径下窗口与其 PowerShell 进程都确实存在。

同一个入口后面还藏着两个缺陷。Linux 上代码把目录当作命令参数传给 `xdg-terminal-exec`——该工具接受的是*要执行的命令*而不是目录，于是它试图执行这个目录；它之后唯一尝试的模拟器是 `gnome-terminal`，而 `--working-directory` 被拆成两个 argv 传入，该 CLI 记录的却是 `--working-directory=<dir>`。Windows 上在没有 PowerShell 时回退到 `cmd /k`，而 `cmd /c start "" /D <dir>` 路径会在包含 `&`（或 `|`、`<`、`>`、`^`、`%`、括号）的目录名处断开，终端于是打开在别处或根本打不开。

## 决策

终端意图不再走捕获式 runner。[native-path-opener.ts](../../../../packages/host/apiproxy/src/native-path-opener.ts) 新增 `PathOpenerLauncher` 缝，其默认实现（[`launchTerminalProcess`](../../../../packages/host/apiproxy/src/native-path-opener.ts)）以 `stdio: 'ignore'`、`windowsHide: true` 和 `cwd` 启动子进程；只有 spawn 失败或过早的非零退出才 reject。非 Windows 上子进程脱离本会话，使终端比 harness 活得更久。Windows 上启动器留在本会话，因为脱离的 Windows 子进程根本没有控制台，而下面的一条路由所需的 `Start-Process` 在没有控制台时会静默失败。隐藏启动器自己的控制台可避免它闪出第二个窗口；`start` 或 `Start-Process` 为终端创建的是全新控制台，因此终端仍然可见。

成功与终端的生命周期解耦。把窗口交给已在运行的服务器进程的启动器（`open`、`gnome-terminal`、`cmd /c start`）立即退出，按退出码 0 结算；自己持有窗口的模拟器（`xterm`、`kitty`）在 500 ms 观察窗口之后计为已打开，随后 unref。这正是 [open-in-app 启动器](../../../../packages/host/open-in-app/src/resolver.ts) 已对其 GUI 启动采用的“启动器活过观察窗口即算已打开”规则，也是该缝不捕获 stdio 的原因：没有 stdio，就没有被继承的管道，也就没有挂起的请求。

Windows 按序解析宿主——PowerShell 7（`pwsh.exe`）、Windows PowerShell 5.1、Windows Terminal（`wt.exe -d <dir>`），最后是经典控制台（`cmd /c start "" /D <dir> cmd.exe`）——先用 `where.exe` 逐个探测，因为 `cmd /c start` 无法报告宿主缺失：它把错误写到被忽略的 stderr 并以 0 退出。包含 `cmd.exe` 会重新解析的字符的目录改走 PowerShell 的 `Start-Process -WorkingDirectory`，它把目录当作单个字面量接收并自行创建控制台；其余目录保留更快的 `cmd /c start`。macOS 维持 Terminal.app（`open -a Terminal <dir>`）。Linux 依次尝试 `xdg-terminal-exec`（不带命令参数：它在启动目录中打开默认终端）、`$TERMINAL` 约定，然后是 `kgx`、`gnome-terminal`、`konsole`、`xfce4-terminal`、`mate-terminal`、`lxterminal`、`tilix`、`terminator`、`kitty`、`alacritty`、`wezterm`、`foot`、`urxvt`、`xterm`——每个都用其 CLI 自己定义的工作目录开关，并靠 spawn 探测：缺失的候选返回 `ENOENT`，因此第一个已安装的终端获胜，其余保持不动。WSL 先经 `wslpath -w` 翻译路径，再走 Windows 链路。

## 备选方案

- **保留 `execFile`，与观察窗口赛跑。** [open-in-app 的 shell 打开](../../../../packages/host/open-in-app/src/resolver.ts) 对 `xdg-open` 正是这么做的。此处不采用：终端在整个生命周期内持有管道，因此每次成功打开都会留下一个挂起的 `execFile` 及其打开句柄，直到用户关闭该窗口；而前台启动的终端只能在观察计时结束后才报告成功，而不是在真正启动时。
- **直接 spawn shell，而不经过 `start`。** 已实测并否决：没有新控制台时子进程继承本进程隐藏的控制台（Electron 没有控制台），交互式 shell 在 stdin 读到 EOF 便退出，窗口不会出现。
- **Windows 上也脱离。** 实测否决：脱离的启动器没有控制台，PowerShell 的 `Start-Process` 会静默地什么都不打开（退出码 0，无进程）。`cmd /c start` 脱离仍可用，但元字符路由不行，因此启动器保持一套选项而不是两套。
- **一律经 `Start-Process` 启动。** 对任何目录都稳健且只有一种机制，但它会给 `cmd /c start` 约 30 ms 就能完成的常见路径增加约 200 ms 的 PowerShell 启动开销，并让普通路径依赖 `Start-Process` 对工作目录的字面处理，而不是 `cmd` 的 argv 处理。
- **安装 Windows Terminal 时优先于 PowerShell。** 不作为默认：操作系统的默认终端应用是用户的选择，而 `start` 已经在该终端里打开 shell。Windows Terminal 只是解析不到 PowerShell 的镜像的回退，而这正是旧链路丢给 `cmd` 的情形。
- **把目录传给 `xdg-terminal-exec`。** 否决：该工具选项之后的 argv 是要执行的命令而非工作目录，所以被执行的其实是目录本身。启动自身的 `cwd` 才是把 shell 放进该目录的手段。
- **通过 shell 用 `command -v` 探测 Linux 终端。** 否决：失败的 spawn 已经用 `ENOENT` 回答了“未安装”，链路既是探测也是启动，不需要 shell。

## 影响

**在终端打开**现在在数百毫秒内应答，终端保持打开的同时行菜单会给出已确认的提示。Windows 保留 PowerShell 作为默认 shell，并获得两个此前没有的回退（Windows Terminal，然后是经典控制台）；名字带 shell 语法的目录会打开在正确的位置；Linux 尊重桌面默认终端，随后可回退到十四种模拟器；macOS 不变。由于启动器不捕获任何东西，请求中止既不会杀掉终端，也不会让 RPC 挂起——中止只是停止等待。

验证：[native-path-opener.spec.ts](../../../../packages/host/apiproxy/tests/native-path-opener.spec.ts) 覆盖各宿主链路、`$TERMINAL` 覆盖、元字符升级路径，以及启动器缝本身（忽略 stdio、按平台决定是否脱离、退出码 0 的交接、非零拒绝、`ENOENT`、观察窗口内成功、启动前中止）。该 spec 曾落后于 runner 新增的第四个 `'hidden'` 参数，在本次改动前是红的；现在通过。[api-proxy-workspace.spec.ts](../../../../packages/host/apiproxy/tests/api-proxy-workspace.spec.ts) 固定了行菜单消费的线上应答——`{ opened: true }` 确认与启动被拒时的 `path open failed` 错误。Windows 11 上两条路由都用真实目录以及名为 `R&D` 的目录做了端到端验证，断言可见的终端窗口与存活的 PowerShell 进程。macOS 与 Linux 链路只由注入的启动器覆盖——本机无法运行那些终端，因此其 argv 约定依据各 CLI 文档化的开关。

本包内既有的其他失败（`api-proxy-models`、`api-proxy-rename`、`api-proxy-view`、`api-proxy-jobs`、`api-proxy-fork`，共 19 项，本次改动前后完全一致）属于无关的在途工作，未予触碰。

已知限制。在 Windows 上，包含 `%` 的目录与其他字符一样走升级路径，但 `cmd /c start` 路由本身也会重读 `%`；升级路径覆盖了这一点，因为 `Start-Process` 按字面量接收它。在 500 ms 观察窗口*之后*才以非零码退出的终端会被报告为已打开，因为那时已无人等待它。`wt.exe -d <dir>` 打开用户默认的 Windows Terminal 配置文件，在没有 PowerShell 的镜像上那可能是 PowerShell 之外的 shell——这正是回退的含义。
