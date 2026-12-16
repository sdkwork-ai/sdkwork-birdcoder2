---
description: "SDKWork 技能页的 Host 半边：SkillHub 目录代理、本机技能安装器（安装、启用、停用、卸载、上游详情、分类计数）、本地技能包导入与收藏架，全部挂在仅限 owner 的 webServer 路由上。"
kind: "package-reference"
---

# @deepseek-ai/dsh-sdkwork-skillhub

[English](README.md) | 中文

## 概要

`dsh-sdkwork-skillhub` 是 SDKWork 技能页（[`dsh-client-ui-sdkwork-markets`](../../client/ui-sdkwork-markets/README.zh.md)）的 Host 半边。
SkillHub 不返回 CORS 头，浏览器也写不了 Harness 技能根，所以两件事都放在这里：为页面的详情抽屉与分类导轨代理上游目录读取，并把目录技能的
真实文件安装到 `$DSH_HOME/skills`——内置技能 provider 本来就会扫描的根目录。安装规则与 SkillHub 市场一致：按版本固定的文件清单、
逐文件大小与 SHA-256 校验、全部通过后才换入暂存目录，以及把"启用/停用"实现为目录在启用根与本包停用根之间移动。

目录流程旁边还有两个本地面，同样因为浏览器写不了：从磁盘选中的技能包（文件夹、`.zip` 或单个 `SKILL.md`）在这里校验后才安装；
目录记录的收藏架则是本包自己维护的一份小文档。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

<a id="use-this-package"></a>
## 使用本包

把它挂载到带有 `webServer` 的组合里；web-app 组合包已经这样做了，位置就在技能页浏览器半边旁边。所有路由都要求 owner Peer，
其他调用者一律收到 `403`：

| 路由 | 方法 | 用途 |
| --- | --- | --- |
| `/sdkwork-skillhub/api/installed` | GET | 启用根与停用根里实际存在的技能，附台账元数据。 |
| `/sdkwork-skillhub/api/install` | POST | `{ packageKey, version? }`——安装或更新一个技能。 |
| `/sdkwork-skillhub/api/uninstall` | POST | `{ packageKey }` 或 `{ id }`——删除目录与台账记录。 |
| `/sdkwork-skillhub/api/enabled` | POST | `{ packageKey, enabled }`——在两个根之间移动目录。 |
| `/sdkwork-skillhub/api/detail` | GET | `?packageKey=&version=`——版本、安全报告与文件清单。 |
| `/sdkwork-skillhub/api/import` | POST | `{ archive, fileName?, checksumSha256?, catalogKey?, version? }`、`{ archiveUrl, fileName?, checksumSha256?, catalogKey?, version? }` 或 `{ files }`——base64 压缩包字节、短时有效的 HTTPS 压缩包地址，或所选文件夹的文件；校验并安装一个技能。 |
| `/sdkwork-skillhub/api/import-git` | POST | `{ repositoryUrl, repositoryPath, gitRef?, catalogKey?, version? }`——浅克隆一个仓库路径，校验其中的 SKILL.md 并安装该技能。 |
| `/sdkwork-skillhub/api/favorites` | GET / POST | 收藏架；POST 收 `{ favorite, on }`。 |
| `/sdkwork-skillhub/api/category-counts` | GET | `{ counts }`——每个上游分类的记录数，缓存十分钟。 |
| `/sdkwork-skillhub/api/file` | GET | `?packageKey=&version=&path=` 或 `?id=&path=`——供抽屉的概述与文件预览读取单个文件正文。 |

`packageKey` 是目录里的 `skillhub.<handle>/<slug>`。上游 handle 与 slug 都不允许 `/`，所以切分没有歧义；不带这个形状的 key 会
以 `unsupported-coordinate` 拒绝，而不是猜一个技能。

`id` 是一次安装占用的目录名（目录安装为 `<handle>--<slug>`，本地包为 `local--<技能名>`）。本地包没有上游坐标，所以它的删除按该 id 寻址。

```yaml
- name: '@deepseek-ai/dsh-sdkwork-skillhub'
  config:
    apiBaseUrl: https://api.skillhub.cn
```

省略的根目录都落在 Harness home 下：启用根是 `$DSH_HOME/skills`，停用根、台账、收藏文档与导入暂存目录在 `$DSH_HOME/data/sdkwork-skillhub/`。

### 何时选择它

技能页需要真正安装技能、而不是只往云端技能库添加时选它。不要挂载两次：两个安装器会争抢同一份台账。

<a id="understand-the-implementation"></a>
## 理解实现

- `src/skillhub.ts`——上游客户端。它对每次读取设上限（单文件 8 MiB、单版本 64 MiB、2,000 个文件，6 个文件并发下载），拒绝可能逃出安装目录
  的路径，并把每个文件请求固定到清单版本。下载不带 `version` 会静默返回最新文件，从而在一个目录里混入不同版本。
- `src/installer.ts`——安装引擎。文件先写进目标旁的 `.staging-<uuid>`，按清单的大小与 SHA-256 校验，全部通过后才改名覆盖旧
  目录，改名失败会恢复旧目录；覆盖前还会校验 staged 的 `SKILL.md`（kebab-case 的 `name` 与非空 `description`），不合格的包不会落进技能根目录。台账（Harness home 下的 JSON 文件）记录确切版本、文件数、字节数与安装时间；启停状态不写入台账，
  它就是目录位置，因此磁盘永远是事实。
- `src/registry.ts`——实时发布。已安装技能通过 `ctx.skills.register()` 注册，停用或卸载时调用返回的 disposer 注销，因此安装、
  启用、停用在运行中的会话里立即生效；没有注册表服务的 profile 仍然照常写入文件并提供路由。
- `src/import.ts`——本地技能包。压缩包在路由请求体上限内于内存解压，所选文件夹的文件也以同样的结构进入；每个条目路径都按与目录安装器
  相同的规则拒绝穿越，包根是包含指令文件的最浅层目录，结果先写进暂存目录再整体换入，被拒的包永远不会落到技能根目录；重新导入同名技能
  会替换其目录。HTTPS 压缩包地址按同样的大小与 SHA-256 上限下载检查；Git 路径克隆到暂存目录后按同一种包结构读取。
- `src/git.ts`——Git 来源校验与浅克隆：只接受不带凭据的 HTTPS 地址、安全的仓库路径与 ref，分支与标签走浅克隆，提交 id 走抓取后检出，全程使用显式参数向量且不弹出交互式凭据提示。
- `src/favorites.ts`——收藏文档，只存目录元数据：读取时丢弃格式错误的记录，写入时拒绝超长记录，架子上限 500 条。
- `src/index.ts`——插件本体：配置 schema、owner 校验、有上限的 JSON 请求体、每次变更后发一次 `skills/change`，
  并在安装、卸载、启停后同步一次注册表。
- `src/shared.ts`——通过 `./shared` 子路径与浏览器包共享的路由路径与传输类型。

<a id="model-experience"></a>
## 模型体验

无：本包不新增工具、提示词内容或会话事件。它写的是普通技能目录并注册为运行时技能，所以模型看到的已安装技能与手写技能完全一样——从运行中会话的下一步开始。

#### KV Cache 影响

安装时不进入请求；注册会在步骤之间改变技能清单，与其他技能在会话之间出现时的缓存行为一致。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与待办

- **安装立即生效。** `src/registry.ts` 把每个启用中的安装注册为运行时技能，停用或卸载时注销，所以运行中的会话下一步就能看到；安装响应返回 `restartRequired: false`。
- **版本是逐次选择，不是自动升级策略。** 抽屉会列出上游版本并安装所选版本（包括旧版本）；不会自动升级。
- **安装时从 SkillHub 取文件。** `sdkwork-skills` 的镜像只带目录元数据，不带文件内容；不支持离线安装。
- **被清洗过的 package key 不可安装。** 上游 handle 或 slug 需要清洗（或 key 带碰撞后缀）的记录会被列出，但以
  `unsupported-coordinate` 拒绝，不做猜测。
- **手拷目录与本地包的区别只是来源。** 用户自己拷进 `$DSH_HOME/skills` 的目录与经 `/api/import` 导入的包都会出现在已安装列表中；
  导入包没有上游版本，重新导入同名技能才更新它。启停对两者都生效，卸载按目录 id 寻址。
- **收藏是元数据，不是安装。** 收藏一条目录记录不会下载任何文件；它只是把记录留在本机的收藏架上。
- **分类计数来自上游探测。** 每个分类一次 `pageSize=1` 请求，结果缓存十分钟；上游失败时该分类不带数字，而不是报错。

<a id="dev-note"></a>
## 开发说明

<details>
<summary>维护者工作背景——点击展开</summary>

安装器刻意复用 Harness 技能根而不是私有目录：文件系统 provider 通过 `SKILL.md` frontmatter 发现技能包，因此在这里安装的技能
会与手写技能并列出现，并在本插件被停用后继续存在。启用/停用因此在同一 Harness home 下的两个根之间移动整个目录，台账只是安装
元数据的缓存，而不是状态的权威来源。

路由选用同源 WebServer 路由而不是 Typert remote 方法，是因为浏览器侧是普通目录页面、载荷是文件形状的（详情、文件清单）；
共享常量让两半不会漂移，`tests/installer.spec.ts` 用固定上游覆盖了引擎，包括文件被篡改与暂存目录清理两条路径。

</details>
