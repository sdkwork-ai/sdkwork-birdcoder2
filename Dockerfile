# syntax=docker/dockerfile:1.7

FROM node:22.20-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
ENV CI=true
# The container ships CLI/Web artifacts, not the desktop Electron runtime.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
WORKDIR /src

# The packed vendor closure carries @larksuite/cli, whose postinstall
# (`node scripts/install.js`) downloads and extracts its platform binary with
# curl + tar. None of those are build-time tools of this repository, so the
# slim base image has no curl, and Node talks TLS through its own bundled CA
# store, which means npm alone never needed /etc/ssl/certs — curl does:
#   spawnSync curl ENOENT            (no curl)
#   curl: (77) error setting certificate file: /etc/ssl/certs/ca-certificates.crt
RUN apt-get update \
  && apt-get install --no-install-recommends --yes \
    g++ make python3 git curl ca-certificates tar gzip \
  && rm -rf /var/lib/apt/lists/*
# pnpm 12's package carries a native launcher instead of `bin/pnpm.cjs`, so
# corepack's generated shim cannot run it; install the package manager with npm
# the way the runtime stage does.
RUN npm install --global --no-audit --no-fund pnpm@12.29.0
# node:22 ships npm 10, whose arborist crashes resolving this peer-heavy
# root tarball set ("Cannot read properties of null (reading 'edgesOut')");
# npm 11 builds the same tree (verified against the packed set on Linux).
RUN npm install --global --no-audit --no-fund npm@11.15.0

# SDKWork ecosystem siblings are pnpm workspace members (pnpm-workspace.yaml)
# consumed as raw source. CI provides them through the sdkwork-ecosystem
# buildx named context (the workspace root that also contains the checked-out
# repository); they must sit at /sdkwork-* so the ../sdkwork-* workspace globs
# resolve from /src exactly as on a developer machine.
COPY --from=sdkwork-ecosystem sdkwork-utils /sdkwork-utils
COPY --from=sdkwork-ecosystem sdkwork-sdk-commons /sdkwork-sdk-commons
COPY --from=sdkwork-ecosystem sdkwork-app-topology /sdkwork-app-topology
COPY --from=sdkwork-ecosystem sdkwork-account /sdkwork-account
COPY --from=sdkwork-ecosystem sdkwork-messaging /sdkwork-messaging
COPY --from=sdkwork-ecosystem sdkwork-partner /sdkwork-partner
COPY --from=sdkwork-ecosystem sdkwork-payment /sdkwork-payment
COPY --from=sdkwork-ecosystem sdkwork-catalog /sdkwork-catalog
COPY --from=sdkwork-ecosystem sdkwork-documents /sdkwork-documents
COPY --from=sdkwork-ecosystem sdkwork-appbase /sdkwork-appbase
COPY --from=sdkwork-ecosystem sdkwork-ui /sdkwork-ui
COPY --from=sdkwork-ecosystem sdkwork-core /sdkwork-core
COPY --from=sdkwork-ecosystem sdkwork-iam /sdkwork-iam
COPY --from=sdkwork-ecosystem sdkwork-appstore /sdkwork-appstore
COPY --from=sdkwork-ecosystem sdkwork-membership /sdkwork-membership
COPY --from=sdkwork-ecosystem sdkwork-cloudrouter /sdkwork-cloudrouter
COPY --from=sdkwork-ecosystem sdkwork-aiot /sdkwork-aiot
COPY --from=sdkwork-ecosystem sdkwork-models /sdkwork-models
COPY --from=sdkwork-ecosystem sdkwork-order /sdkwork-order
COPY --from=sdkwork-ecosystem sdkwork-promotion /sdkwork-promotion
COPY --from=sdkwork-ecosystem sdkwork-knowledgebase /sdkwork-knowledgebase
COPY --from=sdkwork-ecosystem sdkwork-drive /sdkwork-drive
COPY --from=sdkwork-ecosystem sdkwork-course /sdkwork-course
COPY --from=sdkwork-ecosystem sdkwork-comments /sdkwork-comments
COPY --from=sdkwork-ecosystem sdkwork-mcp /sdkwork-mcp
COPY --from=sdkwork-ecosystem sdkwork-plugins /sdkwork-plugins
COPY --from=sdkwork-ecosystem sdkwork-skills /sdkwork-skills
COPY --from=sdkwork-ecosystem sdkwork-generations /sdkwork-generations
COPY --from=sdkwork-ecosystem sdkwork-community /sdkwork-community
COPY --from=sdkwork-ecosystem sdkwork-company /sdkwork-company
COPY --from=sdkwork-ecosystem sdkwork-memory /sdkwork-memory
COPY --from=sdkwork-ecosystem sdkwork-prompts /sdkwork-prompts
COPY --from=sdkwork-ecosystem sdkwork-voice /sdkwork-voice
COPY --from=sdkwork-ecosystem sdkwork-feeds /sdkwork-feeds
COPY --from=sdkwork-ecosystem sdkwork-assets /sdkwork-assets
COPY --from=sdkwork-ecosystem sdkwork-agents /sdkwork-agents
COPY --from=sdkwork-ecosystem sdkwork-deployments /sdkwork-deployments
COPY --from=sdkwork-ecosystem sdkwork-shop /sdkwork-shop
COPY --from=sdkwork-ecosystem sdkwork-inventory /sdkwork-inventory
COPY --from=sdkwork-ecosystem sdkwork-search /sdkwork-search
COPY --from=sdkwork-ecosystem sdkwork-collections /sdkwork-collections

# The workspace install and build run on the CI runner (they are proven
# there; a fresh pnpm install inside this image no-ops and leaves no
# node_modules — see the sibling-checkout Agent Note). The prebuilt named
# context is a .dockerignore-free copy of the repository with node_modules
# and lib/ already produced, so this stage only assembles the release
# tarballs.
COPY --from=prebuilt . /src/

# The release pack reads the commit the client build record names; the build
# context carries no `.git` (`.dockerignore` drops it), so CI supplies the
# exact revision instead of letting the record fall back to a Git probe.
ARG DSH_CLIENT_COMMIT_HASH
ENV DSH_CLIENT_COMMIT_HASH=${DSH_CLIENT_COMMIT_HASH}

# This stage only assembles tarballs from the tree the runner already built,
# but `pnpm run` first verifies the installed tree and installs when it looks
# stale — and inside the image it always does, because `node_modules` was
# copied here from the runner's checkout. That install runs this repository's
# postinstall, which rebuilds the assistant client bundle with whatever public
# environment the image inherited (never the official artifact profile the
# runner built), and `release:pack` then refuses the result:
# `client artifacts differ from .dsh-build/client-build-environment.json`
# (0.2.2-rc.3 container lanes). `--config.verify-deps-before-run=false` is the
# setting that install consults; it has to be passed on each invocation because
# pnpm 11 reads this key from the command line, not from `.npmrc`.
#
# Install the same tarballs verified by the npm release workflow into an
# ordinary consumer. npm resolves the Landlock entry's matching public platform
# package; pnpm deploy cannot materialize the profile's bare plugins and
# workspace peer dependencies as a complete standalone runtime.
RUN mkdir -p /packs/dsh /packs/vendor /packs/landlock \
  && pnpm --config.verify-deps-before-run=false run release:pack --family dsh --out /packs/dsh \
  && pnpm --config.verify-deps-before-run=false run release:pack:fork-plugins --out /packs/dsh \
  && pnpm --config.verify-deps-before-run=false run release:pack --family vendor --out /packs/vendor \
  && pnpm --config.verify-deps-before-run=false --dir native/system run build:ts \
  && node native/system/scripts/pack-release.mjs /packs/landlock --current-platform-only

# The runtime install requests the members this platform accepts instead of the
# whole pack set. Some members ship a native provider for one target only and
# say so in their manifest (`"os": ["darwin"]`); npm refuses a direct request for
# a foreign-platform package with EBADPLATFORM, which aborts the install and
# takes every package installable beside it with it. An image built for one
# platform can never host those members, so they stay packed and published for
# the platforms that can — the selection here decides what the image asks for,
# not what the release contains.
RUN packs="$(pnpm --config.verify-deps-before-run=false exec tsx scripts/release/platform-packs.ts /packs/dsh /packs/vendor /packs/landlock)" \
  && mkdir /runtime \
  && cd /runtime \
  && npm init --yes \
  && npm install --no-audit --no-fund --package-lock=false $packs --legacy-peer-deps \
  && node --input-type=module -e "import { accessSync, constants } from 'node:fs'; import { launcherPath } from '@deepseek-ai/node-addon-system/landlock-run'; accessSync(launcherPath(), constants.X_OK)" \
  && node node_modules/@deepseek-ai/dsh/lib/bin.js --version

FROM node:22.20-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV DSH_HOME=/data
ENV DSH_WEB_HOST=0.0.0.0
ENV DSH_WEB_PORT=4080
ENV DSH_ALLOW_NON_LOOPBACK=1
ENV DSH_TELEMETRY_DISABLED=1
ENV DSH_PERMISSION_MODE=workspace-write
# Hardened Compose mounts /tmp with noexec. Load the Node-internals helper from
# its installed package path instead of copying its native addon there.
ENV NARB_DISABLE_NATIVE_CACHE=1
ENV PNPM_HOME=/data/.local/share/pnpm
ENV XDG_CACHE_HOME=/data/.cache
ENV XDG_DATA_HOME=/data/.local/share
ENV NPM_CONFIG_CACHE=/data/.cache/npm
ENV TMPDIR=/tmp
ENV PATH=${PNPM_HOME}:${PATH}

RUN apt-get update \
  && apt-get install --no-install-recommends --yes bash bubblewrap ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && npm install --global --no-audit --no-fund pnpm@12.29.0 \
  && pnpm --version \
  && groupadd --gid 10001 dsh \
  && useradd --uid 10001 --gid 10001 --create-home --home-dir /home/dsh --shell /bin/bash dsh \
  && mkdir -p /data/.cache/npm /data/.local/share/pnpm /workspace /tmp \
  && chown -R 10001:10001 /data /workspace /tmp /home/dsh

COPY --from=build --chown=10001:10001 /runtime /opt/dsh
COPY --chown=10001:10001 deployments/docker-entrypoint.mjs /usr/local/bin/dsh-entrypoint.mjs

WORKDIR /workspace
USER 10001:10001
EXPOSE 4080

# The Web profile mounts the index behind one-time-token auth, so an
# unauthenticated GET / answers 401 once the server is up. The healthcheck is a
# liveness probe, not an auth check: any HTTP response (< 500) proves the
# server is serving; a refused connection or 5xx keeps it unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=2400s --retries=10 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4080/').then(r => process.exit(r.status < 500 ? 0 : 1)).catch(() => process.exit(1))"]

ENTRYPOINT ["node", "/usr/local/bin/dsh-entrypoint.mjs"]
