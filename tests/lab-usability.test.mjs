import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { loadTypeScript } from './load-typescript.mjs'
import { root } from './main-harness.mjs'
const require = createRequire(import.meta.url),
  { JSDOM } = require('jsdom')
const { SettingsStore } = loadTypeScript('src/main/settings-store.ts')
const { skillTestReportHTML } = loadTypeScript('src/main/skill-test-report.ts')
const { effectiveCaseStatus } = loadTypeScript('src/shared/lab-results.ts')
async function fixture(fn) {
  const base = await mkdtemp(join(tmpdir(), 'qwen-usability-'))
  try {
    await fn(base)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
async function storeFixture(base) {
  const home = join(base, 'qwen'),
    project = join(base, 'project')
  await mkdir(home)
  await mkdir(project)
  const file = join(home, 'settings.json')
  await writeFile(
    file,
    '{\n// keep this comment\n"env":{"PRIVATE_KEY":"DO_NOT_EXPOSE"},"model":{"name":"old"},"security":{"auth":{"selectedType":"openai"}},"modelProviders":{"openai":[{"id":"old","name":"Old","envKey":"PRIVATE_KEY","apiKey":"KEEP_SECRET","baseUrl":"https://example.invalid/v1","generationConfig":{"reasoning":{"effort":"medium"}},"extraOption":17}]},"mcpServers":{"keep":{"command":"node"}}\n}'
  )
  return {
    file,
    project,
    store: new SettingsStore(base, {
      QWEN_HOME: home,
      QWEN_CODE_SYSTEM_SETTINGS_PATH: join(base, 'system.json')
    })
  }
}

test('settings model management edits the real JSONC catalogue, preserves secrets/options and selects the CLI default', () =>
  fixture(async (base) => {
    const { store, file, project } = await storeFixture(base)
    let view = store.settingsModels('user', project)
    assert.ok(!JSON.stringify(view).includes('KEEP_SECRET'))
    assert.ok(!JSON.stringify(view).includes('DO_NOT_EXPOSE'))
    view = store.changeSettingsModel(
      {
        scope: 'user',
        revision: view.revision,
        action: 'save',
        id: view.models[0].id,
        group: 'openai',
        provider: 'openai',
        model: 'renamed',
        label: 'Renamed',
        baseUrl: 'https://example.invalid/v1',
        envKey: 'PRIVATE_KEY',
        useAsDefault: true
      },
      project
    )
    let raw = await readFile(file, 'utf8')
    assert.ok(raw.includes('// keep this comment'))
    let saved = store.testRuntimeConfig(project).settings
    assert.equal(saved.model.name, 'renamed')
    assert.equal(saved.modelProviders.openai[0].apiKey, 'KEEP_SECRET')
    assert.equal(saved.modelProviders.openai[0].extraOption, 17)
    assert.equal(saved.modelProviders.openai[0].generationConfig.reasoning.effort, 'medium')
    assert.ok(saved.mcpServers.keep)
    view = store.changeSettingsModel(
      {
        scope: 'user',
        revision: view.revision,
        action: 'save',
        id: null,
        group: 'proxyapi',
        provider: 'openai',
        model: 'qwen-test',
        label: 'Qwen',
        baseUrl: 'https://proxy.example.invalid/v1',
        envKey: 'PRIVATE_KEY',
        useAsDefault: true
      },
      project
    )
    saved = store.testRuntimeConfig(project).settings
    assert.equal(saved.providerProtocol.proxyapi, 'openai')
    assert.equal(saved.model.name, 'qwen-test')
    assert.equal(view.selectedModelId, 'cli:proxyapi:qwen-test')
    view = store.changeSettingsModel(
      { scope: 'user', revision: view.revision, action: 'select', id: 'cli:openai:renamed' },
      project
    )
    assert.equal(view.selectedModelId, 'cli:openai:renamed')
    view = store.changeSettingsModel(
      { scope: 'user', revision: view.revision, action: 'delete', id: 'cli:proxyapi:qwen-test' },
      project
    )
    assert.equal(view.models.length, 1)
    assert.equal(store.testRuntimeConfig(project).settings.model.name, 'renamed')
  }))
test('catalogue writes reject stale revisions, invalid routes and cross-scope changes without partial writes', () =>
  fixture(async (base) => {
    const { store, file, project } = await storeFixture(base)
    const view = store.settingsModels('user', project),
      original = await readFile(file, 'utf8')
    const request = {
      scope: 'user',
      revision: view.revision,
      action: 'save',
      id: null,
      group: 'openai',
      provider: 'openai',
      model: 'new',
      label: 'New',
      baseUrl: 'https://example.invalid/v1',
      envKey: 'PRIVATE_KEY',
      useAsDefault: false
    }
    for (const patch of [
      { revision: 'stale' },
      { group: '__proto__' },
      { baseUrl: 'javascript:alert(1)' },
      { model: 'old' },
      { envKey: 'bad key' }
    ])
      assert.throws(() => store.changeSettingsModel({ ...request, ...patch }, project))
    assert.equal(await readFile(file, 'utf8'), original)
    const projectView = store.settingsModels('project', project)
    assert.throws(
      () =>
        store.changeSettingsModel(
          {
            scope: 'project',
            revision: projectView.revision,
            action: 'delete',
            id: view.models[0].id
          },
          project
        ),
      /область/
    )
    await writeFile(
      join(base, 'system.json'),
      JSON.stringify({ model: { name: 'company-managed' } })
    )
    assert.throws(
      () =>
        store.changeSettingsModel(
          { scope: 'user', revision: view.revision, action: 'select', id: view.models[0].id },
          project
        ),
      /политикой/
    )
    assert.equal(await readFile(file, 'utf8'), original)
  }))
test('manual verdict controls final report badges, navigation and totals while automatic evidence remains unchanged', () => {
  const one = {
    id: 'one',
    name: 'One',
    status: 'review',
    answer: '',
    checks: [],
    trace: [],
    artifacts: [],
    manualReview: { verdict: 'passed', comment: 'Accepted by tester', at: '2026-12-02T15:00:00Z' }
  }
  const two = {
    ...one,
    id: 'two',
    name: 'Two',
    status: 'passed',
    manualReview: { ...one.manualReview, verdict: 'failed', comment: 'Rejected by tester' }
  }
  assert.equal(effectiveCaseStatus(one), 'passed')
  assert.equal(effectiveCaseStatus(two), 'failed')
  assert.equal(one.status, 'review')
  assert.equal(two.status, 'passed')
  const batch = {
    id: 'batch',
    name: 'Report',
    skillName: 'demo',
    skillRevision: 'rev',
    status: 'done',
    createdAt: '2026-12-02T14:00:00Z',
    modelLabel: 'model',
    cases: [one, two],
    scope: 'user',
    sourceCwd: null
  }
  const dom = new JSDOM(skillTestReportHTML(batch, 'en')),
    d = dom.window.document
  assert.equal(d.querySelector('#case-1').dataset.status, 'passed')
  assert.equal(d.querySelector('#case-2').dataset.status, 'failed')
  assert.equal(d.querySelector('#case-1 .case-title .badge').textContent, 'Passed')
  assert.equal(d.querySelector('#case-2 .case-title .badge').textContent, 'Failed')
  const stats = [...d.querySelectorAll('.stat')].map((n) => n.textContent)
  assert.ok(stats.includes('1Passed'))
  assert.ok(stats.includes('1Failed'))
  assert.ok(stats.includes('0Needs review'))
  assert.match(d.querySelector('#case-1 .manual-review').textContent, /Accepted by tester/)
  assert.match(d.querySelector('#case-2 .manual-review').textContent, /Rejected by tester/)
  assert.equal(d.querySelector('#case-1 .manual-review .badge').textContent, 'Needs review')
  dom.window.close()
})
async function bundle(entry) {
  return (
    await build({
      stdin: { contents: entry, resolveDir: root },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      write: false,
      target: 'es2022'
    })
  ).outputFiles[0].text
}
function createDOM(source, api) {
  const dom = new JSDOM('<!doctype html><body></body>', {
    runScripts: 'outside-only',
    url: 'http://localhost'
  })
  dom.window.api = api
  dom.window.structuredClone = structuredClone
  dom.window.localStorage.setItem('qwen-desktop-language', 'ru')
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  dom.window.eval(source)
  return dom
}
const tick = () => new Promise((r) => setTimeout(r, 10))
async function wait(fn) {
  const end = Date.now() + 5000
  while (!fn()) {
    if (Date.now() > end) throw Error('DOM wait timed out')
    await tick()
  }
}
test('settings UI edits and selects native CLI models without a text editor', () =>
  fixture(async (base) => {
    const { store, project } = await storeFixture(base),
      saved = []
    const api = {
      getSettings: async (scope) => ({ ok: true, value: store.load(scope, project) }),
      getSettingsModels: async (scope) => ({
        ok: true,
        value: store.settingsModels(scope, project)
      }),
      changeSettingsModel: async (request) => ({
        ok: true,
        value: { models: store.changeSettingsModel(request, project), workspace: { changed: true } }
      })
    }
    const source = await bundle(
      "import {openSettings} from './src/renderer/src/settings-panel';globalThis.open=()=>openSettings(globalThis.api,true,()=>globalThis.saved.push(1),()=>{});"
    )
    const dom = createDOM(source, api)
    dom.window.saved = saved
    const d = dom.window.document
    dom.window.open()
    await wait(() => d.querySelector('#settings-models-section'))
    d.querySelector('#settings-models-section').click()
    await wait(() => d.querySelector('#settings-model-add'))
    d.querySelector('#settings-model-add').click()
    const fill = (id, text) => (d.querySelector(id).value = text)
    fill('#settings-model-id', 'qwen-ui')
    fill('#settings-model-label', 'Qwen UI')
    fill('#settings-model-url', 'https://example.invalid/v1')
    fill('#settings-model-env', 'PRIVATE_KEY')
    d.querySelector('#settings-model-save').click()
    await wait(
      () =>
        store.settingsModels('user', project).models.length === 2 &&
        !d.querySelector('.settings-model-editor')
    )
    assert.equal(d.querySelector('.settings-model-editor'), null)
    assert.ok(saved.length)
    d.querySelector('#settings-default-model').value = 'cli:openai:qwen-ui'
    d.querySelector('#settings-default-model').dispatchEvent(new dom.window.Event('change'))
    d.querySelector('#settings-model-select').click()
    await wait(() => store.testRuntimeConfig(project).settings.model.name === 'qwen-ui')
    assert.equal(d.querySelector('#settings-default-model').value, 'cli:openai:qwen-ui')
    assert.ok(!d.body.textContent.includes('KEEP_SECRET'))
    dom.window.close()
  }))
test('live Lab permits read-only scenario navigation and retains scroll, disclosures and manual verdicts across events', async () => {
  const cases = [
    {
      id: 'one',
      name: 'First',
      prompt: 'First task',
      files: [],
      checks: [{ kind: 'file-exists', path: 'first.txt' }]
    },
    {
      id: 'two',
      name: 'Second',
      prompt: 'Second task',
      files: [],
      checks: [{ kind: 'file-exists', path: 'second.txt' }]
    }
  ]
  const suite = {
    id: 'suite',
    revision: 'revision',
    name: 'Suite',
    scope: 'user',
    skillId: 'skill',
    skillName: 'demo',
    sourceCwd: null,
    modelProfileId: null,
    invocation: 'explicit',
    permissionMode: 'yolo',
    useMcp: false,
    timeoutSeconds: 60,
    maxTurns: 20,
    maxToolCalls: 30,
    cases
  }
  const result = {
    id: 'one',
    name: 'First',
    status: 'running',
    answer: '',
    checks: [],
    trace: [],
    artifacts: [],
    dialogue: [
      { id: 'm1', role: 'user', source: 'initial', at: '2026-12-02', text: 'First task' },
      { id: 'm2', role: 'assistant', source: 'agent', at: '2026-12-02', text: 'Choose an option' }
    ]
  }
  const batch = {
    id: 'run',
    suiteId: 'suite',
    name: 'Suite',
    purpose: 'test',
    scope: 'user',
    skillName: 'demo',
    skillRevision: 'rev',
    suiteSnapshot: suite,
    status: 'running',
    createdAt: '2026-12-02',
    modelLabel: 'Model',
    sourceCwd: null,
    cases: [result]
  }
  const listeners = new Set()
  let view = { suites: [suite], runs: [batch], activeBatchId: 'run', permissions: [] },
    fetches = 0,
    hold
  const api = {
    getSkills: async () => ({ ok: true, value: { entries: [] } }),
    getStudio: async () => ({ ok: true, value: { profiles: [] } }),
    getSkillTests: async () => ({ ok: true, value: structuredClone(view) }),
    getSkillTestRun: async () => {
      fetches++
      if (hold) await hold
      return { ok: true, value: structuredClone(batch) }
    },
    onSkillTestEvent: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    reviewSkillTestRun: async (_id, _case, verdict, comment) => {
      result.manualReview = { verdict, comment, at: '2026-12-02' }
      return { ok: true }
    }
  }
  const source = await bundle(
    "import {openSkillTests} from './src/renderer/src/skill-tests-panel';globalThis.open=()=>openSkillTests(globalThis.api,true,()=>{});"
  )
  const dom = createDOM(source, api),
    d = dom.window.document
  dom.window.open()
  await wait(() => d.querySelector('[data-suite]'))
  d.querySelector('[data-suite]').click()
  await wait(() => d.querySelector('[data-test-case="two"]'))
  d.querySelector('[data-test-case="two"]').click()
  assert.equal(d.querySelector('[data-test-case="two"]').getAttribute('aria-selected'), 'true')
  assert.equal(d.querySelector('#test-case-name').value, 'Second')
  assert.equal(d.querySelector('#test-case-name').disabled, true)
  assert.equal(d.querySelector('[data-test-case="one"]').disabled, false)
  d.querySelector('[data-test-run]').click()
  await wait(() => d.querySelector('.test-case-result'))
  const replace = dom.window.Element.prototype.replaceChildren
  dom.window.Element.prototype.replaceChildren = function (...nodes) {
    if (this.classList.contains('studio-detail')) {
      this.scrollTop = 0
      this.closest('dialog').scrollTop = 0
    }
    return replace.apply(this, nodes)
  }
  const detail = d.querySelector('.studio-detail'),
    sidebar = d.querySelector('.studio-list'),
    dialog = d.querySelector('dialog')
  detail.scrollTop = 410
  sidebar.scrollTop = 75
  dialog.scrollTop = 25
  d.querySelector('.lab-scenario-snapshot').open = true
  d.querySelector('.lab-dialogue-history').open = false
  result.trace.push({ at: 'now', type: 'text', text: 'Updated' })
  const old = d.querySelector('.test-case-result')
  listeners.forEach((cb) => cb({ batchId: 'run', active: true }))
  await wait(() => d.querySelector('.test-trace pre').textContent.includes('Updated'))
  assert.equal(d.querySelector('.test-case-result'), old)
  assert.equal(detail.scrollTop, 410)
  assert.equal(sidebar.scrollTop, 75)
  assert.equal(dialog.scrollTop, 25)
  assert.equal(d.querySelector('.lab-scenario-snapshot').open, true)
  assert.equal(d.querySelector('.lab-dialogue-history').open, false)
  // An old async report response must not replace a suite opened while it was loading.
  let release
  hold = new Promise((r) => (release = r))
  const before = fetches
  listeners.forEach((cb) => cb({ batchId: 'run', active: true }))
  await wait(() => fetches > before)
  d.querySelector('[data-suite]').click()
  await wait(() => d.querySelector('#test-case-name'))
  release()
  hold = null
  await tick()
  await tick()
  assert.ok(d.querySelector('#test-case-name'))
  assert.equal(d.querySelector('.test-case-result'), null)
  batch.status = 'done'
  result.status = 'passed'
  view = { ...view, activeBatchId: null }
  listeners.forEach((cb) => cb({ batchId: 'run', active: false }))
  await tick()
  d.querySelector('[data-test-run]').click()
  await wait(() => d.querySelector('[data-manual-verdict="failed"]'))
  d.querySelector('[data-manual-verdict="failed"]').click()
  await wait(() => d.querySelector('.lab-final-verdict[data-verdict="failed"]'))
  assert.equal(d.querySelector('.test-case-result').dataset.status, 'failed')
  assert.equal(result.status, 'passed')
  assert.match(d.querySelector('.lab-final-verdict').textContent, /Автоматическая оценка/)
  dom.window.close()
})

test('native model secrets use a dedicated env entry and are not written into project settings or returned to the UI', () =>
  fixture(async (base) => {
    const { store, project } = await storeFixture(base)
    let view = store.settingsModels('user', project)
    const request = {
      scope: 'user', action: 'save', id: null, group: 'openai', provider: 'openai',
      model: 'new-native', label: 'New native', baseUrl: 'https://example.invalid/v1',
      envKey: '', apiKey: 'fixture-private-cli-key', useAsDefault: false
    }
    const projectView = store.settingsModels('project', project)
    assert.throws(() => store.changeSettingsModel({ ...request, scope: 'project', revision: projectView.revision }, project), /переменной окружения/)
    assert.equal(store.settingsModels('project', project).revision, projectView.revision)
    assert.throws(() => store.changeSettingsModel({ ...request, envKey: 'PRIVATE_KEY', revision: view.revision }, project), /либо/)
    view = store.changeSettingsModel({ ...request, revision: view.revision }, project)
    const saved = view.models.find(m => m.id === 'cli:openai:new-native')
    assert.ok(saved?.hasKey)
    assert.doesNotMatch(JSON.stringify(view), /fixture-private-cli-key/)
    let settings = store.testRuntimeConfig(project).settings
    assert.match(saved.envKey, /^QWEN_DESKTOP_KEY_/)
    assert.equal(settings.env[saved.envKey], 'fixture-private-cli-key')
    assert.equal(settings.env.PRIVATE_KEY, 'DO_NOT_EXPOSE')
    view = store.changeSettingsModel({
      ...request, id: saved.id, apiKey: undefined, clearApiKey: true, envKey: saved.envKey, revision: view.revision
    }, project)
    assert.equal(view.models.find(m => m.id === saved.id).hasKey, false)
    settings = store.testRuntimeConfig(project).settings
    assert.equal(Object.hasOwn(settings.env, saved.envKey), false)
    assert.equal(settings.env.PRIVATE_KEY, 'DO_NOT_EXPOSE')
  }))
