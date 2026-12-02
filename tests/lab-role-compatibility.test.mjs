import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadTypeScript } from './load-typescript.mjs'
const { SkillTestRoles } = loadTypeScript('src/main/skill-test-roles.ts')
async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), 'qwen-role-compat-'))
  try {
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
const environment = () => ({
  bootstrap: 'fixture',
  cli: 'fixture',
  authType: 'openai',
  model: 'mock-model',
  env: {},
  settings: {
    model: { reasoningEffort: 'medium' },
    modelProviders: {
      openai: [
        {
          id: 'mock-model',
          baseUrl: 'https://example.invalid/v1',
          apiKey: 'FAKE_ROLE_SECRET',
          generationConfig: {
            reasoning: { effort: 'medium' },
            thinkingMandatory: true,
            samplingParams: { reasoning: { effort: 'high' }, temperature: 0.2 },
            extra_body: { reasoning: { effort: 'medium' }, customParameter: 7 }
          }
        }
      ]
    }
  }
})
function session(error) {
  return {
    initialized: Promise.resolve(),
    close: async () => {},
    async *[Symbol.asyncIterator]() {
      yield error
        ? {
            type: 'result',
            subtype: 'error_during_execution',
            is_error: true,
            error: { message: error }
          }
        : {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: '{"action":"reply","text":"gateway","delaySeconds":0}'
          }
    }
  }
}
test('Lab retries a rejected reasoning parameter using a private compatibility config and preserves user settings', () =>
  fixture(async (root) => {
    const env = environment(),
      before = JSON.stringify(env.settings),
      requests = []
    const roles = new SkillTestRoles((config) => {
      requests.push(config)
      return {
        initialized: Promise.resolve(),
        close: async () => {},
        async *[Symbol.asyncIterator]() {
          const settings = JSON.parse(
            await readFile(join(config.options.env.QWEN_HOME, 'settings.json'), 'utf8')
          )
          if (requests.length === 1) {
            assert.equal(settings.modelProviders.openai[0].generationConfig.thinkingMandatory, true)
            yield {
              type: 'result',
              subtype: 'error_during_execution',
              is_error: true,
              error: { message: "[API Error: 400 Unknown parameter: 'reasoning'.]" }
            }
          } else {
            const provider = settings.modelProviders.openai[0],
              generation = provider.generationConfig
            assert.equal(settings.model.reasoningEffort, 'none')
            assert.equal(generation.reasoning, false)
            assert.equal(generation.thinkingMandatory, false)
            assert.equal(generation.extra_body.reasoning, undefined)
            assert.equal(generation.samplingParams.reasoning, undefined)
            assert.equal(generation.samplingParams.temperature, 0.2)
            assert.equal(generation.extra_body.customParameter, 7)
            assert.equal(provider.apiKey, 'FAKE_ROLE_SECRET')
            yield {
              type: 'result',
              subtype: 'success',
              is_error: false,
              result: '{"action":"reply","text":"gateway","delaySeconds":0}'
            }
          }
        }
      }
    })
    const answer = await roles.ask('actor', {}, env, root, new AbortController().signal)
    assert.equal(JSON.parse(answer).text, 'gateway')
    assert.equal(requests.length, 2)
    assert.equal(JSON.stringify(env.settings), before)
    assert.notEqual(requests[0].options.env.QWEN_HOME, requests[1].options.env.QWEN_HOME)
  }))
test('Lab does not retry an unrelated API error and retains the provider error message', () =>
  fixture(async (root) => {
    let calls = 0
    const roles = new SkillTestRoles(() => {
      calls++
      return session("[API Error: 400 Unknown parameter: 'other'.]")
    })
    await assert.rejects(
      roles.ask('actor', {}, environment(), root, new AbortController().signal),
      /Unknown parameter: 'other'/
    )
    assert.equal(calls, 1)
  }))
test('Lab compatibility retry is bounded when the provider still rejects reasoning', () =>
  fixture(async (root) => {
    let calls = 0
    const roles = new SkillTestRoles(() => {
      calls++
      return session("[API Error: 400 Unknown parameter: 'reasoning'.]")
    })
    await assert.rejects(
      roles.ask('reviewer', {}, environment(), root, new AbortController().signal),
      /Unknown parameter: 'reasoning'/
    )
    assert.equal(calls, 2)
  }))
