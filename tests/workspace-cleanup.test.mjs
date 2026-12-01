import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, lstat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { loadTypeScript } from './load-typescript.mjs'
import { harness, root } from './main-harness.mjs'
const { SkillTestsService } = loadTypeScript('src/main/skill-tests-service.ts')
const { SkillsStore } = loadTypeScript('src/main/skills-store.ts')
const { removeTestWorkspace } = loadTypeScript('src/main/skill-workspaces.ts')
async function fixture(fn) {
  const base = await mkdtemp(join(tmpdir(), 'qwen-workspace-cleanup-'))
  try {
    await fn(base)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
function service(base) {
  return new SkillTestsService({
    directory: join(base, 'lab'),
    resources: join(root, 'resources'),
    skills: new SkillsStore(base, {
      QWEN_HOME: join(base, 'qwen'),
      QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
    }),
    environment: async () => {
      throw Error('Unexpected model request')
    },
    launch: () => {
      throw Error('Unexpected model request')
    },
    changed: () => {}
  })
}
function report(id = randomUUID(), status = 'done') {
  return {
    id,
    suiteId: null,
    purpose: 'test',
    name: 'Saved run',
    skillName: 'skill',
    skillRevision: 'revision',
    modelLabel: 'model',
    createdAt: '2026-12-01T10:00:00Z',
    status,
    sourceCwd: null,
    scope: 'user',
    cases: [
      {
        id: 'one',
        name: 'One',
        status: 'passed',
        answer: 'Done',
        checks: [],
        trace: [{ at: 'now', type: 'text', text: 'Done' }],
        artifacts: ['output.txt'],
        dialogue: [{ id: 'message', role: 'assistant', source: 'agent', text: 'Done', at: 'now' }],
        evidence: [{ id: 'e1', kind: 'tool', text: 'SUCCESS' }],
        assessments: [
          { criterion: 'Result', status: 'passed', reason: 'Observed', evidenceIds: ['e1'] }
        ],
        manualReview: { verdict: 'passed', comment: 'Checked', at: 'now' }
      }
    ]
  }
}
async function workspace(s, batch) {
  s.store.saveRun(batch)
  const dir = join(s.store.directory, 'workspaces', batch.id)
  await mkdir(join(dir, 'one/workspace/downloaded-repo'), { recursive: true })
  await writeFile(join(dir, 'one/workspace/output.txt'), 'Result')
  await writeFile(join(dir, 'one/workspace/downloaded-repo/file.txt'), 'Downloaded')
  await mkdir(join(dir, '.skill-snapshot'))
  return dir
}

test('cleanup removes downloaded repositories and snapshots but preserves the entire report, source project and suites', () =>
  fixture(async (base) => {
    const s = service(base),
      batch = report(),
      dir = await workspace(s, batch),
      project = join(base, 'real-project')
    await mkdir(project)
    await writeFile(join(project, 'important.txt'), 'Keep')
    await writeFile(join(s.store.directory, 'suites.json'), '[]')
    const before = JSON.stringify(s.store.run(batch.id))
    const result = await s.clearWorkspaces(batch.id)
    assert.equal(result.removedWorkspaces, 1)
    assert.equal(result.updatedReports, 1)
    assert.equal(result.failures.length, 0)
    assert.equal(existsSync(dir), false)
    const saved = s.store.run(batch.id)
    assert.ok(saved.workspacesClearedAt)
    delete saved.workspacesClearedAt
    assert.equal(JSON.stringify(saved), before)
    assert.equal(await readFile(join(project, 'important.txt'), 'utf8'), 'Keep')
    assert.equal(await readFile(join(s.store.directory, 'suites.json'), 'utf8'), '[]')
    assert.ok(s.reportHTML(batch.id, 'en').includes('workspace-cleared'))
    assert.ok(s.reportHTML(batch.id, 'en').includes('Checked'))
    assert.throws(() => s.assertWorkspacesAvailable(batch.id), /cleared/)
    const again = await s.clearWorkspaces(batch.id)
    assert.equal(again.removedWorkspaces, 0)
    assert.equal(again.updatedReports, 0)
    assert.ok(service(base).store.run(batch.id).workspacesClearedAt)
  }))

test('bulk cleanup skips running reports, removes orphaned run folders and leaves unrelated directories untouched', () =>
  fixture(async (base) => {
    const s = service(base),
      done = report(),
      active = report(randomUUID(), 'running')
    const doneDir = await workspace(s, done),
      activeDir = await workspace(s, active)
    const orphan = join(s.store.directory, 'workspaces', randomUUID()),
      unrelated = join(s.store.directory, 'workspaces', 'unrelated')
    await mkdir(orphan)
    await mkdir(unrelated)
    const result = await s.clearWorkspaces()
    assert.equal(result.removedWorkspaces, 2)
    assert.equal(result.updatedReports, 1)
    assert.equal(result.skippedActive, 1)
    assert.equal(existsSync(doneDir), false)
    assert.equal(existsSync(orphan), false)
    assert.equal(existsSync(activeDir), true)
    assert.equal(existsSync(unrelated), true)
    assert.equal(s.store.run(active.id).workspacesClearedAt, undefined)
    await assert.rejects(() => s.clearWorkspaces(active.id), /Finish or cancel/)
  }))

test('cleanup yields to the event loop, prevents conflicting deletion and reports missing files accurately', () =>
  fixture(async (base) => {
    const s = service(base),
      batch = report()
    await workspace(s, batch)
    let tick = false
    setImmediate(() => (tick = true))
    const pending = s.clearWorkspaces(batch.id)
    assert.equal(s.view(1).cleaning, true)
    await assert.rejects(() => s.clearWorkspaces(), /Wait/)
    assert.throws(() => s.removeRun(batch.id), /cleanup/)
    assert.throws(() => s.clearHistory(), /active Lab/)
    s.review(batch.id, 'one', 'failed', 'Review submitted while cleanup was running')
    await pending
    assert.equal(
      s.store.run(batch.id).cases[0].manualReview.comment,
      'Review submitted while cleanup was running'
    )
    assert.equal(tick, true)
    assert.equal(s.view(1).cleaning, false)
    const missing = report()
    s.store.saveRun(missing)
    const result = await s.clearWorkspaces(missing.id)
    assert.equal(result.removedWorkspaces, 0)
    assert.equal(result.updatedReports, 1)
  }))

test('cleanup never follows redirected workspace roots or run folders; nested links are unlinked without deleting their targets', () =>
  fixture(async (base) => {
    const s = service(base),
      outside = join(base, 'source-project')
    await mkdir(outside)
    await writeFile(join(outside, 'keep.txt'), 'Keep')
    const b = report()
    s.store.saveRun(b)
    const parent = join(s.store.directory, 'workspaces')
    await mkdir(parent)
    const target = join(parent, b.id)
    await symlink(outside, target, process.platform === 'win32' ? 'junction' : 'dir')
    let result = await s.clearWorkspaces(b.id)
    assert.equal(result.failures.length, 1)
    assert.equal(s.store.run(b.id).workspacesClearedAt, undefined)
    assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'Keep')
    await rm(target)
    await mkdir(target)
    await symlink(
      outside,
      join(target, 'nested'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    result = await s.clearWorkspaces(b.id)
    assert.equal(result.removedWorkspaces, 1)
    assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'Keep')
    await rm(parent, { recursive: true })
    await symlink(outside, parent, process.platform === 'win32' ? 'junction' : 'dir')
    await assert.rejects(() => s.clearWorkspaces(), /redirected/)
    assert.equal((await lstat(parent)).isSymbolicLink(), true)
    assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'Keep')
    await assert.rejects(
      () => removeTestWorkspace(s.store.directory, '../source-project'),
      /Invalid/
    )
  }))

test('selected report access does not scan or parse unrelated history', () =>
  fixture(async (base) => {
    const s = service(base),
      batch = report()
    s.store.saveRun(batch)
    await writeFile(join(s.store.directory, randomUUID() + '.json'), 'bad-json')
    assert.equal(s.store.run(batch.id).name, 'Saved run')
  }))

test('IPC cleanup preserves export and history while blocking artifact preview and removed Creator output', () =>
  fixture(async (base) => {
    const h = await harness({
      userData: base,
      folder: base,
      query: () => {
        throw Error('Unexpected model request')
      }
    })
    try {
      const batch = report(),
        dir = join(base, 'skill-tests')
      await mkdir(join(dir, 'workspaces', batch.id, 'one/workspace'), { recursive: true })
      await writeFile(join(dir, batch.id + '.json'), JSON.stringify(batch))
      await writeFile(join(dir, 'workspaces', batch.id, 'one/workspace/output.txt'), 'Result')
      const cleaned = await h.invoke('clear-skill-test-workspaces', batch.id)
      assert.equal(cleaned.ok, true, cleaned.error)
      assert.equal(cleaned.value.removedWorkspaces, 1)
      const saved = await h.invoke('get-skill-test-run', batch.id)
      assert.equal(saved.ok, true)
      assert.ok(saved.value.workspacesClearedAt)
      assert.equal(
        (await h.invoke('get-skill-test-artifact', batch.id, 'one', 'output.txt')).ok,
        false
      )
      assert.equal((await h.invoke('reveal-skill-test-run', batch.id, 'one')).ok, false)
      h.folder = join(base, 'report.html')
      assert.equal((await h.invoke('export-skill-test-run', batch.id)).ok, true)
      assert.ok((await readFile(h.folder, 'utf8')).includes('workspace-cleared'))
    } finally {
      await h.close()
    }
  }))

test('bulk cleanup preserves a genuinely executing SDK session and its workspace', () =>
  fixture(async (base) => {
    const { seedServiceFixture } = await import('./lab-ui-fixtures.mjs')
    const s = new SkillTestsService({
      directory: join(base, 'lab'),
      resources: join(root, 'resources'),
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
        systemPrompt: 'test',
        disabledTools: [],
        mcpServers: {}
      }),
      launch: () => ({
        initialized: new Promise(() => {}),
        close: async () => {},
        async *[Symbol.asyncIterator]() {}
      }),
      changed: () => {}
    })
    const saved = seedServiceFixture(s, 'repo-health-report', null),
      suite = s.save({ ...saved, cases: [saved.cases[0]] }, null)
    const finished = report(),
      finishedDir = await workspace(s, finished),
      running = await s.run(1, suite.id)
    const activeDir = join(s.store.directory, 'workspaces', running.id)
    const wait = async (fn) => {
      const end = Date.now() + 5000
      while (!fn()) {
        if (Date.now() > end) throw Error('Wait timed out')
        await new Promise((r) => setTimeout(r, 5))
      }
    }
    try {
      await wait(
        () =>
          existsSync(join(activeDir, 'basic/workspace')) ||
          s.store.run(running.id).cases[0].status === 'running'
      )
      const result = await s.clearWorkspaces()
      assert.equal(result.skippedActive, 1)
      assert.equal(result.removedWorkspaces, 1)
      assert.equal(existsSync(finishedDir), false)
      assert.equal(s.runner.activeId, running.id)
      assert.equal(s.store.run(running.id).workspacesClearedAt, undefined)
      await assert.rejects(() => s.clearWorkspaces(running.id), /Finish or cancel/)
    } finally {
      s.cancel(1)
      await wait(() => !s.busy)
    }
  }))

test('cleanup disables installation of discarded Creator output without deleting installed skills', () =>
  fixture(async (base) => {
    const s = service(base),
      batch = report()
    batch.purpose = 'creator'
    batch.creatorName = 'generated'
    batch.cases[0].id = 'create'
    await workspace(s, batch)
    const source = s.options.skills.save(
      {
        scope: 'user',
        id: null,
        revision: null,
        name: 'installed-skill',
        description: 'Keep installed skill',
        body: 'Instructions',
        userInvocable: true,
        modelInvocable: true
      },
      null
    )
    await s.clearWorkspaces(batch.id)
    assert.throws(() => s.installCreated(batch.id), /cleared/)
    assert.equal(s.options.skills.get('user', source.entry.id, null).entry.name, 'installed-skill')
  }))

test('invalid selected IDs never become a bulk cleanup request', () =>
  fixture(async (base) => {
    const s = service(base),
      batch = report(),
      dir = await workspace(s, batch)
    for (const id of ['', null, '../', 123])
      await assert.rejects(() => s.clearWorkspaces(id), /Invalid test run ID/)
    assert.equal(existsSync(dir), true)
    assert.equal(s.store.run(batch.id).workspacesClearedAt, undefined)
  }))

test('a failed UI notification releases the cleanup lock and allows retry', () =>
  fixture(async (base) => {
    const s = service(base),
      batch = report()
    await workspace(s, batch)
    s.options.changed = () => {
      throw Error('Window closed')
    }
    await assert.rejects(() => s.clearWorkspaces(batch.id), /Window closed/)
    assert.equal(s.view(1).cleaning, false)
    s.options.changed = () => {}
    assert.equal((await s.clearWorkspaces(batch.id)).removedWorkspaces, 1)
  }))
