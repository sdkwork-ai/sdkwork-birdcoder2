---
description: "SDKWork model price-group picker: the 模型价格分组 row in the model list's detail panel and its pane, listing the account groups that can serve the previewed birdcoder model through the public CloudRouter open API and pinning the signed-in user's per-model group through the app API."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-model-price-group

English | [中文](README.zh.md)

## Summary

Pointing at a model in the composer's model list opens that model's detail panel. For the BirdCoder relay route this plugin adds 模型价格分组 to it: the row shows the account group (price tier) the previewed model currently uses, and pointing at the row opens a quick pick beside the panel that lists every group able to serve that model plus a "follow the default group" choice, so one click pins a group and closes the menu. Because the row describes the previewed model rather than the current selection, a group can be read and pinned for a model before it is chosen. A choice is written to the signed-in user's account through the SDKWork CloudRouter app API, so it survives restarts and applies to every client of that account. Phones and tablets have no hover, so they show the row in the root model menu for the current selection and pick through the full pane.

Every group carries a 倍率 (sale multiplier): what a caller on that group pays relative to the catalog price, `×1.0` being list price. The row prints the effective one after the group name, and every item of the quick pick prints its own in a right-aligned column, so the groups can be compared before one is chosen. The number comes from the open API's `saleMultiplier` on each group row, formatted to one decimal — the same convention the console uses. The "follow the default group" row quotes the multiplier of the group the account default resolves to, since that is where the choice lands; a group the catalog did not price shows no number rather than a made-up `×1.0`.

Only the `birdcoder` provider renders the row: other providers have no CloudRouter account-group answer for their models.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>

## Use this package

The plugin mounts as the web-app `ui-sdkwork-model-price-group` row. Open the composer's model menu, drill into 模型, and point at a `birdcoder` model: 模型价格分组 appears at the foot of the detail panel with the model's current group in the value cell. Point at the row and the group list opens beside the panel: click a group to pin it, or click 跟随默认分组 to clear the per-model rule and inherit the account-level default. Clicking the row instead drills into the full pane, which offers the same choice and keeps its own retry when the read fails.

The list comes from the public open API (`GET /v1/models/{model}/groups`, generated client `client.models.groups.list(model)`); the current rule comes from `GET /app/v3/api/ai/routing/model_group_defaults`, and a choice is written with `PUT /app/v3/api/ai/routing/model_group_defaults` using a `model` scope. The model id is the relay catalog key the harness uses on the wire (`<vendor>/<modelId>`), which is also the CloudRouter catalog key.

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/client/index.ts` — registers the dictionaries, constructs the app-api adapter, and contributes the row to `conversation.input.model.details` (id `model-price-group`) and the quick pick to `conversation.input.model.detail.flyout` (key `model-price-group`). Both receive the same injected face, so the row and the picker never disagree.
- `src/client/model-price-groups.ts` — the adapter and its snapshot store. It constructs the generated CloudRouter **open** client (public `models.groups.list`) and **app** client (user rules) from the active `env` origin and the shared IAM token manager, loads the model's groups and the user's rules in parallel, derives the explicit `model` rule at the list head, and writes a one-element list (or an empty list to clear) through the app client. Loads are generation-guarded: a model switch drops the previous result.
- `src/client/selection.ts` — reads the Session's shared `modelSelection` projection and answers only for the `birdcoder` provider.
- `src/client/ModelPriceGroupRow.tsx` — the detail-panel row. It marks itself `data-model-flyout` so pointing at it opens the quick pick, shows the pinned group, otherwise the effective default the app-api reports as `selected`, otherwise the neutral "default" caption, and reads the model's groups only after the pointer has dwelt on the row, so sweeping the list costs no requests. The value cell and the chevron stay on the row's trailing edge on one line; a group name longer than the cell ellipsizes there and keeps its full text as the cell's `title` and in the pick.
- `src/client/ModelPriceGroupPane.tsx` — the quick pick. Every row is a `menuitemradio`, so the picker's focus handling applies unchanged; a choice saves and then dismisses the menu, and a rejected write keeps the list open with the reason, reported through the menu host's toast.

The CloudRouter database stores one scope as an ordered list (`ai_user_account_group_route`, `priority` ascending), so one model can carry several groups for failover; this picker's single choice is the head of that list, and clearing it removes the model-scope rows only.

## Build

```sh
pnpm --filter @deepseek-ai/dsh-client-ui-sdkwork-model-price-group bundle
```

<a id="model-experience"></a>

## Model Experience

None, as the picker only reads the group list from the public open API and the user's routing preference from the app API; it registers no prompt section, tool, or session event and never participates in a provider request.

#### KV Cache effect

None; the chosen account group changes which upstream pool serves the model, not the request body or prompt prefix.

<a id="known-limitations-and-deferred-work"></a>

## Known Limitations and Deferred Work

- A signed-in IAM session is required: the app API is the user-scoped surface, and the row reports the rejection to the menu host when the session is missing or expired.
- Only the `birdcoder` provider renders the entry. Relay models reached through another provider keep the account-level default with no in-menu override.
- Choosing a group replaces the model scope's whole ordered list with that one group; a failover list configured elsewhere survives only until this picker writes the model's rule.
- The model id must be present in the CloudRouter catalog and reachable for the caller's credential. A relay catalog key the router does not know, or one the public open API cannot route for this credential, fails the read with `model not found` instead of listing the account-wide groups.
- The picker does not create or edit groups; grouping, pricing plans, and pool membership stay operator-managed in the CloudRouter console.
