---
name: birdcoder-modelscope-release
description: Use when asked to trigger, repair, or check the GitHub Release mirror to ModelScope, including when the user supplies ModelScope API authentication in the prompt.
---

# ModelScope release mirror

The standalone `.github/workflows/modelscope-sync.yml` workflow mirrors Desktop assets from a published GitHub Release. Its version input is optional: omission selects the latest non-draft `birdcoder-v*` Release. Dataset defaults to `vars.MODELSCOPE_DATASET` or `sdkwork/birdcoder`.

## Trigger with a token from the prompt

1. Treat the token as a credential, not as a version or dataset value. Never put it in a `workflow_dispatch` input, command argument, temporary file, commit, or response text.
2. Run `scripts/release/dispatch-modelscope-sync.ts` from the repository root and write the token to **stdin** with `--token-stdin`.
3. Pass only non-secret choices as arguments: `--version`, `--dataset`, `--channel`, `--targets`, `--dry-run`. Omit `--version` to mirror the latest published Release.

Example invocation shape:

```text
pnpm run release:mirror:modelscope -- --version <version> --dataset <owner/name> --token-stdin
```

The helper validates the inputs, sets `MODELSCOPE_API_TOKEN` through `gh secret set` using stdin, and then runs the workflow. The token does not enter the public run event. Use a `gh` login permitted to write repository secrets and run workflows.

Without a token in the prompt, do not ask for one in a workflow input. Either use the already stored secret (omit `--token-stdin`) or ask the user to supply the token if the repository has no credential.

## Report the result

The helper returns the workflow's run-list URL. Follow the new run with `gh run view`; a green run must stage the Release assets, upload them, and pass the published-link verification. A dry run stages only and does not need a token. Read the first failing step rather than assuming the upload succeeded from the dispatch response.

For workflow and verification details, read [the release matrix](../../../apps/desktop/docs/RELEASE_MATRIX.md).
