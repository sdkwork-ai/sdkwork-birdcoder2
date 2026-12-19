# OEM Deployment Bindings

English | [中文](README.zh.md)

One application repository, one selected deployment binding. This directory is the **server**
authority for the repository: which servers a deployment talks to, which tenant and deploy
applications it registers, and which customer the build belongs to. The **domain family** those
servers answer on is declared separately in [`../brand-domains.json`](../brand-domains.json); the
two multiply — one domain family, one selected binding per build.

Authority: `sdkwork-specs/OEM_DEPLOYMENT_SPEC.md` (§2.1 domain family, §3 binding schema, §4
selection, §5 composition, §10 runbooks).

```
etc/oem/oem.catalog.json        catalog + default binding key
etc/oem/<key>/oem.json          one customer deployment
```

## Current binding

`birdcoder` is the shipped binding. It carries:

- the display brand (`BirdCoder` / `SDKWork`) and the registrable primary domain (`birdcoder.com`);
- per-lifecycle `apiBaseUrl`, `deployBaseUrl`, and `iamBaseUrl` — the origins every materialized
  profile and browser build resolves its gateway from;
- the tenant (`100001`) and organization (`0`) every public application token names;
- the repository anchor and one anchor per client surface (`SDKWORK_DEPLOY_APPLICATION_ID*`),
  which the token materializer mints from;
- the non-secret cluster and database-profile reference of the deployment.

The Desktop/Host OEM service (`packages/host/sdkwork-oem`) consumes the materialized binding as its
fallback layer: `SDKWORK_OEM_BRAND_NAME`/`SDKWORK_OEM_VENDOR_NAME` fill an omitted display brand, and
the launch's app-api gateway or `SDKWORK_OEM_IAM_BASE_URL` decides the IAM app-api origin. An explicit
`oem.json` profile still wins per field, and a launch on the local development gateway keeps its own
tier instead of crossing to the deployed one.

## Commands

```bash
pnpm check:oem-binding          # catalog, every binding, and the resolved profiles
pnpm check:brand-domains        # the domain family and the binding stay inside it
node ../sdkwork-specs/tools/materialize-topology-env.mjs --root . --oem-domain birdcoder.com
SDKWORK_OEM_DOMAIN=birdcoder.com pnpm workflow:materialize-client-env
```

`materialize-topology-env` composes the binding as the highest-precedence layer over
`etc/topology/`, so an OEM-owned key (`SDKWORK_OEM*`, `SDKWORK_DEPLOY_APPLICATION_*`) belongs in the
binding and nowhere else — a shared layer that still carries one fails the materializer. In the
resolved profile, `SDKWORK_OEM` is only the selected binding's provenance key, never a selection
input.

## Adding a customer, server, or domain

1. **A new customer deployment** — `pnpm workflow:oem:new --key <key> --label "<Name>"
   --primary-domain <base> --tenant <tenant> --org 0` scaffolds a staged binding; register that
   customer's deploy applications, record the returned anchors, then set `release.enabled: true`
   and materialize with `--oem-domain <primary-domain>`. The new base domain must already be
   registered in `sdkwork-specs` (`APP_RUNTIME_TOPOLOGY_NAMING.md` §9.3 and `host-registry.mjs`),
   because the web server and certificate registry resolve it.
2. **A new server for the shipped brand** — edit the lifecycle origins in
   `birdcoder/oem.json` and re-materialize; no generated file is edited by hand.
3. **A new brand domain** — add the base to `bases` in `../brand-domains.json` (order = fallback
   preference, own brand first) and run `pnpm workflow:align-brand-domains`, which reorders the
   deployment index and topology families.

A build selects exactly one binding by its `brand.primaryDomain` (`--oem-domain <domain>` or
`SDKWORK_OEM_DOMAIN`), never by key; `SDKWORK_OEM` records the resolved binding key as provenance
only. Switching domains re-materializes the canonical carrier paths and therefore the shipped
token. Archive one customer's artifact before selecting another.
