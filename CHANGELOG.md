# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.6（2026-12-21）

本版在 `0.3.0-rc.6` 上重建发布：上一次运行 `50449943060` 中 Compose/Kubernetes bundle、两个 Landlock 原生构建与两个容器镜像均已通过，但六个桌面目标在 `verify-sdkwork-dependencies` 因 `tsconfig.base.json` 的死路径失败，GitHub Release 因此未发布。本次把全部 SDKWork 依赖 pin 推进到各兄弟仓库已推送的 `origin/main`，并更新插件 submodule 指针，使发布运行解析的源码闭包与本地 `../sdkwork-*` 布局一致，同时纳入该 tag 之后的发布、技能与界面修复，保留根版本与全部 release 成员为 `0.3.0-rc.6`。

### 本次修复

* **SDKWork 依赖 pin 全量对齐**：`scripts/sdkwork-sources.manifest.json` 与 `agent.workflow.json` 的 44 条依赖 pin 全部推进到对应兄弟仓库的 `origin/main`（本地工作区仍通过 `../sdkwork-*` 相对路径解析）。此前固定的旧提交不引用 `@sdkwork/community-contracts`、`@sdkwork/community-sdk-ports`、`@sdkwork/community-mobile-react-community/*`、`@sdkwork/order-mobile-react-orders`、`@sdkwork/ui-mobile-react`，导致发布闭包把这些 `tsconfig.base.json` 路径判为死映射；对齐后本地与发布使用同一份源码闭包。
* **插件 submodule 更新**：`plugins/ds-harness-remote`、`plugins/dsh-better-sidebar`、`plugins/sdkwork-OpenMausBot` 的 gitlink 推进到各自分支最新 tip（`plugins/dsh-ui-usage-billing` 已在最新 `main`）。
* **桌面目标的隐式安装**：pnpm 12 在每个脚本前自动校验并补装依赖；Windows 全新检出下它把工作区结构误判为已变化，随后以 frozen 模式重装并报 `ERR_PNPM_OUTDATED_LOCKFILE`。桌面打包车道统一设置 `PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false`，依赖安装只由车道自己的 `pnpm install --frozen-lockfile` 负责（容器镜像此前已用同名的 `--config.verify-deps-before-run` 关闭该行为）。
* **容器镜像的 pnpm 安装**：pnpm 12 的 npm 包改为原生启动器，不再提供 `bin/pnpm.cjs`，corepack 生成的 shim 因此报 `Cannot find module '/root/.cache/node/corepack/v1/pnpm/12.29.0/bin/pnpm.cjs'`。`Dockerfile` 与 `Dockerfile.debug` 的构建阶段改用与运行阶段相同的 `npm install --global pnpm@12.29.0`。
* **团队坐席策略**：成员服务的更新命令只接受 `strict`，`flex_overflow` 仅保留为存量只读值；Token Plan 端口在派出请求前拒绝该值，不再等到服务端返回 `invalid_seat_policy`。

### 功能与界面修复

* **收藏列表自动分页**：条目列表每页 20 条，最后一行之后的页脚在列表自身滚动视口内被观察，滚动到底部即自动追加下一页；不支持 `IntersectionObserver` 的浏览器保留页脚的显式「加载更多」。筛选条件变化会把列表带回顶部；追加的行按 id 去重，不带来新行的一页结束分页，追加失败时页脚保留独立重试且已加载行保持显示。
* **模型价格分组行布局**：详情面板行的值单元与箭头在行尾保持单行；分组名超出单元宽度时省略并保留完整文本为 `title`，快捷选择中仍完整显示。模型选择面板只声明行的全宽，不再强制 `display: block`，贡献者自己的 flex 行保持单行。
* **发布与技能工具**：新增 ModelScope 镜像同步与下载目录发布工作流；桌面打包接入 OEM 上下文与品牌发布元数据；生成技能合并为 multimodal-generations 并让 OEM 域名贯通发布工具链。

### 发布簿记

* 根 `package.json`、`apps/desktop`、`apps/web` 与 `packages/*/*` 全部 release 成员版本统一为 `0.3.0-rc.6`，本 CHANGELOG 仅保留当前版本一节。
* 发布 tag：`birdcoder-v0.3.0-rc.6`；桌面六个目标（mac-arm64、mac-x64、win-x64、win-arm64、linux-x64、linux-arm64）与容器 bundle/镜像由同一次 tag 运行产出。
