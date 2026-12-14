import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { root } from './main-harness.mjs'

test('visual workflow template saves as project blocks and starts with form inputs', async (t) => {
  const bundle = await build({
    stdin: {
      resolveDir: root,
      contents: "import {openWorkflows} from './src/renderer/src/workflows-panel'; export {openWorkflows};"
    },
    bundle: true, write: false, format: 'iife', globalName: 'workflows'
  })
  const { window } = new JSDOM('<!doctype html><body></body>', {
    url: 'http://localhost', runScripts: 'outside-only',
    beforeParse(window) { window.structuredClone = structuredClone }
  })
  t.after(() => window.close())
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  window.HTMLDialogElement.prototype.close = function () { this.open = false }
  window.eval(bundle.outputFiles[0].text)
  const yes = value => ({ ok: true, value })
  let saved, started
  const mock = {
    getWorkflows: async () => yes({ cwd: '/fixture', userSettings: '/home/.qwen/settings.json', projectSettings: '/fixture/.qwen/settings.json', files: [] }),
    getWorkflowRun: async () => yes(null),
    saveWorkflow: async graph => yes(saved = { name: graph.name, graph, revision: 'r1', source: '// fixture' }),
    startWorkflow: async (name, revision, args) => { started = { name, revision, args }; return yes() }
  }
  window.workflows.openWorkflows(mock, () => {})
  const find = (label, scope = window.document) => {
    const found = Array.from(scope.querySelectorAll('button')).find(node => node.textContent === label)
    assert.ok(found, label)
    return found
  }
  await delay(5)
  find('Use a template').click()
  assert.equal(window.document.querySelectorAll('.workflow-node').length, 5)
  assert.equal(window.document.querySelectorAll('.workflow-wires path').length, 5)
  assert.equal(find('Save').disabled, false)
  find('Save').click()
  await delay(5)
  assert.equal(saved.name, 'compare-perspectives')
  find('Run workflow').click()
  const modal = window.document.querySelector('.workflow-args-dialog')
  assert.ok(modal)
  modal.querySelector('textarea').value = 'Which option should we build?'
  find('Run workflow', modal).click()
  await delay(5)
  assert.equal(started?.revision, 'r1')
  assert.equal(started?.args.question, 'Which option should we build?')
})

test('ports connect by click or drag and block cycles before saving', async (t) => {
  const bundle = await build({
    stdin: {
      resolveDir: root,
      contents: "export {openWorkflows} from './src/renderer/src/workflows-panel';"
    },
    bundle: true, write: false, format: 'iife', globalName: 'workflows'
  })
  const { window } = new JSDOM('<!doctype html><body></body>', {
    url: 'http://localhost', runScripts: 'outside-only',
    beforeParse(window) { window.structuredClone = structuredClone }
  })
  t.after(() => window.close())
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  window.HTMLDialogElement.prototype.close = function () { this.open = false }
  window.eval(bundle.outputFiles[0].text)
  const { document } = window
  const yes = value => ({ ok: true, value })
  let saved
  window.workflows.openWorkflows({
    getWorkflows: async () => yes({ cwd: '/fixture', userSettings: '/home/.qwen/settings.json', projectSettings: '/fixture/.qwen/settings.json', files: [] }),
    getWorkflowRun: async () => yes(null),
    saveWorkflow: async graph => yes(saved = { name: graph.name, graph, revision: 'r1', source: '// fixture' })
  }, () => {})
  const click = label => Array.from(document.querySelectorAll('button')).find(node => node.textContent === label).click()
  const port = (id, suffix) => document.querySelector(`[data-node="${id}"] .workflow-port-${suffix}`)
  const help = () => document.querySelector('.workflow-connect-help p').textContent
  const wires = () => document.querySelectorAll('.workflow-wires path:not(.workflow-wire-preview)').length
  await delay(5)
  click('New workflow')
  assert.match(help(), /Drag from OUT to IN/)
  click('Add agent')
  click('Add agent')
  const [a, b] = Array.from(document.querySelectorAll('[data-node^="s_"]'), node => node.dataset.node)

  port('start', 'out').click()
  assert.match(help(), /choose an input/)
  assert.equal(document.querySelector('[data-node="result"]').classList.contains('can-link'), false)
  port(a, 'in').click()
  assert.equal(wires(), 1)
  assert.match(help(), /Connected/)
  port('start', 'out').click()
  port(a, 'in').click()
  assert.match(help(), /already connected/)
  click('Cancel connection')
  assert.equal(wires(), 1)

  const output = port(a, 'out')
  document.elementFromPoint = () => port(b, 'in')
  const fire = (type, x, y) => output.dispatchEvent(new window.PointerEvent(type, {
    bubbles: true, button: 0, pointerId: 7, clientX: x, clientY: y
  }))
  fire('pointerdown', 70, 50)
  fire('pointermove', 160, 70)
  assert.ok(document.querySelector('.workflow-wire-preview')?.hasAttribute('d'))
  fire('pointerup', 160, 70)
  assert.equal(wires(), 2)
  assert.equal(document.querySelector('.workflow-wire-preview'), null)

  port(b, 'out').click()
  port(a, 'in').click()
  assert.match(help(), /would create a loop/)
  document.querySelector('.workflow-dialog').dispatchEvent(new window.Event('cancel', { cancelable: true }))
  assert.equal(document.querySelector('.workflow-dialog').open, true)
  assert.equal(wires(), 2)

  port(b, 'out').click()
  port('result', 'in').click()
  assert.equal(wires(), 3)
  click('Save')
  await delay(5)
  assert.deepEqual(Array.from(saved.graph.steps[0].sources), ['start'])
  assert.deepEqual(Array.from(saved.graph.steps[1].sources), ['step:' + a])
  assert.deepEqual(Array.from(saved.graph.outputs), [b])
})

test('workflow particles track active nodes, and completed output renders safe Markdown by step', async (t) => {
  const bundle = await build({
    stdin: {
      resolveDir: root,
      contents: "export {openWorkflows} from './src/renderer/src/workflows-panel';"
    },
    bundle: true, write: false, format: 'iife', globalName: 'workflows'
  })
  const { window } = new JSDOM('<!doctype html><body></body>', {
    url: 'http://localhost', runScripts: 'outside-only',
    beforeParse(window) { window.structuredClone = structuredClone }
  })
  t.after(() => window.close())
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  window.HTMLDialogElement.prototype.close = function () { this.open = false }
  window.eval(bundle.outputFiles[0].text)
  const { document } = window
  const yes = value => ({ ok: true, value })
  const graph = {
    version: 1, name: 'digest', description: '', inputs: [], outputs: ['c'],
    steps: [{ id: 'c', title: 'Synthesis', prompt: 'Summarize', sources: ['start'], x: 288, y: 80 }]
  }
  let completed = false
  let approvals = []
  let output = JSON.stringify({
    c: '## Recommendation\n\n**Build it.**\n\n- One\n- Two\n\n<img src=x onerror=alert(1)>\n\n[Unsafe](javascript:alert(1))',
    metrics: { files: 2 }
  }, null, 2)
  window.workflows.openWorkflows({
    getWorkflows: async () => yes({ cwd: '/fixture', userSettings: '/home/.qwen/settings.json', projectSettings: null, files: [{ name: 'digest' }] }),
    getWorkflow: async () => yes({ name: 'digest', graph, source: '// fixture', revision: 'r' }),
    getWorkflowRun: async () => yes({
      name: 'digest', status: completed ? 'completed' : 'running', output: completed ? output : undefined,
      steps: [{ id: 'c', status: completed ? 'completed' : 'running' }], logs: ['Native log'], approvals
    })
  }, () => {})
  await delay(20)
  document.querySelector('.workflow-file').click()
  await delay(20)
  assert.equal(document.querySelectorAll('[data-node="c"] .activity-particles i').length, 9)
  assert.equal(document.querySelector('[data-node="start"] .activity-particles'), null)
  approvals = [{ id: 'approval', title: 'Write a file?', description: '', options: [] }]
  await delay(850)
  assert.equal(document.querySelector('[data-node="c"] .activity-particles'), null)
  assert.equal(document.querySelector('.workflow-approval strong').textContent, 'Write a file?')
  approvals = []
  completed = true
  await delay(850)
  assert.equal(document.querySelector('[data-node="c"] .activity-particles'), null)
  assert.equal(document.querySelector('.workflow-result-card h5').textContent, 'Synthesis')
  assert.equal(document.querySelector('.workflow-result-card h2').textContent, 'Recommendation')
  assert.equal(document.querySelector('.workflow-result-card strong').textContent, 'Build it.')
  assert.deepEqual(Array.from(document.querySelectorAll('.workflow-result-card li'), x => x.textContent), ['One', 'Two'])
  assert.equal(document.querySelector('.workflow-result-card img'), null)
  assert.equal(document.querySelector('.workflow-result-card a').hasAttribute('href'), false)
  assert.deepEqual(JSON.parse(document.querySelector('.workflow-result-data').textContent), { files: 2 })
  assert.equal(document.querySelector('.workflow-run-step strong').textContent, 'Synthesis')
  const log = [...document.querySelectorAll('.workflow-run-section')].at(-1)
  assert.equal(log.open, false)
  assert.equal(log.querySelector('pre').textContent, 'Native log')
  output = JSON.stringify({ c: '## Long response\n\n' + 'x\\y '.repeat(2000) }, null, 2).slice(0, 6000)
  await delay(850)
  assert.equal(document.querySelector('.workflow-result-card h2').textContent, 'Long response')
  assert.match(document.querySelector('.workflow-output-note').textContent, /cut off/)
})
