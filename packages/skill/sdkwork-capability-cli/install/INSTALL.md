# Portable SDKWork Agent Skill

This folder is a self-contained Agent Skill bundle: the domain Skill and its
`sdkwork-capability` runtime are inside the same skill directory. It does not
need BirdCoder2, another running SDKWork application, or a global CLI install.

Requires Node.js 20 or newer.

## Install

```bash
node install.mjs --host codex
node install.mjs --host workbuddy
```

Use `--scope project` to install into the current workspace, or
`--destination PATH` for another Agent Skills root. Existing skills are kept;
pass `--force` only when you intend to replace the same-named skill.

You can also copy the skill folder (for example `multimodal-generations`)
directly into any Agent Skills `skills/` directory. Keep its `scripts/runtime/`
folder with it.

## Sign in without BirdCoder2

The first call without a local SDKWork session returns `auth-required`. Create
the skill runtime's own session with the deployment's public application access
token. The password is read from standard input, never argv:

```bash
node ".codex/skills/multimodal-generations/scripts/runtime/sdkwork-capability.mjs" login \
  --iam-base-url "$SDKWORK_CAPABILITY_IAM_BASE_URL" \
  --api-base-url "$SDKWORK_CAPABILITY_API_BASE_URL" \
  --app-access-token "$SDKWORK_CAPABILITY_APP_ACCESS_TOKEN" \
  --account "you@example.com" < password.txt
```

The public app access token is application-isolation material, not a user
session. User tokens are stored only in the runtime's own
`~/.sdkwork/capability/session.json` (mode 0600) and are never printed. Remove
temporary password files after use. The runtime refreshes its own session and
returns typed outcomes to the Skill.

## Hosts

Codex and WorkBuddy use the same skill folder. Host-specific differences are
limited to the installation root; there is no second copy of domain logic.
