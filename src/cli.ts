#!/usr/bin/env node
import { existsSync, readFileSync } from 'fs'
import { createRequire } from 'module'
import { join } from 'path'
import { createLicenseHeader } from './createLicenseHeader'
import { Package } from './types'

function readPackage(file: string): Package {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function run(directory: string, args: string[] = []) {
  if (args.includes('--help') || args.includes('-h')) {
    return 'Usage: selenic\nPrint a license header for installed dependencies in the current directory.\n'
  }
  if (args.length === 1 && args[0] === '--version') {
    return `${require('../package.json').version}\n`
  }
  if (args.length) {
    throw new Error('Usage: selenic')
  }

  const project = join(directory, 'package.json')
  const { dependencies = {} } = readPackage(project)
  const resolve = createRequire(project).resolve
  const deps: Record<string, Package> = Object.create(null)
  for (const name of Object.keys(dependencies)) {
    if (!/^(?:@[^/\\]+\/)?(?!\.{1,2}$)[^/\\]+$/.test(name)) {
      throw new Error(`Invalid dependency name "${name}"`)
    }
    // Read manifests directly even when package.json is hidden by an exports map.
    const manifest = `${name}/package.json`
    const file = resolve.paths(manifest)?.map((dir) => join(dir, manifest)).find(existsSync)
    if (!file) {
      throw new Error(`Cannot find ${manifest}. Install the project's dependencies first.`)
    }
    deps[name] = readPackage(file)
  }
  return createLicenseHeader({ deps })
}

if (require.main === module) {
  try {
    process.stdout.write(run(process.cwd(), process.argv.slice(2)))
  } catch (error) {
    console.error('selenic:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
