import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { expect, it, onTestFinished } from 'vitest'
import { run } from '../cli'
import { createLicenseHeader } from '../'

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'selenic-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writePackage(dir: string, pkg: object) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
}

it('uses installed direct dependencies, including scoped packages with restricted exports', () => {
  const root = tempDir()
  const project = join(root, 'project')
  writePackage(project, {
    name: 'project',
    dependencies: { example: '^1.0.0', '@scope/pkg': '^2.0.0' },
    devDependencies: { tool: '^3.0.0' },
  })
  const example = { name: 'example', version: '1.2.0', license: 'MIT', dependencies: { nested: '*' } }
  const scoped = { name: '@scope/pkg', version: '2.1.0', license: 'ISC', exports: './index.js' }
  writePackage(join(project, 'node_modules', 'example'), example)
  writePackage(join(root, 'node_modules', '@scope/pkg'), scoped)

  expect(run(project)).toBe(createLicenseHeader({ deps: { example, '@scope/pkg': scoped } }))
})

it('returns an empty string without dependencies', () => {
  const project = tempDir()
  writePackage(project, { private: true })
  expect(run(project)).toBe('')
})

it('reports a missing dependency instead of printing an incomplete header', () => {
  const project = tempDir()
  writePackage(project, { dependencies: { 'missing-dependency': '1.0.0' } })
  expect(() => run(project)).toThrow('missing-dependency')
})

it('rejects paths in dependency names', () => {
  const project = tempDir()
  writePackage(project, { dependencies: { '../other': '*' } })
  expect(() => run(project)).toThrow('Invalid dependency name')
})

it('handles options without a project', () => {
  const dir = tempDir()
  expect(run(dir, ['--help'])).toContain('Usage: selenic')
  expect(run(dir, ['--version'])).toBe(`${require('../../package.json').version}\n`)
  expect(() => run(dir, ['--unknown'])).toThrow('Usage: selenic')
})
