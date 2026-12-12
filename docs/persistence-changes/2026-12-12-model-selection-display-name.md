---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-12-model-selection-display-name

English | [中文](2026-12-12-model-selection-display-name.zh.md)

## Summary

The persisted model selection now carries the provider's display name for the chosen model, recorded so a conversation can name the model behind a reply without consulting the catalog.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Optional property added: a log written without the field folds unchanged, the field is not a route, and routing still reads only `provider` and `model`. No read path requires it, so the same version keeps reading older session logs.

<a id="verification"></a>
## Verification

`pnpm run verify-persistence-changes` classifies the transition as an optional property addition and accepts this record; `pnpm run typecheck` covers the fold, the projections that read the selection, and the client surfaces that display the name.

<a id="dev-note"></a>
## Dev Note

None.
