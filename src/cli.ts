#!/usr/bin/env node
import * as fs from 'fs'
import * as path from 'path'
import { valid } from 'semver'
import { createLicenseHeader } from './createLicenseHeader'
import { Package } from './types'

export type CliOptions = {
  cwd: string
  out?: string
  includeDev: boolean
  includeMain: boolean
  help: boolean
  version: boolean
}

export type CliIO = {
  stdout: { write: (chunk: string) => unknown }
  stderr: { write: (chunk: string) => unknown }
  cwd?: string
}

type RawManifest = Record<string, unknown>

const HELP_TEXT = `Usage: selenic [options]

Create a license header of dependencies based on package.json.

Options:
  --cwd <dir>       Project directory containing package.json (default: current directory)
  -o, --out <file>  Write output to a file instead of stdout
  --dev             Include devDependencies from the root package.json
  --no-main         Omit the root package from the license header
  -h, --help        Show this help message
  -v, --version     Show version number
`

function isPlainObject(value: unknown): value is RawManifest {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

function readManifest(manifestPath: string): RawManifest {
  let content: string
  try {
    content = fs.readFileSync(manifestPath, 'utf8')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to read ${manifestPath}: ${message}`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to parse JSON in ${manifestPath}: ${message}`)
  }

  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid package.json in ${manifestPath}: expected a JSON object`)
  }

  return parsed
}

function getDepNames(manifest: RawManifest, field: string): string[] {
  const value = manifest[field]
  if (!isPlainObject(value)) {
    return []
  }
  return Object.keys(value)
}

export function parseCliArgs(argv: string[], defaultCwd: string = process.cwd()): CliOptions {
  const options: CliOptions = {
    cwd: defaultCwd,
    includeDev: false,
    includeMain: true,
    help: false,
    version: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '-h' || arg === '--help') {
      options.help = true
    } else if (arg === '-v' || arg === '--version') {
      options.version = true
    } else if (arg === '--dev') {
      options.includeDev = true
    } else if (arg === '--no-main') {
      options.includeMain = false
    } else if (arg === '--cwd') {
      const next = argv[i + 1]
      if (next === undefined || next === '') {
        throw new Error('Option --cwd requires a directory path')
      }
      options.cwd = path.resolve(defaultCwd, next)
      i++
    } else if (arg.startsWith('--cwd=')) {
      const value = arg.slice('--cwd='.length)
      if (value === '') {
        throw new Error('Option --cwd requires a directory path')
      }
      options.cwd = path.resolve(defaultCwd, value)
    } else if (arg === '-o' || arg === '--out') {
      const next = argv[i + 1]
      if (next === undefined || next === '') {
        throw new Error(`Option ${arg} requires a file path`)
      }
      options.out = path.resolve(defaultCwd, next)
      i++
    } else if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length)
      if (value === '') {
        throw new Error('Option --out requires a file path')
      }
      options.out = path.resolve(defaultCwd, value)
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else {
      throw new Error(`Unexpected argument: ${arg}`)
    }
  }

  return options
}

export function resolvePackageJsonPath(depName: string, fromDir: string): string | null {
  let currentDir = path.resolve(fromDir)
  for (;;) {
    const candidate = path.join(currentDir, 'node_modules', depName, 'package.json')
    if (isFile(candidate)) {
      return candidate
    }
    const parentDir = path.dirname(currentDir)
    if (parentDir === currentDir) {
      return null
    }
    currentDir = parentDir
  }
}

export function collectDependencies(
  rootManifest: RawManifest,
  rootDir: string,
  options: { includeDev?: boolean } = {}
): { deps: { [key: string]: Package | Package[] }; warnings: string[] } {
  const deps: { [key: string]: Package | Package[] } = {}
  const warnings: string[] = []
  const warnedMissing = new Set<string>()
  const visitedPaths = new Set<string>()
  const visitedLookups = new Set<string>()
  const seenVersions = new Map<string, Set<string>>()

  type QueueItem = { name: string; fromDir: string; optional: boolean }
  const queue: QueueItem[] = []

  const enqueueDeps = (manifest: RawManifest, fromDir: string, includeDev: boolean) => {
    const optionalNames = new Set(getDepNames(manifest, 'optionalDependencies'))
    const regularNames = getDepNames(manifest, 'dependencies')
    const devNames = includeDev ? getDepNames(manifest, 'devDependencies') : []

    for (const name of [...regularNames, ...devNames]) {
      queue.push({ name, fromDir, optional: optionalNames.has(name) })
    }
    for (const name of optionalNames) {
      if (!regularNames.includes(name) && !devNames.includes(name)) {
        queue.push({ name, fromDir, optional: true })
      }
    }
  }

  enqueueDeps(rootManifest, path.resolve(rootDir), Boolean(options.includeDev))

  while (queue.length > 0) {
    const item = queue.shift()!
    const lookupKey = `${item.fromDir}\0${item.name}`
    if (visitedLookups.has(lookupKey)) {
      continue
    }
    visitedLookups.add(lookupKey)

    const pkgPath = resolvePackageJsonPath(item.name, item.fromDir)
    if (pkgPath === null) {
      if (!item.optional && !warnedMissing.has(item.name)) {
        warnedMissing.add(item.name)
        warnings.push(`Warning: dependency "${item.name}" could not be found in node_modules`)
      }
      continue
    }

    let realPkgPath: string
    try {
      realPkgPath = fs.realpathSync(pkgPath)
    } catch {
      realPkgPath = pkgPath
    }

    if (visitedPaths.has(realPkgPath)) {
      continue
    }
    visitedPaths.add(realPkgPath)

    const manifest = readManifest(pkgPath)
    const depDir = path.dirname(pkgPath)
    const pkgName = typeof manifest.name === 'string' && manifest.name.length > 0 ? manifest.name : undefined
    const pkgVersion =
      typeof manifest.version === 'string' && manifest.version.length > 0 ? manifest.version : undefined

    if (manifest.private !== true && pkgName !== undefined && pkgVersion !== undefined) {
      let versions = seenVersions.get(pkgName)
      if (!versions) {
        versions = new Set<string>()
        seenVersions.set(pkgName, versions)
      }

      if (!versions.has(pkgVersion)) {
        const pkg = manifest as Package
        const existing = deps[pkgName]
        if (existing === undefined) {
          deps[pkgName] = pkg
          versions.add(pkgVersion)
        } else {
          const existingVersion = Array.isArray(existing) ? existing[0]?.version : existing.version
          if (typeof existingVersion === 'string' && valid(existingVersion) !== null && valid(pkgVersion) !== null) {
            if (Array.isArray(existing)) {
              existing.push(pkg)
            } else {
              deps[pkgName] = [existing, pkg]
            }
            versions.add(pkgVersion)
          } else {
            warnings.push(
              `Warning: skipping non-semver version "${pkgVersion}" of "${pkgName}" while merging multiple versions`
            )
          }
        }
      }
    }

    enqueueDeps(manifest, depDir, false)
  }

  return { deps, warnings }
}

function readCliVersion(): string {
  const selfPkgPath = path.resolve(__dirname, '../package.json')
  const manifest = readManifest(selfPkgPath)
  return typeof manifest.version === 'string' ? manifest.version : '0.0.0'
}

export function runCli(
  argv: string[],
  io: CliIO = { stdout: process.stdout, stderr: process.stderr, cwd: process.cwd() }
): number {
  let options: CliOptions
  try {
    options = parseCliArgs(argv, io.cwd ?? process.cwd())
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    io.stderr.write(`${message}\n`)
    return 1
  }

  if (options.help) {
    io.stdout.write(HELP_TEXT)
    return 0
  }

  if (options.version) {
    io.stdout.write(`${readCliVersion()}\n`)
    return 0
  }

  const rootPkgPath = path.join(options.cwd, 'package.json')
  let rootManifest: RawManifest
  try {
    rootManifest = readManifest(rootPkgPath)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    io.stderr.write(`${message}\n`)
    return 1
  }

  let collected: { deps: { [key: string]: Package | Package[] }; warnings: string[] }
  try {
    collected = collectDependencies(rootManifest, options.cwd, { includeDev: options.includeDev })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    io.stderr.write(`${message}\n`)
    return 1
  }

  for (const warning of collected.warnings) {
    io.stderr.write(`${warning}\n`)
  }

  const input: { main?: Package; deps: { [key: string]: Package | Package[] } } = {
    deps: collected.deps,
  }
  if (options.includeMain) {
    input.main = rootManifest as Package
  }

  const header = createLicenseHeader(input)

  if (options.out !== undefined) {
    try {
      fs.mkdirSync(path.dirname(options.out), { recursive: true })
      fs.writeFileSync(options.out, header, 'utf8')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      io.stderr.write(`Failed to write ${options.out}: ${message}\n`)
      return 1
    }
  } else {
    io.stdout.write(header)
  }

  return 0
}

/* c8 ignore next 3 */
if (require.main === module) {
  process.exitCode = runCli(process.argv.slice(2))
}
