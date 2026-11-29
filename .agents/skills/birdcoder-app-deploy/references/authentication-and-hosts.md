# Authentication and host compatibility

This skill runs inside BirdCoder. It uses the IAM session the app already holds;
it never asks for a password, token or second login, and it stores no
credentials of its own. The portable path for agents without
`sdkwork_deploy_app` is the `sdkwork-app-deployments` skill, which authenticates
the same IAM account through its CLI session.

## Login states in BirdCoder

| State | What the skill sees | What to do |
|---|---|---|
| Signed in | the tool runs; the card identifies the publishing account | proceed |
| Signed out | `ok: false`, stage `signedOut`, code `SIGNED_OUT`; the app's sign-in surface opens | sign in in the app, then retry the same request |
| IAM session expired | the relay rejects the operation, typically `signedOut` or an unauthorized problem | the app re-authenticates; retry after signing in |
| No connected client | `ok: false`, code `NO_CLIENT` (terminal-only Session) | open the Session in the BirdCoder desktop/web app, or use the portable skill |
| Signed in as another tenant | the app resolves the account's tenant; operations fail with a platform authorization problem | switch account in the app; do not try a second credential |

Login persistence is owned by BirdCoder: the app keeps the IAM session and
re-derives deploy clients from it. This skill does not read, write, refresh or
cache tokens, and it never sends a password through the conversation. A reload
of the app does not require a second login; an IAM sign-out or expiry does.

## What to report

- signed out: say the app needs a sign-in and that the request was not sent;
- no connected client: say the operation needs the BirdCoder app, not a
  terminal-only Session;
- expired mid-operation: report the stage, ask the user to sign in, and retry
  the one request;
- never claim an operation ran under a different account than the card reports.

## Other agents

Codex, Claude Code, WorkBuddy, terminal shells and CI have no
`sdkwork_deploy_app` relay. Use the portable `sdkwork-app-deployments` skill:

- it logs in once per profile (`run.mjs login --password-stdin`) and caches the
  session at `~/.sdkwork/agent-skills/<profile>.json` (mode `0600`); run that
  command in the user's terminal, not through an agent's stdin pipe; keep the
  same profile on later calls (`SDKWORK_DEPLOY_PROFILE` or `--profile`);
- `api`/`upload` refresh the saved session within 60 seconds of expiry;
- a 401 or failed refresh is a stop-and-login condition;
- CI can inject `SDKWORK_AUTH_TOKEN` + `SDKWORK_ACCESS_TOKEN` instead of a
  session file;
- the same OS user shares the cached session across those agents, so one login
  serves all of them.

Do not attempt to emulate this tool's browser relay from a terminal, and do not
ask another host for a BirdCoder password. The two paths use the same IAM
account but different credential carriers.
