import { fileURLToPath } from 'node:url'

const src = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url))

/**
 * Workspace source aliases for the web Vite shell. Package exports aim at lib/
 * for Node consumers; the browser bundle compiles src/ so CSS stays on Vite's
 * pipeline. Keep replacement paths in sync with the package entry they shadow.
 */
export const WEB_SOURCE_ALIASES = [
  { find: /^node:module$/, replacement: src('./src/node-module-stub.ts') },
  { find: /^@deepseek-ai\/dsh-client-web$/, replacement: src('../../packages/client/web/src/boot.ts') },
  // The desktop boot gate applies Host index-injection rows through the
  // package's ./injections subpath; the bare name aliases to boot.ts only, so
  // the interpreter needs its own row to stay on Vite's src/ pipeline.
  { find: /^@deepseek-ai\/dsh-client-web\/injections$/, replacement: src('../../packages/client/web/src/apply-injections.ts') },
  { find: /^@deepseek-ai\/dsh-client-ui-renderer\/client$/, replacement: src('../../packages/client/ui-renderer/src/client/index.ts') },
  { find: /^@deepseek-ai\/dsh-client-ui-slots$/, replacement: src('../../packages/client/ui-slots/src/client/index.ts') },
  { find: /^@deepseek-ai\/dsh-client-ui-primitives$/, replacement: src('../../packages/client/ui-primitives/src/client/index.ts') },
  // The seed table imports these three through their package `/client` subpath
  // (the Client build face), while the bare-name entries above only shadow the
  // package root. Both point at the same source file, so the source plane stays
  // one module; without the subpath rows Vite resolves the bare specifier with a
  // `/client` suffix and fails outright (no node_modules link backs it: the seed
  // imports are not package dependencies).
  { find: /^@deepseek-ai\/dsh-client-ui-slots\/client$/, replacement: src('../../packages/client/ui-slots/src/client/index.ts') },
  { find: /^@deepseek-ai\/dsh-client-ui-primitives\/client$/, replacement: src('../../packages/client/ui-primitives/src/client/index.ts') },
  { find: /^@deepseek-ai\/dsh-client-ui-dockkit\/client$/, replacement: src('../../packages/client/ui-dockkit/src/client/index.ts') },
  // NOTE: no alias for '@deepseek-ai/dsh-client-ui-attachment' — its bare name
  // equals the plugin's loader name, and the loader's import() resolves the
  // static seed first. Seeding/aliasing the bare name would shadow the dynamic
  // client bundle (lib/client.js) with the no-op host half (src/index.ts), so
  // the attachment slots never register and uploads never display. The plugin
  // must stay a dynamic graph row (an upstream change).
  { find: /^@deepseek-ai\/dsh-client-modules\/client$/, replacement: src('../../packages/client/modules/src/client/index.ts') },
  // The seed table imports the IAM token manager through its package subpath;
  // the emitted lib half imports @sdkwork/sdk-common, whose package entry
  // points at a dist build that only exists in the sibling's own checkout.
  // The sibling SDKWorks carry no dist on the release runner, so both the
  // subpath and the sdk-common package resolve to their pinned sources here.
  { find: /^@deepseek-ai\/dsh-client-ui-sdkwork-iam\/sdkwork-global-token-manager$/, replacement: src('../../packages/client/ui-sdkwork-iam/src/sdkwork-global-token-manager.ts') },
  // The seed table imports the settings-menu sdkwork icons through its package
  // subpath; the shell compiles the TSX source so the glyphs stay in Vite's
  // pipeline (the package exports target lib/ for Node consumers).
  { find: /^@deepseek-ai\/dsh-client-ui-sdkwork-settings-menu\/sdkwork-icons$/, replacement: src('../../packages/client/ui-sdkwork-settings-menu/src/client/sdkwork-icons.tsx') },
  // The seed table imports the fork rail tooltip through its package subpath;
  // the shell compiles the TSX source so its CSS module stays on Vite's
  // pipeline (the package exports target lib/ for Node consumers).
  { find: /^@deepseek-ai\/dsh-client-ui-sdkwork-app-modes\/sdkwork-rail-tooltip$/, replacement: src('../../packages/client/ui-sdkwork-app-modes/src/client/RailTooltip.tsx') },
  { find: /^@sdkwork\/sdk-common$/, replacement: src('../../../sdkwork-sdk-commons/sdkwork-sdk-common-typescript/src/index.ts') },
  // sdk-common imports `@sdkwork/utils/id`, and that sibling checkout's own
  // node_modules is not part of this workspace: its links may be stale or
  // absent when the sibling is not fully installed. tsconfig.base.json already
  // pins every `@sdkwork/utils` entry point to the sibling source tree, so the
  // shell resolves the same files instead of relying on the sibling install.
  // The bare name is also the subpath prefix Vite matches before appending the
  // remainder, which keeps `@sdkwork/utils/<module>` on the source plane.
  { find: '@sdkwork/utils', replacement: src('../../../sdkwork-utils/packages/sdkwork-utils-typescript/src') },
] as const
