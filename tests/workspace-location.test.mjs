import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, realpath } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { loadTypeScript } from './load-typescript.mjs'
import { harness, root } from './main-harness.mjs'
const { SkillTestsService } = loadTypeScript('src/main/skill-tests-service.ts')
const { SkillsStore } = loadTypeScript('src/main/skills-store.ts')
const { suiteDefinition } = loadTypeScript('src/main/skill-tests-store.ts')
const template = JSON.parse(
  await readFile(join(root, 'resources/examples/repo-health-report.suite.json'), 'utf8')
)
async function fixture(fn) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'qwen-workspace-location-')))
  try {
    await fn(base)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
async function setup(base) {
  const skills = new SkillsStore(base, {
    QWEN_HOME: join(base, 'qwen'),
    QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
  })
  const skill = skills.importDirectory(
    'user',
    join(root, 'resources/examples/repo-health-report'),
    null
  )
  const calls = []
  const service = new SkillTestsService({
    directory: join(base, 'lab'),
    resources: join(root, 'resources'),
    skills,
    changed: () => {},
    environment: async () => ({
      bootstrap: 'fixture',
      cli: 'fixture',
      modelLabel: 'fixture',
      env: {},
      settings: { apiKey: 'private-fixture' },
      systemPrompt: 'test',
      disabledTools: [],
      mcpServers: {}
    }),
    launch: (config) => ({
      initialized: Promise.resolve(),
      close: async () => {},
      async *[Symbol.asyncIterator]() {
        calls.push(config)
        await writeFile(join(config.options.cwd, 'result.txt'), 'result')
        yield { type: 'result', subtype: 'success', is_error: false, result: 'Done' }
      }
    })
  })
  const suite = service.save(
    {
      ...template,
      id: null,
      revision: null,
      scope: 'user',
      skillId: skill.entry.id,
      modelProfileId: null,
      cases: [
        {
          id: 'one',
          name: 'One',
          prompt: 'Create result.txt',
          files: [],
          checks: [{ kind: 'file-equals', path: 'result.txt', value: 'result' }]
        }
      ]
    },
    null
  )
  return { service, skill, suite, calls }
}
async function settle(service) {
  for (let i = 0; i < 500; i++) {
    if (!service.busy) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw Error('run did not settle')
}
test('chosen parent persists, each run is isolated, paths survive restart and resetting only affects future runs', () =>
  fixture(async (base) => {
    const { service: s, skill, suite, calls } = await setup(base),
      parent = join(base, 'chosen')
    await mkdir(parent)
    await writeFile(join(parent, 'keep.txt'), 'keep')
    const configured = s.save({ ...suite, workspaceRoot: parent }, null)
    assert.equal(s.store.get(suite.id).workspaceRoot, parent)
    const first = await s.run(1, configured.id)
    await settle(s)
    assert.equal(first.workspaceDirectory, join(parent, 'qwen-desktop-tests', first.id))
    assert.equal(
      s.runView(first.id).cases[0].workspaceDirectory,
      join(first.workspaceDirectory, 'one/workspace')
    )
    assert.equal(s.store.run(first.id).cases[0].status, 'passed')
    assert.equal(calls[0].options.cwd, s.runView(first.id).cases[0].workspaceDirectory)
    assert.ok(
      calls[0].options.env.QWEN_HOME.startsWith(join(s.store.directory, 'private-workspaces'))
    )
    assert.equal(existsSync(calls[0].options.env.QWEN_HOME), false)
    assert.ok(s.reportHTML(first.id, 'en').includes(first.workspaceDirectory))
    assert.equal(s.runner.workspace(first.id, 'one'), calls[0].options.cwd)
    assert.equal(s.runner.artifact(first.id, 'one', 'result.txt').text, 'result')
    const second = await s.run(1, configured.id)
    await settle(s)
    assert.notEqual(first.workspaceDirectory, second.workspaceDirectory)
    const reset = s.save({ ...s.store.get(suite.id), workspaceRoot: null }, null)
    assert.equal(reset.workspaceRoot, null)
    const third = await s.run(1, reset.id)
    await settle(s)
    assert.equal(third.workspaceDirectory, join(s.view(1).defaultWorkspaceRoot, third.id))
    assert.equal(s.runView(first.id).workspaceDirectory, first.workspaceDirectory)
    const restarted = await setup(join(base, 'other')) // different Lab cannot claim a copied report
    restarted.service.store.saveRun(s.store.run(first.id))
    assert.throws(() => restarted.service.store.workspaces.assertOwned(first), /ownership/)
    const result = await s.clearWorkspaces(first.id)
    assert.equal(result.failures.length, 0)
    assert.equal(existsSync(first.workspaceDirectory), false)
    assert.equal(existsSync(second.workspaceDirectory), true)
    assert.equal(await readFile(join(parent, 'keep.txt'), 'utf8'), 'keep')
    assert.ok(existsSync(dirname(skill.entry.path)))
    assert.equal(s.runView(first.id).workspaceDirectory, first.workspaceDirectory)
    s.removeRun(second.id)
    assert.equal(existsSync(second.workspaceDirectory), false)
  }))
test('custom cleanup refuses missing ownership markers, unavailable parents and redirected run directories', () =>
  fixture(async (base) => {
    const { service: s, suite } = await setup(base),
      parent = join(base, 'chosen')
    await mkdir(parent)
    s.save({ ...suite, workspaceRoot: parent }, null)
    const run = await s.run(1, suite.id)
    await settle(s)
    await rm(join(run.workspaceDirectory, '.qwen-desktop-run.json'))
    const result = await s.clearWorkspaces(run.id)
    assert.equal(result.failures.length, 1)
    assert.ok(existsSync(run.workspaceDirectory))
    assert.equal(s.store.run(run.id).workspacesClearedAt, undefined)
    await rm(run.workspaceDirectory, { recursive: true })
    const outside = join(base, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'keep'), 'safe')
    try {
      await symlink(
        outside,
        run.workspaceDirectory,
        process.platform === 'win32' ? 'junction' : 'dir'
      )
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) return
      throw error
    }
    assert.equal((await s.clearWorkspaces(run.id)).failures.length, 1)
    assert.equal(await readFile(join(outside, 'keep'), 'utf8'), 'safe')
    await rm(run.workspaceDirectory, { force: true })
    await rm(parent, { recursive: true })
    assert.equal((await s.clearWorkspaces(run.id)).failures.length, 1)
  }))
test('workspace paths are validated and portable suite export/import omits machine-specific folders', () =>
  fixture(async (base) => {
    const { service: s, suite, skill } = await setup(base)
    for (const path of ['', 'relative/path', '/tmp/\0bad'])
      assert.throws(() => suiteDefinition({ ...suite, workspaceRoot: path }), /workspace/)
    const folder = dirname(skill.entry.path)
    const configured = s.save({ ...suite, workspaceRoot: folder }, null)
    await assert.rejects(s.run(1, configured.id), /outside the source/)
    const namespace = join(base, 'qwen-desktop-tests')
  await mkdir(namespace)
  const nestedSkill = { ...skill, entry: { ...skill.entry, path: join(namespace, 'SKILL.md') } }
  assert.throws(() => s.runner.start(1, { ...configured, workspaceRoot: base }, nestedSkill, {}), /outside the source/)
  const exported = join(base, 'suite.json')
    await writeFile(exported, s.suiteJSON(suite.id))
    assert.equal(JSON.parse(await readFile(exported, 'utf8')).workspaceRoot, null)
    assert.equal(s.import(exported, null).workspaceRoot, null)
  }))
test('workspace chooser and clipboard use main-process APIs, including cancellation', () =>
  fixture(async (base) => {
    const h = await harness({
      userData: join(base, 'app'),
      folder: base,
      query: () => {
        throw Error('unexpected')
      }
    })
    try {
      const picked = await h.invoke('choose-skill-test-workspace')
      assert.equal(picked.ok, true, picked.error)
      assert.equal(picked.value, base)
      assert.equal((await h.invoke('copy-skill-test-workspace-path', base)).ok, true)
      assert.equal(h.copiedText, base)
      assert.equal((await h.invoke('copy-skill-test-workspace-path', 'relative')).ok, false)
      h.folder = undefined
      assert.equal((await h.invoke('choose-skill-test-workspace')).value, null)
    } finally {
      await h.close()
    }
  }))
