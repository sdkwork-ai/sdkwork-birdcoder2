# Extensions

English | [中文](extensions.zh.md)

The extensions subsystem lets an agent define versioned Cordis packages, run their host and browser halves, and query approved runtime metadata before writing code. Package lifecycle and sandbox behavior belong to the [`packages/extensions`](../../packages/extensions/README.md) package group.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxcordisinspect--cordisinspectregistryservice"></a>

### `ctx.cordisInspect` — `CordisInspectRegistryService`

Registry and cross-page router behind the model-facing inspection tool.

```ts cordis-catalog
/**
 * Register one Host provider.
 * @param registration - manifest and local query handler.
 * @returns idempotent disposer.
 */
register(registration: HostCordisInspectProviderRegistration): () => void

/**
 * Replace the mirrored Client provider directory.
 * @param providers - complete Client manifest snapshot.
 */
syncClientManifest(providers: readonly CordisInspectProviderManifest[]): void

/**
 * Return the complete known Host and Client provider directory.
 * @returns Host providers followed by the Client providers.
 */
list(): CordisInspectProviderView[]

/**
 * Execute one provider query on its owning platform.
 * @param platform - Host or Client runtime.
 * @param providerId - provider selected from {@link list}.
 * @param methodName - declared method name.
 * @param input - optional lossless JSON input.
 * @param agent - requesting Agent and scope.
 * @param signal - tool-call cancellation.
 * @returns provider JSON data; Client queries fail fast when Gateway has no live Client
 * and retain only the first observed failure diagnostic for timeout reporting.
 * @throws {InspectError} for an unknown provider or method, invalid input or output, a missing
 *   Client, a Client timeout, or a Host provider failure without its own `HarnessError`; cancellation
 *   rethrows the signal's reason.
 */
async query( platform: CordisInspectPlatform, providerId: string, methodName: string, input: JsonValue | undefined, agent: Agent, signal: AbortSignal, ): Promise<JsonValue>

/**
 * Accept the first valid Client response for a pending query.
 * @param sessionId - Session identity recorded by the pending query, including subagent Sessions.
 * @param requestId - Pending Client query identity.
 * @param resolution - Client provider result or failure.
 * @returns acknowledgement with accepted true only for a success that settles the query; only the first failure diagnostic is retained.
 */
resolveClientQuery( sessionId: SessionId, requestId: CordisInspectRequestId, resolution: CordisInspectQueryResolution, ): CordisInspectResolveAck
```

Types: [Agent](core.md) · [SessionId](core.md)

Source: [`packages/extensions/cordis-host-runner/src/inspect-registry.ts`](../../packages/extensions/cordis-host-runner/src/inspect-registry.ts)

<a id="ctxdynamiccordisrunner--dynamiccordisrunnerservice"></a>

### `ctx.dynamicCordisRunner` — `DynamicCordisRunnerService`

Dynamic Plugin registry and Host-half lifecycle.

```ts cordis-catalog
/**
 * Define a new Plugin's first Package or append a Package to an existing Plugin.
 * @param request - Session ownership, Plugin selection, metadata, and source code.
 * @returns Host-minted Plugin and Package identities with declared-half metadata.
 */
define(request: DynamicCordisDefineRequest): DynamicCordisDefineReceipt

/**
 * Remove a Plugin, its active run, and all immutable Packages.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity to remove.
 * @returns Whether removal succeeded and whether it stopped an active run.
 */
async undefine(agent: Agent, pluginId: CordisDynamicPluginId): Promise<DynamicCordisUndefineReceipt>

/**
 * Remove a Plugin from the user panel and queue the resulting state change for the model's next step.
 * @param agent - Agent whose Session owns the Plugin and receives the context.
 * @param pluginId - Stable Plugin identity to remove.
 * @returns Whether removal succeeded and whether it stopped an active run.
 */
@Remote('undefineFromPanel') async undefineFromPanel(agent: Agent, pluginId: CordisDynamicPluginId): Promise<DynamicCordisUndefineReceipt>

/**
 * Start or update one Package for a model tool call. An unauthorized Client
 * Package waits for approval; Plugin-wide authorization covers later versions.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity to activate.
 * @param packageId - Immutable Package version to activate.
 * @param mode - Whether to run the current version or switch versions.
 * @param signal - Tool-call cancellation signal while the activation request is being created.
 * @returns The successful activation identity or an actionable refusal.
 */
async run( agent: Agent, pluginId: CordisDynamicPluginId, packageId: CordisDynamicPackageId, mode: CordisDynamicRunMode, signal?: AbortSignal, ): Promise<DynamicCordisRunResponse>

/**
 * Start Host code for an approved request or a direct panel gesture.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity to activate.
 * @param packageId - Immutable Package version to activate.
 * @param mode - Whether to run the current version or switch versions.
 * @param requestId - Model-driven request identity, or null for a direct user gesture.
 * @param approveFutureVersions - Whether this approval covers later Packages of the same Plugin.
 * @returns The exact Host activation or a failure message.
 */
@Remote('runHostHalf') async runHostHalf( agent: Agent, pluginId: CordisDynamicPluginId, packageId: CordisDynamicPackageId, mode: CordisDynamicRunMode, requestId: ApprovalRequestId | null, approveFutureVersions: boolean, ): Promise<DynamicCordisHostHalfResult>

/**
 * Fetch Client code for the exact active run.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity to read.
 * @param pluginRunId - Exact active run authorized to receive source.
 * @returns Client source and its Plugin, Package, and run identities.
 */
@Remote('getClientCode') getClientCode( agent: Agent, pluginId: CordisDynamicPluginId, pluginRunId: CordisDynamicPluginRunId, ): DynamicCordisClientSource

/**
 * Resolve one model-driven Client activation request.
 * @param requestId - Request identity to settle once.
 * @param resolution - Browser refusal or exact Client activation result.
 * @returns Whether the still-pending request accepted this resolution.
 */
@Remote('resolveRequestRun') async resolveRequestRun( requestId: ApprovalRequestId, resolution: DynamicCordisRunResolution, ): Promise<DynamicCordisResolveAck>

/**
 * Settle a direct panel run after this page loaded or failed its Client half.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity being settled.
 * @param resolution - Exact Client activation result from the acting page.
 * @returns The committed activation or its failure.
 */
@Remote('settleUserRun') async settleUserRun( agent: Agent, pluginId: CordisDynamicPluginId, resolution: DynamicCordisRunResolution, ): Promise<DynamicCordisRunResponse>

/**
 * Stop the active run while retaining every Package version.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity to stop.
 * @returns Success or the reason no run was stopped.
 */
async stop(agent: Agent, pluginId: CordisDynamicPluginId): Promise<DynamicCordisStopResponse>

/**
 * Stop a Plugin from the user panel and queue the resulting state change for the model's next step.
 * @param agent - Agent whose Session owns the Plugin and receives the context.
 * @param pluginId - Stable Plugin identity to stop.
 * @returns Success or the reason no run was stopped.
 */
@Remote('stopFromPanel') async stopFromPanel(agent: Agent, pluginId: CordisDynamicPluginId): Promise<DynamicCordisStopResponse>

/**
 * Replace the Host mirror of the Client inspect provider directory.
 * @param providers - complete Client provider manifest.
 * @returns null after accepting the manifest.
 */
@Remote('syncInspectManifest') syncInspectManifest(providers: readonly CordisInspectProviderManifest[]): null

/**
 * Submit a Client inspect result or failure for a pending query.
 * @param agentId - Session identity that owns the pending query; answering does not resolve or resume an Agent.
 * @param requestId - exact pending query identity.
 * @param resolution - provider result or structured refusal.
 * @returns acknowledgement with accepted true only for a valid success that settles the query;
 * pending-query failures return { accepted: false } and retain only the first diagnostic.
 */
@Remote({ name: 'resolveInspectQuery', resources: { session: agentId => agentId } }) resolveInspectQuery( agentId: SessionId, requestId: CordisInspectRequestId, resolution: CordisInspectQueryResolution, ): CordisInspectResolveAck

/**
 * Frame-wide inventory, grouped as one row per stable Plugin.
 * @returns Source-free metadata for every process-local Plugin.
 */
@Remote('inventory') inventory(): DynamicCordisInventoryRow[]

/**
 * Read one Session's Host-rich state for inspection and result rendering.
 * @param agent - Agent whose Session selects visible Plugins.
 * @returns Plugin versions, active runs, Host fibers, and render failures.
 */
snapshot(agent: Agent): DynamicCordisSnapshotRow[]

/**
 * Read source-free context for an explicit `@pluginId` user gesture.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity referenced by the user.
 * @returns The preferred modification base, or undefined when unavailable.
 */
reference(agent: Agent, pluginId: CordisDynamicPluginId): DynamicCordisReference | undefined

/**
 * List source-free Plugin summaries owned by one Session.
 * @param agent - Agent whose Session selects visible Plugins.
 * @returns one summary per Plugin in creation order.
 */
listPlugins(agent: Agent): DynamicCordisPluginInspection[]

/**
 * Inspect one Plugin without returning Package source.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - stable Plugin identity.
 * @returns version pointers, latest run, and all Package summaries.
 */
inspectPlugin(agent: Agent, pluginId: CordisDynamicPluginId): DynamicCordisPluginInspection

/**
 * Read one exact immutable Package and its Host and Client source.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity that owns the Package.
 * @param packageId - Exact immutable Package identity to inspect.
 * @returns Package metadata, source, and the Plugin's lifecycle pointers.
 */
inspectPackage( agent: Agent, pluginId: CordisDynamicPluginId, packageId: CordisDynamicPackageId, ): DynamicCordisPackageInspection

/**
 * Record a post-load render failure for the exact active run.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity that rendered.
 * @param pluginRunId - Exact active run that produced the failure.
 * @param failure - Slot, message, and entry-retirement result.
 * @returns Null after recording or ignoring a stale report.
 */
@Remote('reportRenderFailure') async reportRenderFailure( agent: Agent, pluginId: CordisDynamicPluginId, pluginRunId: CordisDynamicPluginRunId, failure: DynamicCordisRenderFailure, ): Promise<null>

/**
 * Report a Client guard rejection that happened after the Package completed activation.
 * @param agent - Agent whose Session must own the Plugin.
 * @param pluginId - Stable Plugin identity whose Client code was rejected.
 * @param pluginRunId - Exact active run that produced the rejection.
 * @param failure - Original guard message and stack.
 * @returns Null after reporting or ignoring a stale/startup failure.
 */
@Remote('reportClientGuardFailure') async reportClientGuardFailure( agent: Agent, pluginId: CordisDynamicPluginId, pluginRunId: CordisDynamicPluginRunId, failure: CordisErrorDetails, ): Promise<null>

/**
 * Invoke an active Host method while rejecting stale Client runs.
 * @param pluginId - Stable Plugin identity that owns the method.
 * @param pluginRunId - Exact active run authorizing the call.
 * @param method - Registered Host handler name.
 * @param args - JSON argument delivered to the handler.
 * @returns The JSON result or a typed invocation failure.
 */
@Remote('invoke') async invoke( pluginId: CordisDynamicPluginId, pluginRunId: CordisDynamicPluginRunId, method: string, args: JsonValue, ): Promise<DynamicCordisInvokeResult>
```

Types: [Agent](core.md) · [SessionId](core.md)

Source: [`packages/extensions/cordis-host-runner/src/index.ts`](../../packages/extensions/cordis-host-runner/src/index.ts)

<a id="ctxinspector--inspectorservice"></a>

### `ctx.inspector` — `InspectorService`

Shared Host/Client service façade over the realm's source publisher.

```ts cordis-catalog
/**
 * Publish one JSON observation without waiting for Worker delivery.
 * @param topic - Domain-owned topic name.
 * @param payload - JSON value validated before it reaches the carrier.
 * @param monotonicMs - Source-clock timestamp; defaults to `performance.now()`.
 */
publish(topic: string, payload: InspectorJsonValue, monotonicMs?: number): void
```

Source: [`packages/experimental/inspector/src/index.ts`](../../packages/experimental/inspector/src/index.ts)

<a id="ctxsdkworkappbuild--sdkworkappbuildrunner"></a>

### `ctx.sdkworkAppBuild` — `SdkworkAppBuildRunner`

The build runner service. Owns every spawned process and its frame history.

```ts cordis-catalog
/**
 * Probe one workspace root for the client families it can build and
 * package. Read-only: nothing is spawned and no state is recorded.
 *
 * The capability verdict is computed against fresh host facts, so a
 * toolchain installed after startup is picked up on the next probe rather
 * than staying greyed out for the process's lifetime.
 * @param request - the workspace root to probe.
 * @returns the family catalog; an unreadable root yields an empty catalog
 *   rather than a rejection, so the caller can degrade instead of failing.
 */
describe(request: SdkworkAppBuildDescribeRequest): SdkworkAppBuildCatalog

/**
 * Validate the request against the filesystem, spawn the package-manager
 * build, and record it. Output flows to followers, not to this call.
 * @param request - absolute build directory, optional script name, optional
 *   script arguments.
 * @returns the spawn facts the caller follows by build id.
 */
async start(request: SdkworkAppBuildStartRequest): Promise<SdkworkAppBuildStartValue>

/**
 * Follow one build's frames: the buffered history first, then live frames,
 * ending right after the exit frame. Aborting the signal ends the
 * iteration quietly; the build itself is unaffected (cancel is explicit).
 * @param buildId - a known build id.
 * @param signal - follower lifetime.
 * @returns the build's frames: buffered history first, then live frames.
 */
async *follow(buildId: string, signal: AbortSignal): AsyncIterable<SdkworkAppBuildFrame>

/**
 * Cancel one running build: request a tree kill and let the process's own
 * exit path emit the terminal frame.
 * @param buildId - target build.
 * @returns whether a running build was found and killed.
 */
cancel(buildId: string): boolean

/**
 * Read one build's point-in-time status with its retained output lines.
 * @param buildId - a known build id.
 * @returns the build's status, or undefined when no build is recorded under the id.
 */
status(buildId: string): SdkworkAppBuildStatus | undefined
```

Source: [`packages/host/sdkwork-app-build/src/index.ts`](../../packages/host/sdkwork-app-build/src/index.ts)

<a id="ctxsdkworkappbuildcontroller--sdkworkappbuildcontroller"></a>

### `ctx.sdkworkAppBuildController` — `SdkworkAppBuildController`

Host service backing the generated `ctx.remote.sdkworkAppBuild` namespace. The composed `sdkworkAppBuild` seam spawns and owns the processes; this controller owns the wire vocabulary and the request validation.

```ts cordis-catalog
/**
 * Probe one workspace root for the client families it can build and
 * package. Read-only: nothing is spawned and no build record is created.
 * @param request - the workspace root to probe.
 * @returns the family catalog; an unreadable root answers an empty catalog
 *   so the caller degrades instead of handling a rejection.
 */
@Remote('describe') async describe(request: SdkworkAppBuildDescribeRequest): Promise<SdkworkAppBuildCatalog>

/**
 * Spawn one package-manager build in an absolute directory.
 * @param request - build directory, optional script name (default `build`),
 *   optional script arguments.
 * @returns the spawn facts to follow by build id.
 */
@Remote('start') async start(request: SdkworkAppBuildStartRequest): Promise<SdkworkAppBuildStartValue>

/**
 * Stream one build's frames: buffered history first, then live frames,
 * ending right after the exit frame.
 * @param buildId - a build id returned by a previous start.
 * @param signal - follower lifetime; abort ends the stream without
 *   affecting the build.
 * @returns the build's frames: buffered history first, then live frames.
 */
@Remote({ mode: 'stream' }) follow(buildId: string, signal: AbortSignal): AsyncIterable<SdkworkAppBuildFrame>

/**
 * Cancel one running build (tree kill). The build's exit frame still
 * arrives on any open follow stream.
 * @param request - the build to cancel.
 * @returns whether a running build was found.
 */
@Remote('cancel') async cancel(request: SdkworkAppBuildCancelRequest): Promise<SdkworkAppBuildCancelValue>
```

Source: [`packages/api/sdkwork-app-build-controller/src/index.ts`](../../packages/api/sdkwork-app-build-controller/src/index.ts)

<a id="ctxsdkworkgit--sdkworkgit"></a>

### `ctx.sdkworkGit` — `SdkworkGit`

The git capability service. Stateless over per-call SimpleGit instances.

```ts cordis-catalog
/**
 * Read one repository's point-in-time working-tree state.
 * @param request - the repository directory.
 * @returns branch, HEAD commit, uncommitted file count, ahead/behind counts,
 * and the unstaged diff's added/deleted line totals.
 *
 * Degraded mode: when the full read fails but the directory IS a git
 * repository (corrupt object store, broken pack files, unborn HEAD on an
 * empty init), the branch name is still answered from `symbolic-ref` — a
 * ref-store read that never touches the object database — with every
 * counter zeroed, instead of rejecting and hiding the session-header git
 * pill. The pill must appear for every repository; degraded is still
 * informative (branch name) where an error would be a blank header.
 */
async status(request: SdkworkGitStatusRequest): Promise<SdkworkGitStatus>

/**
 * List one repository's local branches.
 * @param request - the repository directory.
 * @returns the current branch plus the local branch rows, current first then name order.
 */
async branches(request: SdkworkGitBranchesRequest): Promise<SdkworkGitBranches>

/**
 * Switch one repository to an existing local branch.
 * @param request - the repository directory and the target branch.
 * @returns the branch now checked out.
 */
async checkout(request: SdkworkGitCheckoutRequest): Promise<SdkworkGitCheckoutValue>

/**
 * Create one new local branch at HEAD and switch to it.
 * @param request - the repository directory and the new branch name.
 * @returns the branch now checked out.
 */
async createAndCheckout(request: SdkworkGitCreateRequest): Promise<SdkworkGitCreateValue>

/**
 * Read one repository's recent commit rows with parent topology and ref
 * decorations (HEAD branch, local branches, remote-tracking refs, tags).
 * @param request - the repository directory and an optional row bound.
 * @returns the rows in git's listing order (newest first).
 */
async log(request: SdkworkGitLogRequest): Promise<SdkworkGitLog>

/**
 * Record the working tree into one new commit on HEAD. With
 * `includeUnstaged` every unstaged and untracked path is staged first
 * (git add -A); otherwise whatever the index already holds is committed.
 * @param request - the repository directory, the message, and the staging scope.
 * @returns the new commit hash and the branch it landed on.
 */
async commit(request: SdkworkGitCommitRequest): Promise<SdkworkGitCommitValue>

/**
 * Push the checked-out branch to its upstream. Pushing without an upstream
 * is rejected at the seam (checked through the branch's config keys, which
 * answers instantly instead of parsing `@{upstream}` stderr output).
 * @param request - the repository directory.
 * @returns the branch pushed and its upstream name.
 */
async push(request: SdkworkGitPushRequest): Promise<SdkworkGitPushValue>
```

Source: [`packages/host/sdkwork-git/src/index.ts`](../../packages/host/sdkwork-git/src/index.ts)

<a id="ctxsdkworkgitcontroller--sdkworkgitcontroller"></a>

### `ctx.sdkworkGitController` — `SdkworkGitController`

Host service backing the generated `ctx.remote.sdkworkGit` namespace. The composed `sdkworkGit` seam runs the git CLI through simple-git; this controller owns the wire vocabulary and the request validation.

```ts cordis-catalog
/**
 * Read one repository's working-tree state.
 * @param request - the repository directory.
 * @returns branch, HEAD commit, uncommitted file count, and ahead/behind counts.
 */
@Remote('status') async status(request: SdkworkGitStatusRequest): Promise<SdkworkGitStatus>

/**
 * List one repository's local branches.
 * @param request - the repository directory.
 * @returns the current branch plus the local branch rows, current first then name order.
 */
@Remote('branches') async branches(request: SdkworkGitBranchesRequest): Promise<SdkworkGitBranches>

/**
 * Switch one repository to an existing local branch.
 * @param request - the repository directory and the target branch.
 * @returns the branch now checked out.
 */
@Remote('checkout') async checkout(request: SdkworkGitCheckoutRequest): Promise<SdkworkGitCheckoutValue>

/**
 * Create one new local branch at HEAD and switch to it.
 * @param request - the repository directory and the new branch name.
 * @returns the branch now checked out.
 */
@Remote('createAndCheckout') async createAndCheckout(request: SdkworkGitCreateRequest): Promise<SdkworkGitCreateValue>

/**
 * Read one repository's recent commit rows with parent topology and ref
 * decorations (HEAD, local branches, remote-tracking refs, tags).
 * @param request - the repository directory and an optional row bound.
 * @returns the rows in git's listing order (newest first).
 */
@Remote('log') async log(request: SdkworkGitLogRequest): Promise<SdkworkGitLog>

/**
 * Record the working tree into one new commit on HEAD, optionally staging
 * every unstaged and untracked path first.
 * @param request - the repository directory, the message, and the staging scope.
 * @returns the new commit hash and the branch it landed on.
 */
@Remote('commit') async commit(request: SdkworkGitCommitRequest): Promise<SdkworkGitCommitValue>

/**
 * Push the checked-out branch to its upstream.
 * @param request - the repository directory.
 * @returns the branch pushed and its upstream name.
 */
@Remote('push') async push(request: SdkworkGitPushRequest): Promise<SdkworkGitPushValue>
```

Source: [`packages/api/sdkwork-git-controller/src/index.ts`](../../packages/api/sdkwork-git-controller/src/index.ts)

<a id="ctxsdkworkscaffoldinstall--sdkworkscaffoldinstallinstaller"></a>

### `ctx.sdkworkScaffoldInstall` — `SdkworkScaffoldInstallInstaller`

The scaffold-install service. Owns every bounded project-file read and write.

```ts cordis-catalog
/**
 * Write one regular file under the target directory, creating parents.
 * @param request - target directory, target-relative path, base64 content.
 * @returns the absolute path written and the byte count.
 * @throws SdkworkScaffoldInstallError with the closed code for every refusal.
 */
async writeFile(request: SdkworkScaffoldInstallWriteRequest): Promise<SdkworkScaffoldInstallWriteValue>

/**
 * List every packaging-eligible regular file under one app directory.
 *
 * The walk is depth-first over sorted names (deterministic archives), never
 * follows symlinks, prunes {@link SKIPPED_SOURCE_DIRECTORIES}, and stops at
 * {@link MAX_LISTED_FILES} / {@link MAX_LIST_DEPTH}, reporting the cut
 * through `truncated`.
 * @param request - the absolute app directory.
 * @returns the regular files with their sizes.
 * @throws SdkworkScaffoldInstallError `source-unreadable` when the directory
 *   is missing, not a directory, or not absolute.
 */
async listFiles(request: SdkworkScaffoldListFilesRequest): Promise<SdkworkScaffoldListFilesValue>

/**
 * Read one bounded batch of regular files under an app directory.
 * @param request - the absolute app directory and the relative paths.
 * @returns each requested file's base64 bytes, in request order.
 * @throws SdkworkScaffoldInstallError for an unreadable directory, an unsafe
 *   name, a symlink, or a file/batch over the byte caps.
 */
async readFiles(request: SdkworkScaffoldReadFilesRequest): Promise<SdkworkScaffoldReadFilesValue>
```

Source: [`packages/host/sdkwork-scaffold-install/src/index.ts`](../../packages/host/sdkwork-scaffold-install/src/index.ts)

<a id="ctxsdkworkscaffoldinstallcontroller--sdkworkscaffoldinstallcontroller"></a>

### `ctx.sdkworkScaffoldInstallController` — `SdkworkScaffoldInstallController`

Host service backing the generated `ctx.remote.sdkworkScaffoldInstall` namespace. The capability owns the file system and the confinement checks; this controller owns the wire vocabulary and the request validation.

```ts cordis-catalog
/**
 * Write one regular file under the target directory, creating parents.
 * @param request - absolute target directory, target-relative path, base64 content.
 * @returns the absolute path written and the byte count.
 */
@Remote('writeFile') async writeFile(request: SdkworkScaffoldInstallWriteRequest): Promise<SdkworkScaffoldInstallWriteValue>

/**
 * List every packaging-eligible regular file under one app directory.
 * @param request - the absolute app directory.
 * @returns the files with sizes plus whether a bound truncated the walk.
 */
@Remote('listFiles') async listFiles(request: SdkworkScaffoldListFilesRequest): Promise<SdkworkScaffoldListFilesValue>

/**
 * Read one bounded batch of regular files under an app directory.
 * @param request - the absolute app directory and relative paths.
 * @returns each file's base64 bytes in request order.
 */
@Remote('readFiles') async readFiles(request: SdkworkScaffoldReadFilesRequest): Promise<SdkworkScaffoldReadFilesValue>
```

Source: [`packages/api/sdkwork-scaffold-install-controller/src/index.ts`](../../packages/api/sdkwork-scaffold-install-controller/src/index.ts)

<a id="cordis-events"></a>

### `cordis/*` events

<a id="cordisdynamic-package--emit"></a>

#### `cordis/dynamic-package` — emit

One exact Plugin/Package activation is now live in the Host.

```ts cordis-catalog
/**
 * One exact Plugin/Package activation is now live in the Host.
 * @param pkg - stable plugin, immutable package, run identity, and label.
 * @mode emit
 */
'cordis/dynamic-package'(pkg: DynamicCordisPackage): void
```

Source: [`packages/extensions/cordis-host-runner/src/types.ts`](../../packages/extensions/cordis-host-runner/src/types.ts)

<a id="cordisdynamic-retract--emit"></a>

#### `cordis/dynamic-retract` — emit

One exact activation was withdrawn.

```ts cordis-catalog
/**
 * One exact activation was withdrawn.
 * @param retracted - plugin, package, and run identity.
 * @mode emit
 */
'cordis/dynamic-retract'(retracted: DynamicCordisRetracted): void
```

Source: [`packages/extensions/cordis-host-runner/src/types.ts`](../../packages/extensions/cordis-host-runner/src/types.ts)

<a id="cordisinspect-query--emit"></a>

#### `cordis/inspect-query` — emit

Request a live read-only query from the Client inspect registry.

```ts cordis-catalog
/**
 * Request a live read-only query from the Client inspect registry.
 * @param request - correlation, Session, provider, method, and JSON input.
 * @mode emit
 */
'cordis/inspect-query'(request: CordisInspectQueryRequest): void
```

Source: [`packages/extensions/cordis-host-runner/src/types.ts`](../../packages/extensions/cordis-host-runner/src/types.ts)

<a id="cordisinspect-query-resolved--emit"></a>

#### `cordis/inspect-query-resolved` — emit

Notify every Client that an inspect query has settled or been cancelled.

```ts cordis-catalog
/**
 * Notify every Client that an inspect query has settled or been cancelled.
 * @param resolved - exact query identity that is no longer answerable.
 * @mode emit
 */
'cordis/inspect-query-resolved'(resolved: CordisInspectQueryResolved): void
```

Source: [`packages/extensions/cordis-host-runner/src/types.ts`](../../packages/extensions/cordis-host-runner/src/types.ts)

<a id="cordisrequest-run--emit"></a>

#### `cordis/request-run` — emit

A Client-bearing activation needs a browser page, and may require a user decision.

```ts cordis-catalog
/**
 * A Client-bearing activation needs a browser page, and may require a user decision.
 * @param request - correlation identity, owner, target version, mode, and approval requirement.
 * @mode emit
 */
'cordis/request-run'(request: DynamicCordisRunRequest): void
```

Source: [`packages/extensions/cordis-host-runner/src/types.ts`](../../packages/extensions/cordis-host-runner/src/types.ts)

<a id="cordisrequest-run-resolved--emit"></a>

#### `cordis/request-run-resolved` — emit

A pending Client activation request left the answerable state.

```ts cordis-catalog
/**
 * A pending Client activation request left the answerable state.
 * @param resolved - request identity and outcome.
 * @mode emit
 */
'cordis/request-run-resolved'(resolved: DynamicCordisRequestResolved): void
```

Source: [`packages/extensions/cordis-host-runner/src/types.ts`](../../packages/extensions/cordis-host-runner/src/types.ts)

<a id="sdkwork-capability-events"></a>

### `sdkwork-capability/*` events

<a id="sdkwork-capabilityrequest--waterfall"></a>

#### `sdkwork-capability/request` — waterfall

Execute one capability call through the connected client that owns the signed-in application session and the generated SDK client.

```ts cordis-catalog
/**
 * Execute one capability call through the connected client that owns the
 * signed-in application session and the generated SDK client.
 * @param request - protocol request from the local bridge.
 * @param next - host fallback when no client answers.
 * @mode waterfall
 */
'sdkwork-capability/request'( this: Scoped<Agent>, request: SdkworkCapabilityRequest & { readonly agent?: Agent }, next: () => Promise<SdkworkCapabilityResponse>, ): Promise<SdkworkCapabilityResponse>
```

Types: [Agent](core.md) · [Scoped](scope.md)

Source: [`packages/host/sdkwork-capability-bridge/src/capability-types.ts`](../../packages/host/sdkwork-capability-bridge/src/capability-types.ts)
<!-- END GENERATED cordis-surface -->
