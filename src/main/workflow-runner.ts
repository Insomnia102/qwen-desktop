import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { DaemonClient, DaemonSessionClient, isDaemonEventType } from '@qwen-code/sdk'
import type { WorkflowFile, WorkflowRun } from '../shared/workflows'
import { closeSession, waitFor } from './async-lifecycle'

type Launch = {
  node: string
  cli: string
  cwd: string
  file: WorkflowFile
  args: Record<string, string>
  signal: AbortSignal
  update: (view: WorkflowRun) => void
}

const finished = new Set(['completed', 'failed', 'cancelled'])
export const workflowOutputPrefix = '[Desktop result] '

function listenAddress(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = ''
    child.once('error', () => reject(Error('Could not launch the Qwen workflow runtime.')))
    child.once('exit', () => reject(Error('Qwen exited before the workflow runtime was ready.')))
    child.stdout?.on('data', (data: Buffer) => {
      output = (output + data.toString()).slice(-8192)
      const match = /^qwen serve listening on http:\/\/127\.0\.0\.1:(\d+) /m.exec(output)
      if (match) resolve('http://127.0.0.1:' + match[1])
    })
    child.stderr?.resume()
  })
}

export class WorkflowExecution {
  private session?: DaemonSessionClient
  private approvals = new Map<string, WorkflowRun['approvals'][number]>()
  private nativeApprovalIds = new Map<string, string>()

  async answer(id: string, option: string): Promise<void> {
    const session = this.session
    if (!session || !this.approvals.get(id)?.options.some((entry) => entry.id === option)) {
      throw Error('This approval is no longer available.')
    }
    const accepted = await session.respondToSessionPermission(id, {
      outcome: { outcome: 'selected', optionId: option }
    })
    if (!accepted) throw Error('Qwen did not accept the approval response.')
    this.approvals.delete(id)
    this.nativeApprovalIds.delete(id)
  }

  private async watchPermissions(session: DaemonSessionClient, signal: AbortSignal): Promise<void> {
    for await (const event of session.events({ signal })) {
      if (isDaemonEventType(event, 'permission_request')) {
        const { requestId, toolCall, options } = event.data
        const call = toolCall as { title?: unknown; toolCallId?: unknown; content?: unknown } | null
        const title = typeof call?.title === 'string' ? call.title : 'Qwen'
        const externalId = /^workflow:.*:(wfap_[^:]+)$/.exec(typeof call?.toolCallId === 'string' ? call.toolCallId : '')
        if (externalId) this.nativeApprovalIds.set(requestId, externalId[1])
        const details = Array.isArray(call?.content) ? call.content
          .flatMap(item => typeof item?.content?.text === 'string' ? [item.content.text] : [])
          .join('\n') : ''
        this.approvals.set(requestId, {
          id: requestId,
          title: title.slice(0, 400),
          description: details.slice(0, 3500),
          options: options.map(({ optionId, name }) => ({
            id: optionId, name: typeof name === 'string' ? name.slice(0, 150) : optionId
          }))
        })
      } else if (isDaemonEventType(event, 'permission_resolved')) {
        this.approvals.delete(event.data.requestId)
        this.nativeApprovalIds.delete(event.data.requestId)
      }
    }
  }

  async run(options: Launch): Promise<void> {
    const { node, cli, cwd, file, args, signal, update } = options
    const token = randomBytes(32).toString('hex')
    const env = {
      ...process.env,
      QWEN_SERVER_TOKEN: token,
      QWEN_CODE_NO_RELAUNCH: 'true',
      QWEN_CODE_MODELS_DEV_REFRESH: 'off'
    }
    delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE
    const child = spawn(node, [
      cli, 'serve', '--hostname', '127.0.0.1', '--port', '0',
      '--require-auth', '--max-sessions', '1', '--no-web', '--permission-response-timeout-ms', '180000'
    ], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const events = new AbortController()
    let last: WorkflowRun = { status: 'starting', steps: [], logs: [], approvals: [] }
    let taskId: string | undefined
    try {
      const baseUrl = await waitFor(listenAddress(child), signal, 30_000, 'Qwen workflow runtime startup timed out.')
      const client = new DaemonClient({ baseUrl, token, fetchTimeoutMs: 30_000 })
      const session = await waitFor(
        DaemonSessionClient.createOrAttach(client, { workspaceCwd: cwd, sessionScope: 'thread', approvalMode: 'default' }),
        signal, 45_000, 'Qwen workflow session startup timed out.'
      )
      this.session = session
      const wait = <T>(promise: Promise<T>): Promise<T> => waitFor(promise, signal, 30_000, 'Qwen stopped responding.')
      const capabilities = await wait(session.supportedCommands())
      if (!capabilities.workflowsEnabled || !capabilities.workflowToolFeatures?.runSavedArgs) {
        throw Error('Qwen Workflows are unavailable. Enable tools.workflowsEnabled in user settings and check project trust.')
      }
      const saved = (await wait(session.savedWorkflow(file.name))).workflow
      if (!saved || saved.source !== 'project' || saved.script !== file.source) {
        throw Error('Qwen did not resolve this exact project workflow. Check its native name and reopen the file.')
      }
      let permissionStreamError: unknown
      void this.watchPermissions(session, events.signal).catch((error) => {
        if (!events.signal.aborted) permissionStreamError = error
      })
      const started = await wait(session.controlWorkflowTask(file.name, 'run-saved', { args }))
      if (!started.changed || !started.taskId) throw Error('Qwen refused to start this workflow.')
      taskId = started.taskId
      last = { ...last, status: 'running' }
      update(last)
      let missing = 0
      while (!signal.aborted) {
        const { tasks } = await wait(session.workflowTasks())
        const task = tasks.find((item) => item.kind === 'workflow' && item.id === taskId)
        if (task?.kind === 'workflow') {
          missing = 0
          const output = [...task.recentLogs].reverse().find((line) => line.startsWith(workflowOutputPrefix))
          const approvals = [...this.approvals.values()]
          const known = new Set(this.nativeApprovalIds.values())
          for (const approval of task.pendingApprovals ?? []) {
            if (!known.has(approval.approvalId)) {
              approvals.push({
                id: approval.approvalId,
                title: approval.name,
                description: approval.description.slice(0, 1200),
                options: []
              })
            }
          }
          last = {
            status: task.status,
            steps: task.dispatches.flatMap((step) => step.stepId ? [{
              id: step.stepId, status: step.status, error: step.error?.slice(0, 1500)
            }] : []),
            approvals,
            logs: task.recentLogs.filter((line) => !line.startsWith(workflowOutputPrefix)).slice(-30),
            output: output?.slice(workflowOutputPrefix.length),
            error: task.error?.slice(0, 2000)
          }
          update(last)
          if (finished.has(last.status)) return
          if (permissionStreamError && task.pendingApprovalCount) throw Error('Qwen approval stream disconnected.')
        } else if (++missing >= 10) throw Error('Qwen did not report the started workflow.')
        await delay(700, undefined, { signal })
      }
    } catch (error) {
      update({
        ...last,
        status: signal.aborted ? 'cancelled' : 'failed',
        approvals: [],
        error: signal.aborted ? undefined : (error instanceof Error ? error.message : 'Workflow failed.').slice(0, 2000)
      })
    } finally {
      events.abort()
      if (taskId && this.session && !finished.has(last.status)) {
        await waitFor(this.session.cancelTask(taskId, 'workflow'), new AbortController().signal, 2500, 'Cancellation timed out.').catch(() => {})
      }
      await closeSession(this.session)
      this.session = undefined
      this.approvals.clear()
      this.nativeApprovalIds.clear()
      if (child.exitCode === null && child.signalCode === null) {
        child.kill()
        const force = setTimeout(() => child.kill('SIGKILL'), 4000)
        force.unref()
        child.once('close', () => clearTimeout(force))
      }
    }
  }
}
