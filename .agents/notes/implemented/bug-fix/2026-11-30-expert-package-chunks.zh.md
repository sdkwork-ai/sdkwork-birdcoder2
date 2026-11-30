# Agent Note: the expert package publishes its Host bundle chunks

Status: implemented

[English](2026-11-30-expert-package-chunks.md) | 中文

## Problem

已安装的 Desktop 构建完全加载不了专家插件。它的 host 日志在组合自身的行上报错：

```
agency-agents-remote (@deepseek-ai/dsh-client-ui-sdkwork-experts/remote): failed to import:
  ERR_MODULE_NOT_FOUND .../dsh-client-ui-sdkwork-experts/lib/types-CwQTi2h4.js
agency-agents (@deepseek-ai/dsh-client-ui-sdkwork-experts): failed to import:
  ERR_MODULE_NOT_FOUND .../dsh-client-ui-sdkwork-experts/lib/types-CwQTi2h4.js
```

本包的 Host 半边是两个入口（`lib/index.js`、`lib/remote.js`），它们共享一个代码分割 chunk（`lib/types-<hash>.js`）。包清单只列了 `lib/index.js`、`lib/client.js`、`lib/remote.js` 与 `lib/**/*.js.map`，**没有列这个 chunk**：`files` 漏掉了 `lib/*.js`。因此打包与发布丢弃了一个被已发布入口直接 import 的模块，任何从发布载荷安装的部署——包括 Desktop 应用——都没有专家工具、没有 `summon_expert`、没有专家面板。同一份清单还把 `./remote` 的类型指向 `./lib/remote.d.ts`，而构建的任何一步都不产出该路径（声明落在 `lib/types/remote.d.ts`）。

这个故障在构建期是静默的，在本仓自己的测试里也看不见：workspace 从源码链接本包，缺失的 tarball 文件只有在安装之后才暴露。报告「专家插件召唤不了任何东西」的读者，描述的正是这件事。

## Decision

清单发布它完整的 Host 运行时产物，并用一条回归用例把两面钉住：

- `files` 增加 `lib/*.js`，覆盖两个具名入口以及打包器产出的每一个内容哈希 chunk，与既有的声明、source map glob 并列。
- `exports["./remote"].types` 指向构建真正产出的声明 `./lib/types/remote.d.ts`，不再指向从未写出的 `./lib/remote.d.ts`。
- `tests/published-payload.spec.ts` 读取清单：断言覆盖 chunk 的 pattern 存在；断言 `./remote` 的类型路径存在且被发布；在包已构建时，解析每个导出入口的全部相对 import，只要有目标未被 `files` 命中就失败。第三条在 `lib/` 不存在时跳过，让纯源码测试保持诚实，而不是空转通过。

## Alternatives considered

**按名字列出当前 chunk。** 名字带内容哈希，每次内容变化都会变；下一次编辑就让同一个故障带着绿色的构建复活。

**把 `files` 写成 `lib/**/*.js`。** 它还会发布其他面的 chunk（例如陈旧的浏览器 chunk），并掩盖哪些产物是有意发布的。`lib/*.js` 精确指向打包器写 chunk 的那个运行时目录。

**让打包器把共享 chunk 内联进两个入口。** 那会把这份约 330 KB 的模块在每个入口里复制一遍，而分割之所以存在，正是因为两个 Host 入口共享名册、契约与语言表。载荷应当包含打包器产出的东西，而不是与它对抗。

**依赖既有的 publint 检查。** publint 校验包声明的入口点；chunk 只通过入口内部的相对 import 可达，因此这个具体故障对它不可见。与缺陷形态匹配的检查是载荷闭合断言。

**保留 `lib/remote.d.ts` 并增加一步拷贝。** 用一步构建把 `lib/types/remote.d.ts` 拷成另一个名字，会让同一份声明发布两次，并留下第二条需要维护的路径。把导出指向编译器写出的文件，就不存在第二份副本。

## Consequences

- 发布或打包的专家插件现在能成功 import：Host 工具、`agency-agents` 设置命名空间、面板与 `agency-agents-remote` Typort 行都会重新加载，因此在「安装包而不是 workspace」的部署里，召唤专家也能工作。
- `./remote` 的类型面对发布包的消费者可以解析。
- 载荷增加一个入口本来就需要的共享 chunk（约 330 KB）。
- 已安装的应用只有在重新打包构建后才会获得这个修复：已经发布的 app 归档里缺少该 chunk，因此它的组合在重新打包前仍然是坏的。仍然指向已移除第三方包名（`@michengai/dsh-agency-agents`）的 Desktop profile 是另一处残留；该行必须写成 `@deepseek-ai/dsh-client-ui-sdkwork-experts`，也就是本仓 bundle 声明的那一行。
- 验证：`tests/published-payload.spec.ts` 通过（3 例，含已构建入口的 import 检查）；`npm pack --dry-run` 列出 `lib/types-*.js` 与 `lib/types/remote.d.ts`；包内 host/client 两个工程 `tsc -b` 通过；`experts + markets` 套件 351 例通过。
- 尚未覆盖：仓库级的载荷闭合闸。其他带内容哈希 chunk 的包不在本条范围；同样的用例形态适用于任何发布 chunked Host 面的包。

## Related

- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.zh.md) —— 本条修复的是那次迁移的「已安装载荷」路径。
- [Summon an expert from its market card](../feature/2026-11-30-expert-card-summon.zh.md) —— 在该行 import 失败期间无法触达的能力。
