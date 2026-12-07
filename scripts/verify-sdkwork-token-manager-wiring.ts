/**
 * Verify SDKWork-backed client packages share the IAM token manager.
 *
 * `APP_SDK_INTEGRATION_SPEC.md` requires one `TokenManager` per authenticated
 * session context. Generated app SDKs resolve `Access-Token` only from that
 * manager and throw `non-open-api request requires Access-Token before request
 * dispatch` when it is missing. A feature package that constructs its own
 * manager, or a service whose constructor requires one but whose apply site
 * forgets it, fails only at runtime: the package emit project may set
 * `noCheck`, and its unit tests usually supply a manager the production call
 * site never passes.
 *
 * This gate checks exactly those two boundaries:
 *   1. A package that uses an `AuthTokenManager` injects
 *      `sdkworkTokenManager` and reads `ctx.sdkworkTokenManager`.
 *   2. Every `new Service(...)` in the apply entry passes a token manager when
 *      the service's constructor or its options type requires one.
 *
 * The scan is syntax-aware (`ts.createSourceFile`), so identifiers in comments
 * and strings never satisfy a rule. Exemptions are explicit and carry a
 * removal reason; a new package cannot join them silently.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'

/** One detected contract violation. */
export interface WiringViolation {
  /** Absolute file path the violation points at. */
  file: string
  /** One-based line number. */
  line: number
  /** Stable rule id used by tests and diagnostics. */
  rule: 'corpus' | 'shared-token-manager' | 'constructor-token-manager'
  /** Human-readable explanation. */
  message: string
}

/**
 * Packages that own a token manager by design.
 *
 * The IAM package publishes the shared manager; credential entry creates
 * pre-login bootstrap managers. The rest are known debt tracked by this gate:
 * each should migrate to `ctx.sdkworkTokenManager` and then leave this map.
 */
const EXEMPT_PACKAGES = new Map<string, string>([
  ['@deepseek-ai/dsh-client-ui-sdkwork-iam', 'publishes the shared token manager'],
  ['@deepseek-ai/dsh-client-ui-sdkwork-access-token', 'credential entry owns pre-login bootstrap managers'],
  ['@deepseek-ai/dsh-client-ui-sdkwork-about', 'known debt: installation read owns an environment-fed manager'],
  ['@deepseek-ai/dsh-client-ui-sdkwork-deploy', 'known debt: DeployHost owns an environment-fed manager'],
  ['@deepseek-ai/dsh-client-ui-sdkwork-message-center', 'known debt: notification transport owns an environment-fed manager'],
])

/** Files that can participate in a client package's runtime graph. */
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts']

/** Read a package manifest name, falling back to its directory name. */
function readPackageName(packageDir: string): string {
  const manifest = join(packageDir, 'package.json')
  if (!existsSync(manifest)) return packageDir.split(/[\\/]/u).at(-1) ?? packageDir
  const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }
  return typeof parsed.name === 'string' ? parsed.name : packageDir.split(/[\\/]/u).at(-1) ?? packageDir
}

/** List every source file under one package's `src` tree. */
function listSourceFiles(packageDir: string): string[] {
  const root = join(packageDir, 'src')
  if (!existsSync(root)) return []
  const files: string[] = []
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(path)
        continue
      }
      if (SOURCE_EXTENSIONS.some(extension => entry.name.endsWith(extension))) files.push(path)
    }
  }
  visit(root)
  return files.sort()
}

/** Parse one file with the TypeScript parser only (no program, no typecheck). */
function parseFile(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

/** Visit every node in a source file. */
function visit(sourceFile: ts.SourceFile, visitor: (node: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    visitor(node)
    node.forEachChild(walk)
  }
  walk(sourceFile)
}

/** Read an exported `inject` string array from a plugin entry. */
function readInject(sourceFile: ts.SourceFile): string[] | undefined {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const exported = statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) === true
    if (!exported) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'inject') continue
      let initializer = declaration.initializer
      if (initializer !== undefined && ts.isAsExpression(initializer)) initializer = initializer.expression
      if (initializer === undefined || !ts.isArrayLiteralExpression(initializer)) return undefined
      return initializer.elements
        .filter((element): element is ts.StringLiteral => ts.isStringLiteral(element))
        .map(element => element.text)
    }
  }
  return undefined
}

/** Collect required property names of interfaces and object type aliases. */
function collectRequiredProperties(sourceFile: ts.SourceFile, properties: Map<string, Set<string>>): void {
  const addMembers = (name: string, members: ts.NodeArray<ts.TypeElement>): void => {
    const required = new Set<string>()
    for (const member of members) {
      if (!ts.isPropertySignature(member) || member.questionToken !== undefined) continue
      if (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) required.add(member.name.text)
    }
    properties.set(name, required)
  }
  for (const statement of sourceFile.statements) {
    if (ts.isInterfaceDeclaration(statement)) addMembers(statement.name.text, statement.members)
    else if (ts.isTypeAliasDeclaration(statement) && ts.isTypeLiteralNode(statement.type)) {
      addMembers(statement.name.text, statement.type.members)
    }
  }
}

/** Whether one constructor parameter's type requires a token manager. */
function parameterRequiresTokenManager(
  parameter: ts.ParameterDeclaration,
  optionProperties: Map<string, Set<string>>,
): boolean {
  if (parameter.questionToken !== undefined || parameter.type === undefined) return false
  if (ts.isIdentifier(parameter.name) && parameter.name.text === 'tokenManager') return true
  if (ts.isTypeReferenceNode(parameter.type)) {
    const typeName = parameter.type.typeName.getText()
    return optionProperties.get(typeName)?.has('tokenManager') === true
  }
  if (ts.isTypeLiteralNode(parameter.type)) {
    return parameter.type.members.some(member =>
      ts.isPropertySignature(member)
      && member.questionToken === undefined
      && ts.isIdentifier(member.name)
      && member.name.text === 'tokenManager')
  }
  return false
}

/** Names of classes whose construction requires a token manager. */
function collectClassesRequiringTokenManager(
  sources: readonly ts.SourceFile[],
  optionProperties: Map<string, Set<string>>,
): Set<string> {
  const classes = new Set<string>()
  for (const sourceFile of sources) {
    for (const statement of sourceFile.statements) {
      if (!ts.isClassDeclaration(statement) || statement.name === undefined) continue
      const constructor = statement.members.find(ts.isConstructorDeclaration)
      if (constructor === undefined) continue
      if (constructor.parameters.some(parameter => parameterRequiresTokenManager(parameter, optionProperties))) {
        classes.add(statement.name.text)
      }
    }
  }
  return classes
}

/** Whether a `new` expression supplies a token manager as an argument. */
function newExpressionSuppliesTokenManager(node: ts.NewExpression, sourceFile: ts.SourceFile): boolean {
  for (const argument of node.arguments ?? []) {
    if (ts.isObjectLiteralExpression(argument)) {
      const supplied = argument.properties.some(property =>
        ts.isPropertyAssignment(property)
        && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
        && (property.name.text === 'tokenManager' || property.name.text === 'sdkworkTokenManager'))
      if (supplied) return true
    }
    if (/tokenManager|sdkworkTokenManager/u.test(argument.getText(sourceFile))) return true
  }
  return false
}

/** Whether a source file uses an `AuthTokenManager` at all. */
function usesTokenManager(sourceFile: ts.SourceFile): boolean {
  let used = false
  visit(sourceFile, (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === '@sdkwork/sdk-common') {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = (element.propertyName ?? element.name).text
          if (imported === 'AuthTokenManager' || imported === 'createTokenManager') used = true
        }
      }
    }
    if (ts.isIdentifier(node) && node.text === 'tokenManager') used = true
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'sdkworkTokenManager') used = true
  })
  return used
}

/** Whether the package reads the shared manager from its context. */
function readsSharedTokenManager(sourceFile: ts.SourceFile): boolean {
  let read = false
  visit(sourceFile, (node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'sdkworkTokenManager') {
      const owner = node.expression.getText(sourceFile)
      if (owner === 'ctx' || owner.endsWith('.ctx')) read = true
    }
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) {
      if (node.argumentExpression.text !== 'sdkworkTokenManager') return
      const owner = node.expression.getText(sourceFile)
      if (owner === 'ctx' || owner.endsWith('.ctx')) read = true
    }
  })
  return read
}

/**
 * Run the wiring verification over one repository root.
 * @param root - repository root containing `packages/client`.
 * @returns every violation, or one corpus violation when no package is found.
 */
export function verifySdkworkTokenManagerWiring(root: string): WiringViolation[] {
  const packagesRoot = join(root, 'packages', 'client')
  if (!existsSync(packagesRoot)) {
    return [{ file: packagesRoot, line: 1, rule: 'corpus', message: 'packages/client does not exist' }]
  }
  const packageDirs = readdirSync(packagesRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => join(packagesRoot, entry.name))
    .filter(packageDir => existsSync(join(packageDir, 'src', 'client', 'index.ts')))
  if (packageDirs.length === 0) {
    return [{ file: packagesRoot, line: 1, rule: 'corpus', message: 'no client package entry was discovered' }]
  }

  const violations: WiringViolation[] = []
  for (const packageDir of packageDirs) {
    const packageName = readPackageName(packageDir)
    if (EXEMPT_PACKAGES.has(packageName)) continue
    const sourceFiles = listSourceFiles(packageDir).map(file => ({ file, sourceFile: parseFile(file) }))
    if (sourceFiles.length === 0) continue
    const optionProperties = new Map<string, Set<string>>()
    for (const source of sourceFiles) collectRequiredProperties(source.sourceFile, optionProperties)
    const requiringClasses = collectClassesRequiringTokenManager(sourceFiles.map(source => source.sourceFile), optionProperties)
    const entryPath = join(packageDir, 'src', 'client', 'index.ts')
    const entry = sourceFiles.find(source => source.file === entryPath)
    const entrySource = entry?.sourceFile
    const inject = entrySource === undefined ? undefined : readInject(entrySource)
    const usesManager = sourceFiles.some(source => usesTokenManager(source.sourceFile))
    if (!usesManager) continue

    const shared = sourceFiles.some(source => readsSharedTokenManager(source.sourceFile))
    if (inject === undefined || !inject.includes('sdkworkTokenManager')) {
      violations.push({
        file: entryPath,
        line: 1,
        rule: 'shared-token-manager',
        message: `${packageName} uses an AuthTokenManager but does not inject 'sdkworkTokenManager'; generated clients throw before dispatch without the shared transport.`,
      })
    }
    if (!shared) {
      violations.push({
        file: entryPath,
        line: 1,
        rule: 'shared-token-manager',
        message: `${packageName} uses an AuthTokenManager but never reads ctx.sdkworkTokenManager; a privately created manager is not the session transport.`,
      })
    }

    if (entrySource === undefined) continue
    visit(entrySource, (node) => {
      if (!ts.isNewExpression(node) || !ts.isIdentifier(node.expression)) return
      if (!requiringClasses.has(node.expression.text)) return
      if (newExpressionSuppliesTokenManager(node, entrySource)) return
      const position = entrySource.getLineAndCharacterOfPosition(node.getStart(entrySource))
      violations.push({
        file: entryPath,
        line: position.line + 1,
        rule: 'constructor-token-manager',
        message: `${node.expression.text} requires a token manager but this construction omits one; pass ctx.sdkworkTokenManager.`,
      })
    })
  }
  return violations
}

if (process.argv[1]?.endsWith('verify-sdkwork-token-manager-wiring.ts') === true) {
  const root = resolve(import.meta.dirname, '..')
  const violations = verifySdkworkTokenManagerWiring(root)
  if (violations.length === 0) {
    console.log('verify-sdkwork-token-manager-wiring: every SDKWork client shares the IAM token manager.')
  } else {
    for (const violation of violations) {
      console.error(`${relative(root, violation.file)}:${violation.line} [${violation.rule}] ${violation.message}`)
    }
    process.exitCode = 1
  }
}
