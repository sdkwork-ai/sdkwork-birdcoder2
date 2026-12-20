---
description: "SDKWork 模型价格分组插件：在模型列表的详情面板中增加「模型价格分组」入口与二级面板，通过 CloudRouter 公开 open API 列出被预览 birdcoder 模型可用的账号分组，并经 app API 为登录用户固化该模型的分组选择。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-model-price-group

[English](README.md) | 中文

## 摘要

在输入框的模型列表中指向某个模型，会在列表右侧弹出该模型的详情面板。针对 BirdCoder 中转提供方，本插件在面板底部增加「模型价格分组」：该行显示被预览模型正在使用的账号分组（价格档位），指向该行会在面板右侧弹出快捷选择，列出该模型可用的全部分组以及「跟随默认分组」，一次点击即固化分组并关闭菜单。由于该行描述的是被预览的模型而非当前选中项，可以在选择模型之前就查看并固化它的分组。选择结果通过 SDKWork CloudRouter app API 写入登录用户的账号，重启后仍然生效，并对该账号的所有客户端生效。手机与平板没有 hover，改在一级模型菜单中按当前选中项显示该行，并通过完整面板选择。

每个分组都有倍率：即该分组相对模型标价的价格系数，`×1.0` 为标价。该行在分组名称之后显示生效的倍率，快捷选择中的每一项也各自在右侧对齐的列中显示自己的倍率，便于在选择之前横向比较。倍率取自 open API 每个分组行上的 `saleMultiplier`，统一保留一位小数，与控制台的展示一致。「跟随默认分组」一行显示的是账号默认分组所解析到的那个分组的倍率，因为选择最终落在这个分组上；目录未给出倍率的分组不显示数字，而不会假装成 `×1.0`。

只有 `birdcoder` 提供方会渲染该入口：其他提供方的模型没有对应的 CloudRouter 账号分组答案。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>

## 使用本包

插件以 web-app 的 `ui-sdkwork-model-price-group` 行挂载。打开输入框的模型菜单，进入「模型」列表，指向某个 `birdcoder` 模型：「模型价格分组」出现在详情面板底部，值单元格显示该模型当前的分组。指向该行，分组列表即在面板右侧弹出：点击某个分组即固化它，或点击「跟随默认分组」清除该模型的个人规则、继承账号级默认分组。点击该行则下钻到完整面板，同样可以完成选择，并在读取失败时保留重试。

分组列表来自公开 open API（`GET /v1/models/{model}/groups`，生成客户端 `client.models.groups.list(model)`）；当前规则来自 `GET /app/v3/api/ai/routing/model_group_defaults`，选择通过 `PUT /app/v3/api/ai/routing/model_group_defaults` 以 `model` 作用域写入。模型 id 使用 harness 在线上使用的 relay 目录键（`<vendor>/<modelId>`），它同时也是 CloudRouter 的目录键。

<a id="understand-the-implementation"></a>

## 了解实现

- `src/client/index.ts` —— 注册词典、构造 app-api 适配器，并把详情行贡献到 `conversation.input.model.details`（id `model-price-group`）、把快捷选择贡献到 `conversation.input.model.detail.flyout`（key `model-price-group`）。两者拿到同一个注入面，因此行与选择器始终一致。
- `src/client/model-price-groups.ts` —— 适配器与其快照存储。它用当前 `env` 网关源与共享 IAM 令牌管理器构造生成的 CloudRouter **open** 客户端（公开 `models.groups.list`）与 **app** 客户端（用户规则），并行读取分组与该用户的规则，解析列表头部的显式 `model` 规则，并经 app 客户端写入单元素列表（或用空列表清除）。读取带代数守卫：切换模型会丢弃上一个结果。
- `src/client/selection.ts` —— 读取会话共享的 `modelSelection` 投影，只对 `birdcoder` 提供方作答。
- `src/client/ModelPriceGroupRow.tsx` —— 详情面板中的行：自身带 `data-model-flyout`，指针停留其上即打开快捷选择；显示已固定的分组，否则显示 app-api 标记为 `selected` 的有效默认分组，再否则显示「默认」。只有在指针于该行停留后才读取分组，快速划过列表不会产生请求。值单元格与箭头始终在一行中停靠在该行的右缘；分组名称超过单元格宽度时在那里省略，全名保留为单元格的 `title` 并在快捷选择中完整显示。
- `src/client/ModelPriceGroupPane.tsx` —— 快捷选择：每一行都是 `menuitemradio`，因此沿用选择器的焦点处理；选择后先保存再关闭菜单，写入失败则保留列表并显示原因，同时通过菜单宿主的 toast 报告。

CloudRouter 数据库把一个作用域存成有序列表（`ai_user_account_group_route`，`priority` 升序），所以一个模型可以对应多个分组用于故障转移；本插件的单选即该列表头部，清除时只删除 model 作用域的行。

## 构建

```sh
pnpm --filter @deepseek-ai/dsh-client-ui-sdkwork-model-price-group bundle
```

<a id="model-experience"></a>

## 模型体验

无。选择器只从公开 open API 读取分组列表、从 app API 读取并写入用户的路由偏好，不注册提示词区段、工具或会话事件，也不参与提供方请求。

#### KV Cache 影响

无。所选账号分组改变的是服务该模型的上游账号池，而不是请求体或提示词前缀。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制与后续工作

- 需要已登录的 IAM 会话：app API 是用户级接口，会话缺失或过期时该行会把拒绝原因报告给菜单宿主。
- 只有 `birdcoder` 提供方渲染该入口；经由其他提供方访问的中转模型保持账号级默认，没有菜单内覆盖。
- 选择某个分组会把该模型作用域的有序列表整体替换为这一个分组；在别处配置的故障转移列表只在该模型规则被本选择器写入前保留。
- 模型 id 必须存在于 CloudRouter 目录中，且对当前调用凭证可路由。路由不认识的 relay 目录键，或公开 open API 无法为该凭证路由的模型，会让读取以 `model not found` 失败，而不是列出账号下全部分组。
- 本选择器不创建或编辑分组；分组、价格方案与账号池成员关系仍由 CloudRouter 控制台运营维护。
