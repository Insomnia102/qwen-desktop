import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadTypeScript } from './load-typescript.mjs'
const { checkDefinition, casesDefinition, checkPath } = loadTypeScript(
  'src/main/skill-tests-store.ts'
)
const { evaluateScenario, resolvedCheckPath } = loadTypeScript('src/main/skill-test-runner.ts')
const { absoluteCheckPathKind } = loadTypeScript('src/shared/check-path.ts')
async function fixture(fn) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'qwen-absolute-checks-')))
  try {
    await fn(base)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
const evaluate = (checks, root) => evaluateScenario({ checks }, root, '', new Set(), false)
test('absolute criteria check external files without falling back to a same-named workspace file', () =>
  fixture(async (base) => {
    const workspace = join(base, 'workspace'),
      outside = join(base, 'external')
    await mkdir(workspace)
    await mkdir(outside)
    await writeFile(join(workspace, 'result.json'), 'wrong')
    const path = join(outside, 'result.json')
    await writeFile(path, JSON.stringify({ status: 'OK' }))
    const checks = [
      { kind: 'file-exists', path },
      { kind: 'file-contains', path, value: 'OK' },
      { kind: 'file-equals', path, value: '{"status":"OK"}' },
      { kind: 'json-equals', path, pointer: '/status', value: 'OK' },
      { kind: 'directory-exists', path: outside },
      { kind: 'directory-absent', path: join(base, 'missing') }
    ].map(checkDefinition)
    const results = evaluate(checks, workspace)
    assert.ok(
      results.every((r) => r.passed),
      JSON.stringify(results)
    )
    assert.equal(results[0].resolvedPath, path)
    await rm(path)
    const missing = evaluate(
      [
        { kind: 'file-exists', path },
        { kind: 'file-contains', path, value: 'wrong' }
      ],
      workspace
    )
    assert.ok(missing.every((r) => !r.passed))
    assert.equal(missing[0].resolvedPath, path)
    assert.equal(await readFile(join(workspace, 'result.json'), 'utf8'), 'wrong')
  }))
test('relative checks preserve workspace semantics and directory checks distinguish files from directories', () =>
  fixture(async (base) => {
    await mkdir(join(base, 'output'))
    await writeFile(join(base, 'output/report.txt'), 'hello')
    const checks = [
      { kind: 'file-equals', path: 'output/report.txt', value: 'hello' },
      { kind: 'directory-exists', path: 'output' },
      { kind: 'file-exists', path: 'output' },
      { kind: 'directory-exists', path: 'output/report.txt' }
    ]
    const results = evaluate(checks, base)
    assert.deepEqual(
      results.map((r) => r.passed),
      [true, true, false, false]
    )
    assert.equal(results[0].resolvedPath, join(base, 'output/report.txt'))
  }))
test('absolute paths belong only to criteria; fixtures and relative traversal remain rejected', () =>
  fixture(async (base) => {
    const path = join(base, 'input.txt')
    assert.equal(checkDefinition({ kind: 'file-exists', path }).path, path)
    assert.throws(
      () =>
        casesDefinition([
          {
            id: 'one',
            name: 'One',
            prompt: 'Test',
            files: [{ path, text: 'bad' }],
            checks: [{ kind: 'file-exists', path }]
          }
        ]),
      /relative/
    )
    for (const value of ['../escape', 'output/../escape', 'a\\b', '', '/tmp/a\0b'])
      assert.throws(() => checkPath(value))
    for (const value of ['\\\\?\\C:\\file', '\\\\.\\pipe\\name'])
      assert.throws(() => checkPath(value), /Device/)
  }))
test('foreign absolute paths fail explicitly instead of becoming relative paths', () =>
  fixture(async (base) => {
    const foreign =
      process.platform === 'win32' ? '/Users/name/report.json' : 'C:\\Users\\name\\report.json'
    assert.equal(checkPath(foreign), foreign)
    assert.throws(() => resolvedCheckPath(base, foreign), /another operating system/)
    const [result] = evaluate([{ kind: 'file-absent', path: foreign }], base)
    assert.equal(result.passed, false)
    assert.match(result.detail, /another operating system/)
    assert.equal(absoluteCheckPathKind('C:\\Users\\name\\file'), 'windows')
    assert.equal(absoluteCheckPathKind('\\\\server\\share\\file'), 'windows')
    assert.equal(absoluteCheckPathKind('/Users/name/file'), 'posix')
  }))
test('relative links remain blocked while an explicit absolute file link is checked read-only', (t) =>
  fixture(async (base) => {
    const outside = join(base, 'outside.txt'),
      workspace = join(base, 'workspace')
    await mkdir(workspace)
    await writeFile(outside, 'external')
    const link = join(workspace, 'link')
    try {
      await symlink(outside, link, 'file')
    } catch (e) {
      if (['EPERM', 'EACCES'].includes(e.code)) {
        t.skip('File links unavailable')
        return
      }
      throw e
    }
    assert.equal(
      evaluate([{ kind: 'file-equals', path: 'link', value: 'external' }], workspace)[0].passed,
      false
    )
    assert.equal(
      evaluate([{ kind: 'file-equals', path: link, value: 'external' }], workspace)[0].passed,
      true
    )
    assert.equal(await readFile(outside, 'utf8'), 'external')
  }))

test('completed run reports retain external check paths and workspace cleanup leaves those files untouched', () =>
  fixture(async (base) => {
    const { SkillTestsService } = loadTypeScript('src/main/skill-tests-service.ts'),
      { SkillsStore } = loadTypeScript('src/main/skills-store.ts')
    const { seedServiceFixture } = await import('./lab-ui-fixtures.mjs')
    const external = join(base, 'external.json')
    await writeFile(external, '{"ok":true}')
    const service = new SkillTestsService({
      directory: join(base, 'lab'),
      resources: join(process.cwd(), 'resources'),
      skills: new SkillsStore(base, {
        QWEN_HOME: join(base, 'qwen'),
        QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
      }),
      environment: async () => ({
        bootstrap: 'fixture',
        cli: 'fixture',
        modelLabel: 'fixture',
        env: {},
        settings: {},
        systemPrompt: 'Fixture',
        disabledTools: [],
        mcpServers: {}
      }),
      changed: () => {},
      launch: () => ({
        initialized: Promise.resolve(),
        close: async () => {},
        async *[Symbol.asyncIterator]() {
          yield { type: 'result', subtype: 'success', is_error: false, result: 'Done' }
        }
      })
    })
    const seeded = seedServiceFixture(service, 'repo-health-report', null)
    const suite = service.save(
      {
        ...seeded,
        cases: [
          {
            id: 'one',
            name: 'External check',
            prompt: 'Check output',
            files: [],
            checks: [{ kind: 'json-equals', path: external, pointer: '/ok', value: true }]
          }
        ]
      },
      null
    )
    const run = await service.run(1, suite.id)
    const deadline = Date.now() + 5000
    while (service.busy) {
      if (Date.now() > deadline) throw Error('Run did not finish')
      await new Promise((r) => setTimeout(r, 5))
    }
    const result = service.store.run(run.id).cases[0]
    assert.equal(result.status, 'passed')
    assert.equal(result.checks[0].resolvedPath, external)
    assert.ok(service.reportHTML(run.id, 'en').includes(external))
    const cleanup = await service.clearWorkspaces(run.id)
    assert.equal(cleanup.failures.length, 0)
    assert.equal(await readFile(external, 'utf8'), '{"ok":true}')
    assert.ok(service.store.run(run.id).workspacesClearedAt)
  }))
