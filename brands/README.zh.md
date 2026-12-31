# 品牌清单（OEM）

[English](README.md) | 中文

每个应用品牌一份 JSON 文件。品牌是一个已安装应用的完整身份：它拥有的 Harness home、Electron 产品名、URL scheme、桌面命令、更新缓存目录与产物命名。由本仓库构建的两个品牌之所以能并排安装、运行、更新和卸载，正是因为上述值无一共用。

`birdcoder.json` 是出厂品牌。打包脚本与 Electron 外壳默认派生的一切都来自它。`aidaxuesheng.json` 是第二个发布品牌；每个品牌声明互不重叠的已安装标识与独立的九端口回环端口段，打包会拒绝清单冲突的品牌集合（`brandSetCollisions` / `validateBrandSet`）。

## 文件

| 文件 | 归属 | 用途 |
|---|---|---|
| `brands/<key>.json` | 本仓库 | 一个品牌的构建期来源 |
| `brands/<key>.oem.json` | 部署方 | 可选的 OEM profile，打包为 `resources/oem.json` |
| `resources/brand.json`（打包应用内） | 打包 | 所选清单的运行时副本 |
| `resources/oem.json`（打包应用内） | 打包 | 存在 `<key>.oem.json` 时的运行时副本 |

## 选择品牌

优先级从高到低：

1. `DSH_BRAND_CONFIG=/abs/path/brand.json` —— 显式清单，适用于把品牌文件放在别处的打包通道。
2. `DSH_BRAND=<key>` —— `brands/<key>.json`。
3. `birdcoder` —— 出厂品牌。

打包沿用同一优先级，把所选文件写成 `resources/brand.json`，并在 `<key>.oem.json` 存在时把它复制为 `oem.json`。运行时外壳读取 `resources/brand.json`；源码检出（`pnpm dev:desktop`）则读取 `brands/<key>.json`。

## 字段

| 字段 | 含义 | 示例 |
|---|---|---|
| `key` | 小写品牌键；决定文件名并出现在日志中 | `birdcoder` |
| `displayName` | 直接读取清单的界面所用的产品名 | `BirdCoder` |
| `companyName` | 打包元数据中的厂商名 | `SDKWork` |
| `releaseRepository` | 打包更新源指向的 GitHub `<owner>/<repository>`；当 `GITHUB_REPOSITORY` 指向别的仓库时打包会失败 | `sdkwork-ai/sdkwork-birdcoder2` |
| `links.privacy` / `links.terms` | 未登录欢迎页页脚可打开的产品页面；除这三条外一律拒绝 | `https://sdkwork.com/privacy` |
| `links.docs` | 提供网络代理指南的文档站源站（不带末尾斜杠） | `https://docs.sdkwork.com` |
| `home.dirName` | 用户主目录下的 Harness home 目录名；带点且小写，避免在大小写不敏感的文件系统上互相冲突 | `.birdcoder` |
| `desktop.appId` | 反向域名标识；发布通道的 `DSH_DESKTOP_APP_ID` 仍然优先 | `com.sdkwork.birdcoder` |
| `desktop.productName` | Electron 产品名；决定 userData、单实例锁与日志目录 | `BirdCoder` |
| `desktop.executableName` | 已安装的可执行文件名与 macOS `MacOS/<name>` | `birdcoder` |
| `desktop.protocol` | 外壳注册的自定义 URL scheme | `birdcoder` |
| `desktop.commandName` | 桌面命令、启动脚本文件名与归属回执前缀 | `birdcoder` |
| `desktop.registryKey` | Windows PATH 归属键与互斥体名 | `BirdCoder` |
| `desktop.updaterCacheDirName` | electron-updater 缓存目录 | `birdcoder-updater` |
| `desktop.artifactPrefix` | `-<version>-<os>-<arch>` 之前的产物前缀 | `BirdCoder` |
| `desktop.webPort` | 品牌拥有的九个回环端口中的首个；打包后的 Desktop Host 用它提供 Web 应用，避免两个已安装品牌因 `EADDRINUSE` 启动失败 | `19387` |

`parseBrandManifest` 拒绝畸形取值与上游身份（`~/.dsh`、`DeepSeek Harness`、scheme 与命令 `dsh`、`com.deepseek.harness`）。拼写错误会让构建失败，而不是静默地把一个应用的数据拆到两个 home。

`desktop.protocol` 同时承载 SDKWork IAM 浏览器登录回调：打包外壳把该 scheme 注册给操作系统并报告给 Host，Host 对没有声明身份字段的 profile 派生 `sdkwork.iamClientId` 与 `sdkwork.iamRedirectUri` 为 `<scheme>` 与 `<scheme>://auth/callback`（见[OEM profile](../packages/host/sdkwork-oem/README.zh.md)）。声明了别的品牌客户端或回调的 profile 会被拒绝：外壳只能接收操作系统已登记 scheme 的 URL。因此从这些源码派生的品牌无需自带 profile 即可登录，一个品牌的 home 也不会呈现出另一个品牌的登录身份。

## Harness home

启动器在任何插件挂载之前解析 home，并把它导出为 `DSH_HOME`——所有使用方本就读取该变量：

1. 显式 `DSH_HOME` —— 测试、CI、便携安装。
2. `~/<home.dirName>` —— 品牌自己的 home，不存在时新建。

任何品牌都不读取、移动、联接或写入上游 `~/.dsh`，`parseBrandManifest` 也拒绝把它作为 `home.dirName`。已安装的 DeepSeek Harness 与 npm `dsh` CLI 保留放在那里的会话、凭据、profile 与工作区，因此品牌 home 从空目录开始，只保存本品牌创建的内容。裸 Electron 导入（单元测试、误跑的 `electron .`）不应用任何 home，npm CLI 的 `~/.dsh` 默认值仍然支配该进程。

随包提供的 `resources/oem.json` 只有在 home 中没有自己的 `oem.json` 时才成为默认 `DSH_OEM_CONFIG`，因此部署方可以只读地提供端点，用户仍可在 `~/.<brand>/oem.json` 中覆盖。

## 新增品牌

1. 把 `brands/birdcoder.json` 复制为 `brands/<key>.json`，修改 `key`、`displayName`、`companyName`、`releaseRepository`、`links` 与每个 `desktop` 值。
2. 替换该品牌的构建期位图：`build/icon.{ico,icns,png}`、`resources/icon{,-windows,-macos}.png`、安装器品牌图（`pnpm --dir apps/desktop run generate-icons` 与 `generate-installer-brand` 重新生成出厂那一套），以及欢迎页标识。运行时从不替换图片。
3. 在清单旁提供部署 profile `brands/<key>.oem.json`；它必须声明品牌自己的 `brand.name` 以及该品牌自有 scheme 上的 SDKWork IAM client/callback。非出厂品牌缺少它时打包会拒绝。
4. 用 `DSH_BRAND=<key>`（以及该通道的 `DSH_DESKTOP_UNSIGNED`、签名变量）通过 `package:*` 脚本构建。托管 OEM 的仓库改为用 `--oem-domain <domain>`（或 `SDKWORK_OEM_DOMAIN`）显式选择 binding；打包会解析 binding、品牌清单与部署 profile，然后 materialize 该域名的 surface configuration。
5. 校验：`pnpm exec vitest run apps/desktop/tests/brand-manifest.spec.ts apps/desktop/tests/brand-home.spec.ts apps/desktop/tests/desktop-application-identity.spec.ts apps/desktop/tests/oem-packaging-context.spec.ts`，然后并排安装两个品牌，确认两个 home（`~/.birdcoder`、`~/.<key>`）、两个 userData 目录、两个 URL scheme 与两个命令。

## 尚未按品牌配置

- 安装器文案与原生窗口字符串来自 `apps/desktop/scripts/locale*` 与 NSIS include；在 OEM 构建像替换位图那样替换它们之前，这些文案沿用出厂品牌。
- 图标与产物美术由 BirdCoder 的规范位图生成。
- `desktop.executableName` 决定已安装的二进制名；OEM 构建必须提供同名二进制，electron-builder 由同一字段派生它。
