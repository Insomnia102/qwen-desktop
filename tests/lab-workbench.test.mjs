import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { loadTypeScript } from './load-typescript.mjs'
import { root } from './main-harness.mjs'
import { seedServiceFixture } from './lab-ui-fixtures.mjs'
import { streamingFixture } from './skill-stream-fixture.mjs'
const { SettingsStore } = loadTypeScript('src/main/settings-store.ts')
const { StudioStore } = loadTypeScript('src/main/studio-store.ts')
const { SkillTestsService } = loadTypeScript('src/main/skill-tests-service.ts')
const { SkillsStore } = loadTypeScript('src/main/skills-store.ts')
const { SkillTestsStore } = loadTypeScript('src/main/skill-tests-store.ts')
const { skillTestReportHTML } = loadTypeScript('src/main/skill-test-report.ts')
const env = {
  bootstrap: 'fixture',
  cli: 'fixture',
  model: 'agent',
  authType: 'openai',
  modelLabel: 'Agent',
  env: {},
  settings: {},
  systemPrompt: 'Agent',
  disabledTools: [],
  mcpServers: {}
}
const codec = {
  available: () => true,
  encrypt: (x) => Buffer.from(x),
  decrypt: (x) => x.toString()
}
async function fixture(fn) {
  const base = await mkdtemp(join(tmpdir(), 'qwen-workbench-'))
  try {
    await fn(base)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
async function wait(fn) {
  const until = Date.now() + 5000
  while (!fn()) {
    if (Date.now() > until) throw Error('Wait timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}
function session(config, text) {
  return {
    initialized: Promise.resolve(),
    close: async () => {},
    async *[Symbol.asyncIterator]() {
      yield {
        type: 'assistant',
        uuid: randomUUID(),
        message: { id: randomUUID(), content: [{ type: 'text', text }] }
      }
      yield {
        type: 'result',
        session_id: config.options.sessionId,
        is_error: false,
        subtype: 'success',
        result: text,
        num_turns: 1
      }
    }
  }
}
function role(config) {
  try {
    return JSON.parse(config.prompt).labRole
  } catch {
    return 'agent'
  }
}
function service(base, launch) {
  return new SkillTestsService({
    directory: join(base, 'lab'),
    resources: join(root, 'resources'),
    skills: new SkillsStore(base, {
      QWEN_HOME: join(base, 'qwen'),
      QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
    }),
    environment: async (suite) => ({
      ...env,
      ...(suite.modelProfileId === 'judge'
        ? { model: 'judge', modelLabel: 'Judge', env: { OPENAI_API_KEY: 'REVIEWER_SECRET_123' } }
        : {})
    }),
    launch: streamingFixture(launch),
    changed: () => {}
  })
}
function judge(config) {
  const data = JSON.parse(config.prompt).data
  return JSON.stringify({
    assessments: data.requirements.map((r) => ({
      criterionId: r.id,
      status: 'passed',
      reason: 'Supported',
      evidenceIds: [data.evidence[0].id]
    }))
  })
}
function one(s) {
  const installed = seedServiceFixture(s, 'demo-build-assistant', null)
  return s.save(
    {
      ...installed,
      cases: [
        {
          id: 'one',
          name: 'One',
          prompt: 'Complete the task',
          files: [{ path: 'input.txt', text: 'same input' }],
          checks: [{ kind: 'answer-contains', value: 'OK' }]
        }
      ]
    },
    null
  )
}

test('native CLI models load without copying credentials; edits reach the source JSONC file and preserve unknown fields', () =>
  fixture(async (base) => {
    const home = join(base, 'native')
    await mkdir(home)
    const file = join(home, 'settings.json')
    await writeFile(
      file,
      '{\n// preserve comment\n"modelProviders":{"openai":' +
        JSON.stringify(
          Array.from({ length: 5 }, (_, i) => ({
            id: 'm' + i,
            name: 'Model ' + i,
            baseUrl: 'https://example.test/v1',
            apiKey: 'PRIVATE_KEY',
            extra: { n: i }
          }))
        ) +
        '},"generation":{"temperature":0.4}}'
    )
    const settings = new SettingsStore(base, {
      QWEN_HOME: home,
      QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
    })
    const studio = new StudioStore(join(base, 'studio.json'), codec, (cwd) =>
      settings.nativeModels(cwd)
    )
    const view = studio.view('chat', null)
    assert.equal(view.profiles.length, 5)
    assert.ok(!JSON.stringify(view).includes('PRIVATE_KEY'))
    const model = view.profiles[1]
    studio.select('chat', model.id)
    const runtime = studio.runtime('chat', base)
    assert.equal(runtime.model, 'm1')
    assert.equal(Object.keys(runtime.env).length, 0)
    settings.saveNativeModel(
      {
        id: model.id,
        sourceRevision: model.sourceRevision,
        label: 'Renamed',
        model: model.model,
        provider: model.provider,
        baseUrl: 'https://new.test/v1'
      },
      null
    )
    const raw = await readFile(file, 'utf8')
    assert.ok(raw.includes('// preserve comment'))
    assert.ok(raw.includes('PRIVATE_KEY'))
    assert.ok(raw.includes('"n":1'))
    assert.equal(studio.view('chat', null).profiles[1].baseUrl, 'https://new.test/v1')
    assert.throws(
      () =>
        settings.saveNativeModel(
          { id: model.id, sourceRevision: model.sourceRevision, label: 'Stale' },
          null
        ),
      /changed/
    )
    assert.equal(settings.testRuntimeConfig(null).settings.generation.temperature, 0.4)
    const reopened = new StudioStore(join(base, 'studio.json'), codec, (cwd) =>
      settings.nativeModels(cwd)
    )
    assert.equal(reopened.view('chat', null).selectedModelId, model.id)
  }))

test('with/without-skill compares the same task and resources in fresh sessions without exposing the skill instructions to baseline', () =>
  fixture(async (base) => {
    const calls = []
    const s = service(base, (c) => {
      calls.push(c)
      return session(c, 'OK')
    })
    let suite = one(s)
    suite = s.save({ ...suite, comparison: { kind: 'without-skill' } }, null)
    const batch = await s.run(1, suite.id)
    await wait(() => !s.busy)
    const report = s.store.run(batch.id)
    assert.equal(report.cases.length, 2)
    assert.ok(report.cases.every((c) => c.status === 'passed'))
    const [candidate, reference] = calls
    assert.notEqual(candidate.options.sessionId, reference.options.sessionId)
    assert.notEqual(candidate.options.cwd, reference.options.cwd)
    assert.ok(existsSync(join(candidate.options.cwd, '.qwen/skills/under-test/SKILL.md')))
    assert.ok(!existsSync(join(reference.options.cwd, '.qwen/skills/under-test/SKILL.md')))
    assert.ok(reference.options.excludeTools.includes('skill'))
    for (const c of calls) {
      assert.equal(await readFile(join(c.options.cwd, 'input.txt'), 'utf8'), 'same input')
      assert.ok(existsSync(join(c.options.cwd, 'skill-resources/scripts/ci.mjs')))
      assert.ok(!existsSync(join(c.options.cwd, 'skill-resources/SKILL.md')))
    }
    assert.equal(report.cases[0].scenarioId, report.cases[1].scenarioId)
    s.review(batch.id, report.cases[0].id, 'failed', 'A reviewer found a problem')
    const saved = new SkillTestsStore(join(base, 'lab')).run(batch.id)
    assert.equal(saved.cases[0].status, 'passed')
    assert.equal(saved.cases[0].manualReview.verdict, 'failed')
    assert.ok(s.reportHTML(batch.id, 'en').includes('A reviewer found a problem'))
  }))

test('version comparison snapshots two different installed packages and preserves the exact scenario definition', () =>
  fixture(async (base) => {
    const calls = []
    const s = service(base, (c) => {
      calls.push(c)
      return session(c, 'OK')
    })
    let suite = one(s)
    const reference = seedServiceFixture(s, 'repo-health-report', null)
    suite = s.save(
      {
        ...suite,
        comparison: { kind: 'versions', scope: reference.scope, skillId: reference.skillId }
      },
      null
    )
    const batch = await s.run(1, suite.id)
    await wait(() => !s.busy)
    assert.equal(calls.length, 2)
    const first = await readFile(
        join(calls[0].options.cwd, '.qwen/skills/under-test/SKILL.md'),
        'utf8'
      ),
      second = await readFile(
        join(calls[1].options.cwd, '.qwen/skills/under-test/SKILL.md'),
        'utf8'
      )
    assert.notEqual(first, second)
    const report = s.store.run(batch.id)
    assert.ok(report.referenceSkillRevision)
    const changed = s.save(
      { ...suite, cases: [{ ...suite.cases[0], prompt: 'Changed for next run' }] },
      null
    )
    assert.notEqual(report.suiteSnapshot.cases[0].prompt, changed.cases[0].prompt)
  }))

test('hybrid mode waits for the human, generates an editable AI suggestion and uses a separate reviewer model', () =>
  fixture(async (base) => {
    const calls = []
    const s = service(base, (c) => {
      calls.push(c)
      const kind = role(c)
      return session(
        c,
        kind === 'reviewer'
          ? judge(c)
          : kind === 'actor'
            ? JSON.stringify({ action: 'reply', text: 'Choose full', delaySeconds: 0 })
            : c.options.resume
              ? 'OK'
              : 'Which profile?'
      )
    })
    let suite = one(s)
    suite = s.save(
      {
        ...suite,
        reviewerModelProfileId: 'judge',
        cases: [
          {
            ...suite.cases[0],
            checks: [],
            dialogue: {
              mode: 'hybrid',
              persona: 'Choose full',
              criteria: ['Explain result'],
              maxMessages: 8,
              replyTimeoutSeconds: 30
            }
          }
        ]
      },
      null
    )
    const batch = await s.run(1, suite.id)
    await wait(() => s.runner.inputs(1).length)
    let pending = s.runner.inputs(1)[0]
    assert.equal(calls.filter((c) => role(c) === 'actor').length, 0)
    await assert.rejects(() => s.runner.suggest(2, pending.id), /available/)
    assert.equal(await s.runner.suggest(1, pending.id), 'Choose full')
    assert.equal(calls.filter((c) => role(c) === 'agent').length, 1)
    s.runner.reply(1, pending.id, 'Choose full and explain why')
    await wait(() => s.runner.inputs(1).length)
    s.runner.reply(1, s.runner.inputs(1)[0].id, null)
    await wait(() => !s.busy)
    const report = s.store.run(batch.id)
    assert.equal(report.cases[0].dialogue[2].source, 'assisted')
    const evaluation = calls.find((c) => role(c) === 'reviewer')
    assert.equal(evaluation.options.model, 'judge')
    assert.equal(evaluation.options.maxToolCalls, 0)
    assert.equal(report.reviewerModelLabel, 'Judge')
    assert.ok(!JSON.stringify(report).includes('REVIEWER_SECRET_123'))
  }))

test('large HTML reports collapse conversation and evidence; citations have descriptive names and valid anchors', () =>
  fixture(async (base) => {
    const s = service(base, (c) => session(c, 'OK'))
    const suite = one(s),
      batch = await s.run(1, suite.id)
    await wait(() => !s.busy)
    const report = s.store.run(batch.id),
      result = report.cases[0]
    result.dialogue = [
      { id: 'm', role: 'assistant', source: 'agent', at: new Date().toISOString(), text: 'OK' }
    ]
    result.evidence = Array.from({ length: 28 }, (_, i) => ({
      id: 'e' + (i + 1),
      kind: 'tool',
      text: JSON.stringify({ tool: 'run_shell_command', output: 'OK' })
    }))
    result.assessments = [
      { criterion: 'Result', status: 'passed', reason: 'Observed', evidenceIds: ['e28'] }
    ]
    const html = skillTestReportHTML(report, 'en')
    assert.ok(html.includes('Tool result 28 · run_shell_command'))
    assert.ok(!html.includes('>e28<'))
    assert.ok(!html.includes('<script'))
    const { createRequire } = await import('node:module')
    const { JSDOM } = createRequire(import.meta.url)('jsdom')
    const dom = new JSDOM(html),
      doc = dom.window.document
    assert.equal(doc.querySelectorAll('details.evidence:not([open])').length, 28)
    assert.equal(doc.querySelector('.dialogue-history').open, false)
    assert.ok(doc.querySelector(doc.querySelector('.citations a').getAttribute('href')))
    dom.window.close()
  }))

test('answering manually cancels an in-flight AI suggestion and rejects duplicate generation', () =>
  fixture(async (base) => {
    const calls = []
    const s = service(base, (c) => {
      calls.push(c)
      if (role(c) === 'actor')
        return {
          initialized: new Promise(() => {}),
          close: async () => {},
          async *[Symbol.asyncIterator]() {}
        }
      return session(c, role(c) === 'reviewer' ? judge(c) : 'OK')
    })
    let suite = one(s)
    suite = s.save(
      {
        ...suite,
        cases: [
          {
            ...suite.cases[0],
            checks: [],
            dialogue: {
              mode: 'hybrid',
              persona: 'Choose',
              criteria: ['Explain result'],
              maxMessages: 8,
              replyTimeoutSeconds: 30
            }
          }
        ]
      },
      null
    )
    await s.run(1, suite.id)
    await wait(() => s.runner.inputs(1).length)
    const pending = s.runner.inputs(1)[0]
    const suggestion = s.runner.suggest(1, pending.id)
    await wait(() => calls.some((c) => role(c) === 'actor'))
    await assert.rejects(() => s.runner.suggest(1, pending.id), /available/)
    const rejected = assert.rejects(suggestion, /cancel|abort|active/i)
    s.runner.reply(1, pending.id, 'My own reply')
    await rejected
    await wait(() => s.runner.inputs(1).length)
    s.runner.reply(1, s.runner.inputs(1)[0].id, null)
    await wait(() => !s.busy)
    assert.equal(s.runner.inputs(1).length, 0)
  }))

test('portable version-comparison suites resolve reference packages by name and exclude device-local model IDs', () =>
  fixture(async (base) => {
    const s = service(base, (c) => session(c, 'OK'))
    let suite = one(s)
    const reference = seedServiceFixture(s, 'repo-health-report', null)
    suite = s.save(
      {
        ...suite,
        reviewerModelProfileId: 'private-local-model',
        comparison: { kind: 'versions', scope: reference.scope, skillId: reference.skillId }
      },
      null
    )
    const text = s.suiteJSON(suite.id)
    const exported = JSON.parse(text)
    assert.equal(exported.comparison.skillId, undefined)
    assert.equal(exported.comparison.skillName, 'repo-health-report')
    assert.equal(exported.reviewerModelProfileId, null)
    assert.ok(!text.includes('private-local-model'))
    const file = join(base, 'suite.json')
    await writeFile(file, text)
    const imported = s.import(file, null)
    assert.equal(imported.comparison.skillId, reference.skillId)
    assert.equal(imported.comparison.kind, 'versions')
  }))

test('native model catalogue follows project provider overrides, supports protocol aliases and preserves unrelated effective settings', () =>
  fixture(async (base) => {
    const home = join(base, 'qwen'),
      project = join(base, 'project')
    await mkdir(home)
    await mkdir(join(project, '.qwen'), { recursive: true })
    await writeFile(
      join(home, 'settings.json'),
      JSON.stringify({
        providerProtocol: { custom: 'openai' },
        modelProviders: { custom: [{ id: 'global', apiKey: 'GLOBAL_PRIVATE' }] },
        security: { auth: { selectedType: 'openai' }, customPolicy: true },
        generation: { temperature: 0.3 },
        tools: { customOption: 'retain' }
      })
    )
    const path = join(project, '.qwen', 'settings.json')
    await writeFile(
      path,
      JSON.stringify({
        modelProviders: {
          custom: [
            {
              id: 'local',
              name: 'Local',
              apiKey: 'LOCAL_PRIVATE',
              baseUrl: 'https://local.test/v1'
            }
          ]
        }
      })
    )
    const settings = new SettingsStore(base, {
      QWEN_HOME: home,
      QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
    })
    const models = settings.nativeModels(project)
    assert.equal(models.length, 1)
    assert.equal(models[0].model, 'local')
    assert.equal(models[0].source, 'project')
    assert.equal(models[0].provider, 'openai')
    assert.equal(models[0].sourcePath, realpathSync(path))
    const config = settings.testRuntimeConfig(project).settings
    assert.equal(config.security.customPolicy, true)
    assert.equal(config.tools.customOption, 'retain')
    assert.equal(config.generation.temperature, 0.3)
  }))

test('native model source paths and edits follow a project directory alias', (t) =>
  fixture(async (base) => {
    const target = join(base, 'target-project'),
      alias = join(base, 'project-alias')
    await mkdir(join(target, '.qwen'), { recursive: true })
    const file = join(target, '.qwen/settings.json')
    await writeFile(
      file,
      JSON.stringify({
        modelProviders: { openai: [{ id: 'alias-model', name: 'Before', apiKey: 'KEEP_PRIVATE' }] }
      })
    )
    try {
      await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) {
        t.skip('Directory links are unavailable in this environment')
        return
      }
      throw error
    }
    const settings = new SettingsStore(base, {
      QWEN_HOME: join(base, 'home'),
      QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
    })
    const [model] = settings.nativeModels(alias)
    assert.equal(model.sourcePath, realpathSync(file))
    assert.equal(model.sourcePath, realpathSync(join(alias, '.qwen/settings.json')))
    settings.saveNativeModel(
      {
        id: model.id,
        sourceRevision: model.sourceRevision,
        label: 'After',
        model: model.model,
        provider: model.provider,
        baseUrl: 'https://alias.test/v1'
      },
      alias
    )
    const saved = JSON.parse(await readFile(file, 'utf8')).modelProviders.openai[0]
    assert.equal(saved.name, 'After')
    assert.equal(saved.apiKey, 'KEEP_PRIVATE')
    assert.equal(settings.nativeModels(target)[0].sourcePath, model.sourcePath)
  }))

test('native connection detection resolves settings.env credentials across restarts without changing process env', () =>
  fixture(async (base) => {
    const home = join(base, 'qwen'),
      project = join(base, 'project')
    await mkdir(home)
    await mkdir(join(project, '.qwen'), { recursive: true })
    const options = { QWEN_HOME: home, QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json') }
    await writeFile(
      join(home, 'settings.json'),
      JSON.stringify({
        env: { PROXYAPI_API_KEY: 'USER_PRIVATE' },
        security: { auth: { selectedType: 'openai' } },
        model: { name: 'model-1' },
        modelProviders: {
          openai: [
            { id: 'model-1', envKey: 'PROXYAPI_API_KEY', baseUrl: 'https://example.invalid/v1' }
          ]
        }
      })
    )
    await writeFile(
      join(project, '.qwen', 'settings.json'),
      JSON.stringify({ env: { PROXYAPI_API_KEY: 'PROJECT_PRIVATE' } })
    )
    const external = {}
    const before = process.env.PROXYAPI_API_KEY
    const settings = new SettingsStore(base, options)
    assert.equal(settings.connectionConfigured(null, external), true)
    assert.equal(settings.connectionConfigured(project, external), true)
    assert.equal(new SettingsStore(base, options).connectionConfigured(project, {}), true)
    assert.equal(settings.connectionConfigured(project, { PROXYAPI_API_KEY: '' }), false)
    assert.equal(process.env.PROXYAPI_API_KEY, before)
    assert.equal(Object.keys(external).length, 0)
    const raw = await readFile(join(home, 'settings.json'), 'utf8')
    await writeFile(
      join(home, 'settings.json'),
      raw.replace('PROXYAPI_API_KEY":"USER_PRIVATE', 'SOME_OTHER_KEY":"USER_PRIVATE')
    )
    assert.equal(settings.connectionConfigured(null, { OPENAI_API_KEY: 'unrelated-key' }), false)
  }))
