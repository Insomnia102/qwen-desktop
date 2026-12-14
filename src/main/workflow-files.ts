import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkflowFile, WorkflowGraph } from '../shared/workflows'

const maxBytes = 256 * 1024
const slug = /^[a-z][a-z0-9-]{0,62}$/
const safeSlug = (name: string): boolean => slug.test(name) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name)
const identifier = /^[a-z][a-z0-9_]{0,39}$/
const marker = '// qwen-desktop-graph:'
const hash = (text: string): string => createHash('sha256').update(text).digest('hex')

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid workflow data.')
  return value as Record<string, unknown>
}

function string(value: unknown, limit: number, required = true): string {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) {
    throw Error('Fill in the workflow name, description and step fields within their limits.')
  }
  return value
}

function array(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw Error('Too many workflow items or invalid list.')
  return value
}

function coordinate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('Invalid workflow position.')
  return Math.round(Math.max(0, Math.min(3800, value)))
}

export function validateGraph(value: unknown): WorkflowGraph {
  const data = object(value)
  if (data.version !== 1) throw Error('Unsupported workflow graph version.')
  const name = string(data.name, 63)
  if (!safeSlug(name)) throw Error('Use a lowercase workflow name such as review-changes.')
  const inputs = array(data.inputs, 16).map((value) => {
    const input = object(value)
    const key = string(input.key, 40)
    if (!identifier.test(key) || ['constructor', 'prototype'].includes(key)) {
      throw Error('Input keys must start with a letter and use lowercase letters, digits or underscores.')
    }
    return { key, label: string(input.label, 100), defaultValue: string(input.defaultValue, 8000, false) }
  })
  const steps = array(data.steps, 32).map((value) => {
    const step = object(value)
    const id = string(step.id, 40)
    if (!identifier.test(id)) throw Error('Invalid workflow step identifier.')
    return {
      id, title: string(step.title, 100), prompt: string(step.prompt, 8000),
      sources: array(step.sources, 48).map((item) => string(item, 46)),
      x: coordinate(step.x), y: coordinate(step.y)
    }
  })
  if (!steps.length) throw Error('Add at least one agent block.')
  if (new Set(inputs.map((i) => i.key)).size !== inputs.length ||
      new Set(steps.map((s) => s.id)).size !== steps.length) throw Error('Workflow IDs and input keys must be unique.')
  const available = new Set(['start', ...inputs.map((input) => 'input:' + input.key), ...steps.map((step) => 'step:' + step.id)])
  for (const step of steps) {
    if (new Set(step.sources).size !== step.sources.length || step.sources.some((source) => !available.has(source))) {
      throw Error('One of the agent inputs is missing or duplicated.')
    }
  }
  const outputs = array(data.outputs, 32).map((item) => string(item, 40))
  if (!outputs.length || new Set(outputs).size !== outputs.length ||
      outputs.some((id) => !available.has('step:' + id))) throw Error('Select at least one valid result block input.')
  const graph: WorkflowGraph = { version: 1, name, description: string(data.description, 500), inputs, steps, outputs }
  Array.from(stages(graph))
  return graph
}

function* stages(graph: WorkflowGraph): Generator<WorkflowGraph['steps']> {
  let remaining = [...graph.steps]
  const resolved = new Set(['start', ...graph.inputs.map(({ key }) => 'input:' + key)])
  while (remaining.length) {
    const batch = remaining.filter(({ sources }) => sources.every((source) => resolved.has(source)))
    if (!batch.length) throw Error('Workflow connections contain a cycle.')
    yield batch
    for (const step of batch) resolved.add('step:' + step.id)
    remaining = remaining.filter(({ id }) => !resolved.has('step:' + id))
  }
}

export function compileWorkflow(graph: WorkflowGraph): string {
  const literal = JSON.stringify
  const lines = [
    `export const meta = ${literal({ name: graph.name, description: graph.description })};`,
    '',
    'const input = args && typeof args === "object" ? args : {};',
    'const values = {};'
  ]
  for (const field of graph.inputs) {
    const key = literal('input:' + field.key)
    lines.push(`values[${key}] = Object.hasOwn(input, ${literal(field.key)}) ? input[${literal(field.key)}] : ${literal(field.defaultValue)};`)
  }
  for (const batch of stages(graph)) {
    lines.push('', `phase(${literal(batch.map(({ title }) => title).join(' / ').slice(0, 100))});`)
    const calls = batch.map((step) => {
      const sourceKeys = new Set(step.sources.flatMap((source) =>
        source === 'start' ? graph.inputs.map(({ key }) => 'input:' + key) : [source]))
      const inputs = [...sourceKeys].map((key) => `  ${literal(key)}: values[${literal(key)}]`).join(',\n')
      const prompt = inputs
        ? `${literal(step.prompt)} + "\\n\\nInputs (JSON):\\n" + JSON.stringify({\n${inputs}\n})`
        : literal(step.prompt)
      return `agent(${prompt}, ${literal({ stepId: step.id, label: step.title })})`
    })
    if (batch.length === 1) lines.push(`const r_${batch[0].id} = await ${calls[0]};`)
    else lines.push(`const [${batch.map(({ id }) => 'r_' + id).join(', ')}] = await parallel([\n  ${calls.map((call) => '() => ' + call).join(',\n  ')}\n]);`)
    for (const step of batch) {
      lines.push(`if (r_${step.id} === null) throw new Error(${literal('Agent failed: ' + step.title)});`)
      lines.push(`values[${literal('step:' + step.id)}] = r_${step.id};`)
    }
  }
  lines.push('', 'const result = {', ...graph.outputs.map((id) => `  ${literal(id)}: values[${literal('step:' + id)}],`), '};', 'log("[Desktop result] " + JSON.stringify(result, null, 2).slice(0, 6000));', 'return result;', '')
  return lines.join('\n')
}

function directory(cwd: string, create = false): string | null {
  let path = realpathSync(cwd)
  for (const part of ['.qwen', 'workflows']) {
    path = join(path, part)
    if (create && !existsSync(path)) mkdirSync(path)
    try {
      if (!lstatSync(path).isDirectory()) throw Error('Workflow directories must be ordinary folders.')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
  return path
}

export function listWorkflows(cwd: string): { name: string }[] {
  const dir = directory(cwd)
  if (!dir) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && safeSlug(entry.name.slice(0, -3)) && entry.name.endsWith('.js'))
    .map(({ name }) => ({ name: name.slice(0, -3) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function workflowPath(cwd: string, name: string): string {
  if (!safeSlug(name)) throw Error('Invalid workflow name.')
  const dir = directory(cwd)
  if (!dir) throw Error('Workflow folder does not exist.')
  return join(dir, name + '.js')
}

export function readWorkflow(cwd: string, name: string): WorkflowFile {
  const path = workflowPath(cwd, name)
  const info = lstatSync(path)
  if (!info.isFile() || info.size > maxBytes) throw Error('Workflow must be a regular file no larger than 256 KiB.')
  const source = readFileSync(path, 'utf8')
  let graph: WorkflowGraph | null = null
  const offset = source.lastIndexOf('\n' + marker)
  if (offset >= 0) {
    try {
      const candidate = validateGraph(JSON.parse(Buffer.from(source.slice(offset + marker.length + 1).trim(), 'base64url').toString('utf8')))
      if (candidate.name === name && compileWorkflow(candidate) === source.slice(0, offset)) graph = candidate
    } catch {
      // A workflow changed outside the editor stays available as native source.
    }
  }
  return { name, revision: hash(source), source, graph }
}

export function saveWorkflow(cwd: string, value: unknown, revision: string | null): WorkflowFile {
  const graph = validateGraph(value)
  const source = compileWorkflow(graph) + '\n' + marker + Buffer.from(JSON.stringify(graph)).toString('base64url') + '\n'
  if (Buffer.byteLength(source) > maxBytes) throw Error('The saved workflow would exceed 256 KiB.')
  const dir = directory(cwd, true)
  if (!dir) throw Error('Workflow folder could not be created.')
  const path = join(dir, graph.name + '.js')
  if (revision === null) {
    writeFileSync(path, source, { flag: 'wx', mode: 0o600 })
  } else {
    const current = readWorkflow(cwd, graph.name)
    if (!current.graph || current.revision !== revision) throw Error('Workflow changed on disk. Reopen it before saving.')
    const temp = join(dir, '.' + randomUUID() + '.tmp')
    try {
      writeFileSync(temp, source, { flag: 'wx', mode: 0o600 })
      renameSync(temp, path)
    } finally {
      rmSync(temp, { force: true })
    }
  }
  return readWorkflow(cwd, graph.name)
}

export function runArguments(file: WorkflowFile, value: unknown): Record<string, string> {
  const input = object(value)
  const entries = Object.entries(input)
  if (entries.length > 16 || JSON.stringify(input).length > 32_000) throw Error('Workflow inputs exceed the size limit.')
  const fields = file.graph?.inputs.map((field) => field.key)
  const result: Record<string, string> = {}
  for (const [key, val] of entries) {
    if (!identifier.test(key) || ['constructor', 'prototype'].includes(key) ||
        (fields && !fields.includes(key)) || typeof val !== 'string' || val.length > 8000) {
      throw Error('Invalid workflow input.')
    }
    result[key] = val
  }
  return result
}
