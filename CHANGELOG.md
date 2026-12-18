# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.5（2026-12-18）

本版修复 `0.3.0-rc.4` 发布线的打包缺陷。上一版 `birdcoder-v0.3.0-rc.4` 的发布运行 `50224489389` 没有产出任何资产：六个桌面目标全部在 `tsc -b` 阶段因 TS6306 失败，Compose/Kubernetes bundle 因 pnpm 版本断言失败，GitHub Release 因此未发布。本版只收敛这些阻塞项并把根版本与全部 release 成员对齐到 `0.3.0-rc.5`。

### 打包与类型工程修复

* **共享包项目引用（TS6306）**：`packages/host/webserver`、`packages/context/file-reference`、`packages/compaction/compaction` 的根 `tsconfig.json` 是 `files: []` 的 solution，本身没有 `composite`；`host/apiproxy`、`host/sdkwork-oem`、`host/sdkwork-skillhub`、`host/sdkwork-desktop-carrier`、`host/sdkwork-directory-picker-auto`、`client/ui-sdkwork-{access-token,env,image-models,music-models,video-models,voice-models}` 与 `client/ui-sidebar-browser` 改为引用各自的 `tsconfig.host.json` / `tsconfig.client.json` 叶子工程，消除 34 处 `Referenced project ... must have setting "composite": true`。
* **Client 测试聚合工程**：`tsconfig.client.tests.json` 按上游拆分后的叶子工程重排（`computer-use/cua-animations`、`api/job-controller`、`api/terminal-controller`、`client/ui-sidebar-terminal`、`tsconfig.desktop-keyboard-tests` 等），`packages/client/runtime` 的 compaction 引用同步指向 `tsconfig.client.json`。
* **容器发布断言**：`scripts/release/verify-container.ts` 的插件管理器断言与 Dockerfile 的 pnpm `12.29.0` 对齐，`verify:container` 重新通过。
* **pnpm 12 多文档 lockfile**：`apps/desktop/scripts/prepare-runtime-patches.ts` 与 `scripts/build-exe-for-python-sdk-office.ts` 改用 `yaml.loadAll` 折叠全部 YAML 文档，桌面打包与 Python SDK Office 运行时都能从 lockfile 读到 `patchedDependencies` 与 integrity。
* **类型与契约修正**：`client-ui-connectors` 的内置视图改为显式 `ConnectorsTabFace`，模型详情的 `useProjection` 测试补参，DNS 校验文件夹具补 `hostname`，Office 运行时归档依赖收口到 lockfile integrity。
* **依赖布局**：本地继续走 pnpm workspace 相对路径（`workspace:*`），发布与打包继续由 `agent.workflow.json` 与 `setup-sdkwork-siblings` 以 git 仓库依赖克隆同级目录；四个 submodule 均停在各自跟踪分支的最新提交，无 pin 变化。

### 发布簿记

* 根 `package.json`、`apps/desktop`、`apps/web` 与 `packages/*/*` 全部 release 成员版本统一为 `0.3.0-rc.5`，本 CHANGELOG 仅保留当前版本一节。
* 发布 tag：`birdcoder-v0.3.0-rc.5`；桌面六个目标（mac-arm64、mac-x64、win-x64、win-arm64、linux-x64、linux-arm64）与容器 bundle/镜像由同一次 tag 运行产出。
