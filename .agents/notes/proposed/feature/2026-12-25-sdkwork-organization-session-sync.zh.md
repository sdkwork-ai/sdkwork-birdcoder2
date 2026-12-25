# Agent Note: Organization-login Session sync to SDKWork Agents and CloudRouter attribution

Status: proposed

[English](2026-12-25-sdkwork-organization-session-sync.md) | 中文

## Problem

BirdCoder 的 Session 目前只存在于本地持久日志中。用户以 IAM `ORGANIZATION` 登录后，运维人员无法在 `sdkwork-agents` 中列出该 Session，也无法从 Session 找到它在 `sdkwork-cloudrouter` 中产生的对话记录；通过标题服务或用户显式重命名 Session，也只改本地日志。实现还必须可打包：OEM 配置可以整体关闭该行为，出厂默认保持开启。

## Proposal

当部署开关打开且当前 IAM 登录是企业组织范围时，BirdCoder Host 将根 Session 同步到 `sdkwork-agents`；同一个规范 Session id 随该 Session 发往 `sdkwork-cloudrouter` 的模型请求带外传递，因此可以按它查询 CloudRouter 记录。Session 元数据只是一份镜像：本地 DSH 日志仍是对话权威，本功能不上传原始消息。

### 规范 Session 标识

DSH Session id 是 `session-<uuid>`，由 [`packages/api/session-controller/src/agent.ts`](../../../../packages/api/session-controller/src/agent.ts) 生成。`sdkwork-agents` 要求 Session id 是标准 id：以 `session.` 开头，且至少有两个非空的点分隔段（(`sdkwork-agents: crates/sdkwork-intelligence-agents-service/src/validation.rs`)）。不保存任何客户端映射，直接派生一个规范 id：

```text
local DSH id     session-<uuid>
canonical id     session.birdcoder.<uuid>
```

嵌入前把 uuid 转为小写，并拒绝无法得到该形状的本地 id。派生 id 不超过 128 字符，只使用允许的小写字母、数字、`_`、`-`、`.` 字符集，跨重启和重试都是确定性的。`sdkwork-agents` 以 `(tenant_id, organization_id, session_id)` 为唯一范围，因此同一本地 Session 在不同组织下是不同服务端 Session。这个规范 id 是唯一的关联键：Agents Session id、CloudRouter 请求头 `x-sdkwork-session-id` 的值，以及 CloudRouter 记录中的 `agent_session_id`。

只上报根用户 Session：跳过 header `origin` 为 `subagent`、`side` 或 `rewind` 的 Session（[`SessionOrigin`](../../../../packages/core/session/src/types.ts)）。上报的元数据包括规范 id 与本地 id、已知标题、`createdAt` 和 `updatedAt`，以及固定来源信息 `sessionKind: "coding"`、`entrySurface: "pc"`、`sourceModule: "birdcoder"`、`sourceContextKind: "desktop_session"`、`sourceContextId: <本地 DSH id>`。文件系统路径、提示词、消息、工具参数和令牌都不在载荷中。

### sdkwork-agents：复用 AgentSession 聚合

现有 app API 除两处缺口外已经够用。`CreateSessionRequestDto` 接受显式 `sessionId`（(`sdkwork-agents: crates/sdkwork-intelligence-agents-service/src/dto.rs`)），但 `CreateAgentSessionRequest` 的 OpenAPI schema 漏了它；schema、生成的 SDK 和契约测试补上带标准 id 模式的 `sessionId`。创建与标题更新仍分别是 `POST /app/v3/api/ai/agents/{agentId}/sessions` 和 `PATCH /app/v3/api/ai/agents/{agentId}/sessions/{sessionId}`，请求体为 `{ "title": "..." }`（(`sdkwork-agents: crates/sdkwork-intelligence-agents-service/specs/openapi/agents-app-api.openapi.yaml`)）；Session 本身不需要新路由或新表。

每个 Session 都需要一个 agent。为 BirdCoder Host 上报的 Session 预留规范客户端 agent id `agent.birdcoder`。某个租户第一次收到 BirdCoder 上报的创建请求时，`sdkwork-agents` 幂等地物化该租户的 `ai_agent` 投影，沿用 (`sdkwork-agents: crates/sdkwork-intelligence-agents-service/src/application.rs`) 中 `ensure_agent_engine_runtime_identity` 已有的引擎 agent 物化方式。该投影的 manifest 由服务持有，不可调度，也不出现在运行时选择器中。租户/agent id 唯一约束由一份共享投影满足；按组织的可见性仍来自每个 Session 行的 `organization_id` 范围。

创建请求携带规范的 `sessionId`、`sessionKind: "coding"`、`entrySurface: "pc"`、BirdCoder 来源字段、可选 `title`、确定性的 `idempotencyKey`（`birdcoder-session-sync:v1:<本地 id>`），以及该规范载荷的 SHA-256 `payloadHash`（(`sdkwork-agents: crates/sdkwork-intelligence-agents-service/specs/openapi/agents-app-api.openapi.yaml`)）。已有重放路径在幂等键相同且哈希一致时返回已存 Session，载荷变化则拒绝。标题更新使用已有更新操作，只带 `title`；`expectedVersion` 保持可选，因为客户端不拥有服务端版本计数器。已有 `agents.sessions.list`、`retrieve` 和后端列表读的是同一批行，因此不增加服务端读模型。

`sdkwork-agents` 只从已验证券解析租户、组织和所有者。对于 `sourceModule: "birdcoder"` / `sourceContextKind: "desktop_session"` 的创建请求，如果解析得到租户全局（`organization_id = 0`）范围，则以 `40304` 拒绝；组织范围绝不从请求体接收。标题受已有更新校验的 512 字节上限约束；DSH 标题已能放进出厂的 80 字节上限。

### BirdCoder：宿主侧同步插件

新增 `packages/host/sdkwork-session-sync`（`@deepseek-ai/dsh-sdkwork-session-sync`），一个由 Web/Desktop 组合包挂载的 Host 函数插件。它观察 `ctx.sessions`（`session/created` 与 `session/event`，标题事件的形状为 [`session-title`](../../../../packages/session/session-title/src/types.ts) 中的 `{ type: "session/title", data: { title, ... } }`），不进入模型请求路径。渲染进程不持有同步状态；Host 能看到每一次创建和每一次标题提交，包括 LLM 生成标题和显式重命名。

插件需要两份渲染进程已经从服务端拿到的、Host 可读的事实：IAM auth token 与服务器投影的登录上下文。token 已经以 Desktop 的 relay 投影 `iam/relay-session.json`、浏览器启动时的 `BIRDCODER_AUTH_TOKEN` 凭据/引用到达 Host，直接复用该来源。扩展同一 IAM 镜像，发布一份非机密的登录上下文，包含服务器投影的 `tenantId`、`organizationId`、`userId`，以及存在时的 `loginScope`/`sessionId`：Desktop 外壳在写 relay 投影时写同目录的 `iam/session-context.json`，浏览器启动则把同一上下文镜像到 Host 凭据面。客户端只从服务端 IAM 登录上下文复制这些字段，绝不解码 JWT，也不从请求字段获取。该上下文只用于本地资格判断：每个服务端请求都由 token 鉴权，服务端自行解析范围。退出登录时上下文与 token 一起清除。

只有 OEM 开关打开、登录上下文给出非空且非零的组织（服务器投影的组织登录）、并且存在 auth token 时插件才具备资格。它只观察具备资格期间新建的存活 Session。登录前或开关打开前创建的 Session 不做批量导入；显式回填后续再做。资格失效后插件停止发送，也不保留 token。

网络工作是按 Session 串行的小队列，带一个位于 `<DSH_HOME>/sdkwork/session-sync/` 的持久 outbox。创建条目保存规范 id、本地 id、初始标题、登录范围元组和期望载荷哈希；标题条目保存最新标题，并按 Session 合并。每个条目在发送前原子写入（仅属主权限，不含 token 或消息内容），服务端确认后删除。队列顺序保证标题更新在其创建之后发送；创建失败会重试，待发标题随后跟上。重启后重放 outbox 是安全的：创建幂等，相同标题的更新是无操作。登录范围元组与当前登录上下文不再匹配的条目不使用新 token 发送，而是丢弃，避免过期条目把 Session 写进另一个组织。outbox 有界（几百个条目和有限保留时长）；溢出时丢弃最旧的、非创建的元数据。

HTTP 调用指向 app-api 源 `ctx.oem.sdkwork.iamBaseUrl`，使用 `Authorization: Bearer <auth token>` 与 JSON，并设置有限超时。`429`、`5xx` 和传输失败按带抖动的指数退避重试；`401`/`403` 与资格失效会暂停重试直到登录上下文变化；`409` 且幂等键相同时按重放处理，载荷哈希不同则记录本地冲突并丢弃；`agent.birdcoder` 的 `404` 只在服务端部署物化期间重试。失败写本地诊断日志，绝不改动用户的 Session 或标题。重试按条目调度，每个 Session 最多一个在途请求。

### 失败隔离、本地状态与自动恢复

远程同步是咨询性的，与本地 Session 路径完全解耦。`session/created` 监听器在发布期间同步运行，抛出的错误可能否决创建，因此插件的监听器捕获所有失败，只把 session id、根 origin、标题和 revision 复制到内存后立即返回；它们从不等待磁盘或网络工作。独立的按 Session worker 拥有 outbox 写入与 HTTP。上述任一环节的失败（磁盘满、outbox 损坏、传输错误、超时、畸形响应、定时器或解析器中的意外异常）都会被隔离、通过 Host logger 记录，并只反映到本地同步状态。它绝不改动 Session 日志、标题、Session 版本、agents、模型请求或界面的本地标题，也绝不拒绝本地创建或重命名。

插件在 `<DSH_HOME>/sdkwork/session-sync/state.json` 拥有按本地 Session id 索引的本地同步状态存储，与规范 Session 日志分离（从不追加到日志，也从不上传）。每条记录携带 `localSessionId`、`canonicalSessionId`、`state`（`pending`、`syncing`、`synced`、`failed` 或 `disabled`）、最新的本地 `title` 及其单调 `revision`、最近一次已确认的远端标题/revision 与已知的服务端版本、`attemptCount`、`lastAttemptAt`、`nextRetryAt`、`lastSyncedAt`，以及脱敏后的 `lastError`（`kind`、HTTP 状态/`retryAfter`、不含令牌或响应体的有界消息）。写入是原子且仅属主权限；写入失败被捕获并记录，同时保持内存队列继续工作。创建成功但标题更新失败的记录是 `failed` 而不是 `synced`，因为服务端标题已过期；任何成功之后，只有当已确认的 revision 仍是最新本地 revision 时才进入 `synced`，因此旧标题的迟到成功不能清除更新的待发更新。

`ctx.sdkworkSessionSync` 通过已有 Remote 机制向渲染进程暴露 `status(localSessionId)` 与变更流。会话列表/行（或会话菜单）显示紧凑且不阻塞的指示：已同步、同步中/待发送，或 `failed` 的警告（含脱敏原因、上次尝试和下次重试），并提供"立即重试"操作；`disabled` 不显示警告。无论同步状态如何，本地标题始终是用户看到和编辑的唯一标题。该指示绝不打开阻塞对话框，也绝不禁用输入框、重命名、模型调用或本地会话控件。

恢复是自动且持续的。可重试失败（`408`、`425`、`429`、`5xx`、传输/超时、磁盘/outbox 瞬时错误）按带抖动的指数退避重试，延迟封顶在较短时间间隔（例如五分钟），并用持久化的 `nextRetryAt` 调度以让重启保留延迟；重试绝不因固定尝试次数而放弃。以下情况会立即触发重试：重试定时器到期；本地标题变化（新最新标题替换队列中的旧标题）；应用重启/插件挂载（重放 `pending` 与 `failed` 记录）；登录上下文变化，例如重新登录同一组织（立即恢复该范围中暂停/失败的记录）；网络恢复可用（`online`、Host 连通性/唤醒）以及手动"立即重试"。`401`/`403` 暂停尝试直到登录上下文变化；服务端部署的 `404` 在部署/登录恢复触发和正常封顶定时器上重试；`409` 载荷冲突保持 `failed` 并显示可见原因，在形成新的创建载荷时重试。服务端恢复可达后，worker 重放幂等的创建，然后发送合并后的最新标题；排队期间状态回到 `pending`，最新 revision 被确认后变为 `synced`，无需用户操作。`failed` 记录跨重启保留，并由挂载重放拾取。

### OEM 开关

在 OEM 配置（[`packages/host/sdkwork-oem/src/config.ts`](../../../../packages/host/sdkwork-oem/src/config.ts) 中的 `OemSdkworkConfig`、`OemEnvironmentOverride` 和根/环境分层）增加布尔字段 `sdkwork.sessionSyncEnabled`。它像 `iamLoopbackRedirect` 一样校验，通过命名默认常量默认为 `true`，`environments.<lifecycle>` 覆盖按既有优先级替换根值。`oemBootConfig` 随其余 `sdkwork` 一起携带它，使 Host 代码与浏览器投影读取同一个值。在 OEM README 表格与配置测试中补充它。

`sessionSyncEnabled: false` 关闭 Host 同步插件的 outbox、网络调用与 CloudRouter 请求头贡献，也不启动后台工作。默认 `true` 无需修改配置。开关在 Host 端由 `ctx.oem` 求值；只有打包 OEM 配置的部署能关闭它。

### SDKWork CloudRouter：为 relay 记录归因

CloudRouter 已为 Agents 自有的界面保存规范 Session id：Playground 写入 `ai_runtime_invocation.agent_session_id`，运行时调用列表按它过滤。缺口是 BirdCoder 直接使用的模型 relay 路径。插件向已有 `llm-pi-ai/request-headers` 瀑布（[`PiAiRequestHeaderContext`](../../../../packages/llm/llm-pi-ai/src/types.ts)）贡献处理：仅当 OEM 开关打开、登录满足同步资格、请求携带一个拥有规范 id 的存活根 Session，且目标为 SDKWork BirdCoder relay 路由时设置：

```text
x-sdkwork-session-id: session.birdcoder.<uuid>
x-sdkwork-client-session-id: session-<uuid>
```

relay 条件由配置的 BirdCoder provider 路由/源决定，而不是所有 pi-ai provider；DeepSeek、Anthropic 或其他第三方端点绝不能收到这些请求头。不含存活 Session 的直接请求省略两个头。请求头是带外元数据：它不进入 `messages`、系统提示词或工具 schema，因此不改变模型可见内容或 KV cache。Host 使用与同步插件相同的派生方式得到规范 id；`x-sdkwork-client-session-id` 只用于诊断，不用于关联记录。

CloudRouter router 服务在鉴权之后、路由之前读取该头，校验规范形状和 128 字符上限，缺失、畸形或超长的值直接忽略而不让模型请求失败。值随调用上下文传递，使同一调用的每次重试/尝试记录相同的值，并写入新的可空列 `ai_metering_request_trace.agent_session_id VARCHAR(128)`。以 `(tenant_id, organization_id, user_id, agent_session_id, started_at, id)` 建立部分索引（列非空时），支持按范围倒序查询，现有游标不变。schema 片段 `docs/schema-registry/tables/ai-metering.yaml`、物化契约/基线和新 Postgres 迁移一起修改；不执行回填。只通过 relay 已有 `build_request_trace_command` 路径写请求 trace；`ai_usage`/`ai_metering_usage` 仍是计费记录，不增加客户端提供的元数据。向上游 provider 转发前剥离这两个头。

在 `/app/v3/api/ai/routing/request_traces` 的每个条目上以 `agentSessionId` 暴露该值，并为该操作增加可选查询参数 `agent_session_id`。过滤条件与已验证券的租户、组织、用户谓词合取；游标、分页大小和已有 `q` 行为不变。调用方因此能列出某个 Session 的请求记录，同一个规范 id 也能打开 Agents Session 与运行时调用记录。如果 CloudRouter 控制台展示请求 trace，在那里增加 Session id 列与过滤控件（只读元数据，不影响鉴权）。

### 端到端流程

1. 用户完成 IAM 组织登录。渲染进程提交服务器投影的上下文；Desktop 写出 token 投影和 Host 登录上下文投影，浏览器启动则通过 Host 凭据面镜像二者。
2. 新根 Session 在 `session/created` 上宣布。OEM 开关打开且上下文属于组织范围时，Host 写创建 outbox 条目，并以 `agent.birdcoder` 把规范 Session 发给 `sdkwork-agents`。本地创建已经成功；其本地同步状态是 `pending`，网络上的任何情况都不能否决它。
3. `sdkwork-agents` 从 token 解析范围，必要时物化 `agent.birdcoder`，创建（或重放）`AgentSession` 并返回。`agents.sessions.list` / `retrieve` 现在能向组织展示这个 Session。
4. 生成的标题或用户重命名提交 `session/title`。Host 合并最新标题，并为同一规范 Session id 调用已有更新操作。请求失败会把本地同步状态标为 `failed`（带脱敏原因和下次重试），而本地标题变更仍然生效。
5. 该 Session 的模型请求经过 BirdCoder relay。pi-ai 请求头瀑布添加 `x-sdkwork-session-id`；CloudRouter 将它存入请求 trace；`request_traces?agent_session_id=<规范 id>` 返回该 Session 的记录。Agents 自有 Playground 创建的运行时调用继续在已有 `agent_session_id` 字段保存同一个 id。
6. 失败的尝试由定时器、应用重启、重新登录同一组织、网络恢复或下一次标题变更自动重试；某次尝试成功时状态变为 `synced`。服务端不可达时本地 Session 仍完全可用，其同步状态有明确标记。
7. 退出登录或切换到个人登录会停止资格并清除 token/上下文；旧范围的待发条目被丢弃。本地 Session 的任何内容都不会被删除。

## 回归与韧性验证

本地行为在没有真实服务端的情况下做回归测试。测试套件让真实 Session store 与 Host 组合面向注入的 Agents 和 CloudRouter 传输层运行，因此失败、缓慢或挂起的远端是确定性的测试输入，而不是跳过测试的理由。

### 故障注入矩阵

| 条件 | 必须保持的本地行为 | 本地同步状态 | 自动恢复证据 |
| --- | --- | --- | --- |
| Agents 连接被拒绝、DNS 失败或超时 | Session 创建在任何请求可能完成前就返回；标题变更和模型调用继续提交 | `failed`，含脱敏 kind 与 `nextRetryAt` | 错误消除后定时重试无需用户操作到达 `synced` |
| Agents 返回 `5xx` 或 `429` | 没有本地操作等待或失败 | `failed`，存在 `Retry-After` 时遵守重试间隔 | 有界指数退避重试到达 `synced` |
| Agents 返回 `401` 或 `403` | 本地 Session 与标题仍可用；状态中不持久化 token | `failed`，暂停 | 重新登录同一组织后恢复并到达 `synced` |
| `agent.birdcoder` 尚未物化（`404`） | 本地工作不变 | `failed`，暂停 | 物化完成后第一次成功到达 `synced` |
| `409` 且同键同哈希重放，或载荷哈希不同 | 本地工作不变 | 有效重放为 `synced`；冲突为 `failed` | 新载荷或重试解决该状态 |
| 畸形、截断或错误 content-type 的响应，或超大响应体 | 本地工作不变；没有解析异常逸出 | `failed`，有界消息且不含响应体 | 服务端修复后的下一次重试到达 `synced` |
| 旧标题的响应在更新的本地标题提交后到达 | 最新本地标题仍然可见且持久 | 为新 revision 保持 `pending` 或 `failed`，绝不 `synced` | 重试或合并的新 revision 被确认并到达 `synced` |
| outbox 写入后发送前崩溃，或发送后确认前崩溃 | 磁盘上的 Session 日志完整，且未被同步改动 | `pending` 或 `syncing` 在重启后变成 `failed`/`pending` | 挂载重放幂等创建，成功后到达 `synced` |
| outbox 或状态文件不可写、已满或损坏 | Session 创建、标题变更和模型请求仍然完成 | `failed`，带存储错误；内存队列继续重试 | 空间或文件访问恢复后，持久化/重放记录到达 `synced` |
| OEM 开关关闭、个人或 `TENANT` 登录，或 subagent/side/rewind Session | 无网络调用且无警告；本地行为完全相同 | `disabled` 或无记录 | 打开开关或重新登录走正常事件路径 |
| 有待发条目时退出登录或切换组织 | 不使用新 token 发送任何内容，也不删除本地 Session | 旧条目丢弃；新上下文独立 | 重新登录后新建的 Session 到达 `synced` |
| 请求在途时连续重命名 | 最新本地标题立即持久 | 合并为一条最新待发标题，绝不使用较旧标题 | 恢复后服务端最终标题等于最新本地标题 |
| 创建成功但标题更新失败 | 本地标题变更仍然生效 | `failed` 而非 `synced`；创建重放安全 | 重试发送标题更新，之后才到达 `synced` |
| 请求头贡献遇到畸形 id、意外错误或 CloudRouter 不可用 | 模型请求仍以原始请求头发送；没有 pi-ai 请求因同步失败 | 省略请求头；同步状态不受影响 | 条件消除后请求恢复携带请求头 |
| CloudRouter 忽略坏请求头或 trace 写入失败 | 模型请求仍成功 | CloudRouter trace 可能缺少该 id，本地同步状态不受影响 | 后续有效请求被归因且可查询 |

每一行还会断言同一份本地基线：创建的 Session 的日志事件、事件数量、持久标题和模型可见请求载荷都与插件缺失或远端健康时的运行相同。同步插件不增加任何规范 Session 事件，不调用标题 provider，也绝不在失败路径上调用本地变更操作。监听器回调同步返回且不抛出，测试运行报告没有未处理拒绝或未捕获异常，本地创建/标题完成时间不依赖远端结果。

### 测试分层与持续门禁

确定性套件分四层。单元测试覆盖规范 id 派生、按 Session 的状态机、revision 保护、合并、伪造时钟下的退避边界、持久化 `nextRetryAt`、outbox 崩溃窗口和错误脱敏。Host 集成测试以真实 Session store 与标题服务启动插件，并注入伪 Agents 传输层；它注入矩阵中的每一种条件并比较本地基线。真实组合测试以 OEM 默认配置和禁用配置启动 Web/Desktop Loader，覆盖插件销毁/HMR，断言定时器与监听器停止，且退出登录后不发生请求。服务端契约测试覆盖 Agents 创建/重放/标题更新/范围行为，以及 CloudRouter 请求头捕获、按范围查询、忽略非法请求头和上游剥离。

PR 门禁在每次改动插件、OEM schema、pi-ai 请求头路径或 CloudRouter trace 路径时运行单元、Host 集成、真实组合和服务端契约各层；它只使用注入传输层与回环服务器，绝不访问公网，也不依赖挂钟休眠。独立的定时线上任务通过故障代理把同样的场景指向 staging 部署，验证真实网络下的自动恢复，并把失败报告为阻塞发布的信号。线上任务记录重试时序和未处理拒绝，并跟踪偶发失败，而不是靠重试掩盖。任何无法确定性运行的矩阵行应放入线上任务，而不是成为被跳过的测试。

## Alternatives considered

**让 `sdkwork-agents` 扫描客户端的 Session 文件。** `provider_session_sync` 能盘点 Agents 运行时主机本地上的 provider 存储，但 BirdCoder 运行在用户设备上。服务端无法访问那块磁盘，上传完整转录也会把信任边界扩大到远超元数据镜像的程度。

**新增专用的客户端 Session 表或路由族。** Agents 的 `AgentSession` 聚合是唯一持久的产品 Session 权威，已经拥有幂等创建、范围所有权、列表/查询和标题更新。第二张表或第二套路由会复制该契约并割裂服务端视图。设计复用该聚合，只补缺失的 `sessionId` schema 字段与规范客户端 agent 投影。

**原样使用本地 `session-<uuid>`。** Agents 标准 id 需要以点分隔的 `session.` 前缀，否则就要改校验或 schema。确定性的规范映射给出稳定关联键，不需要本地映射文件或为原始客户端 id 增加数据库列。

**让服务端生成 Session id，并返回给客户端保存映射。** 这会增加第二个持久身份、早期标题更新的创建前竞态以及崩溃后的恢复工作。确定性 id 幂等、跨重启可用且不需要映射文件。

**把 Session id 放进提示词或请求体。** 这会改变模型可见内容和 KV cache，还会把客户端标识发给每个上游 provider。由 CloudRouter 消费的带外请求头同时避开两者。

**把 id 写进 `ai_metering_usage` 或其归因快照。** 用量行是归因契约不可变的计费事实。请求 trace 才是审计/查询记录；让客户端元数据留在计费之外可以维持该边界。

**登录或打开开关时同步全部已有 Session。** 这会在首次登录产生无界上传，也不符合"新建 Session"的要求。后续显式回填可以复用同一个幂等创建操作。

**只在渲染进程实现同步。** 标题生成与 Session 创建都在 Host 提交；渲染进程可能关闭、重载，或存在多个窗口。Host 插件观察一次权威事件并维护持久 outbox。

**让本地创建或标题更新等待或反映远端结果。** 等待远端调用会让网络中断阻塞用户的本地工作，把远端失败传播进标题操作会让已经具有有效本地结果的重命名失败。远程同步是一个独立、可观察的本地状态，绝不作为 Session 的闸门。

## Acceptance criteria

- OEM 配置类型、校验和文档暴露 `sdkwork.sessionSyncEnabled`，出厂默认 `true`，根/环境覆盖有效。为 `false` 时不产生 outbox 文件、Agents 请求或 CloudRouter 请求头。
- 组织登录下，一个新根 Session 产生一次幂等的 Agents 创建；重试与 outbox 重放得到同一个规范 Session。个人登录、`TENANT` 登录、subagent/side/rewind Session 以及未登录期间创建的 Session 不产生请求。另一组织的登录不能发出前一组织范围的待发条目。
- 生成标题和用户显式重命名都到达已有 Session 更新操作，快速更新时最新标题胜出；即使重启，标题更新也绝不会先于其创建发出。Agents 的 `list`/`retrieve` 在已验证组织下展示上报的 Session 与标题。
- 上报载荷只含文档列出的元数据，不含消息、工具参数、文件系统路径或令牌；outbox 不持久化 token。
- 失败隔离：同步端点不可达或返回错误、并且 outbox/状态路径不可写时，本地 Session 创建、标题更新和模型请求仍完成并发布；插件的监听器绝不抛出或拒绝；本地状态记录脱敏后的失败、尝试次数与 `nextRetryAt`；状态存储中不出现令牌或响应体。
- 本地状态与自动恢复：失败状态跨重启保留，并以不阻塞的方式暴露和提供重试操作；当端点、登录或网络重新可用，或应用重启、下一次标题变化发生时，`pending` 与 `failed` 条目自动重放并变为 `synced`，用户无需在本地操作之外做任何事。已确认的 revision 必须是最新本地标题，旧标题的迟到成功绝不能清除更新的待发更新；创建失败后标题更新成功，也不能在创建成功前让状态变成 `synced`。
- 上述回归矩阵已自动化且通过：每一条远端失败行都保持 Session 创建、标题变更、模型请求和规范 Session 事件的本地基线；监听器不抛出、无未处理拒绝、本地完成时间与远端延迟无关、状态标记和自动恢复都被断言。确定性测试层在 PR 门禁中运行且不访问公网，定时线上任务验证真实服务的恢复。
- 满足资格的 Session 的 BirdCoder relay 请求携带规范请求头；非 BirdCoder 的 pi-ai 路由和不含 Session 的直接请求不携带。CloudRouter 把值存入请求 trace、在 trace 条目上返回、接受 trace 列表的 `agent_session_id`，所有结果按已验证券的租户/组织/用户限定，畸形值被拒绝或忽略而不让模型请求失败，不把请求头转发上游，也不改变用量归因。Playground 按 `agent_session_id` 查询运行时调用继续可用。
- 新迁移、schema registry、生成 SDK 与契约测试一致；已有 trace 游标与分页仍然有效。

## Risks

预留的 `agent.birdcoder` id 与租户级 `ai_agent` 唯一命名空间共享；若租户已有同 id 的 agent，必须阻止物化而不能覆盖。服务端部署缺失时，只有在重试成功时 Session 才会同步，本地日志仍是唯一完整记录。同步失败以不阻塞的本地警告可见，并在应用运行期间持续重试，退避跨重启保留；重试循环单次尝试有界，但绝不永久放弃可重试失败，因此长时间中断会产生周期性尝试。状态文件不可写时本地状态可能落后于服务端；内存状态与重试仍工作，outbox 重放限制了差异。确定性套件里的伪传输层可能与真实服务端行为漂移，因此定时线上任务演练真实服务，真实延迟下才出现的临时服务端变化必须在那里被捕获。自动生成标题与用户重命名都经过已有更新操作，其现有契约会把它们记为用户标题；服务端如需区分，必须有意扩展契约。请求头值是客户端提供的元数据，任何调用方都可以伪造；它从不授权读写，trace 查询始终按已验证券范围绑定。CloudRouter 请求 trace 按已有保留策略过期，Session 关联也随之老化；CloudRouter 存储的仍是请求记录，而非原始消息正文。错误或过期的本地登录上下文最多在本地关闭同步或丢弃一条待发元数据条目；服务端从不信任它。
