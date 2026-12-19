---
description: "本地能力桥：让 SDKWork Skill 复用已登录的 BirdCoder 客户端会话调用生成的 app API。"
kind: "package-reference"
---

# @deepseek-ai/dsh-sdkwork-capability-bridge

[English](README.md) | 中文

## 概述

该宿主插件为 Skill 脚本提供本机回环地址上的 `POST /v1/invoke` 接口。每次 Shell 执行都会通过
`shellEnv` 获得短期、按执行隔离的 URL 和令牌；宿主校验请求，再通过带作用域的
`sdkwork-capability/request` waterfall 转发给已连接的 BirdCoder 客户端。用户会话和生成的 SDK
调用由客户端负责，因此用户 Token 不会进入 Skill 包、Shell 环境或宿主进程。

## 使用

将该插件挂载到 web-app 宿主组合中，无需额外配置。Skill 脚本不自行设置凭证：宿主会为正在运行的
命令注入 `DSH_SDKWORK_CAPABILITY_URL` 和 `DSH_SDKWORK_CAPABILITY_TOKEN`。

## 验证

在仓库根目录运行 `vitest run packages/host/sdkwork-capability-bridge/tests/capability-bridge.spec.ts`
和客户端桥接测试。

## 模型体验

无直接影响，因为能力桥只将 Skill 脚本的显式请求转发给客户端，不注册工具、提示词段落或会话
事件；调用它的 Skill 负责向模型解释结果。

#### KV Cache 影响

无；本包既不组装也不发送模型提供方请求。

## 已知限制与延期工作

- **仅负责传输，不实现认证**——能力桥只接受客户端处理器登记的操作集合，不实现登录、Token
  刷新或具体能力映射。本地端点只监听回环地址，宿主插件销毁后全部执行授权随之失效。
