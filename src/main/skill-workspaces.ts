// SPDX-License-Identifier: GPL-3.0-only
import { lstat, realpath, rm } from 'node:fs/promises'
import {
  existsSync,
  lstatSync,
  realpathSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, isAbsolute, resolve } from 'node:path'
import type { SkillTestBatch } from '../shared/skill-tests'
const CONTAINER = 'qwen-desktop-tests'
const MARKER = '.qwen-desktop-run.json'
const idPattern = /^[a-f0-9-]{36}$/
type Location = Pick<SkillTestBatch, 'id' | 'workspaceRoot' | 'workspaceDirectory'>
export function workspaceRootValue(value: unknown): string | null {
  if (value == null) return null
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    value.includes('\0') ||
    !isAbsolute(value)
  )
    throw Error('Invalid workspace path')
  return resolve(value)
}
function plainDirectory(path: string): void {
  const entry = lstatSync(path)
  if (entry.isSymbolicLink() || !entry.isDirectory() || realpathSync.native(path) !== path)
    throw Error('Test workspace is redirected; deletion refused')
}
export class WorkspacePaths {
  constructor(readonly directory: string) {}
  private owner(create = false): string {
    const path = join(this.directory, 'workspace-owner.json')
    if (!existsSync(path) && create) {
      try {
        writeFileSync(path, JSON.stringify({ version: 1, id: randomUUID() }), {
          mode: 0o600,
          flag: 'wx'
        })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    if (!existsSync(path)) throw Error('Workspace ownership cannot be verified')
    const info = lstatSync(path)
    if (info.isSymbolicLink() || !info.isFile() || info.size > 4096)
      throw Error('Workspace ownership cannot be verified')
    const data = JSON.parse(readFileSync(path, 'utf8'))
    if (data?.version !== 1 || typeof data.id !== 'string' || !idPattern.test(data.id))
      throw Error('Workspace ownership cannot be verified')
    return data.id
  }
  path(batch: Location): string {
    if (!idPattern.test(batch.id)) throw Error('Invalid test run ID')
    const root = workspaceRootValue(batch.workspaceRoot)
    const expected = root
      ? join(root, CONTAINER, batch.id)
      : join(this.directory, 'workspaces', batch.id)
    if (root && batch.workspaceDirectory !== expected)
      throw Error('Workspace ownership cannot be verified')
    return expected
  }
  create(
    id: string,
    value: string | null
  ): { workspaceRoot: string | null; workspaceDirectory: string } {
    if (!idPattern.test(id)) throw Error('Invalid test run ID')
    let root = workspaceRootValue(value)
    if (root) {
      root = realpathSync.native(root)
      plainDirectory(root)
    }
    const parent = root ? join(root, CONTAINER) : join(this.directory, 'workspaces')
    mkdirSync(parent, { recursive: true, mode: 0o700 })
    plainDirectory(parent)
    const target = join(parent, id)
    mkdirSync(target, { mode: 0o700 })
    writeFileSync(
      join(target, MARKER),
      JSON.stringify({ version: 1, owner: this.owner(true), runId: id }),
      { flag: 'wx', mode: 0o600 }
    )
    return { workspaceRoot: root, workspaceDirectory: target }
  }
  assertOwned(batch: Location): void {
    const target = this.path(batch)
    if (!batch.workspaceRoot) return // Legacy default directories are inside private Lab storage.
    const root = workspaceRootValue(batch.workspaceRoot)!
    plainDirectory(root)
    const parent = join(root, CONTAINER)
    if (!existsSync(parent)) return
    plainDirectory(parent)
    if (!existsSync(target)) return
    plainDirectory(target)
    const marker = join(target, MARKER)
    if (!existsSync(marker)) throw Error('Workspace ownership cannot be verified')
    const info = lstatSync(marker)
    if (info.isSymbolicLink() || !info.isFile() || info.size > 4096)
      throw Error('Workspace ownership cannot be verified')
    const record = JSON.parse(readFileSync(marker, 'utf8'))
    if (record?.version !== 1 || record.runId !== batch.id || record.owner !== this.owner())
      throw Error('Workspace ownership cannot be verified')
  }
  removeSync(batch: Location): void {
    this.assertOwned(batch)
    const target = this.path(batch),
      parent = batch.workspaceRoot
        ? join(workspaceRootValue(batch.workspaceRoot)!, CONTAINER)
        : join(this.directory, 'workspaces')
    for (const path of [parent, target]) if (existsSync(path)) plainDirectory(path)
    rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    const privateParent = join(this.directory, 'private-workspaces'),
      privateTarget = join(privateParent, batch.id)
    for (const path of [privateParent, privateTarget]) if (existsSync(path)) plainDirectory(path)
    rmSync(privateTarget, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
async function removeChild(parent: string, id: string): Promise<boolean> {
  const inspect = async (path: string) => {
    try {
      return await lstat(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
  const root = await inspect(parent)
  if (!root) return false
  if (root.isSymbolicLink() || !root.isDirectory() || (await realpath(parent)) !== parent)
    throw Error('Test workspace is redirected; deletion refused')
  const target = join(parent, id),
    entry = await inspect(target)
  if (!entry) return false
  if (entry.isSymbolicLink() || !entry.isDirectory() || (await realpath(target)) !== target)
    throw Error('Test workspace is redirected; deletion refused')
  const check = await inspect(parent)
  if (!check || check.isSymbolicLink() || (await realpath(parent)) !== parent)
    throw Error('Test workspace is redirected; deletion refused')
  await rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  return true
}
/** Remove only a recorded, owned custom run or a private default run. Never remove the chosen parent. */
export async function removeTestWorkspace(
  directory: string,
  id: string,
  batch?: Location
): Promise<boolean> {
  if (!idPattern.test(id)) throw Error('Invalid test run ID')
  const base = await realpath(directory),
    paths = new WorkspacePaths(base)
  let removed = false
  try {
    if (batch?.workspaceRoot) {
      if (batch.id !== id) throw Error('Invalid test run ID')
      paths.assertOwned(batch)
      removed = await removeChild(join(workspaceRootValue(batch.workspaceRoot)!, CONTAINER), id)
    } else removed = await removeChild(join(base, 'workspaces'), id)
    return removed
  } finally {
    await removeChild(join(base, 'private-workspaces'), id)
  }
}
