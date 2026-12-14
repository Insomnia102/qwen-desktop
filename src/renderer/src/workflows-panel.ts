import { msg, t } from '../../shared/i18n'
import type { QwenAPI, Reply } from '../../shared/qwen'
import type { WorkflowCatalog, WorkflowFile, WorkflowGraph, WorkflowRun, WorkflowStep } from '../../shared/workflows'
import { button, el, field, input, panel } from './panel-kit'
import { renderMarkdown } from './markdown'
import { activityParticles } from './activity-particles'

// Visual workflows log a pretty-printed object capped at 6000 characters.
// Recover completed values and the partial string if the cap cuts the JSON.
function presentation(source: string): { entries: [string, unknown][]; partial: boolean } {
  try {
    const data: unknown = JSON.parse(source)
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return { entries: Object.entries(data), partial: false }
    }
    return { entries: [['', data]], partial: false }
  } catch {
    if (source.length < 6000 || !source.startsWith('{\n')) return { entries: [['', source]], partial: false }
    const fields = [...source.matchAll(/^  ("(?:[^"\\]|\\.)*"): /gm)]
    const entries: [string, unknown][] = []
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i]
      let key: string
      try { key = JSON.parse(field[1]) } catch { continue }
      const value = source.slice(field.index + field[0].length, fields[i + 1]?.index).trimEnd().replace(/,$/, '')
      try { entries.push([key, JSON.parse(value)]) } catch {
        if (value.startsWith('"')) {
          // A complete JSON escape may occupy up to six characters.
          for (let trim = 0; trim < 6; trim++) {
            try { entries.push([key, JSON.parse(value.slice(0, value.length - trim) + '"')]); break } catch { /* Try the previous boundary. */ }
          }
        }
      }
    }
    return { entries, partial: true }
  }
}

const width = 196
const height = 88
const grid = 16
const active = ['starting', 'running', 'paused', 'pausing']
const unwrap = <T>(reply: Reply<T>): T => {
  if (!reply.ok) throw Error(t(reply.error))
  return reply.value
}

function newGraph(template: boolean): WorkflowGraph {
  return {
    version: 1,
    name: template ? 'compare-perspectives' : '',
    description: template ? t('Compare two perspectives on the same question.') : '',
    inputs: template ? [{ key: 'question', label: t('Question'), defaultValue: '' }] : [],
    steps: template ? [
      { id: 'a', title: t('First perspective'), prompt: t('Read the question in the inputs. Give the strongest argument for the proposal.'), sources: ['input:question'], x: 288, y: 48 },
      { id: 'b', title: t('Second perspective'), prompt: t('Read the question in the inputs. Identify its biggest trade-off.'), sources: ['input:question'], x: 288, y: 176 },
      { id: 'c', title: t('Synthesis'), prompt: t('Combine both perspectives into a clear recommendation.'), sources: ['step:a', 'step:b'], x: 528, y: 112 }
    ] : [],
    outputs: template ? ['c'] : []
  }
}

export function openWorkflows(api: QwenAPI, onClose: () => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const p = panel(t('Workflows'), t('Build a workflow and run it in Qwen Code.'), () => {
    clearTimeout(timer)
    onClose()
  })
  p.dialog.classList.add('workflow-dialog')
  p.body.className = 'workflow-body'

  let catalog: WorkflowCatalog | undefined
  let file: WorkflowFile | undefined
  let graph: WorkflowGraph | undefined
  let selected = 'start'
  let dirty = false
  let sourceVisible = false
  let linking: string | null = null
  let drag: { pointerId: number; from: string; x: number; y: number; moved: boolean } | null = null
  let suppressClick = false
  let hoveredTarget: string | null = null
  let zoom = 1
  let runState: WorkflowRun | null = null
  let runKey = ''
  let runTitles = new Map<string, string>()
  let runName: string | null | undefined
  let stepsOpen: boolean | undefined
  let logsOpen = false

  const library = el('aside', 'workflow-library')
  const browser = el('div', 'workflow-file-list')
  const blank = button(t('New workflow'), 'button button-primary')
  const example = button(t('Use a template'))
  const addAgent = button(t('Add agent'))
  addAgent.draggable = true
  addAgent.ondragstart = (event) => event.dataTransfer?.setData('application/x-qwen-workflow-agent', '1')
  library.append(blank, example, el('h3', '', t('Project workflows')), browser, addAgent)

  const center = el('section', 'workflow-editor')
  const top = el('div', 'workflow-toolbar')
  const title = el('strong')
  const showSource = button(t('Source'))
  const save = button(t('Сохранить'))
  const run = button(t('Run workflow'), 'button button-primary')
  const enable = button(t('Enable Workflows'))
  const zoomIn = button('+'), zoomOut = button('−'), zoomReset = button('100%')
  zoomIn.setAttribute('aria-label', t('Zoom in'))
  zoomOut.setAttribute('aria-label', t('Zoom out'))
  zoomReset.setAttribute('aria-label', t('Reset zoom'))
  top.append(title, showSource, zoomOut, zoomReset, zoomIn, save, run)
  const connectionHelp = el('div', 'workflow-connect-help')
  const helpIcon = el('span', 'workflow-connect-icon', '↳')
  helpIcon.setAttribute('aria-hidden', 'true')
  const helpMessage = el('p')
  helpMessage.setAttribute('role', 'status')
  const cancelConnection = button(t('Cancel connection'), 'workflow-cancel-connect')
  connectionHelp.append(helpIcon, helpMessage, cancelConnection)
  const stage = el('div', 'workflow-stage')
  const ambient = el('div', 'workflow-ambient')
  ambient.setAttribute('aria-hidden', 'true')
  for (const [x, y, duration, delay] of [
    [9, 21, 21, -6], [22, 79, 24, -12], [35, 18, 19, -15], [44, 66, 27, -2],
    [53, 33, 22, -11], [65, 81, 25, -9], [76, 19, 28, -5], [86, 59, 23, -14],
    [96, 29, 20, -8], [14, 53, 26, -16], [68, 51, 24, -7], [91, 87, 22, -3]
  ]) {
    const spark = el('span')
    spark.style.setProperty('--x', x + '%')
    spark.style.setProperty('--y', y + '%')
    spark.style.setProperty('--duration', duration + 's')
    spark.style.setProperty('--delay', delay + 's')
    ambient.append(spark)
  }
  const viewport = el('div', 'workflow-viewport')
  stage.append(ambient, viewport)
  const plane = el('div', 'workflow-plane')
  const board = el('div', 'workflow-board')
  const wires = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  wires.setAttribute('class', 'workflow-wires')
  wires.setAttribute('aria-hidden', 'true')
  const ghost = document.createElementNS(wires.namespaceURI, 'path')
  ghost.setAttribute('class', 'workflow-wire-preview')
  const nodes = el('div', 'workflow-nodes')
  board.append(wires, nodes)
  plane.append(board)
  const empty = el('div', 'workflow-empty')
  empty.append(el('h3', '', t('Start with a blank workflow or a template.')))
  const source = el('pre', 'workflow-source')
  viewport.append(plane, empty, source)

  const inspector = el('aside', 'workflow-inspector')
  const console = el('details', 'workflow-console')
  const runSummary = el('summary', '', t('Workflow run'))
  const runDetails = el('div', 'workflow-run-details')
  const stop = button(t('Stop workflow'), 'button button-danger')
  console.append(runSummary, runDetails)
  const config = el('details', 'workflow-config')
  config.append(el('summary', '', t('Settings used by Qwen')), el('div', 'workflow-config-paths'))
  center.append(top, connectionHelp, stage, console, config)
  p.body.append(library, center, inspector)

  const setDirty = (value: boolean): void => {
    dirty = value
    p.setDirty(value)
    refreshToolbar()
  }

  p.setBeforeDismiss(async () => {
    if (dirty && !await discard()) return false
    setDirty(false)
    return true
  })

  async function discard(): Promise<boolean> {
    let accepted = false
    return new Promise(resolve => {
      const confirm = panel(t('Discard unsaved workflow changes?'), t('The saved workflow stays on disk.'), () => resolve(accepted))
      confirm.dialog.classList.add('workflow-args-dialog')
      const discardButton = button(t('Discard changes'), 'button button-danger')
      discardButton.onclick = () => { accepted = true; confirm.dismiss() }
      confirm.header.append(discardButton)
    })
  }

  function switchTo(next: WorkflowGraph | undefined, saved?: WorkflowFile): void {
    file = saved
    graph = next
    selected = 'start'
    sourceVisible = Boolean(saved && !next)
    clearConnection()
    zoom = 1
    viewport.scrollTop = viewport.scrollLeft = 0
    setDirty(false)
    p.status('')
    render()
    showRun()
    if (next && viewport.clientWidth > 0) setZoom(Math.min(1, viewport.clientWidth / (resultPosition().x + width + 48)))
  }

  function refreshToolbar(): void {
    const running = runState && active.includes(runState.status)
    title.textContent = graph?.name || file?.name || t('Workflow editor')
    addAgent.disabled = !graph || graph.steps.length >= 32
    save.disabled = !graph || !dirty || Boolean(running)
    run.disabled = !file || dirty || Boolean(running)
    showSource.disabled = !file
    showSource.textContent = sourceVisible && graph ? t('Canvas') : t('Source')
    for (const control of [zoomIn, zoomOut, zoomReset]) control.disabled = !graph || sourceVisible
    blank.disabled = example.disabled = !catalog?.cwd
  }

  function reloadFiles(): void {
    browser.replaceChildren()
    for (const item of catalog?.files ?? []) {
      const row = button(item.name, 'workflow-file')
      row.classList.toggle('is-selected', item.name === file?.name)
      row.onclick = async () => {
        if (p.isBusy() || (dirty && !await discard())) return
        await p.perform(async () => unwrap(await api.getWorkflow(item.name)), (opened) => {
          switchTo(opened.graph ?? undefined, opened)
        })
      }
      browser.append(row)
    }
  }

  async function loadCatalog(): Promise<void> {
    catalog = unwrap(await api.getWorkflows())
    const paths = config.querySelector('.workflow-config-paths')!
    paths.replaceChildren(
      el('small', '', t('Working folder')), el('code', '', catalog.cwd ?? '—'),
      el('small', '', t('User settings')), el('code', '', catalog.userSettings),
      el('small', '', t('Project settings')), el('code', '', catalog.projectSettings ?? '—'),
      el('p', '', t('Workflow runs use Qwen’s model and settings for this folder.'))
    )
    paths.append(enable)
    reloadFiles()
    render()
    if (!catalog.cwd) p.status(t('Open a workspace to use Workflows.'))
  }

  function resultPosition(): { x: number; y: number } {
    return { x: Math.max(256, ...(graph?.steps.map((step) => step.x + 240) ?? [])), y: 112 }
  }

  function position(id: string): { x: number; y: number } | undefined {
    if (id === 'start') return { x: 32, y: 112 }
    if (id === 'result') return resultPosition()
    return graph?.steps.find((step) => step.id === id)
  }

  function wireCurve(x: number, y: number, targetX: number, targetY: number): string {
    const reach = Math.max(50, Math.abs(targetX - x) * .45)
    return `M${x},${y} C${x + reach},${y} ${targetX - reach},${targetY} ${targetX},${targetY}`
  }

  function drawWires(): void {
    wires.replaceChildren()
    if (!graph) return
    const draw = (from: string, to: string): void => {
      const a = position(from), b = position(to)
      if (!a || !b || from === to) return
      const curve = wireCurve(a.x + width, a.y + height / 2, b.x, b.y + height / 2)
      const path = document.createElementNS(wires.namespaceURI, 'path')
      path.setAttribute('d', curve)
      wires.append(path)
      if (runState?.name === file?.name && runState?.steps.some((step) => step.id === to && step.status === 'running')) {
        path.classList.add('is-running')
        const spark = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        spark.setAttribute('class', 'workflow-wire-spark')
        spark.setAttribute('r', '3')
        spark.style.offsetPath = `path("${curve}")`
        wires.append(spark)
      }
    }
    for (const step of graph.steps) {
      for (const from of new Set(step.sources.map((v) => v.startsWith('step:') ? v.slice(5) : 'start'))) draw(from, step.id)
    }
    for (const id of graph.outputs) draw(id, 'result')
    if (ghost.hasAttribute('d')) wires.append(ghost)
    const w = resultPosition().x + width + 48, h = Math.max(300, ...graph.steps.map(({ y }) => y + height + 48))
    plane.style.width = w * zoom + 'px'
    plane.style.height = h * zoom + 'px'
    board.style.width = w + 'px'
    board.style.height = h + 'px'
    board.style.transform = `scale(${zoom})`
    board.style.setProperty('--port-scale', String(1 / Math.min(zoom, 1)))
    zoomReset.textContent = Math.round(zoom * 100) + '%'
  }

  function connectionIssue(from: string, to: string): string | null {
    if (!graph || from === 'result' || to === 'start') return t('Connect an output to an input.')
    if (from === to) return t('A block cannot connect to itself.')
    if (to === 'result') {
      if (from === 'start') return t('Connect an agent output to the result.')
      return graph.outputs.includes(from) ? t('These blocks are already connected.') : null
    }
    const target = graph.steps.find(({ id }) => id === to)
    if (!target) return t('Connect an output to an input.')
    const key = from === 'start' ? 'start' : 'step:' + from
    if (target.sources.includes(key) || (from === 'start' && graph.inputs.length > 0 &&
      graph.inputs.every(({ key }) => target.sources.includes('input:' + key)))) return t('These blocks are already connected.')
    const visited = new Set<string>()
    const dependsOnTarget = (id: string): boolean => {
      if (id === to) return true
      if (visited.has(id)) return false
      visited.add(id)
      return graph?.steps.find((step) => step.id === id)?.sources.some((source) =>
        source.startsWith('step:') && dependsOnTarget(source.slice(5))) ?? false
    }
    return dependsOnTarget(from) ? t('This connection would create a loop.') : null
  }

  function nodeName(id: string): string {
    if (id === 'start') return t('Inputs')
    if (id === 'result') return t('Result')
    return graph?.steps.find((step) => step.id === id)?.title || t('Agent')
  }

  function help(text?: string, kind = ''): void {
    const visible = Boolean(graph && !sourceVisible)
    connectionHelp.hidden = !visible
    stage.classList.toggle('has-workflow', visible)
    if (!visible) return
    const message = text ?? (linking
      ? msg`From “${nodeName(linking)}”: choose an input on another block.`
      : t('Drag from OUT to IN, or click OUT and then IN.'))
    if (helpMessage.textContent !== message) helpMessage.textContent = message
    connectionHelp.dataset.state = kind || (linking ? 'connecting' : 'idle')
    cancelConnection.hidden = !linking
  }

  function refreshPorts(): void {
    board.classList.toggle('is-connecting', Boolean(linking))
    for (const item of Array.from(nodes.querySelectorAll<HTMLElement>('[data-node]'))) {
      const id = item.dataset.node!
      const output = item.querySelector<HTMLButtonElement>('.workflow-port-out')
      const accepts = linking !== null && connectionIssue(linking, id) === null
      item.classList.toggle('is-link-source', linking === id)
      item.classList.toggle('can-link', accepts)
      item.classList.toggle('is-link-target', hoveredTarget === id && accepts)
      output?.setAttribute('aria-pressed', String(linking === id))
    }
  }

  function clearConnection(): void {
    const previous = drag
    drag = null
    const port = previous && nodes.querySelector<HTMLButtonElement>(`[data-node="${previous.from}"] .workflow-port-out`)
    if (previous && port?.hasPointerCapture?.(previous.pointerId)) port.releasePointerCapture(previous.pointerId)
    hoveredTarget = linking = null
    ghost.removeAttribute('d')
    ghost.remove()
    refreshPorts()
    help()
  }

  function connect(target: string): void {
    if (!graph || !linking) return
    const from = linking
    const issue = connectionIssue(from, target)
    if (issue) { help(issue, 'error'); return }
    if (target === 'result') graph.outputs.push(from)
    else {
      const step = graph.steps.find(({ id }) => id === target)!
      step.sources.push(from === 'start' ? 'start' : 'step:' + from)
    }
    selected = target
    clearConnection()
    setDirty(true)
    render()
    help(msg`Connected “${nodeName(from)}” to “${nodeName(target)}”.`, 'connected')
    nodes.querySelector<HTMLButtonElement>(`[data-node="${target}"] .workflow-port-in`)?.focus({ preventScroll: true })
  }

  function targetAt(x: number, y: number): string | null {
    const item = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-node]')
    return item && nodes.contains(item) ? item.dataset.node ?? null : null
  }

  board.addEventListener('pointerdown', () => { suppressClick = false }, true)
  board.addEventListener('click', (event) => {
    if (!suppressClick || !event.detail) return
    suppressClick = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)
  board.onpointermove = (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return
    drag.moved = true
    linking = drag.from
    const target = targetAt(event.clientX, event.clientY)
    hoveredTarget = target
    const issue = target ? connectionIssue(linking, target) : null
    const from = position(linking)!
    const bounds = board.getBoundingClientRect()
    const snap = target && !issue ? position(target) : null
    ghost.setAttribute('d', wireCurve(
      from.x + width, from.y + height / 2,
      snap ? snap.x : (event.clientX - bounds.left) / zoom,
      snap ? snap.y + height / 2 : (event.clientY - bounds.top) / zoom
    ))
    ghost.classList.toggle('is-invalid', Boolean(issue))
    if (!ghost.isConnected) wires.append(ghost)
    refreshPorts()
    help(issue ?? undefined, issue ? 'error' : 'connecting')
  }
  board.onpointerup = (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    const moved = drag.moved
    drag = null
    if (!moved) return
    suppressClick = true
    const target = targetAt(event.clientX, event.clientY)
    ghost.removeAttribute('d')
    ghost.remove()
    hoveredTarget = null
    const issue = target && linking ? connectionIssue(linking, target) : null
    if (target && !issue) connect(target)
    else {
      clearConnection()
      help(issue ?? t('Drop the line on an input to connect the blocks.'), 'error')
    }
  }
  board.onpointercancel = () => { if (drag) clearConnection() }
  board.onlostpointercapture = (event) => {
    if (drag?.pointerId === event.pointerId) clearConnection()
  }
  cancelConnection.onclick = clearConnection
  p.dialog.addEventListener('cancel', (event) => {
    if (!linking) return
    event.preventDefault()
    event.stopImmediatePropagation()
    clearConnection()
  }, true)

  function makeNode(id: string, label: string, description: string, kind: string, step?: WorkflowStep): HTMLElement {
    const item = el('div', 'workflow-node')
    item.dataset.node = id
    item.dataset.kind = kind
    item.classList.toggle('is-selected', selected === id)
    const pos = position(id)!
    item.style.left = pos.x + 'px'
    item.style.top = pos.y + 'px'
    const head = button(label, 'workflow-node-title')
    head.onclick = () => {
      if (linking && id !== 'start') connect(id)
      else {
        selected = id
        render()
        nodes.querySelector<HTMLButtonElement>(`[data-node="${id}"] .workflow-node-title`)?.focus()
      }
    }
    if (step) head.onpointerdown = (event) => {
      if (event.button !== 0 || linking) return
      const x = event.clientX, y = event.clientY, prev = { x: step.x, y: step.y }
      let moved = false
      head.setPointerCapture?.(event.pointerId)
      head.onpointermove = (next) => {
        if (!moved && Math.abs(next.clientX - x) + Math.abs(next.clientY - y) < 5) return
        moved = true
        const snap = (value: number): number => Math.max(0, Math.min(3800, Math.round(value / grid) * grid))
        step.x = snap(prev.x + (next.clientX - x) / zoom)
        step.y = snap(prev.y + (next.clientY - y) / zoom)
        item.style.left = step.x + 'px'
        item.style.top = step.y + 'px'
        drawWires()
        const result = nodes.querySelector<HTMLElement>('[data-node="result"]')
        if (result) result.style.left = resultPosition().x + 'px'
      }
      const finish = (): void => {
        head.onpointermove = head.onpointerup = head.onpointercancel = null
        if (!moved) return
        selected = step.id
        setDirty(true)
        render()
      }
      head.onpointerup = head.onpointercancel = finish
    }
    item.append(el('span', 'workflow-node-kind', kind), head, el('span', 'workflow-node-detail', description))
    if (id !== 'start') {
      const port = button('', 'workflow-port workflow-port-in')
      port.setAttribute('aria-label', msg`Input of “${label}”`)
      port.title = t('Input port')
      port.onclick = () => {
        if (linking) connect(id)
        else help(t('Choose an output first.'), 'idle')
      }
      item.append(port)
    }
    if (id !== 'result') {
      const port = button('›', 'workflow-port workflow-port-out')
      port.setAttribute('aria-label', msg`Output of “${label}”`)
      port.title = t('Output port')
      port.onpointerdown = (event) => {
        if (event.button !== 0) return
        drag = { from: id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
        port.setPointerCapture?.(event.pointerId)
      }
      port.onclick = () => {
        if (linking === id) { clearConnection(); return }
        linking = id
        refreshPorts()
        help()
      }
      item.append(port)
    }
    return item
  }

  function refreshRunNodes(): void {
    for (const node of Array.from(nodes.querySelectorAll<HTMLElement>('[data-node]'))) {
      const status = runState?.name === file?.name && runState?.steps.find(({ id }) => id === node.dataset.node)?.status
      if (status) node.dataset.status = status
      else delete node.dataset.status
      const particles = node.querySelector('.activity-particles')
      const thinking = status === 'running' && runState?.status === 'running' && !runState.approvals.length
      if (thinking && !particles) node.append(activityParticles())
      else if (!thinking) particles?.remove()
    }
    drawWires()
  }

  function render(): void {
    refreshToolbar()
    reloadFiles()
    empty.hidden = Boolean(graph || file)
    plane.hidden = !graph || sourceVisible
    source.hidden = !sourceVisible
    source.textContent = sourceVisible ? file?.source ?? '' : ''
    nodes.replaceChildren()
    inspector.replaceChildren()
    help()
    if (!graph || sourceVisible) {
      inspector.append(el('p', 'workflow-inspector-hint', t(file ? 'Native Qwen workflow source.' : 'Workflows are saved in the selected workspace.')))
      return
    }
    nodes.append(makeNode('start', t('Inputs'), graph.inputs.map(({ label }) => label).join(', ') || '—', t('Start')))
    for (const step of graph.steps) nodes.append(makeNode(step.id, step.title || t('Agent'), step.prompt, t('Agent'), step))
    nodes.append(makeNode('result', t('Result'), graph.outputs.map((key) => graph?.steps.find(({ id }) => id === key)?.title).filter(Boolean).join(', ') || '—', t('Output')))
    inspector.append(el('h3', '', selected === 'start' ? t('Workflow settings') : selected === 'result' ? t('Result settings') : t('Agent settings')))
    const liveField = (label: string, value: string, change: (value: string) => void, multiline = false): HTMLElement => {
      const control = multiline ? el('textarea') : input(value)
      control.value = value
      control.oninput = () => { change(control.value); setDirty(true) }
      field(inspector, label, control)
      return control
    }
    const sourceToggle = (label: string, checked: boolean, update: (value: boolean) => void | false): void => {
      const check = el('input')
      check.type = 'checkbox'
      check.checked = checked
      check.onchange = () => {
        if (update(check.checked) === false) { check.checked = !check.checked; return }
        setDirty(true)
        drawWires()
      }
      const wrap = el('label', 'workflow-toggle')
      wrap.append(check, el('span', '', label))
      inspector.append(wrap)
    }
    if (selected === 'start') {
      const name = liveField(t('File name'), graph.name, (value) => { if (graph) graph.name = value }) as HTMLInputElement
      name.placeholder = 'review-changes'
      name.readOnly = Boolean(file)
      liveField(t('Description'), graph.description, (value) => { if (graph) graph.description = value }, true)
      inspector.append(el('h4', '', t('Run parameters')))
      for (const parameter of graph.inputs) {
        liveField(t('Input key'), parameter.key, (value) => {
          for (const step of graph?.steps ?? []) {
            step.sources = step.sources.map((src) => src === 'input:' + parameter.key ? 'input:' + value : src)
          }
          parameter.key = value
        })
        liveField(t('Field label'), parameter.label, (value) => { parameter.label = value })
        liveField(t('Default value'), parameter.defaultValue, (value) => { parameter.defaultValue = value })
        const remove = button(t('Remove input'))
        remove.onclick = () => {
          if (!graph) return
          graph.inputs = graph.inputs.filter((item) => item !== parameter)
          for (const step of graph.steps) step.sources = step.sources.filter((src) => src !== 'input:' + parameter.key)
          setDirty(true)
          render()
        }
        inspector.append(remove)
      }
      const add = button(t('Add input'))
      add.disabled = graph.inputs.length >= 16
      add.onclick = () => {
        if (!graph) return
        let n = 1
        while (graph.inputs.some(({ key }) => key === 'input_' + n)) n++
        graph.inputs.push({ key: 'input_' + n, label: t('Workflow input'), defaultValue: '' })
        setDirty(true)
        render()
      }
      inspector.append(add)
    } else if (selected === 'result') {
      for (const step of graph.steps) sourceToggle(step.title, graph.outputs.includes(step.id), (checked) => {
        if (graph) graph.outputs = checked ? [...graph.outputs, step.id] : graph.outputs.filter((id) => id !== step.id)
      })
    } else {
      const step = graph.steps.find(({ id }) => id === selected)
      if (!step) return
      liveField(t('Block title'), step.title, (value) => {
        step.title = value
        const nodeTitle = nodes.querySelector(`[data-node="${step.id}"] .workflow-node-title`)
        if (nodeTitle) {
          const label = value || t('Agent')
          nodeTitle.textContent = label
          const item = nodeTitle.closest('.workflow-node')
          item?.querySelector('.workflow-port-in')?.setAttribute('aria-label', msg`Input of “${label}”`)
          item?.querySelector('.workflow-port-out')?.setAttribute('aria-label', msg`Output of “${label}”`)
        }
      })
      liveField(t('Agent instructions'), step.prompt, (value) => {
        step.prompt = value
        const detail = nodes.querySelector(`[data-node="${step.id}"] .workflow-node-detail`)
        if (detail) detail.textContent = value
      }, true)
      inspector.append(el('h4', '', t('Read data from')))
      const sources = [
        ['start', t('All workflow inputs')],
        ...graph.inputs.map(({ key, label }) => ['input:' + key, label]),
        ...graph.steps.filter(({ id }) => id !== step.id).map(({ id, title }) => ['step:' + id, title])
      ]
      for (const [source, label] of sources) sourceToggle(label, step.sources.includes(source), (checked) => {
        const issue = checked && source.startsWith('step:') ? connectionIssue(source.slice(5), step.id) : null
        if (issue) { help(issue, 'error'); return false }
        step.sources = checked ? [...step.sources, source] : step.sources.filter((id) => id !== source)
      })
      const remove = button(t('Remove block'), 'button button-danger')
      remove.onclick = () => {
        if (!graph) return
        graph.steps = graph.steps.filter(({ id }) => id !== step.id)
        graph.outputs = graph.outputs.filter((id) => id !== step.id)
        for (const consumer of graph.steps) consumer.sources = consumer.sources.filter((source) => source !== 'step:' + step.id)
        selected = 'start'
        clearConnection()
        setDirty(true)
        render()
      }
      inspector.append(remove)
    }
    refreshPorts()
    refreshRunNodes()
  }

  function add(x?: number, y?: number): void {
    if (!graph || graph.steps.length >= 32) return
    const id = 's_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12)
    graph.steps.push({
      id, title: t('Agent'), prompt: '', sources: [],
      x: x ?? 288 + 232 * Math.floor(graph.steps.length / 3),
      y: y ?? 48 + 112 * (graph.steps.length % 3)
    })
    selected = id
    sourceVisible = false
    setDirty(true)
    render()
  }

  addAgent.onclick = () => add()
  viewport.ondragover = (event) => {
    if (graph && event.dataTransfer?.types.includes('application/x-qwen-workflow-agent')) event.preventDefault()
  }
  viewport.ondrop = (event) => {
    if (!event.dataTransfer?.getData('application/x-qwen-workflow-agent')) return
    event.preventDefault()
    const bounds = viewport.getBoundingClientRect()
    add(Math.max(0, (event.clientX - bounds.left + viewport.scrollLeft) / zoom - width / 2),
      Math.max(0, (event.clientY - bounds.top + viewport.scrollTop) / zoom - height / 2))
  }
  const setZoom = (value: number): void => { zoom = Math.max(.5, Math.min(1.5, value)); drawWires() }
  zoomIn.onclick = () => setZoom(zoom + .125)
  zoomOut.onclick = () => setZoom(zoom - .125)
  zoomReset.onclick = () => setZoom(1)
  showSource.onclick = () => { if (graph) { clearConnection(); sourceVisible = !sourceVisible; render() } }
  blank.onclick = async () => { if (p.isBusy()) return; if (!dirty || await discard()) switchTo(newGraph(false)) }
  example.onclick = async () => {
    if (p.isBusy() || (dirty && !await discard())) return
    switchTo(newGraph(true))
    setDirty(true)
  }
  save.onclick = () => {
    if (!graph || p.isBusy()) return
    const current = structuredClone(graph)
    p.body.inert = true
    void p.perform(async () => unwrap(await api.saveWorkflow(current, file?.revision ?? null)), (saved) => {
      file = saved
      graph = saved.graph ?? undefined
      setDirty(false)
      p.status(t('Workflow saved.'))
      if (catalog && !catalog.files.some(({ name }) => name === saved.name)) catalog.files.push({ name: saved.name })
      render()
    }).finally(() => { p.body.inert = false; refreshToolbar() })
  }
  enable.onclick = () => {
    void p.perform(async () => unwrap(await api.enableWorkflows()), () => p.status(t('Workflows enabled in user settings.')))
  }
  stop.onclick = () => { void api.cancelWorkflow().then(unwrap).catch((error: Error) => p.status(error.message, true)) }

  function showRun(): void {
    const result = runState
    if (!result) return
    if (runName !== result.name || (!runTitles.size && result.name === file?.name)) {
      runName = result.name
      runTitles = new Map(result.name === file?.name ? graph?.steps.map(({ id, title }) => [id, title]) : [])
      runKey = ''
    }
    const key = JSON.stringify(result)
    if (key === runKey) return
    runKey = key
    const scrollTop = runDetails.scrollTop
    refreshToolbar()
    refreshRunNodes()
    const label: Record<WorkflowRun['status'], string> = {
      starting: t('Starting'), running: t('Running'), paused: t('Paused'), pausing: t('Pausing'),
      completed: t('Completed'), failed: t('Failed'), cancelled: t('Cancelled')
    }
    runSummary.replaceChildren(
      el('strong', '', result.name ?? t('Workflow run')),
      el('span', 'workflow-run-badge', label[result.status])
    )
    console.dataset.state = result.status
    runDetails.replaceChildren()
    if (active.includes(result.status)) runDetails.append(stop)
    for (const approval of result.approvals) {
      const box = el('div', 'workflow-approval')
      box.append(el('strong', '', approval.title))
      if (approval.description) box.append(el('pre', '', approval.description))
      for (const option of approval.options) {
        const answer = button(option.name)
        answer.onclick = () => {
          answer.disabled = true
          void api.answerWorkflowPermission(approval.id, option.id).then(unwrap)
            .catch((error: Error) => { answer.disabled = false; p.status(error.message, true) })
        }
        box.append(answer)
      }
      runDetails.append(box)
    }
    if (result.error) runDetails.append(el('p', 'workflow-error', t(result.error)))
    if (result.output !== undefined) {
      const { entries, partial } = presentation(result.output)
      const output = el('section', 'workflow-result')
      output.append(el('h4', '', t('Result')))
      for (const [id, content] of entries) {
        const card = el('article', 'workflow-result-card')
        if (id) card.append(el('h5', '', runTitles.get(id) ?? id))
        if (typeof content === 'string') {
          const prose = el('div', 'markdown-body')
          renderMarkdown(prose, content)
          card.append(prose)
        } else card.append(el('pre', 'workflow-result-data', JSON.stringify(content, null, 2)))
        output.append(card)
      }
      if (partial) output.append(el('p', 'workflow-output-note', t('The workflow log cut off the result. Only the available part is shown.')))
      runDetails.append(output)
    }
    if (result.steps.length) {
      const steps = el('details', 'workflow-run-section')
      const list = el('ul', 'workflow-run-steps')
      steps.open = stepsOpen ?? true
      const summary = el('summary', '', t('Workflow steps') + ' · ' + result.steps.length)
      summary.addEventListener('click', () => { stepsOpen = !steps.open })
      steps.append(summary, list)
      for (const step of result.steps) {
        const row = el('li', 'workflow-run-step')
        row.dataset.state = step.status
        row.append(el('strong', '', runTitles.get(step.id) ?? step.id), el('span', '', t(stepStatuses[step.status] ?? step.status)))
        if (step.error) row.append(el('p', '', step.error))
        list.append(row)
      }
      runDetails.append(steps)
    }
    if (result.logs.length) {
      const logs = el('details', 'workflow-run-section')
      logs.open = logsOpen
      const summary = el('summary', '', t('Execution log') + ' · ' + result.logs.length)
      summary.addEventListener('click', () => { logsOpen = !logs.open })
      logs.append(summary, el('pre', '', result.logs.join('\n')))
      runDetails.append(logs)
    }
    runDetails.scrollTop = scrollTop
  }

  const stepStatuses: Record<string, string> = {
    queued: 'Queued', running: 'Running', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled', cached: 'Cached'
  }
  async function poll(): Promise<void> {
    try {
      if (p.isClosed()) return
      runState = unwrap(await api.getWorkflowRun())
      if (!p.isClosed()) {
        if (runState && !runKey) console.open = true
        showRun()
      }
    } catch (error) {
      if (!p.isClosed()) p.status(error instanceof Error ? error.message : String(error), true)
    } finally {
      if (!p.isClosed()) timer = setTimeout(() => { void poll() }, 800)
    }
  }

  run.onclick = () => {
    if (!file || dirty) return
    const saved = file
    const args = panel(t('Run workflow'), catalog?.cwd ?? '', () => {})
    args.dialog.classList.add('workflow-args-dialog')
    const fields = saved.graph?.inputs.map((parameter) => {
      const control = el('textarea')
      control.value = parameter.defaultValue
      field(args.body, parameter.label, control)
      return [parameter.key, control] as const
    }) ?? []
    const start = button(t('Run workflow'), 'button button-primary')
    args.header.append(start)
    start.onclick = () => {
      const values = Object.fromEntries(fields.map(([key, control]) => [key, control.value]))
      void args.perform(async () => unwrap(await api.startWorkflow(saved.name, saved.revision, values)), () => {
        runState = { name: saved.name, status: 'starting', steps: [], logs: [], approvals: [] }
        runName = saved.name
        runTitles = new Map(saved.graph?.steps.map(({ id, title }) => [id, title]))
        stepsOpen = undefined
        logsOpen = false
        runDetails.scrollTop = 0
        console.open = true
        showRun()
        queueMicrotask(() => args.dismiss())
      })
    }
  }
  refreshToolbar()
  void p.perform(loadCatalog, () => { void poll() }).finally(refreshToolbar)
}
