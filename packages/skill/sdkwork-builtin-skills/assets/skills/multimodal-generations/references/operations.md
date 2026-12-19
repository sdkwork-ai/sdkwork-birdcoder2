# Existing Generation Operations

Use `scripts/manage.mjs` for an existing generation, its results, timeline, favorite flag, asset
catalog handoff, and cost estimate. Read this reference only when the request is not a new
generation. Send one JSON object on standard input with `action` and the fields below.

| User intent | `action` | Owning operation | Fields |
|---|---|---|---|
| List my generations | `generation.list` | `generations.list` | optional `cursor`, `pageSize` (1-100), `status`, `modality`, `operationType`, `q`, `conversationId` |
| Read a generation timeline | `generation.timeline` | `generations.timeline.list` | `generationId` (required), optional `cursor`, `pageSize` |
| Cancel a running generation | `generation.cancel` | `generations.cancel` | `generationId` (required), optional `reason` |
| Retry a failed or canceled generation | `generation.retry` | `generations.retry` | `generationId` (required), optional `reason` |
| Mark favorite or unfavorite | `generation.favorite` | `generations.favorite` | `generationId`, `favorite` (boolean, required) |
| Save one result to the asset catalog | `generation.saveToAssets` | `generations.results.saveToAssets` | `generationId`, `resultId`, optional `collectionId`, `title`, `tags` (string array) |
| Estimate credit cost before generating | `pricing.estimate` | `generations.pricing.estimate` | `modality` (required), optional `operationType`, `model`, `parameters` (object), `prompt` |

`idempotencyKey` is accepted by `generation.cancel`, `generation.retry`, `generation.favorite`,
and `generation.saveToAssets`; the script generates one when omitted. Reuse it only for a retry of
the same logical management action. Read actions and `pricing.estimate` reject `idempotencyKey`.

`generation.list` returns one page with `items` and `pageInfo`; pass `pageInfo.nextCursor` as the
next `cursor` only while `pageInfo.hasMore` is true. `generation.timeline` pages the same way.
`generation.favorite` carries a boolean, not a toggle. Saving to assets requires a returned
`resultId`; it never creates a new generation. An estimate is advisory: report `priced: false` and
its reason instead of inventing a price.

For `pricing.estimate`, `operationType` uses the same operation name as the creation routing table
(for example `avatar_video`, `motion_mimicry`, or `video_extend`).

`scripts/retrieve.mjs` stays the entry for waiting on one existing generation to settlement and
reading its results. Never start a new creation to refresh or inspect an existing one. All actions
operate only on generations owned by the signed-in account.
