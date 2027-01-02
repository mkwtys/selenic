import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectDependencies, parseCliArgs, resolvePackageJsonPath, runCli } from '../cli'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selenic-cli-'))
  tempDirs.push(dir)
  return dir
}

function writeJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8')
}

function createIO(cwd: string) {
  let stdout = ''
  let stderr = ''
  return {
    io: {
      cwd,
      stdout: {
        write: (chunk: string) => {
          stdout += chunk
        },
      },
      stderr: {
        write: (chunk: string) => {
          stderr += chunk
        },
      },
    },
    getStdout: () => stdout,
    getStderr: () => stderr,
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('parseCliArgs', () => {
  it('uses defaults when no args are given', () => {
    expect(parseCliArgs([], '/work')).toEqual({
      cwd: '/work',
      includeDev: false,
      includeMain: true,
      help: false,
      version: false,
    })
  })

  it('parses all supported flags', () => {
    const defaultCwd = makeTempDir()
    const opts = parseCliArgs(['--cwd', 'sub', '--out', 'dist/NOTICE', '--dev', '--no-main'], defaultCwd)
    expect(opts).toEqual({
      cwd: path.resolve(defaultCwd, 'sub'),
      out: path.resolve(defaultCwd, 'dist/NOTICE'),
      includeDev: true,
      includeMain: false,
      help: false,
      version: false,
    })
  })

  it('supports inline --cwd= and --out= and short flags', () => {
    const defaultCwd = makeTempDir()
    const opts = parseCliArgs(['--cwd=app', '--out=license.txt', '-h', '-v'], defaultCwd)
    expect(opts.cwd).toBe(path.resolve(defaultCwd, 'app'))
    expect(opts.out).toBe(path.resolve(defaultCwd, 'license.txt'))
    expect(opts.help).toBe(true)
    expect(opts.version).toBe(true)
  })

  it('rejects unknown flags, unexpected args, and missing flag values', () => {
    expect(() => parseCliArgs(['--unknown'])).toThrow('Unknown option: --unknown')
    expect(() => parseCliArgs(['extra'])).toThrow('Unexpected argument: extra')
    expect(() => parseCliArgs(['--cwd'])).toThrow('Option --cwd requires a directory path')
    expect(() => parseCliArgs(['--cwd='])).toThrow('Option --cwd requires a directory path')
    expect(() => parseCliArgs(['-o'])).toThrow('Option -o requires a file path')
    expect(() => parseCliArgs(['--out='])).toThrow('Option --out requires a file path')
  })
})

describe('resolvePackageJsonPath', () => {
  it('resolves hoisted and scoped packages upward', () => {
    const root = makeTempDir()
    const nested = path.join(root, 'node_modules', 'parent')
    fs.mkdirSync(nested, { recursive: true })
    const scopedPkg = path.join(root, 'node_modules', '@scope', 'pkg', 'package.json')
    writeJson(scopedPkg, { name: '@scope/pkg', version: '1.0.0', license: 'MIT' })

    expect(resolvePackageJsonPath('@scope/pkg', nested)).toBe(scopedPkg)
    expect(resolvePackageJsonPath('does-not-exist', nested)).toBeNull()
  })
})

describe('collectDependencies', () => {
  it('collects transitive deps, merges distinct versions, deduplicates same version, and avoids cycles', () => {
    const root = makeTempDir()
    const rootPkg = {
      name: 'my-app',
      version: '1.0.0',
      license: 'MIT',
      dependencies: {
        a: '^1.0.0',
        b: '^1.0.0',
      },
      devDependencies: {
        'dev-only': '^1.0.0',
      },
      optionalDependencies: {
        'missing-opt': '^1.0.0',
      },
    }
    writeJson(path.join(root, 'package.json'), rootPkg)
    writeJson(path.join(root, 'node_modules', 'a', 'package.json'), {
      name: 'a',
      version: '1.0.0',
      license: 'MIT',
      dependencies: { b: '^1.0.0', shared: '^1.0.0', '@scope/pkg': '^1.0.0' },
    })
    writeJson(path.join(root, 'node_modules', 'b', 'package.json'), {
      name: 'b',
      version: '1.0.0',
      license: 'ISC',
      dependencies: { a: '^1.0.0', shared: '^2.0.0' },
    })
    // Duplicate copy of a@1.0.0 at another path should not emit "1.0.0, 1.0.0"
    writeJson(path.join(root, 'node_modules', 'b', 'node_modules', 'a', 'package.json'), {
      name: 'a',
      version: '1.0.0',
      license: 'MIT',
    })
    writeJson(path.join(root, 'node_modules', 'shared', 'package.json'), {
      name: 'shared',
      version: '1.0.0',
      license: 'MIT',
    })
    writeJson(path.join(root, 'node_modules', 'b', 'node_modules', 'shared', 'package.json'), {
      name: 'shared',
      version: '2.0.0',
      license: 'Apache-2.0',
    })
    writeJson(path.join(root, 'node_modules', '@scope', 'pkg', 'package.json'), {
      name: '@scope/pkg',
      version: '1.0.0',
      license: 'MIT',
      dependencies: { 'missing-dep': '^1.0.0' },
    })
    writeJson(path.join(root, 'node_modules', 'dev-only', 'package.json'), {
      name: 'dev-only',
      version: '1.0.0',
      license: 'MIT',
    })

    const { deps, warnings } = collectDependencies(rootPkg, root)
    expect(Object.keys(deps).sort()).toEqual(['@scope/pkg', 'a', 'b', 'shared'])
    expect(Array.isArray(deps.a)).toBe(false)
    expect(Array.isArray(deps.shared)).toBe(true)
    expect((deps.shared as Array<{ version: string }>).map((p) => p.version)).toEqual(['1.0.0', '2.0.0'])
    expect(deps['dev-only']).toBeUndefined()
    expect(warnings).toEqual(['Warning: dependency "missing-dep" could not be found in node_modules'])

    const withDev = collectDependencies(rootPkg, root, { includeDev: true })
    expect(withDev.deps['dev-only']).toBeDefined()
  })

  it('skips private deps while still traversing their dependencies', () => {
    const root = makeTempDir()
    const rootPkg = {
      name: 'my-app',
      version: '1.0.0',
      license: 'MIT',
      dependencies: { priv: '^1.0.0' },
    }
    writeJson(path.join(root, 'node_modules', 'priv', 'package.json'), {
      name: 'priv',
      version: '1.0.0',
      private: true,
      dependencies: { pub: '^1.0.0' },
    })
    writeJson(path.join(root, 'node_modules', 'pub', 'package.json'), {
      name: 'pub',
      version: '1.0.0',
      license: 'MIT',
    })

    const { deps } = collectDependencies(rootPkg, root)
    expect(Object.keys(deps)).toEqual(['pub'])
  })

  it('warns and skips non-semver duplicate versions instead of crashing', () => {
    const root = makeTempDir()
    const rootPkg = {
      name: 'my-app',
      version: '1.0.0',
      dependencies: { odd: '^1.0.0', holder: '^1.0.0' },
    }
    writeJson(path.join(root, 'node_modules', 'odd', 'package.json'), {
      name: 'odd',
      version: '1.0.0',
      license: 'MIT',
    })
    writeJson(path.join(root, 'node_modules', 'holder', 'package.json'), {
      name: 'holder',
      version: '1.0.0',
      license: 'MIT',
      dependencies: { odd: '*' },
    })
    writeJson(path.join(root, 'node_modules', 'holder', 'node_modules', 'odd', 'package.json'), {
      name: 'odd',
      version: 'custom',
      license: 'MIT',
    })

    const { deps, warnings } = collectDependencies(rootPkg, root)
    expect(Array.isArray(deps.odd)).toBe(false)
    expect(warnings).toContain(
      'Warning: skipping non-semver version "custom" of "odd" while merging multiple versions'
    )
  })
})

describe('runCli', () => {
  it('prints help and version', () => {
    const root = makeTempDir()
    const helpRun = createIO(root)
    expect(runCli(['--help'], helpRun.io)).toBe(0)
    expect(helpRun.getStdout()).toContain('Usage: selenic [options]')

    const versionRun = createIO(root)
    expect(runCli(['--version'], versionRun.io)).toBe(0)
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'))
    expect(versionRun.getStdout().trim()).toBe(pkg.version)
  })

  it('generates license header to stdout from package.json and node_modules', () => {
    const root = makeTempDir()
    writeJson(path.join(root, 'package.json'), {
      name: 'sample-app',
      version: '2.0.0',
      license: 'MIT',
      dependencies: { foo: '^1.0.0' },
      devDependencies: { devtool: '^1.0.0' },
    })
    writeJson(path.join(root, 'node_modules', 'foo', 'package.json'), {
      name: 'foo',
      version: '1.2.3',
      license: 'ISC',
    })
    writeJson(path.join(root, 'node_modules', 'devtool', 'package.json'), {
      name: 'devtool',
      version: '3.0.0',
      license: 'Apache-2.0',
    })

    const { io, getStdout, getStderr } = createIO(root)
    expect(runCli([], io)).toBe(0)
    expect(getStderr()).toBe('')
    expect(getStdout()).toBe(
      `/**
 * @license
 *
 * sample-app:
 *   version: 2.0.0
 *   license: MIT
 *
 * foo:
 *   version: 1.2.3
 *   license: ISC
 *
 */
`
    )

    const devRun = createIO(root)
    expect(runCli(['--dev', '--no-main'], devRun.io)).toBe(0)
    expect(devRun.getStdout()).not.toContain('sample-app:')
    expect(devRun.getStdout()).toContain('devtool:')
  })

  it('writes output file with --out and creates parent directories', () => {
    const root = makeTempDir()
    writeJson(path.join(root, 'package.json'), {
      name: 'sample-app',
      version: '1.0.0',
      license: 'MIT',
    })

    const outFile = path.join(root, 'dist', 'LICENSE_HEADER.txt')
    const { io, getStdout } = createIO(root)
    expect(runCli(['--out', outFile], io)).toBe(0)
    expect(getStdout()).toBe('')
    expect(fs.readFileSync(outFile, 'utf8')).toContain('sample-app:')
  })

  it('returns exit code 1 for invalid args, missing package.json, or malformed package.json', () => {
    const root = makeTempDir()

    const badArg = createIO(root)
    expect(runCli(['--bogus'], badArg.io)).toBe(1)
    expect(badArg.getStderr()).toContain('Unknown option: --bogus')

    const missing = createIO(root)
    expect(runCli([], missing.io)).toBe(1)
    expect(missing.getStderr()).toContain('Failed to read')

    fs.writeFileSync(path.join(root, 'package.json'), '{not-json', 'utf8')
    const badJson = createIO(root)
    expect(runCli([], badJson.io)).toBe(1)
    expect(badJson.getStderr()).toContain('Failed to parse JSON')

    fs.writeFileSync(path.join(root, 'package.json'), '[]', 'utf8')
    const notObj = createIO(root)
    expect(runCli([], notObj.io)).toBe(1)
    expect(notObj.getStderr()).toContain('expected a JSON object')
  })

  it('prints warnings to stderr and returns 0 when a dependency is missing', () => {
    const root = makeTempDir()
    writeJson(path.join(root, 'package.json'), {
      name: 'sample-app',
      version: '1.0.0',
      license: 'MIT',
      dependencies: { missing: '^1.0.0' },
    })

    const { io, getStdout, getStderr } = createIO(root)
    expect(runCli([], io)).toBe(0)
    expect(getStdout()).toContain('sample-app:')
    expect(getStderr()).toContain('Warning: dependency "missing" could not be found in node_modules')
  })
})
