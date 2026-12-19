# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.6（2026-12-19）

本版修复 `0.3.0-rc.5` 发布运行 `50441229639` 暴露的打包缺陷。该次运行里 Compose/Kubernetes bundle 与两个 Landlock 原生构建通过，六个桌面目标与两个容器镜像失败，GitHub Release 因此未发布。本版只收敛这些阻塞项，并把根版本与全部 release 成员对齐到 `0.3.0-rc.6`。

### 打包修复

* **桌面目标的隐式安装**：pnpm 12 在每个脚本前自动校验并补装依赖；Windows 全新检出下它把工作区结构误判为已变化，随后以 frozen 模式重装并报 `ERR_PNPM_OUTDATED_LOCKFILE`。桌面打包车道统一设置 `PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false`，依赖安装只由车道自己的 `pnpm install --frozen-lockfile` 负责（容器镜像此前已用同名的 `--config.verify-deps-before-run` 关闭该行为）。
* **SDKWork 闭包与固定 pin**：`tsconfig.base.json` 新增的 `@sdkwork/community-*`、`@sdkwork/order-mobile-react-orders`、`@sdkwork/ui-mobile-react` 路径来自本地较新的兄弟仓库源码；固定 pin 的旧提交不引用它们，`verify-sdkwork-dependencies` 因此在 macOS/Linux 目标上拒绝这些路径。本版把 `sdkwork-community`、`sdkwork-order`、`sdkwork-ui` 的 pin（`scripts/sdkwork-sources.manifest.json` 与 `agent.workflow.json`）推进到创建该闭包的提交，使本地与发布运行解析同一份源码。
* **容器镜像的 pnpm 安装**：pnpm 12 的 npm 包改为原生启动器，不再提供 `bin/pnpm.cjs`，corepack 生成的 shim 因此报 `Cannot find module '/root/.cache/node/corepack/v1/pnpm/12.29.0/bin/pnpm.cjs'`。`Dockerfile` 与 `Dockerfile.debug` 的构建阶段改用与运行阶段相同的 `npm install --global pnpm@12.29.0`。
* **团队坐席策略**：成员服务的更新命令只接受 `strict`，`flex_overflow` 仅保留为存量只读值；Token Plan 端口在派出请求前拒绝该值，不再等到服务端返回 `invalid_seat_policy`。

### 发布簿记

* 根 `package.json`、`apps/desktop`、`apps/web` 与 `packages/*/*` 全部 release 成员版本统一为 `0.3.0-rc.6`，本 CHANGELOG 仅保留当前版本一节。
* 发布 tag：`birdcoder-v0.3.0-rc.6`；桌面六个目标（mac-arm64、mac-x64、win-x64、win-arm64、linux-x64、linux-arm64）与容器 bundle/镜像由同一次 tag 运行产出。
