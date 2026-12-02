import { t } from '../../shared/i18n'
import type { QwenAPI, WorkspaceView } from '../../shared/qwen'
import type { SettingsScope } from '../../shared/settings'
import type { SettingsModelsView, SettingsModelMutation } from '../../shared/settings-models'
import type { ModelProfile, ModelProvider } from '../../shared/studio'
import { el, button, field, input, select, confirmAction } from './panel-kit'

export function renderSettingsModels(
  parent: HTMLElement,
  api: QwenAPI,
  scope: SettingsScope,
  onSaved: (workspace: WorkspaceView) => void,
  status: (message: string, error?: boolean) => void
): () => void {
  let disposed = false,
    view: SettingsModelsView | undefined,
    busy = false
  const root = el('section', 'settings-models'),
    content = el('div')
  root.append(
    el('h3', '', t('Модели и провайдеры')),
    el(
      'p',
      'mcp-help',
      t(
        'Изменения записываются в settings.json Qwen CLI. Профили отдельных чатов и наборов Lab могут переопределять модель по умолчанию.'
      )
    ),
    content
  )
  parent.append(root)
  const error = (e: unknown): void => {
    if (!disposed) status(e instanceof Error ? e.message : String(e), true)
  }
  const mutate = async (request: SettingsModelMutation): Promise<void> => {
    if (busy || disposed) return
    busy = true
    const disabled = new Map(
      Array.from(
        root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
          'button,input,select'
        )
      ).map((n) => [n, n.disabled])
    )
    disabled.forEach((_was, n) => (n.disabled = true))
    try {
      const reply = await api.changeSettingsModel(request)
      if (disposed) return
      if (!reply.ok) throw Error(reply.error)
      view = reply.value.models
      root.querySelector('.settings-model-editor')?.remove()
      onSaved(reply.value.workspace)
      status(t('Модели сохранены в settings.json.'))
      render()
    } catch (e) {
      error(e)
    } finally {
      busy = false
      disabled.forEach((was, n) => (n.disabled = was))
      if (!disposed) render()
    }
  }
  function editor(profile: ModelProfile | null): void {
    if (!view) return
    const old = root.querySelector('.settings-model-editor')
    old?.remove()
    const form = el('form', 'settings-model-editor'),
      fields = el('fieldset', 'mcp-form-fields')
    fields.append(
      el('h4', '', t(profile ? 'Редактировать модель' : 'Добавить модель в settings.json'))
    )
    const groupValue = profile
      ? profile.id.slice(4, profile.id.length - profile.model.length - 1)
      : 'openai'
    const group = input(groupValue),
      provider = select([
        ['openai', 'OpenAI-compatible'],
        ['anthropic', 'Anthropic'],
        ['gemini', 'Gemini']
      ]),
      name = input(profile?.model ?? ''),
      label = input(profile?.label ?? ''),
      url = input(profile?.baseUrl ?? ''),
      env = input(profile?.envKey ?? ''),
      secret = input(''),
      clear = el('input'),
      use = el('input')
    group.id = 'settings-model-group'
    provider.id = 'settings-model-protocol'
    name.id = 'settings-model-id'
    label.id = 'settings-model-label'
    url.id = 'settings-model-url'
    env.id = 'settings-model-env'
    secret.id = 'settings-model-key'
    provider.value = profile?.provider ?? 'openai'
    group.required = name.required = label.required = true
    group.maxLength = 80
    name.maxLength = 160
    label.maxLength = 100
    url.maxLength = 2000
    env.maxLength = 200
    secret.type = 'password'
    secret.autocomplete = 'new-password'
    secret.maxLength = 20000
    secret.placeholder = t(profile?.hasKey ? 'Ключ сохранён. Пусто — оставить прежний' : 'API-ключ')
    group.disabled = provider.disabled = !!profile
    field(
      fields,
      t('Группа провайдера'),
      group,
      t('Например: openai или proxyapi. Модели одной группы используют один протокол.')
    )
    field(fields, t('Протокол API'), provider)
    field(fields, t('ID модели'), name)
    field(fields, t('Название в интерфейсе'), label)
    field(fields, t('Base URL'), url)
    field(
      fields,
      t('Переменная окружения с API-ключом'),
      env,
      t('Можно использовать переменную из окружения или раздела env в settings.json.')
    )
    field(
      fields,
      t('API-ключ'),
      secret,
      t(
        'При вводе ключ записывается в settings.json открытым текстом. Пустое поле сохраняет существующий ключ.'
      )
    )
    clear.type = use.type = 'checkbox'
    use.checked = view.selectedModelId === profile?.id
    if (profile?.hasKey) field(fields, t('Удалить сохранённый ключ'), clear)
    field(fields, t('Использовать как модель CLI по умолчанию'), use)
    const actions = el('div', 'mcp-form-actions'),
      save = button(t('Сохранить модель'), 'button button-primary'),
      cancel = button(t('Отменить'))
    save.type = 'submit'
    save.id = 'settings-model-save'
    cancel.onclick = () => form.remove()
    actions.append(cancel, save)
    fields.append(actions)
    form.append(fields)
    root.append(form)
    provider.onchange = () => {
      if (!profile && ['openai', 'anthropic', 'gemini'].includes(group.value))
        group.value = provider.value
    }
    form.onsubmit = (e) => {
      e.preventDefault()
      if (!view || !form.reportValidity()) return
      void mutate({
        action: 'save',
        scope,
        revision: view.revision,
        id: profile?.id ?? null,
        group: group.value.trim(),
        provider: provider.value as ModelProvider,
        model: name.value.trim(),
        label: label.value.trim(),
        baseUrl: url.value.trim(),
        envKey: env.value.trim(),
        apiKey: secret.value || undefined,
        clearApiKey: clear.checked,
        useAsDefault: use.checked
      })
    }
    name.focus({ preventScroll: true })
  }
  function render(): void {
    if (disposed || !view) return
    // Keep the editor and its unsaved values when an operation fails.
    content.replaceChildren()
    const current = el('div', 'settings-current-model'),
      choice = select([
        ['', t('Выберите модель')],
        ...view.models.map((m) => [m.id, `${m.label} · ${m.model}`] as const)
      ]),
      apply = button(t('Выбрать для CLI'), 'button button-primary')
    choice.id = 'settings-default-model'
    choice.value = view.selectedModelId ?? ''
    apply.id = 'settings-model-select'
    apply.disabled = !choice.value
    choice.onchange = () => (apply.disabled = !choice.value || busy)
    apply.onclick = () => {
      if (view && choice.value)
        void mutate({ scope, revision: view.revision, action: 'select', id: choice.value })
    }
    current.append(
      el('strong', '', t('Модель CLI по умолчанию')),
      el('p', 'mcp-help', view.selectedModel || t('Не выбрана')),
      choice,
      apply
    )
    content.append(current, el('p', 'settings-model-path', t('Изменяемый файл') + ': ' + view.path))
    const add = button(t('+ Добавить модель'), 'button button-primary')
    add.id = 'settings-model-add'
    add.onclick = () => editor(null)
    content.append(add)
    if (!view.models.length)
      content.append(
        el('p', 'mcp-help', t('Моделей в settings.json пока нет. Добавьте первую модель.'))
      )
    for (const profile of view.models) {
      const row = el('article', 'settings-model-card')
      row.dataset.model = profile.id
      row.append(
        el('strong', '', profile.label),
        el('code', '', profile.model),
        el('small', '', profile.provider + ' · ' + (profile.sourcePath ?? ''))
      )
      if (profile.id === view.selectedModelId)
        row.append(el('span', 'settings-model-selected', t('Выбрана для CLI')))
      if (profile.source === scope) {
        const actions = el('div', 'mcp-form-actions'),
          edit = button(t('Редактировать')),
          remove = button(t('Удалить'), 'button button-danger')
        edit.onclick = () => editor(profile)
        remove.onclick = () =>
          confirmAction(t('Удалить модель из settings.json?'), profile.label, async () => {
            if (view)
              await mutate({ action: 'delete', scope, revision: view.revision, id: profile.id })
          })
        actions.append(edit, remove)
        row.append(actions)
      } else
        row.append(
          el(
            'p',
            'mcp-help',
            t(
              profile.source === 'system'
                ? 'Задано системной политикой'
                : 'Для редактирования переключите область настроек.'
            )
          )
        )
      content.append(row)
    }
    if (!busy)
      root.querySelectorAll<HTMLButtonElement>('button').forEach((n) => {
        if (n !== apply) n.disabled = false
      })
  }
  void api
    .getSettingsModels(scope)
    .then((reply) => {
      if (disposed) return
      if (!reply.ok) throw Error(reply.error)
      view = reply.value
      render()
    })
    .catch(error)
  return () => {
    disposed = true
  }
}
