---
description: "Host provisioning of the BirdCoder relay from the signed-in SDKWork IAM session: mirrors the session token into the relay credential, declares the llm-pi-ai profile, and removes only those writes on sign-out."
kind: "package-reference"
---

# @deepseek-ai/dsh-birdcoder-account

English | [中文](README.zh.md)

## Summary

`dsh-birdcoder-account` turns a signed-in SDKWork IAM session into a ready-to-use BirdCoder relay. BirdCoder accepts the IAM `authToken` as its API key on its OpenAI-compatible `/v1` face, so a signed-in user needs no separate credential. The plugin reads that token from the credentials the session reaches the Host through, stores it under `BIRDCODER_API_KEY`, and declares the `birdcoder` profile over `openai-completions` when settings have none. Sign-out removes only the writes this plugin made and restores the previous default model.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

The plugin needs the `credentials` service and the `settings` service; it uses `llm` and `agentDefaultModel` when the composition mounts them. It is a no-op when no session source exists, which is the signed-out posture. A browser-only launch has no session file, so the client mirrors the signed-in token into the `sessionCredentialRef` reference instead; the desktop shell's files remain the source for a launch with no client.

The Web/Desktop bundle ships the same `birdcoder` profile and sets `agent-default-model` to `birdcoder` / `deepseek/deepseek-v4-pro` (the DeepSeek entry the relay catalog leads with), so BirdCoder is the picker's first provider group and a fresh session's default before sign-in. The plugin then supplies the signed-in credential. Its own profile declaration and default-model switch remain for compositions that do not ship those rows.

```yaml
- id: birdcoder-account
  name: '@deepseek-ai/dsh-birdcoder-account'
  config:
    # Defaults shown; omit them unless the deployment relocates the files.
    sessionFile: /home/user/.birdcoder/iam/session.json
    relaySessionFile: /home/user/.birdcoder/iam/relay-session.json
    stateFile: /home/user/.birdcoder/iam/birdcoder-account.json
    credentialRef: BIRDCODER_API_KEY
    sessionCredentialRef: BIRDCODER_AUTH_TOKEN
    settingsNs: llm-pi-ai
    pollIntervalMs: 2000
    # Opt-in operator-authored front-end model surface projected onto the relay catalog.
    modelCatalogEnabled: false
    modelCatalogEndpoint: https://api.birdcoder.com/app/v3/api/ai/frontend_config
    # Empty means frontend-model-config.json beside the session (shell projection).
    modelCatalogDocumentFile: ""
    modelCatalogChannelCode: llm
    modelCatalogPollIntervalMs: 300000
    modelCatalogTimeoutMs: 10000
    modelCatalogAuthToken: ""
    modelCatalogAccessToken: ""
    # Modality surface requested for organization providers; default `text` is LLM chat.
    modelProviderConfigModality: text
```

`sessionFile` defaults to `<DSH_HOME>/iam/session.json`, `relaySessionFile` to `relay-session.json` beside it, `stateFile` to `birdcoder-account.json` beside it, `credentialRef` to `BIRDCODER_API_KEY`, `sessionCredentialRef` to `BIRDCODER_AUTH_TOKEN`, and `settingsNs` to the bundled `llm-pi-ai` entry. `pollIntervalMs: 0` disables polling and leaves the mount-time reconciliation plus the credential-event reconciliation. The `modelCatalog*` fields control the remote surface described below; it is disabled by default so the local `birdcoder` route keeps the complete build-time seed, and a deployment opts in with `modelCatalogEnabled: true`.

### Signed-in behavior

On each reconciliation the plugin reads both session sources — the Host-readable relay projection (falling back to the durable session file when a writer left it in plaintext) and the `sessionCredentialRef` reference a browser client writes — and uses the client reference when both carry a token, because the client is the renderer session the user is actually holding. It then:

- **Mirrors the token** into `credentialRef` when the reference is unconfigured, or when the value there is the token this plugin wrote for the previous session. A different value is a user's API key and is left untouched.
- **Declares the profile** `{ providers: { birdcoder: { api: 'openai-completions', apiKeyEnv } } }` in `settingsNs` when that section has no BirdCoder profile. The OpenAI-compatible face is the one that resolves a non-`sk-` bearer value as an IAM auth token; BirdCoder's Anthropic face accepts API keys only. A profile that already exists — including the one the bundle ships — is never edited or removed.
- **Selects a relay default** when the current default is the unauthenticated `deepseek-official` route and no other provider resolves a configured credential: it saves the first BirdCoder model, preferring a `deepseek` id. This is the fallback for a composition that does not ship the bundle's BirdCoder default; a default the user already moved to another provider is left alone.

### Sign-out behavior

The marker beside the session records which writes belong to this plugin. When the session disappears, the plugin removes the mirrored credential, removes the provider profile only while it still equals the declared shape, keeps a user-stored key and its profile, and restores the previous default selection when the current one is still the BirdCoder selection it saved. A malformed session file is not a sign-out: the last state is kept so a transient read cannot drop a live credential.

<a id="understand-the-implementation"></a>
## Understand the implementation

The plugin owns no Cordis service. It creates one controller in `apply`, which reconciles the session sources on mount, on the poll interval, and immediately when the client writes the `sessionCredentialRef` reference; overlapping reconciliations are serialized, and it stops on fiber disposal. The controller receives the credential and settings seams as narrow ports, so its regression suite drives it without a Loader. The session and marker readers live in `src/session.ts`; the token is hashed with SHA-256 before the marker records it, so the marker never contains the secret.

The desktop shell encrypts `<DSH_HOME>/iam/session.json` with the operating system's secret store where one exists, and a Host child process cannot decrypt that. The shell therefore also writes `<DSH_HOME>/iam/relay-session.json`, a plaintext projection carrying only the `authToken` the relay consumes; the access and refresh tokens stay in the encrypted durable file. The projection is written and removed with the durable session and refreshed at shell startup, so a session restored from an older build also reaches the Host. A headless writer that leaves the full session in plaintext needs no projection, and the reader accepts it.

A launch with no desktop shell — the browser product, or a deployment that ships the web app without the Electron shell — has neither file. There the mounted client keeps `BIRDCODER_AUTH_TOKEN` in step with the session it holds: it writes the `authToken` on a committed sign-in and unsets it on sign-out. The reference is a session source, not the relay key, so the user's own key at `BIRDCODER_API_KEY` always wins and this plugin only ever removes the key it mirrored itself.

Polling is deliberate: the desktop shell writes the session atomically, and a small `stat`-free re-read per interval is cheaper to own than a cross-platform watcher whose teardown must be exact. The interval bounds how long after a shell-written login the relay becomes available and how long after sign-out it goes away; the client reference path is event-driven and needs no poll.

The token comes from the desktop shell's plaintext projection beside its encrypted durable session, or from the `BIRDCODER_AUTH_TOKEN` reference a browser client writes through the Host credential plane. The Models page then shows a configured provider and its models, model discovery and dispatch authenticate with the token, and a user-stored key always wins.

<a id="model-experience"></a>
## Model Experience

None, as the package configures relay credentials and provider settings; it adds no prompt section, tool, or session content.

#### KV Cache effect

No prompt bytes change. When the plugin selects the BirdCoder default, the next request targets a different provider route, so provider-side prefix reuse does not carry across that switch.

### Remote front-end model surface

By default the relay uses only the build-time seed projected from the sdkwork-models catalog. A deployment may opt in with `modelCatalogEnabled: true` to let operators author which catalog models each product surface exposes in the models backend (`/admin/model/frontend`); the plugin then projects that document onto the relay catalog: the visible models of the `llm` surface become the ordered allow-list, a model a vendor retired disappears from the picker, and a model published after this build appears as a minimal relay entry instead of waiting for a release. The web app's default `llm` surface carries only three initialization models, so applying it by default would shrink the local BirdCoder picker to those three; keep the default unless the deployment authors the harness surface explicitly.

With the remote surface enabled, the document is read from the first source available:

1. `<DSH_HOME>/iam/frontend-model-config.json` — the desktop shell fetches the app-api document with the IAM session's dual tokens and projects it here, so no token ever reaches the Host child process;
2. the app-api `GET /app/v3/api/ai/frontend_config` directly, when this process can read a complete (plaintext) session or the deployment provisions `modelCatalogAuthToken` / `modelCatalogAccessToken`;
3. the build-time seed, when neither is reachable.

A refresh never wipes the last known surface while a session exists: an unreachable endpoint, a rejected credential, or an invalid document keeps the previous exposure, and the seed is the final offline fallback. While signed out, the loader ignores and removes any cached exposure or shell projection, withdraws a previously published policy on the first refresh, and lists every model of the build-time seed projected from the sdkwork-models catalog. The loader persists the last accepted document beside the account marker, bounds document sizes, validates the shape, honours `ETag`/304, times out, retries transient failures, and re-publishes on `llm/adapters-updated` so load order cannot lose a policy published before the adapter mounted. A changed exposure emits `llm/models-updated`, so the Models page and open pickers reload without a restart. An empty or disabled `llm` surface is an explicit empty exposure, not a fallback to the seed.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Clearing the mirrored key does not opt out** — while the session is live, a reconciliation that finds the relay reference empty mirrors the token again. Store a different API key to override it; signing out is what removes this plugin's mirrored value.
- **The declared profile uses OpenAI Chat Completions** — the login token authenticates on BirdCoder's `/v1` face. A user who wants the Anthropic face stores a relay API key and edits the profile's protocol; the login token does not authenticate there.
- **Model discovery depends on the deployment** — the relay route's `GET /v1/models` (the OpenAI-compatible Cloud Router open API) authenticates the login token as well as a gateway API key, so a signed-in user can fetch the endpoint's current list from the Models page. A deployment whose gateway accepts API keys only leaves the shipped relay seed in place until a key is stored or models are added by hand.
- **Shell-written sessions reach the Host on the poll** — a login or sign-out whose only source is the desktop file mirror arrives on the next interval (two seconds by default); the client-mirrored reference path reconciles on the write itself.
- **Credential detection is reference-based** — the default-model switch checks each configured provider profile's `apiKeyEnv`; a provider that authenticates through provider-native ambient discovery without naming a reference is not detected as authenticated.
- **Without the shipped profile, the declaration is a user-settings write** — a deployment that does not ship the bundle profile and makes the settings document read-only keeps the mirrored credential but gets no provider profile.

<a id="dev-note"></a>
### Dev Note

The [BirdCoder relay routes](../../llm/llm-pi-ai/src/relay.ts) own the endpoint and seed catalog; this package only supplies the credential and profile a signed-in session makes possible.

### Remote organization model providers

The plugin also loads the organization-scoped model-provider document from the Cloud Router app-api (`GET /app/v3/api/ai/model_provider_config`, through the generated `@sdkwork/cloudrouter-app-sdk` client) and registers every enabled upstream provider as a local `ctx.piAiProviders` route. The organization administrator chooses whether the document publishes one organization-pool provider (whose provider id is the organization id, routed through the default account pool with no upstream binding) or one provider per enabled upstream with its own protocol face and model list loaded from the upstream's `/v1/models` catalog. Each provider carries its own organization-scoped `ok-<upstream_id>-<secret>` API key; the Host stores it under a provider-specific credential reference before registering the route (`ok-0-` for the organization pool, `ok-<supplier_id>-` for a per-upstream route), so one upstream's credential never authenticates another. Organization providers register under a separate `sdkwork-org-` route namespace, so they appear alongside the app's own `birdcoder` provider without replacing it or any local profile even when a provider code matches; organization routes and their stored keys are withdrawn when the document removes them or when the session signs out, while local routes stay registered. All organization routes call the configured gateway origin (`https://api.birdcoder.com` by default) on its `/v1` or `/anthropic` face, with Cloud Router routing the configured upstream accounts through each provider's `ok-` key.

Only an `ORGANIZATION` login requests, loads, or caches this document: a `TENANT` login makes no app-api request, ignores the persisted cache, and removes any remote providers, while the Cloud Router endpoint rejects it with `40304`. The request carries `modality=text` by default so organization providers list LLM chat models rather than every image, video, audio, and music model the upstream catalog holds; `modelProviderConfigModality` selects another modality (`image`, `video`, `audio`, `music`, or `all` to omit the filter), and the Cloud Router API filters the catalog and explicit model lists to the requested surface. The document is read from the desktop shell projection (`$DSH_HOME/iam/model-provider-config.json`) first, then from the app-api with the session's dual tokens. The projection, relay credential file, and cache carry the complete login scope (`loginScope`, tenant, organization, user, and session id) plus the requested modality: switching to `TENANT`, another organization, another user, another session, or another modality invalidates the applied providers and cache immediately, and a stale in-flight response is discarded. A watcher (`modelProviderConfigIdentityPollIntervalMs`, default 2 seconds) detects those switches and projection rewrites without waiting for the refresh poll. Within one unchanged scope a refresh applies only when the content `version` changed and `updatedAt` did not move backwards, so a stale server response or an offline launch keeps that scope's last known providers. Configure `modelProviderConfigEnabled`, `modelProviderConfigEndpoint`, `modelProviderConfigDocumentFile`, `modelProviderConfigPollIntervalMs`, `modelProviderConfigIdentityPollIntervalMs`, `modelProviderConfigTimeoutMs`, `modelProviderConfigModality`, `modelProviderConfigAuthToken`, and `modelProviderConfigAccessToken` to override the defaults.
