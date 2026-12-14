import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadTypeScript } from './load-typescript.mjs'

const require = createRequire(import.meta.url)
const { compileWorkflow, readWorkflow, saveWorkflow, validateGraph } = loadTypeScript('src/main/workflow-files.ts')
const { WorkflowExecution } = loadTypeScript('src/main/workflow-runner.ts')
const { SettingsStore } = loadTypeScript('src/main/settings-store.ts')

function graph() {
  return {
    version: 1, name: 'review', description: 'Independent perspectives and a synthesis',
    inputs: [{ key: 'question', label: 'Question', defaultValue: '' }],
    steps: [
      { id: 'a', title: 'First', prompt: 'Focus A', sources: ['input:question'], x: 256, y: 32 },
      { id: 'b', title: 'Second', prompt: 'Focus B', sources: ['input:question'], x: 256, y: 144 },
      { id: 'c', title: 'Summary', prompt: 'Focus C', sources: ['step:a', 'step:b'], x: 512, y: 80 }
    ],
    outputs: ['c']
  }
}

test('workflow project files round-trip a native graph and preserve hand-edited source', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'qwen-workflow-files-'))
  t.after(() => rm(cwd, { force: true, recursive: true }))
  const model = graph()
  const file = saveWorkflow(cwd, model, null)
  assert.deepEqual(JSON.parse(JSON.stringify(file.graph)), model)
  assert.match(file.source, /await parallel/)
  assert.match(file.source, /export const meta/)
  assert.throws(() => saveWorkflow(cwd, model, null), /EEXIST/)
  assert.throws(() => readWorkflow(cwd, '../review'), /Invalid workflow name/)
  const path = join(cwd, '.qwen', 'workflows', 'review.js')
  await writeFile(path, file.source + '\n// Edited by the user\n')
  assert.equal(readWorkflow(cwd, 'review').graph, null)
  assert.throws(() => saveWorkflow(cwd, model, file.revision), /changed on disk/)
  assert.match(await readFile(path, 'utf8'), /Edited by the user/)
  model.steps[0].sources.push('step:c')
  assert.throws(() => validateGraph(model), /cycle/)
})

test('real Qwen executes saved blocks with native parallelism, step IDs and data routing', { timeout: 90000 }, async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'qwen-native-workflow-')))
  const cwd = join(base, 'project'), home = join(base, 'qwen-home')
  await mkdir(cwd)
  await mkdir(home)
  const messages = []
  const server = createServer(async (req, res) => {
    try {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const body = JSON.parse(raw)
      assert.equal(req.headers.authorization, 'Bearer synthetic-catalogue-token')
      assert.equal(body.model, 'model-from-catalogue')
      const text = JSON.stringify(body.messages)
      messages.push(text)
      const call = text.includes('Focus A') && !text.includes('native-workflow-write') &&
        body.tools?.some(tool => tool.function?.name === 'write_file') ? {
          id: 'native-workflow-write', type: 'function', function: {
            name: 'write_file', arguments: JSON.stringify({ file_path: join(cwd, 'approved.txt'), content: 'approved' })
          }
        } : null
      const content = text.includes('Focus C') ? 'synthesis' : text.includes('Focus A') ? 'answer-a' : 'answer-b'
      const chunk = (delta, finish_reason) => ({
        id: 'native-workflow-local', object: 'chat.completion.chunk', created: 1, model: body.model,
        choices: [{ index: 0, delta, finish_reason }]
      })
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.end('data: ' + JSON.stringify(chunk(call ? { role: 'assistant', tool_calls: [{ index: 0, ...call }] } : { role: 'assistant', content }, null)) + '\n\ndata: ' +
          JSON.stringify(chunk({}, call ? 'tool_calls' : 'stop')) + '\n\ndata: [DONE]\n\n')
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ id: 'native-workflow-local', object: 'chat.completion', model: body.model,
          choices: [{ index: 0, message: call ? { role: 'assistant', tool_calls: [call] } : { role: 'assistant', content }, finish_reason: call ? 'tool_calls' : 'stop' }] }))
      }
    } catch (error) {
      res.writeHead(500).end(String(error))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const env = {
    QWEN_HOME: home,
    OPENAI_API_KEY: 'synthetic-workflow-test-token',
    OPENAI_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/v1',
    QWEN_USAGE_STATISTICS_ENABLED: 'false',
    QWEN_TELEMETRY_ENABLED: 'false',
    OTEL_SDK_DISABLED: 'true'
  }
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  t.after(async () => {
    for (const [key, val] of Object.entries(old)) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(base, { force: true, recursive: true, maxRetries: 3, retryDelay: 100 })
  })
  const initialSettings = JSON.stringify({
    $version: 4,
    tools: { workflowsEnabled: true },
    security: { auth: { selectedType: 'openai' } },
    model: { name: 'mock-model' }
  })
  const settingsFile = join(home, 'settings.json')
  await writeFile(settingsFile, initialSettings)
  const store = new SettingsStore(base)
  const catalogue = store.settingsModels('user', cwd)
  const updated = store.changeSettingsModel({
    scope: 'user', revision: catalogue.revision, action: 'save', id: null,
    group: 'openai', provider: 'openai', model: 'model-from-catalogue', label: 'Catalogue',
    baseUrl: env.OPENAI_BASE_URL, envKey: '', apiKey: 'synthetic-catalogue-token', useAsDefault: true
  }, cwd)
  assert.equal(updated.selectedModelId, 'cli:openai:model-from-catalogue')
  assert.equal(updated.models.find(m => m.id === updated.selectedModelId)?.hasKey, true)
  assert.doesNotMatch(JSON.stringify(updated), /synthetic-catalogue-token/)
  const originalSettings = await readFile(settingsFile, 'utf8')
  const persisted = JSON.parse(originalSettings)
  const provider = persisted.modelProviders.openai.find(model => model.id === 'model-from-catalogue')
  assert.equal(persisted.env[provider.envKey], 'synthetic-catalogue-token')
  assert.equal(Object.hasOwn(provider, 'apiKey'), false)
  const model = graph()
  model.steps[0].sources = ['start']
  const file = saveWorkflow(cwd, model, null)
  assert.equal(compileWorkflow(validateGraph(graph())).includes('Focus C'), true)
  const cli = join(dirname(require.resolve('@qwen-code/sdk/package.json')), 'dist', 'cli', 'cli.js')
  const states = []
  const execution = new WorkflowExecution()
  const answers = new Map()
  await execution.run({
    node: process.execPath, cli, cwd, file, args: { question: 'Choose a release workflow' },
    signal: AbortSignal.timeout(65000), update: state => {
      states.push(state)
      for (const approval of state.approvals) {
        const option = approval.options.find(item => item.id === "proceed_once")
        if (option && !answers.has(approval.id)) {
          answers.set(approval.id, execution.answer(approval.id, option.id).then(() => null, error => error))
        }
      }
    }
  })
  const last = states.at(-1)
  assert.equal(last?.status, 'completed', JSON.stringify(last))
  assert.deepEqual(Array.from(new Set(last.steps.map(step => step.id))).sort(), ['a','b','c'])
  assert.match(last.output ?? '', /synthesis/)
  assert.equal(answers.size, 1)
  assert.deepEqual(await Promise.all(answers.values()), [null])
  assert.equal(await readFile(join(cwd, 'approved.txt'), 'utf8'), 'approved')
  assert.ok(messages.some(text => text.includes('Focus A') && text.includes('Choose a release workflow')))
  assert.ok(messages.some(text => text.includes('Focus C') && text.includes('answer-a') && text.includes('answer-b')))
  assert.equal(await readFile(join(home, 'settings.json'), 'utf8'), originalSettings)
})
