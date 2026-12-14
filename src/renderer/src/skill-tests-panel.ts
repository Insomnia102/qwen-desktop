import { syncLiveChildren } from './live-dom'
import { keepView } from './view-state'
import { absoluteCheckPathKind, checkUsesPath } from '../../shared/check-path'
// SPDX-License-Identifier: GPL-3.0-only
import { t, translateMessage } from '../../shared/i18n'
import type { QwenAPI, Reply } from '../../shared/qwen'
import type { SkillEntry, ModelProfile } from '../../shared/studio'
import type {
  SkillTestSuiteInput,
  SkillTestSuite,
  SkillTestsView,
  SkillTestBatch,
  SkillTestCase,
  TestCheck,
  TestCheckKind,
  CreatorRequest
} from '../../shared/skill-tests'
import { el, button, field, input, select, panel, confirmAction } from './panel-kit'
import { renderMarkdown } from './markdown'
import { getLanguage } from '../../shared/i18n'
import {
  comparisonPairs,
  resultScore,
  variantLabel,
  effectiveCaseStatus
} from '../../shared/lab-results'
import { dialogueFields, dialogueReport } from './skill-dialogue-ui'
const value = <T>(r: Reply<T>): T => {
  if (!r.ok) throw Error(r.error)
  return r.value
}
const checkNames: Record<TestCheckKind, string> = {
  'file-exists': 'Файл существует',
  'file-absent': 'Файл отсутствует',
  'directory-exists': 'Папка существует',
  'directory-absent': 'Папка отсутствует',
  'file-contains': 'Файл содержит текст',
  'file-equals': 'Точное содержимое файла',
  'json-equals': 'Значение в JSON',
  'answer-contains': 'Ответ содержит текст',
  'tool-used': 'Инструмент выполнен',
  'skill-used': 'Skill был загружен',
  'skill-valid': 'Корректный SKILL.md',
  'test-suite-valid': 'Корректный набор сценариев'
}
const statusNames: Record<string, string> = {
  queued: 'В очереди',
  running: 'Выполняется',
  passed: 'Пройден',
  failed: 'Не пройден',
  error: 'Ошибка',
  cancelled: 'Отменён',
  interrupted: 'Прерван',
  done: 'Завершено',
  review: 'Нужна проверка'
}
const newCase = (): SkillTestCase => ({
  id: crypto.randomUUID(),
  name: t('Новый сценарий'),
  prompt: '',
  files: [],
  checks: [{ kind: 'file-exists', path: 'report.json' }]
})
export function openSkillTests(
  api: QwenAPI,
  hasProject: boolean,
  onClose: () => void,
  initialMode: 'tester' | 'creator' = 'tester'
): void {
  const p = panel(
    t('Skills Lab'),
    t('Создавайте skills, проверяйте рабочие сценарии и изучайте результаты каждого запуска.'),
    () => {
      disposed = true
      clearTimeout(timer)
      unsubscribe?.()
      onClose()
    }
  )
  p.dialog.classList.add('skill-tests-dialog')
  const toolbar = el('div', 'mcp-toolbar'),
    add = button(t('+ Набор сценариев'), 'button button-primary'),
    importButton = button(t('Импорт JSON')),
    creator = button(t('Создать skill с ИИ')),
    planner = button(t('Составить сценарии с ИИ')),
    clearHistory = button(t('Очистить историю'), 'button button-danger'),
    clearWorkspaces = button(t('Очистить рабочие папки')),
    list = el('nav', 'studio-list'),
    detail = el('section', 'studio-detail'),
    save = button(t('Сохранить')),
    discard = button(t('Отменить изменения')),
    run = button(t('Запустить все')),
    runOne = button(t('Запустить сценарий'), 'button button-primary'),
    cancel = button(t('Остановить'), 'button button-danger')
  add.id = 'test-suite-add'
  importButton.id = 'test-suite-import'
  creator.id = 'test-creator'
  save.id = 'test-suite-save'
  run.id = 'test-run-all'
  runOne.id = 'test-run-one'
  cancel.id = 'test-run-cancel'
  planner.id = 'test-planner'
  clearHistory.id = 'test-history-clear'
  clearWorkspaces.id = 'test-workspaces-clear'
  toolbar.classList.add('lab-toolbar')
  toolbar.append(add, creator, planner, importButton)
  const rail = el('aside', 'lab-sidebar'),
    libraryActions = el('section', 'lab-library-actions')
  libraryActions.append(el('h3', '', t('История и файлы')), clearWorkspaces, clearHistory)
  rail.append(list, libraryActions)
  p.header.append(toolbar)
  p.body.append(rail, detail)
  p.footer.prepend(save, discard, runOne, run, cancel)
  discard.id = 'test-suite-discard'
  let view: SkillTestsView = { suites: [], runs: [], activeBatchId: null, permissions: [] },
    skills: SkillEntry[] = [],
    models: ModelProfile[] = [],
    draft: SkillTestSuiteInput | undefined,
    caseId = '',
    suiteTab: 'settings' | 'scenarios' = 'scenarios',
    selectedRun = '',
    mode: 'suite' | 'run' | 'creator' | 'planner' = 'suite',
    disposed = false,
    dirty = false,
    generation = 0,
    form: HTMLFormElement | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    queue: Promise<unknown> = Promise.resolve(),
    unsubscribe: (() => void) | undefined,
    refreshing = false,
    again = false,
    cleanupRequested = false,
    renderedRunSignature = ''
  const lockedControls = new WeakMap<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement,
    boolean
  >()
  const replyDrafts = new Map<string, string>()
  let plannerDraft = {
    skill: '',
    goal: '',
    mode: 'ai' as 'manual' | 'ai',
    modelProfileId: null as string | null
  }
  const jsonInputs = new WeakMap<TestCheck, string>()
  let creatorDraft: CreatorRequest = {
    name: '',
    description: '',
    scope: hasProject ? 'project' : 'user',
    modelProfileId: null,
    timeoutSeconds: 300
  }
  function controls(): void {
    const executing = Boolean(view.activeBatchId) || Boolean(view.planning)
    const active = executing || Boolean(view.cleaning) || cleanupRequested
    clearWorkspaces.disabled = Boolean(view.cleaning) || Boolean(view.planning) || cleanupRequested
    clearWorkspaces.dataset.unavailable = String(clearWorkspaces.disabled)
    clearWorkspaces.textContent =
      view.cleaning || cleanupRequested ? t('Очищаем рабочие папки…') : t('Очистить рабочие папки')
    for (const b of [add, importButton, creator, planner, clearHistory]) {
      b.disabled = active
      b.dataset.unavailable = String(active)
    }
    clearHistory.disabled = active || !view.runs.length
    clearHistory.dataset.unavailable = String(clearHistory.disabled)
    save.hidden = discard.hidden = run.hidden = runOne.hidden = mode !== 'suite' || !draft
    save.disabled = discard.disabled = run.disabled = runOne.disabled = active
    cancel.hidden = !executing
    cancel.disabled = !executing
    detail.querySelectorAll<HTMLElement>('[data-test-edit]').forEach((f) => {
      if (f instanceof HTMLFieldSetElement) f.disabled = active
      f.dataset.readonly = String(f instanceof HTMLFieldSetElement && active)
      if (!(f instanceof HTMLFieldSetElement)) {
        f.querySelectorAll<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
        >('input, select, textarea, button').forEach((node) => {
          if (node.dataset.labNavigate === 'true') return
          if (active) {
            if (!lockedControls.has(node)) lockedControls.set(node, node.disabled)
            node.disabled = true
          } else if (lockedControls.has(node)) {
            node.disabled = lockedControls.get(node)!
            lockedControls.delete(node)
          }
        })
      }
    })
  }
  // Keep selected values without custom DOM extensions.
  function modelsControl(selected: string | null): HTMLSelectElement {
    const s = select([
      ['', t('Модель по умолчанию')],
      ...models.map((m) => [m.id, (m.source ? 'CLI · ' : '') + m.label] as const)
    ])
    s.value = selected ?? ''
    return s
  }
  function nav(): void {
    const scroll = list.scrollTop
    const next = el('nav')
    next.append(el('h3', 'test-list-heading', t('Наборы сценариев')))
    for (const suite of view.suites) {
      const b = button('', 'studio-list-item')
      b.dataset.suite = suite.id
      b.setAttribute('aria-current', String(mode === 'suite' && draft?.id === suite.id))
      b.append(
        el('strong', '', suite.name),
        el('small', '', `${suite.skillName} · ${suite.cases.length}`)
      )
      b.onclick = () => void chooseSuite(suite)
      next.append(b)
    }
    next.append(el('h3', 'test-list-heading', t('История запусков')))
    for (const batch of view.runs.slice(0, 50)) {
      const b = button('', 'studio-list-item')
      b.dataset.testRun = batch.id
      b.setAttribute('aria-current', String(mode === 'run' && selectedRun === batch.id))
      b.append(
        el('strong', '', batch.name),
        el(
          'small',
          '',
          `${t(statusNames[batch.status] ?? batch.status)} · ${batch.cases.filter((c) => effectiveCaseStatus(c) === 'passed').length}/${batch.cases.length}`
        )
      )
      b.onclick = () => void showRun(batch.id)
      next.append(b)
    }
    syncLiveChildren(list, next, true)
    list.scrollTop = scroll
  }
  function mark(): void {
    dirty = true
    generation++
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (form?.checkValidity())
        void flush().catch((error) =>
          p.status(error instanceof Error ? error.message : String(error), true)
        )
    }, 700)
    p.setDirty(true)
    p.status(t('Ожидание автосохранения…'))
  }
  function flush(): Promise<void> {
    clearTimeout(timer)
    const target = draft
    if (mode !== 'suite' || !target || !dirty) return Promise.resolve()
    const requested = generation
    const work = queue.then(async () => {
      if (disposed || draft !== target) return
      if (form && !form.checkValidity()) throw Error(t('Заполните запросы и проверки сценариев.'))
      const snapshot = structuredClone(target)
      const saved = value(await api.saveSkillTestSuite(snapshot))
      if (disposed || draft !== target) return
      target.id = saved.id
      target.revision = saved.revision
      if (generation === requested) {
        dirty = false
        p.setDirty(false)
        p.status(t('Все изменения сохранены'))
      }
      view.suites = view.suites.filter((s) => s.id !== saved.id).concat(saved)
      nav()
    })
    queue = work.catch(() => {})
    return work
  }
  async function leave(): Promise<boolean> {
    try {
      await flush()
      return !dirty
    } catch (error) {
      p.status(error instanceof Error ? error.message : String(error), true)
      return false
    }
  }
  p.setBeforeDismiss(leave)
  async function chooseSuite(suite: SkillTestSuite): Promise<void> {
    if (!(await leave())) return
    draft = structuredClone(suite)
    caseId = draft.cases[0].id
    mode = 'suite'
    selectedRun = ''
    dirty = false
    generation = 0
    renderSuite()
    nav()
  }
  function createSuite(): void {
    void leave().then((ok) => {
      if (!ok) return
      const skill = skills.find((s) => s.enabled)
      if (!skill) {
        p.status(t('Сначала создайте или импортируйте skill.'), true)
        return
      }
      draft = {
        id: null,
        revision: null,
        name: t('Новый набор'),
        scope: skill.scope,
        skillId: skill.id,
        modelProfileId: null,
        invocation: 'explicit',
        permissionMode: 'yolo',
        useMcp: false,
        timeoutSeconds: 180,
        maxTurns: 60,
        maxToolCalls: 150,
        cases: [newCase()]
      }
      caseId = draft.cases[0].id
      suiteTab = 'settings'
      mode = 'suite'
      generation = 0
      dirty = true
      p.setDirty(true)
      renderSuite()
      nav()
    })
  }
  function workspacePath(path: string, label = t('Путь рабочей папки')): HTMLElement {
    const box = el('div', 'lab-workspace-path'),
      text = input(path),
      copy = button(t('Копировать путь'))
    text.readOnly = true
    text.title = path
    text.setAttribute('aria-label', t('Путь рабочей папки'))
    copy.disabled = !path
    copy.onclick = () =>
      void api
        .copySkillTestWorkspacePath(path)
        .then(value)
        .then(() => p.status(t('Путь скопирован')))
        .catch((error) => p.status(error instanceof Error ? error.message : String(error), true))
    box.append(text, copy)
    const location = el('div', 'lab-workspace-location')
    location.append(el('span', 'lab-path-caption', label), box)
    return location
  }
  function renderSuite(): void {
    const restoreView = keepView(detail)
    detail.removeAttribute('data-rendered-run')
    detail.replaceChildren()
    form = undefined
    if (!draft) {
      detail.append(
        el('h3', '', t('Проверка skills на реальных сценариях')),
        el(
          'p',
          'mcp-help',
          t(
            'Создайте набор сценариев или поручите это ИИ. Каждый прогон начнётся с новой сессии и отдельной рабочей папки.'
          )
        )
      )
      controls()
      return
    }
    const current = draft,
      main = el('form', 'mcp-form test-suite-form'),
      fields = el('div', 'mcp-form-fields')
    fields.dataset.testEdit = 'true'
    main.append(fields)
    detail.append(main)
    form = main
    main.onsubmit = (e) => {
      e.preventDefault()
      void launch()
    }
    const settingsPane = el('section', 'lab-settings-pane'),
      scenarioPane = el('section', 'lab-scenario-pane'),
      viewTabs = el('div', 'lab-view-tabs'),
      settingsTab = button(t('Настройки набора')),
      scenariosTab = button(t('Сценарии'))
    settingsTab.dataset.labNavigate = scenariosTab.dataset.labNavigate = 'true'
    settingsPane.id = 'lab-suite-settings'
    scenarioPane.id = 'lab-suite-scenarios'
    viewTabs.setAttribute('role', 'tablist')
    viewTabs.setAttribute('aria-label', t('Разделы набора'))
    const activate = (next: 'settings' | 'scenarios'): void => {
      suiteTab = next
      settingsPane.hidden = next !== 'settings'
      scenarioPane.hidden = next !== 'scenarios'
      for (const [key, tab] of [
        ['settings', settingsTab],
        ['scenarios', scenariosTab]
      ] as const) {
        tab.setAttribute('aria-selected', String(next === key))
        tab.tabIndex = next === key ? 0 : -1
      }
    }
    for (const [key, tab, pane] of [
      ['settings', settingsTab, settingsPane],
      ['scenarios', scenariosTab, scenarioPane]
    ] as const) {
      tab.id = 'lab-tab-' + key
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-controls', pane.id)
      pane.setAttribute('role', 'tabpanel')
      pane.setAttribute('aria-labelledby', tab.id)
      tab.onclick = () => activate(key)
      viewTabs.append(tab)
    }
    viewTabs.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const next =
        e.key === 'Home'
          ? 'settings'
          : e.key === 'End'
            ? 'scenarios'
            : suiteTab === 'settings'
              ? 'scenarios'
              : 'settings'
      activate(next)
      ;(next === 'settings' ? settingsTab : scenariosTab).focus()
    }
    activate(suiteTab)
    fields.append(settingsPane, scenarioPane)
    const row = el('div', 'test-config-grid'),
      name = input(current.name),
      skillSelect = select(
        skills.map(
          (s) =>
            [
              s.scope + ':' + s.id,
              `${s.scope === 'project' ? t('Проект') : t('Личный')}: ${s.name}${s.enabled ? '' : ' · ' + t('Выключен')}`
            ] as const
        )
      ),
      model = modelsControl(current.modelProfileId),
      invocation = select([
        ['explicit', t('Явный запуск skill')],
        ['auto', t('Проверка автовыбора')]
      ])
    name.id = 'test-suite-name'
    name.required = true
    name.maxLength = 160
    name.oninput = () => {
      current.name = name.value
      mark()
    }
    skillSelect.id = 'test-suite-skill'
    skillSelect.value = current.scope + ':' + current.skillId
    skillSelect.onchange = () => {
      const skill = skills.find((s) => s.scope + ':' + s.id === skillSelect.value)
      if (skill) {
        current.skillId = skill.id
        current.scope = skill.scope
        mark()
      }
    }
    model.id = 'test-suite-model'
    model.onchange = () => {
      current.modelProfileId = model.value || null
      mark()
    }
    invocation.value = current.invocation
    invocation.id = 'test-suite-invocation'
    invocation.onchange = () => {
      current.invocation = invocation.value as 'auto' | 'explicit'
      mark()
    }
    field(row, t('Название набора'), name)
    field(row, t('Skill'), skillSelect)
    field(row, t('Проверяемая модель'), model)
    const reviewer = modelsControl(current.reviewerModelProfileId ?? null)
    reviewer.options[0].text = t('Как у проверяемого агента')
    reviewer.id = 'test-reviewer-model'
    reviewer.onchange = () => {
      current.reviewerModelProfileId = reviewer.value || null
      mark()
    }
    field(
      row,
      t('Модель проверяющего'),
      reviewer,
      t(
        'Оценивает требования по сохранённым доказательствам. Может отличаться от проверяемой модели.'
      )
    )
    const workspace = el('section', 'lab-workspace-setting'),
      workspaceButtons = el('div', 'mcp-actions'),
      chooseWorkspace = button(t('Выбрать папку')),
      resetWorkspace = button(t('По умолчанию'))
    workspace.id = 'test-workspace-setting'
    chooseWorkspace.id = 'test-workspace-choose'
    resetWorkspace.id = 'test-workspace-reset'
    resetWorkspace.disabled = !current.workspaceRoot
    chooseWorkspace.onclick = () =>
      void api
        .chooseSkillTestWorkspace()
        .then(value)
        .then((path) => {
          if (!path) return
          current.workspaceRoot = path
          mark()
          renderSuite()
        })
        .catch((error) => p.status(error instanceof Error ? error.message : String(error), true))
    resetWorkspace.onclick = () => {
      current.workspaceRoot = null
      mark()
      renderSuite()
    }
    workspaceButtons.append(chooseWorkspace, resetWorkspace)
    workspace.append(
      el('h4', '', t('Рабочие папки тестов')),
      workspacePath(
        current.workspaceRoot ?? view.defaultWorkspaceRoot ?? '',
        t('Родительская папка')
      ),
      workspaceButtons,
      el(
        'p',
        'mcp-help',
        current.workspaceRoot
          ? t(
              'В выбранной папке создаются отдельные каталоги qwen-desktop-tests для каждого прогона.'
            )
          : t('Используется папка Lab по умолчанию. Каждый прогон получает отдельный каталог.')
      )
    )
    const workspaceExample = el('div', 'lab-workspace-explanation'),
      parentPath = current.workspaceRoot ?? view.defaultWorkspaceRoot ?? '',
      separator = parentPath.includes('\\') ? '\\' : '/',
      structure = [
        parentPath.replace(/[\\/]+$/, ''),
        ...(current.workspaceRoot ? ['qwen-desktop-tests'] : []),
        '<run-id>',
        '<scenario-id>',
        'workspace'
      ].join(separator)
    workspaceExample.append(
      el('strong', '', t('Где будет работать агент')),
      el('code', '', structure),
      el(
        'p',
        '',
        t(
          'Это родительская папка, а не текущая директория агента. Каждый прогон и сценарий получают отдельный workspace. ID появятся после запуска.'
        )
      ),
      el(
        'p',
        '',
        t(
          'Относительные пути в критериях считаются от workspace. Полный фактический путь можно скопировать в отчёте прогона.'
        )
      )
    )
    workspace.append(workspaceExample)
    const comparison = select([
      ['none', t('Обычный прогон')],
      ['without-skill', t('Со скиллом / без скилла')],
      ['versions', t('Сравнить две версии скилла')]
    ])
    comparison.id = 'test-comparison-mode'
    comparison.value = current.comparison?.kind ?? 'none'
    comparison.onchange = () => {
      current.comparison =
        comparison.value === 'without-skill'
          ? { kind: 'without-skill' }
          : comparison.value === 'versions'
            ? { kind: 'versions', scope: current.scope, skillId: current.skillId }
            : undefined
      mark()
      renderSuite()
    }
    field(
      row,
      t('Что проверяем'),
      comparison,
      t(
        'Сравнение запускает каждую задачу дважды. Shell и MCP могут выполнять внешние операции два раза.'
      )
    )
    if (current.comparison?.kind === 'versions') {
      const reference = select(
        skills.filter((s) => s.enabled).map((s) => [s.scope + ':' + s.id, s.name] as const)
      )
      reference.id = 'test-reference-skill'
      reference.value = current.comparison.scope + ':' + current.comparison.skillId
      reference.onchange = () => {
        const s = skills.find((s) => s.scope + ':' + s.id === reference.value)
        if (s) {
          current.comparison = { kind: 'versions', scope: s.scope, skillId: s.id }
          mark()
        }
      }
      field(
        row,
        t('Версия для сравнения'),
        reference,
        t(
          'Установите предыдущую версию отдельным пакетом. Оба пакета сохраняются в снимке прогона.'
        )
      )
    }
    field(
      row,
      t('Способ запуска'),
      invocation,
      t(
        'Явный запуск проверяет выполнение. Автовыбор проверяет, догадается ли модель загрузить skill.'
      )
    )
    const guide = el('aside', 'lab-guide'),
      steps = el('ol', 'lab-steps')
    for (const [number, title, description, section] of [
      ['1', 'Настройте набор', 'Скилл, модели и рабочая папка', 'settings'],
      ['2', 'Опишите сценарий', 'Задача, диалог и критерии', 'scenarios'],
      ['3', 'Запустите проверку', 'Результат и доказательства', 'run']
    ] as const) {
      const item = el('li'),
        content = section === 'run' ? el('div') : button('', 'lab-step-button')
      content.append(
        el('span', 'lab-step-number', number),
        el('strong', '', t(title)),
        el('small', '', t(description))
      )
      if (section !== 'run') content.onclick = () => activate(section)
      item.append(content)
      steps.append(item)
    }
    guide.append(el('strong', 'lab-guide-title', t('От задачи — к проверенному сценарию')), steps)
    main.prepend(guide, viewTabs)
    settingsPane.append(row, workspace)
    const advanced = el('details', 'mcp-advanced'),
      settings = el('div', 'test-config-grid')
    advanced.dataset.key = 'suite:limits'
    advanced.append(el('summary', '', t('Ограничения и разрешения')), settings)
    const permission = select([
      ['default', t('Спрашивать разрешение')],
      ['auto-edit', t('Автоматически редактировать файлы')],
      ['yolo', t('YOLO — разрешить все инструменты')]
    ])
    permission.value = current.permissionMode
    permission.id = 'test-suite-permissions'
    permission.onchange = () => {
      current.permissionMode = permission.value as typeof current.permissionMode
      mark()
    }
    field(row, t('Режим разрешений'), permission)
    for (const [key, label, min, max] of [
      ['timeoutSeconds', 'Время на сценарий, секунд', 15, 7200],
      ['maxTurns', 'Лимит шагов модели', 1, 100],
      ['maxToolCalls', 'Лимит вызовов инструментов', 1, 200]
    ] as const) {
      const n = input(String(current[key]))
      n.type = 'number'
      n.min = String(min)
      n.max = String(max)
      n.required = true
      n.oninput = () => {
        current[key] = Number(n.value)
        mark()
      }
      field(settings, t(label), n)
    }
    const mcp = el('input', 'setting-switch')
    mcp.type = 'checkbox'
    mcp.checked = current.useMcp
    mcp.onchange = () => {
      current.useMcp = mcp.checked
      mark()
    }
    mcp.id = 'test-use-mcp'
    mcp.setAttribute('role', 'switch')
    field(settings, t('Использовать разрешённые MCP-подключения'), mcp).classList.add(
      'lab-switch-row'
    )
    settingsPane.append(
      advanced,
      el(
        'p',
        'test-safety-note',
        t(
          'Запуски используют API модели и могут расходовать токены. Отдельная папка не является системной песочницей; разрешённые shell и MCP могут обращаться к внешним ресурсам.'
        )
      )
    )
    const cases = el('div', 'test-case-tabs')
    for (const scenario of current.cases) {
      const b = button(scenario.name, 'test-case-tab')
      b.dataset.testCase = scenario.id
      b.dataset.labNavigate = 'true'
      b.setAttribute('aria-selected', String(caseId === scenario.id))
      b.onclick = () => {
        caseId = scenario.id
        renderSuite()
      }
      cases.append(b)
    }
    const addCase = button(t('+ Сценарий'))
    addCase.id = 'test-case-add'
    addCase.disabled = current.cases.length >= 20 || Boolean(view.activeBatchId)
    addCase.onclick = () => {
      const next = newCase()
      current.cases.push(next)
      caseId = next.id
      mark()
      renderSuite()
    }
    cases.append(addCase)
    scenarioPane.append(cases)
    const scenario = current.cases.find((c) => c.id === caseId) ?? current.cases[0]
    caseId = scenario.id
    const caseName = input(scenario.name),
      prompt = el('textarea'),
      remove = button(t('Удалить сценарий'), 'button button-danger')
    caseName.id = 'test-case-name'
    caseName.required = true
    caseName.oninput = () => {
      scenario.name = caseName.value
      mark()
    }
    prompt.id = 'test-case-prompt'
    prompt.rows = 5
    prompt.required = true
    prompt.maxLength = 20000
    prompt.value = scenario.prompt
    prompt.oninput = () => {
      scenario.prompt = prompt.value
      mark()
    }
    const scenarioHeading = el('div', 'lab-section-heading')
    remove.id = 'test-case-remove'
    scenarioHeading.append(el('h3', '', t('Текущий сценарий')), remove)
    scenarioPane.prepend(scenarioHeading)
    field(scenarioPane, t('Название сценария'), caseName)
    field(
      scenarioPane,
      t('Запрос'),
      prompt,
      t(
        'Укажите, куда сохранить результат: относительно текущей рабочей папки или по полному пути. Критерии не меняют запрос автоматически.'
      )
    )
    remove.disabled = current.cases.length === 1
    if (remove.disabled) remove.title = t('В наборе должен остаться хотя бы один сценарий')
    remove.onclick = () =>
      confirmAction(
        t('Удалить сценарий?'),
        t('Запрос и критерии этого сценария будут удалены. Сохранённые отчёты останутся.'),
        async () => {
          current.cases = current.cases.filter((c) => c !== scenario)
          caseId = current.cases[0].id
          mark()
          renderSuite()
        }
      )
    dialogueFields(scenarioPane, scenario, mark, renderSuite)
    const fixtures = el('section', 'test-fixtures')
    fixtures.append(el('h4', '', t('Входные файлы')))
    for (const file of scenario.files) {
      const card = el('div', 'test-fixture'),
        path = input(file.path, 'input/data.json'),
        content = el('textarea'),
        drop = button(t('Убрать'), 'button button-danger')
      path.required = true
      path.setAttribute('aria-label', t('Путь входного файла'))
      path.oninput = () => {
        file.path = path.value
        mark()
      }
      content.value = file.text
      content.rows = 4
      content.setAttribute('aria-label', t('Содержимое входного файла'))
      content.oninput = () => {
        file.text = content.value
        mark()
      }
      drop.onclick = () => {
        scenario.files = scenario.files.filter((f) => f !== file)
        mark()
        renderSuite()
      }
      card.append(path, content, drop)
      fixtures.append(card)
    }
    const addFile = button(t('+ Входной файл'))
    addFile.id = 'test-fixture-add'
    addFile.onclick = () => {
      scenario.files.push({ path: '', text: '' })
      mark()
      renderSuite()
    }
    fixtures.append(addFile)
    if (!scenario.dialogue) scenarioPane.append(fixtures)
    const checks = el('section', 'test-checks')
    checks.append(
      el('h4', '', t('Критерии успеха')),
      el(
        'p',
        'mcp-help',
        t(
          'Проверки читают указанный путь после выполнения. Существовавший ранее файл тоже может пройти проверку существования. Внешние файлы не перемещаются и не удаляются очисткой Lab.'
        )
      )
    )
    for (const check of scenario.checks) {
      const card = el('div', 'test-check'),
        kind = select(Object.entries(checkNames).map(([k, v]) => [k, t(v)] as const)),
        drop = button('×', 'button button-danger lab-check-remove')
      drop.setAttribute('aria-label', t('Удалить проверку'))
      kind.value = check.kind
      kind.onchange = () => {
        check.kind = kind.value as TestCheckKind
        check.value = check.kind === 'skill-used' ? true : check.kind === 'json-equals' ? null : ''
        jsonInputs.delete(check)
        mark()
        renderSuite()
      }
      card.append(kind)
      if (checkUsesPath(check.kind)) {
        const path = input(check.path ?? '', 'output/report.json')
        path.required = true
        path.setAttribute(
          'aria-label',
          t(check.kind.startsWith('directory-') ? 'Проверяемая папка' : 'Проверяемый файл')
        )
        path.oninput = () => {
          check.path = path.value
          mark()
        }
        path.maxLength = 8192
        path.classList.add('lab-check-path-input')
        path.placeholder = t('Например: output/report.json или полный путь')
        const pathHelp = el('small', 'lab-check-path-help')
        const describe = (): void => {
          const absolute = Boolean(absoluteCheckPathKind(path.value))
          pathHelp.textContent = absolute
            ? t(
                'Абсолютный путь: проверяется указанный адрес. Запрос должен объяснять агенту, куда сохранить результат.'
              )
            : t(
                'Относительный путь: отсчитывается от workspace этого сценария. Например: output/report.json'
              )
          pathHelp.dataset.pathKind = absolute ? 'absolute' : 'relative'
        }
        path.addEventListener('input', describe)
        describe()
        card.append(path, pathHelp)
      }
      if (check.kind === 'json-equals') {
        const pointer = input(check.pointer ?? '', '/summary/status')
        pointer.setAttribute('aria-label', 'JSON Pointer')
        pointer.oninput = () => {
          check.pointer = pointer.value
          mark()
        }
        card.append(pointer)
      }
      if (
        ['file-contains', 'file-equals', 'answer-contains', 'tool-used', 'json-equals'].includes(
          check.kind
        )
      ) {
        const expected = el('textarea')
        expected.rows = 2
        expected.setAttribute('aria-label', t('Ожидаемое значение'))
        expected.value =
          check.kind === 'json-equals'
            ? (jsonInputs.get(check) ?? JSON.stringify(check.value ?? null))
            : String(check.value ?? '')
        expected.oninput = () => {
          if (check.kind === 'json-equals') {
            jsonInputs.set(check, expected.value)
            try {
              check.value = JSON.parse(expected.value)
              expected.setCustomValidity('')
            } catch {
              check.value = undefined
              expected.setCustomValidity(t('Введите корректный JSON'))
            }
          } else check.value = expected.value
          mark()
        }
        card.append(expected)
      }
      if (check.kind === 'skill-used') {
        const expected = select([
          ['true', t('Должен загрузиться')],
          ['false', t('Не должен загружаться')]
        ])
        expected.value = String(check.value ?? true)
        expected.onchange = () => {
          check.value = expected.value === 'true'
          mark()
        }
        card.append(expected)
      }
      drop.disabled = scenario.checks.length === 1 && !scenario.dialogue
      drop.onclick = () => {
        scenario.checks = scenario.checks.filter((c) => c !== check)
        mark()
        renderSuite()
      }
      card.append(drop)
      checks.append(card)
    }
    const addCheck = button(t('+ Проверка'))
    addCheck.id = 'test-check-add'
    addCheck.onclick = () => {
      scenario.checks.push({ kind: 'file-exists', path: '' })
      mark()
      renderSuite()
    }
    checks.append(addCheck)
    if (scenario.dialogue) {
      const extra = el('details', 'test-extra-checks')
      extra.dataset.key = scenario.id + ':extras'
      extra.append(
        el('summary', '', t('Дополнительно: входные файлы и точные проверки')),
        fixtures,
        checks
      )
      scenarioPane.append(extra)
    } else scenarioPane.append(checks)
    const actions = el('div', 'mcp-form-actions'),
      exportButton = button(t('Экспорт сценариев')),
      removeSuite = button(t('Удалить набор'), 'button button-danger')
    exportButton.disabled = !current.id
    exportButton.onclick = () =>
      void flush()
        .then(() => api.exportSkillTestSuite(current.id!))
        .then((r) => r && value(r))
        .catch((error) => p.status(error instanceof Error ? error.message : String(error), true))
    removeSuite.disabled = !current.id
    removeSuite.onclick = () =>
      confirmAction(
        t('Удалить набор сценариев?'),
        t('Сохранённые отчёты останутся в истории.'),
        async () => {
          value(await api.deleteSkillTestSuite(current.id!, current.revision!))
          dirty = false
          p.setDirty(false)
          draft = undefined
          await refresh()
          renderSuite()
        }
      )
    actions.append(exportButton, removeSuite)
    const settingsHeading = el('div', 'lab-section-heading')
    settingsHeading.append(el('h3', '', t('Настройки набора')), actions)
    settingsPane.prepend(settingsHeading)
    controls()
    restoreView()
  }
  async function launch(only = false): Promise<void> {
    if (!draft || view.activeBatchId) return
    await p.perform(
      async () => {
        for (let i = 0; dirty && i < 5; i++) await flush()
        if (dirty) throw Error(t('Сначала завершите редактирование набора.'))
        return value(await api.runSkillTestSuite(draft!.id!, only ? [caseId] : undefined))
      },
      (batch) => {
        selectedRun = batch.id
        mode = 'run'
        renderRun(batch)
        void refresh()
      }
    )
  }
  function renderRun(batch: SkillTestBatch): void {
    const signature = JSON.stringify([
      batch,
      view.inputs,
      view.permissions,
      view.cleaning,
      cleanupRequested
    ])
    if (detail.dataset.renderedRun === batch.id && renderedRunSignature === signature) {
      controls()
      return
    }
    const sameRun = detail.dataset.renderedRun === batch.id
    const restoreView = keepView(detail, sameRun)
    const next = el('section')
    const open = new Set(
      Array.from(detail.querySelectorAll<HTMLDetailsElement>('details[open]')).map(
        (n) => n.dataset.key ?? ''
      )
    )
    form = undefined
    const heading = el('div', 'test-run-heading'),
      exportButton = button(t('HTML-отчёт')),
      remove = button(t('Удалить прогон'), 'button button-danger')
    remove.id = 'test-report-delete'
    remove.disabled = view.activeBatchId === batch.id || Boolean(view.cleaning) || cleanupRequested
    remove.onclick = () =>
      confirmAction(
        t('Удалить этот прогон?'),
        t('Будут удалены отчёт и рабочие файлы этого прогона. Набор сценариев сохранится.'),
        async () => {
          value(await api.deleteSkillTestRun(batch.id))
          selectedRun = ''
          mode = 'suite'
          await refresh()
          renderSuite()
          nav()
        }
      )
    exportButton.id = 'test-report-export'
    exportButton.onclick = () =>
      void api
        .exportSkillTestRun(batch.id)
        .then(value)
        .catch((error) => p.status(String(error), true))
    const cleanup = button(t('Очистить файлы прогона'))
    cleanup.id = 'test-run-workspaces-clear'
    cleanup.disabled =
      batch.status === 'running' ||
      Boolean(batch.workspacesClearedAt) ||
      Boolean(view.cleaning) ||
      cleanupRequested
    cleanup.onclick = () => confirmCleanup(batch.id)
    heading.append(el('h3', '', batch.name), exportButton, cleanup, remove)
    const saved = view.suites.find((s) => s.id === batch.suiteId)
    if (saved) {
      const edit = button(t('Открыть набор'))
      edit.onclick = () => void chooseSuite(saved)
      heading.append(edit)
    }
    next.append(
      heading,
      el(
        'p',
        'mcp-help',
        `${batch.modelLabel} · ${t(statusNames[batch.status] ?? batch.status)} · ${batch.cases.filter((c) => effectiveCaseStatus(c) === 'passed').length}/${batch.cases.length}`
      )
    )
    if (batch.workspaceDirectory)
      next.append(workspacePath(batch.workspaceDirectory, t('Каталог прогона')))
    if (batch.workspacesClearedAt)
      next.append(
        el(
          'p',
          'lab-workspace-notice',
          t('Рабочие файлы прогона очищены. Отчёт, диалог и доказательства сохранены.')
        )
      )
    const pairs = comparisonPairs(batch)
    if (pairs.length) {
      const comparison = el('section', 'lab-comparison')
      comparison.append(
        el('h3', '', t('Сравнение результатов')),
        el(
          'p',
          'mcp-help',
          t(
            'Один прогон — наблюдение, а не доказательство превосходства. Сравнивайте отдельные требования и повторяйте сценарии.'
          )
        )
      )
      const table = el('table')
      const head = el('tr')
      for (const label of ['Сценарии', 'Вариант', 'Статус', 'Проверки', 'Время', 'Токены'])
        head.append(el('th', '', t(label)))
      table.append(head)
      for (const pair of pairs)
        for (const r of [pair.candidate, pair.reference]) {
          const tr = el('tr')
          for (const text of [
            pair.name,
            variantLabel(batch, r),
            t(statusNames[effectiveCaseStatus(r)] ?? effectiveCaseStatus(r)),
            resultScore(r),
            r.durationMs === undefined ? '—' : (r.durationMs / 1000).toFixed(1) + ' s',
            r.tokens === undefined ? '—' : String(r.tokens)
          ])
            tr.append(el('td', '', text))
          table.append(tr)
        }
      const scroll = el('div', 'lab-table-scroll')
      scroll.append(table)
      comparison.append(scroll)
      next.append(comparison)
    }
    if (batch.reviewerModelLabel)
      next.append(
        el('p', 'lab-source-note', t('Модель проверяющего') + ': ' + batch.reviewerModelLabel)
      )
    for (const permission of view.permissions.filter((p) => p.batchId === batch.id)) {
      const card = el('section', 'test-permission')
      card.dataset.permission = permission.id
      card.dataset.liveKey = 'permission:' + permission.id
      card.append(
        el('strong', '', t('Требуется разрешение') + ': ' + permission.tool),
        el('pre', '', permission.details)
      )
      for (const [decision, label] of [
        ['allow-once', 'Разрешить один раз'],
        ['allow-run', 'Разрешить всё в этом прогоне'],
        ['deny', 'Отклонить']
      ] as const) {
        const b = button(t(label))
        b.onclick = () =>
          void api
            .approveSkillTest(permission.id, decision)
            .then((r) => {
              value(r)
              return refresh()
            })
            .catch((error) => p.status(String(error), true))
        card.append(b)
      }
      next.append(card)
    }
    if (
      !batch.workspacesClearedAt &&
      batch.purpose === 'creator' &&
      batch.status === 'done' &&
      batch.cases.every((c) => effectiveCaseStatus(c) === 'passed')
    ) {
      const install = button(t('Установить созданный skill'), 'button button-primary')
      install.id = 'creator-install'
      install.disabled = Boolean(view.cleaning) || cleanupRequested
      install.onclick = () =>
        void p.perform(
          () => api.installCreatedSkill(batch.id),
          (r) => {
            const skill = value(r)
            p.status(t('Skill установлен. Откройте редактор skills для проверки файлов.'))
            install.disabled = true
            void loadSkills()
            const evalPath = batch.creatorName + '/evals/suite.json'
            const importGenerated = button(t('Добавить созданные сценарии'))
            importGenerated.onclick = () =>
              void p.perform(
                async () => {
                  const artifact = value(
                      await api.getSkillTestArtifact(batch.id, 'create', evalPath)
                    ),
                    data = JSON.parse(artifact.text)
                  return api.saveSkillTestSuite({
                    ...data,
                    id: null,
                    revision: null,
                    scope: skill.entry.scope,
                    skillId: skill.entry.id,
                    modelProfileId: null
                  })
                },
                (result) => {
                  const suite = value(result)
                  void refresh().then(() => chooseSuite(suite))
                }
              )
            detail.append(importGenerated)
          }
        )
      next.append(install)
    }
    const completed = batch.cases.filter((c) => !['queued', 'running'].includes(c.status)).length
    const progress = el('section', 'lab-run-progress')
    progress.dataset.state = batch.status
    progress.setAttribute('aria-label', t('Ход выполнения'))
    const meter = el('progress')
    meter.max = batch.cases.length
    meter.value = completed
    progress.append(
      el('strong', '', t('Сценарии') + ': ' + completed + ' / ' + batch.cases.length),
      meter
    )
    next.append(progress)
    for (const c of batch.cases) {
      const section = el('details', 'test-case-result')
      section.dataset.key = c.id
      section.dataset.status = effectiveCaseStatus(c)
      section.dataset.viewAnchor = c.id
      section.open = open.has(c.id) || batch.cases.length === 1
      const summary = el('summary')
      summary.dataset.viewAnchor = c.id + ':heading'
      summary.append(
        el('strong', '', c.name + (c.variant ? ' · ' + variantLabel(batch, c) : '')),
        el(
          'span',
          '',
          t(statusNames[effectiveCaseStatus(c)] ?? effectiveCaseStatus(c)) +
            (c.durationMs !== undefined ? ' · ' + (c.durationMs / 1000).toFixed(1) + ' s' : '')
        )
      )
      section.append(summary)
      if (c.manualReview) {
        const verdict = el('section', 'lab-final-verdict')
        verdict.dataset.verdict = c.manualReview.verdict
        verdict.setAttribute('role', 'status')
        verdict.append(
          el(
            'strong',
            '',
            t(c.manualReview.verdict === 'passed' ? '✓ Принято вручную' : '✕ Отклонено вручную')
          ),
          el('p', '', t('Автоматическая оценка') + ': ' + t(statusNames[c.status] ?? c.status)),
          el('time', '', new Date(c.manualReview.at).toLocaleString())
        )
        if (c.manualReview.comment) verdict.append(el('p', '', c.manualReview.comment))
        section.append(verdict)
      }
      const scenario = batch.suiteSnapshot?.cases.find((s) => s.id === (c.scenarioId ?? c.id))
      if (scenario) {
        const spec = el('details', 'lab-scenario-snapshot')
        spec.dataset.key = c.id + ':snapshot'
        spec.append(
          el('summary', '', t('Условия этого запуска')),
          el('h4', '', t('Начальная задача')),
          el('p', '', scenario.prompt)
        )
        if (scenario.dialogue) {
          spec.append(
            el('h4', '', t('Роль пользователя')),
            el('p', '', scenario.dialogue.persona),
            el('h4', '', t('Ожидаемое поведение и результат'))
          )
          const requirements = el('ul')
          for (const text of scenario.dialogue.criteria) requirements.append(el('li', '', text))
          spec.append(requirements)
        }
        if (scenario.files.length)
          spec.append(
            el('h4', '', t('Входные файлы')),
            el('pre', '', scenario.files.map((f) => f.path + '\n' + f.text).join('\n\n'))
          )
        if (scenario.checks.length)
          spec.append(
            el('h4', '', t('Проверки')),
            el('pre', '', JSON.stringify(scenario.checks, null, 2))
          )
        spec.append(
          el(
            'p',
            'mcp-help',
            t('Это снимок на момент запуска. Изменения набора применяются к следующему прогону.')
          )
        )
        section.append(spec)
      }
      if (c.error) section.append(el('p', 'chat-dialog-error', translateMessage(c.error)))
      for (const check of c.checks) {
        const row = el('div', 'test-check-result')
        row.dataset.passed = String(check.passed)
        row.dataset.viewAnchor = c.id + ':check:' + c.checks.indexOf(check)
        row.append(
          el(
            'strong',
            '',
            (check.passed ? '✓ ' : '× ') +
              t(checkNames[check.check.kind]) +
              ': ' +
              (check.check.path ?? '')
          ),
          el(
            'pre',
            '',
            (check.resolvedPath ? t('Путь проверки') + ': ' + check.resolvedPath + '\n' : '') +
              check.detail
          )
        )
        section.append(row)
      }
      dialogueReport(section, c, view.inputs ?? [], api, replyDrafts, (text) =>
        p.status(text, true)
      )
      if (c.answer && !c.dialogue) {
        const answer = el('div', 'markdown-body test-answer')
        renderMarkdown(answer, c.answer)
        section.append(answer)
      }
      if (batch.status !== 'running') {
        const review = el('details', 'lab-manual-review')
        review.dataset.key = c.id + ':manual-review'
        review.append(
          el(
            'summary',
            '',
            t('Ручная проверка') +
              (c.manualReview
                ? ' · ' + t(c.manualReview.verdict === 'passed' ? 'Всё хорошо' : 'Есть проблема')
                : '')
          )
        )
        const comment = el('textarea')
        comment.rows = 3
        comment.maxLength = 8000
        comment.placeholder = t('Комментарий к проверке')
        comment.value = replyDrafts.get(c.id + ':review') ?? c.manualReview?.comment ?? ''
        comment.oninput = () => replyDrafts.set(c.id + ':review', comment.value)
        review.append(comment)
        for (const [verdict, label] of [
          ['passed', 'Всё хорошо'],
          ['failed', 'Есть проблема']
        ] as const) {
          const b = button(
            t(label),
            verdict === 'passed' ? 'button button-primary' : 'button button-danger'
          )
          b.setAttribute('aria-pressed', String(c.manualReview?.verdict === verdict))
          b.dataset.manualVerdict = verdict
          b.onclick = () =>
            void api
              .reviewSkillTestRun(batch.id, c.id, verdict, comment.value)
              .then(value)
              .then(() => {
                replyDrafts.delete(c.id + ':review')
                return refresh()
              })
              .catch((e) => p.status(String(e), true))
          review.append(b)
        }
        review.append(
          el(
            'p',
            'mcp-help',
            t('Ручной вердикт определяет итог. Автоматическая оценка и доказательства сохраняются.')
          )
        )
        section.append(review)
      }
      const trace = el('details', 'test-trace')
      trace.dataset.key = c.id + ':trace'
      trace.open = open.has(trace.dataset.key)
      trace.append(
        el('summary', '', t('Ход выполнения')),
        el('pre', '', c.trace.map((e) => `[${e.type}] ${e.name ?? ''}\n${e.text}`).join('\n\n'))
      )
      section.append(trace)
      if (c.workspaceDirectory)
        section.append(workspacePath(c.workspaceDirectory, t('Рабочая папка сценария (cwd)')))
      const files = el('div', 'test-artifacts')
      for (const path of c.artifacts) {
        const b = button(path, 'test-artifact')
        b.dataset.liveKey = c.id + ':artifact:' + path
        b.disabled =
          Boolean(batch.workspacesClearedAt) || Boolean(view.cleaning) || cleanupRequested
        if (batch.workspacesClearedAt) b.title = t('Рабочие файлы прогона очищены.')
        b.onclick = () =>
          void api
            .getSkillTestArtifact(batch.id, c.id, path)
            .then((r) => {
              const file = value(r)
              const preview = el('dialog', 'test-artifact-dialog'),
                close = button(t('Закрыть'))
              close.onclick = () => {
                preview.close()
                preview.remove()
              }
              preview.addEventListener('cancel', () => preview.remove())
              preview.append(el('h3', '', path), el('pre', '', file.text), close)
              document.body.append(preview)
              preview.showModal()
            })
            .catch((error) =>
              p.status(error instanceof Error ? error.message : String(error), true)
            )
        files.append(b)
      }
      const reveal = button(t('Открыть рабочую папку'))
      reveal.disabled =
        Boolean(batch.workspacesClearedAt) || Boolean(view.cleaning) || cleanupRequested
      reveal.onclick = () =>
        void api
          .revealSkillTestRun(batch.id, c.id)
          .then(value)
          .catch((error) => p.status(error instanceof Error ? error.message : String(error), true))
      files.append(reveal)
      section.append(files)
      next.append(section)
    }
    if (sameRun) syncLiveChildren(detail, next)
    else detail.replaceChildren(...Array.from(next.childNodes))
    detail.dataset.renderedRun = batch.id
    renderedRunSignature = signature
    restoreView()
    controls()
  }
  async function showRun(id: string): Promise<void> {
    if (!(await leave())) return
    selectedRun = id
    mode = 'run'
    try {
      renderRun(value(await api.getSkillTestRun(id)))
      nav()
    } catch (error) {
      p.status(String(error), true)
    }
  }
  function renderPlanner(): void {
    mode = 'planner'
    detail.removeAttribute('data-rendered-run')
    detail.replaceChildren()
    form = undefined
    const main = el('form', 'mcp-form'),
      fields = el('fieldset', 'mcp-form-fields')
    fields.dataset.testEdit = 'true'
    main.append(fields)
    detail.append(
      el('h3', '', t('Опишите, что проверить')),
      el(
        'p',
        'mcp-help',
        t(
          'ИИ изучит инструкции и часть ресурсов скилла, затем предложит сценарии. Перед запуском вы сможете изменить запросы, пользователя и требования.'
        )
      ),
      main
    )
    const skill = select(
        skills
          .filter((s) => s.enabled)
          .map((s) => [s.scope + ':' + s.id, `${s.scope}: ${s.name}`] as const)
      ),
      model = modelsControl(plannerDraft.modelProfileId),
      modeSelect = select([
        ['ai', t('Тестирует ИИ')],
        ['manual', t('Тестирую сам')]
      ]),
      goal = el('textarea'),
      generate = button(t('Подготовить сценарии'), 'button button-primary')
    skill.id = 'test-plan-skill'
    skill.value =
      plannerDraft.skill ||
      (draft ? draft.scope + ':' + draft.skillId : (skill.options[0]?.value ?? ''))
    plannerDraft.skill = skill.value
    skill.onchange = () => (plannerDraft.skill = skill.value)
    model.onchange = () => (plannerDraft.modelProfileId = model.value || null)
    modeSelect.value = plannerDraft.mode
    modeSelect.onchange = () => (plannerDraft.mode = modeSelect.value as 'manual' | 'ai')
    goal.id = 'test-plan-goal'
    goal.rows = 7
    goal.required = true
    goal.maxLength = 12000
    goal.value = plannerDraft.goal
    goal.oninput = () => (plannerDraft.goal = goal.value)
    field(fields, t('Skill'), skill)
    field(fields, t('Модель'), model)
    field(fields, t('Кто отвечает агенту'), modeSelect)
    field(fields, t('Что и в каких ситуациях проверить'), goal)
    fields.append(
      el(
        'p',
        'test-safety-note',
        t(
          'Планирование, ИИ-пользователь и оценка используют выбранную модель и расходуют токены. Служебные роли доступны только в Lab и не могут запускать инструменты.'
        )
      ),
      generate
    )
    generate.id = 'test-plan-generate'
    generate.type = 'submit'
    main.onsubmit = (e) => {
      e.preventDefault()
      if (!main.reportValidity()) return
      const selected = skills.find((s) => s.scope + ':' + s.id === skill.value)
      if (!selected) return
      p.status(t('ИИ составляет сценарии…'))
      void p.perform(
        () =>
          api.planSkillTests({
            scope: selected.scope,
            skillId: selected.id,
            modelProfileId: plannerDraft.modelProfileId,
            goal: plannerDraft.goal,
            mode: plannerDraft.mode,
            language: getLanguage()
          }),
        (r) => {
          draft = value(r)
          mode = 'suite'
          caseId = draft.cases[0].id
          dirty = true
          generation++
          p.setDirty(true)
          renderSuite()
          nav()
          p.status(t('Сценарии подготовлены. Проверьте их и запустите нужные.'))
        }
      )
    }
    controls()
    nav()
  }
  function renderCreator(): void {
    mode = 'creator'
    detail.removeAttribute('data-rendered-run')
    detail.replaceChildren()
    form = undefined
    const main = el('form', 'mcp-form'),
      fields = el('fieldset', 'mcp-form-fields')
    fields.dataset.testEdit = 'true'
    main.append(fields)
    detail.append(
      el('h3', '', t('Skill Creator от Anthropic')),
      el(
        'p',
        'mcp-help',
        t(
          'Комплектный skill-creator адаптирован для Qwen. Результат сначала появится в отдельной папке; установку вы подтверждаете после просмотра.'
        )
      ),
      main
    )
    const name = input(creatorDraft.name, 'repo-helper'),
      requirements = el('textarea'),
      model = modelsControl(creatorDraft.modelProfileId),
      scope = select([
        ['user', t('Для всех проектов')],
        ...(hasProject ? [['project', t('Для текущей папки')] as const] : [])
      ]),
      seconds = input(String(creatorDraft.timeoutSeconds))
    name.id = 'creator-name'
    name.required = true
    name.pattern = '[a-z0-9][a-z0-9-]{0,63}'
    name.oninput = () => (creatorDraft.name = name.value)
    requirements.id = 'creator-description'
    requirements.value = creatorDraft.description
    requirements.required = true
    requirements.rows = 8
    requirements.oninput = () => (creatorDraft.description = requirements.value)
    model.onchange = () => (creatorDraft.modelProfileId = model.value || null)
    scope.value = creatorDraft.scope
    scope.onchange = () => (creatorDraft.scope = scope.value as 'user' | 'project')
    seconds.type = 'number'
    seconds.min = '15'
    seconds.max = '900'
    seconds.oninput = () => (creatorDraft.timeoutSeconds = Number(seconds.value))
    field(fields, t('Имя нового skill'), name)
    field(fields, t('Задачи, входные данные и ожидаемый результат'), requirements)
    field(fields, t('Модель'), model)
    field(fields, t('Установить после проверки в'), scope)
    field(fields, t('Время на сценарий, секунд'), seconds)
    const create = button(t('Создать и подготовить сценарии'), 'button button-primary')
    create.id = 'creator-run'
    create.type = 'submit'
    fields.append(
      create,
      el(
        'p',
        'test-safety-note',
        t(
          'Создание использует API модели. Команды требуют подтверждения; глобальные skills автоматически не перезаписываются.'
        )
      )
    )
    main.onsubmit = (e) => {
      e.preventDefault()
      if (!main.reportValidity()) return
      void p.perform(
        () => api.runSkillCreator(creatorDraft),
        (r) => {
          const batch = value(r)
          selectedRun = batch.id
          mode = 'run'
          renderRun(batch)
          void refresh()
        }
      )
    }
    controls()
    nav()
  }
  async function loadSkills(): Promise<void> {
    const all = await Promise.all([
      api.getSkills('user'),
      ...(hasProject ? [api.getSkills('project')] : [])
    ])
    skills = all.flatMap((r) => value(r).entries)
  }
  async function refresh(): Promise<void> {
    if (disposed) return
    if (refreshing) {
      again = true
      return
    }
    refreshing = true
    try {
      view = value(await api.getSkillTests())
      if (disposed) return
      nav()
      controls()
      if (mode === 'run' && selectedRun && !view.runs.some((r) => r.id === selectedRun)) {
        selectedRun = ''
        mode = 'suite'
        renderSuite()
        nav()
      }
      if (mode === 'run' && selectedRun) {
        const requestedRun = selectedRun
        const result = value(await api.getSkillTestRun(requestedRun))
        if (!disposed && mode === 'run' && selectedRun === requestedRun) renderRun(result)
      }
    } catch (error) {
      if (!disposed) p.status(error instanceof Error ? error.message : String(error), true)
    } finally {
      refreshing = false
      if (again) {
        ;((again = false), (cleanupRequested = false))
        void refresh()
      }
    }
  }
  discard.onclick = () => {
    clearTimeout(timer)
    const id = draft?.id
    const saved = view.suites.find((s) => s.id === id)
    draft = saved ? structuredClone(saved) : undefined
    caseId = draft?.cases[0]?.id ?? ''
    dirty = false
    generation++
    p.setDirty(false)
    renderSuite()
    nav()
  }
  add.onclick = createSuite
  save.onclick = () =>
    void flush().catch((error) =>
      p.status(error instanceof Error ? error.message : String(error), true)
    )
  run.onclick = () => void launch()
  runOne.onclick = () => void launch(true)
  cancel.onclick = () =>
    void api
      .cancelSkillTests()
      .then(value)
      .catch((error) => p.status(String(error), true))
  creator.onclick = () =>
    void leave().then((ok) => {
      if (ok) renderCreator()
    })
  importButton.onclick = () =>
    void leave().then((ok) => {
      if (ok)
        void p.perform(
          () => api.importSkillTestSuite(),
          (r) => {
            const suite = value(r)
            if (suite) void refresh().then(() => chooseSuite(suite))
          }
        )
    })
  planner.onclick = () =>
    void leave().then((ok) => {
      if (ok) renderPlanner()
    })
  function confirmCleanup(id?: string): void {
    if (cleanupRequested || view.cleaning) return
    confirmAction(
      t(
        id
          ? 'Очистить рабочие файлы этого прогона?'
          : 'Очистить рабочие папки завершённых прогонов?'
      ),
      t(
        'Будут удалены тестовые копии скиллов, скачанные репозитории и созданные файлы. Сначала сохраните нужные результаты Skill Creator. Отчёты, диалоги, сценарии и исходные проекты останутся. Активный прогон пропускается.'
      ),
      async () => {
        cleanupRequested = true
        controls()
        p.status(t('Очищаем рабочие папки…'))
        // Close confirmation immediately; IO continues without locking the dialog.
        void api
          .clearSkillTestWorkspaces(id)
          .then(async (reply) => {
            const result = value(reply)
            await refresh()
            if (disposed) return
            p.status(
              t('Очищено рабочих папок') +
                ': ' +
                result.removedWorkspaces +
                ' · ' +
                t('Активных прогонов пропущено') +
                ': ' +
                result.skippedActive +
                (result.failures.length
                  ? '\n' +
                    result.failures.map((f) => f.id + ': ' + translateMessage(f.message)).join('\n')
                  : ''),
              Boolean(result.failures.length)
            )
          })
          .catch((error) => {
            if (!disposed) p.status(error instanceof Error ? error.message : String(error), true)
          })
          .finally(() => {
            cleanupRequested = false
            if (!disposed) controls()
          })
      },
      t('Очистить')
    )
  }
  clearWorkspaces.onclick = () =>
    void leave().then((ok) => {
      if (ok) confirmCleanup()
    })
  clearHistory.onclick = () =>
    void leave().then((ok) => {
      if (ok)
        confirmAction(
          t('Очистить историю прогонов?'),
          t(
            'Будут удалены все отчёты и рабочие папки прогонов. Скиллы и наборы сценариев сохранятся.'
          ),
          async () => {
            value(await api.clearSkillTestHistory())
            selectedRun = ''
            if (mode === 'run') mode = 'suite'
            await refresh()
            if (mode === 'suite') renderSuite()
            nav()
          },
          t('Очистить историю')
        )
    })
  controls()
  void p.perform(
    async () => {
      await loadSkills()
      models = value(await api.getStudio('user')).profiles
      view = value(await api.getSkillTests())
    },
    () => {
      nav()
      if (view.activeBatchId) {
        selectedRun = view.activeBatchId
        mode = 'run'
        void api
          .getSkillTestRun(selectedRun)
          .then((r) => {
            renderRun(value(r))
            nav()
          })
          .catch((error) => p.status(String(error), true))
      } else if (initialMode === 'creator') renderCreator()
      else renderSuite()
      unsubscribe = api.onSkillTestEvent(() => void refresh())
    }
  )
}
