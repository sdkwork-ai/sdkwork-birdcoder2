---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-12-model-selection-display-name

[English](2026-12-12-model-selection-display-name.md) | 中文

## 概述

持久化的模型选择现在额外记录所选模型的供应商侧显示名，使会话可以在不查询目录的情况下说出某条回复出自哪个模型。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-12-model-selection-display-name
baseline: false
changes:
  - root: "event:model/selection"
    previous: "2026-09-11-initial"
    after: "f3ab71902932727801da5e3cff49b7b01044551c3ffde117f3604c780ac97bb7"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新增可选属性：不含该字段的旧日志照常折叠，该字段不参与路由，路由仍然只读 `provider` 与 `model`。没有任何读取路径要求它存在，因此同一版本仍可读取旧的会话日志。

<a id="verification"></a>
## 验证

`pnpm run verify-persistence-changes` 将该变更判定为新增可选属性并接受本记录；`pnpm run typecheck` 覆盖折叠逻辑、读取该选择的投影，以及展示该名称的客户端界面。

<a id="dev-note"></a>
## 开发备注

无。
