<!-- sdkwork-open-source-doc: v1 -->
# Security Policy — sdkwork-birdcoder2

## Supported Versions

Security fixes are published for the `main` branch and the latest released version of each published package or SDK.

## Reporting a Vulnerability

Report vulnerabilities privately through GitHub Security Advisories for this repository: https://github.com/sdkwork-ai/sdkwork-birdcoder2/security/advisories/new

Do not open a public issue for a vulnerability. Include affected version or commit, a reproduction, impact, and any suggested mitigation. Maintainers acknowledge reports within five business days and coordinate disclosure after a fix is available.

## Scope

- SDK generators, SDK runtime transports, authentication and token handling, credential storage, and release workflows in this repository.
- Generated SDK packages published from this repository.

## Handling Secrets

- Never commit access tokens, API keys, refresh tokens, private keys, local `.env` files, or machine-specific paths.
- Report leaked credentials immediately so they can be rotated and removed from history.
