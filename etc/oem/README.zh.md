# OEM 部署绑定

[English](README.md) | 中文

一个应用仓库，一个被选中的部署绑定。本目录是该仓库的**服务端**权威：一次部署与哪些服务器通信、注册哪些租户与 deploy 应用、构建归属于哪个客户。这些服务器应答所用的**域族**在 [`../brand-domains.json`](../brand-domains.json) 中单独声明；两者相乘——一个域族，每次构建一个被选中的绑定。

权威文档：`sdkwork-specs/OEM_DEPLOYMENT_SPEC.md`（§2.1 域族、§3 绑定 schema、§4 选择、§5 组合、§10 运维手册）。

```
etc/oem/oem.catalog.json        catalog + default binding key
etc/oem/<key>/oem.json          one customer deployment
```

## 当前绑定

`birdcoder` 是随包发布的绑定，它携带：

- 展示品牌（`BirdCoder` / `SDKWork`）与可注册的主域（`birdcoder.com`）；
- 按生命周期区分的 `apiBaseUrl`、`deployBaseUrl` 与 `iamBaseUrl`——每个物化 profile 与浏览器构建都从这些 origin 解析各自的网关；
- 每个公开应用 token 所指的租户（`100001`）与组织（`0`）；
- 仓库锚点，以及每个客户端面一个锚点（`SDKWORK_DEPLOY_APPLICATION_ID*`），token 物化器据此签发；
- 该部署的非机密集群与数据库 profile 引用。

Desktop/Host 的 OEM 服务（`packages/host/sdkwork-oem`）把物化后的绑定当作兜底层：`SDKWORK_OEM_BRAND_NAME`/`SDKWORK_OEM_VENDOR_NAME` 补上缺失的展示品牌，启动时的 app-api 网关或 `SDKWORK_OEM_IAM_BASE_URL` 决定 IAM app-api 的 origin。显式的 `oem.json` profile 仍按字段优先，而跑在本地开发网关上的启动保持自己的层级，不会越到已部署的那一层。

## 命令

```bash
pnpm check:oem-binding          # catalog, every binding, and the resolved profiles
pnpm check:brand-domains        # the domain family and the binding stay inside it
node ../sdkwork-specs/tools/materialize-topology-env.mjs --root . --oem-domain birdcoder.com
SDKWORK_OEM_DOMAIN=birdcoder.com pnpm workflow:materialize-client-env
```

`materialize-topology-env` 把该绑定作为最高优先层组合到 `etc/topology/` 之上，因此 OEM 自有键（`SDKWORK_OEM*`、`SDKWORK_DEPLOY_APPLICATION_*`）只属于绑定，别处不得出现——仍携带它们的共享层会让物化器失败。物化后的 profile 只把 `SDKWORK_OEM` 记为所选绑定的来源标识（provenance），它绝不是选择输入。

## 新增客户、服务器或域

1. **新增客户部署**——`pnpm workflow:oem:new --key <key> --label "<Name>" --primary-domain <base> --tenant <tenant> --org 0` 会生成一个暂存绑定；登记该客户的 deploy 应用、记录返回的锚点，然后把 `release.enabled` 设为 `true` 并用 `--oem-domain <primary-domain>` 物化。新的基础域必须已在 `sdkwork-specs` 中登记（`APP_RUNTIME_TOPOLOGY_NAMING.md` §9.3 与 `host-registry.mjs`），因为 Web 服务器与证书注册表要解析它。
2. **为随包品牌新增服务器**——改 `birdcoder/oem.json` 中的生命周期 origin 后重新物化；不手工编辑任何生成文件。
3. **新增品牌域**——把基础域加入 `../brand-domains.json` 的 `bases`（顺序即回退偏好，自有品牌在前），再运行 `pnpm workflow:align-brand-domains`，它会重排部署索引与拓扑族。

一次构建只按 `brand.primaryDomain`（`--oem-domain <domain>` 或 `SDKWORK_OEM_DOMAIN`）选择一个绑定，绝不按键选择；`SDKWORK_OEM` 只把解析出的绑定键记为 provenance。切换所选域名会重新物化规范载体路径，因而也重新物化随包发布的 token。选择另一个客户之前，先归档该客户的产物。
