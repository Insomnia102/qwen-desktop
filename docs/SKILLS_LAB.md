# Skills Lab — Qwen Desktop 1.0.2

[Русский](#русский) · [English](#english)

## Русский

### Рабочая среда Lab: модели, управление и сравнения

- **Модели CLI** из пользовательского и проектного `settings.json` появляются в списках автоматически с пометкой CLI. В панели моделей можно изменить название и API-адрес такой модели: сохраняется её исходный файл, а ключи, комментарии и дополнительные параметры остаются. Системные записи доступны только для просмотра. Для изменения ID/протокола создайте отдельный профиль. Перезагрузка списка перечитывает внешние изменения; основной список также обновляется при возвращении в окно приложения. Профили Desktop хранятся отдельно и не копируют ключи CLI.
- В обычных настройках выбирайте **Для всех проектов** или **Для текущей папки**. Внизу показан изменяемый файл. Настройки Lab наследуют действующую конфигурацию, но hooks, MCP и автоматическая память контролируются тестовым окружением. Изменения временной конфигурации прогона не перезаписывают конфигурацию обычной CLI.
- **Модель проверяющего** выбирается отдельно в наборе. «Как у проверяемого агента» сохраняет прежнее поведение. ИИ-пользователь использует проверяемую модель. Точные проверки файлов/JSON от выбора проверяющего не зависят. Отчёт сохраняет названия обеих моделей.
- В режиме **Вместе с ИИ** каждый вопрос ждёт решения человека. Можно ответить самостоятельно либо нажать **Предложить ответ с ИИ**, поправить предложение и отправить. Генерация предложения сама не продолжает диалог. Предложение также можно раскрыть и подставить отдельной кнопкой; ввод, изменённый во время генерации, не заменяется. Полностью автоматический режим остаётся отдельным выбором.
- Во время прогона откройте **Условия этого запуска** в карточке сценария: запрос, роль пользователя, требования, файлы и проверки взяты из снимка. Можно открыть набор и переключать сценарии для просмотра; изменение условий текущего прогона заблокировано. Редактируйте набор после завершения — правки применятся к следующему запуску.
- После завершения доступна **Ручная проверка**: «Всё хорошо» или «Есть проблема», с комментарием. Она сохраняется после перезапуска и экспортируется в HTML отдельно от автоматической оценки. Исходный статус и доказательства не заменяются.
- В интерфейсе и HTML доказательства называются **Сообщение 1**, **Результат инструмента 2 · имя инструмента**. Ссылки по каждому требованию, полный диалог и сами результаты можно раскрывать отдельно. Старые внутренние ID `e1` и т. п. сохраняются для совместимости ссылок. Состояние раскрытия интерфейса сохраняется при обновлениях текущей панели.

В поле **Что проверяем** доступны обычный прогон и два вида сравнений:

| Сравнение | Что выполняется |
| --- | --- |
| Со скиллом / без скилла | Одинаковые начальная задача, входные файлы, модель и требования. В варианте без скилла основной SKILL.md и регистрация скилла отсутствуют, инструмент `skill` выключен. Вспомогательные ресурсы обоим вариантам предоставляются в `skill-resources/`; основной SKILL.md туда не копируется. |
| Сравнить две версии скилла | Выберите тестируемый пакет и другую, отдельно установленную версию. Оба пакета копируются в снимки, варианты выполняются в отдельных сессиях и папках. |

Каждый сценарий выполняется последовательно два раза; shell и MCP могут дважды обращаться к внешним системам. Состояние внешней job/сервера не восстанавливается. Используйте повторяемые тестовые данные. Диалоги с ИИ-пользователем адаптивны и могут различаться между вариантами. Один парный прогон не является статистическим доказательством пользы: смотрите отдельные критерии и повторяйте проверки. Проверка загрузки скилла не подходит для сравнения полезности и должна быть удалена из таких наборов.

В сводке сравнения показаны статус, количество выполненных проверок/требований, время и доступная статистика токенов проверяемого агента. Отсутствие статистики обозначено «—»; это не нулевой расход. Время включает диалог и оценку; токены служебных ролей не входят в этот счётчик. Ручной вердикт не меняет счёт автоматических проверок. Параметры, снимки и полные результаты каждого варианта доступны ниже.

Экспорт наборов сохраняет режим сравнения. Для сравнения версий ссылка переносится по имени пакета; перед импортом установите оба скилла. Профили моделей между компьютерами не переносятся — выберите их после импорта.

### Первый запуск

1. Откройте рабочую папку и подключите модель обычным способом.
2. Откройте **Skills Lab** под кнопкой Skills.
3. Установите свой скилл через панель Skills. В Lab создайте **Набор сценариев** или выберите **Составить сценарии с ИИ**. Встроенных демонстрационных кнопок больше нет.
4. Выберите модель. «Модель по умолчанию» использует профиль по умолчанию приложения, а при его отсутствии — конфигурацию Qwen.
5. Нажмите **Запустить все**. Запросы к модели расходуют её токены. Новые наборы используют YOLO: shell и подключённые MCP выполняются без подтверждений. Режим разрешений доступен в основных настройках набора. «Разрешить всё в этом прогоне» действует только до окончания текущего прогона.
6. Откройте результат сценария: проверки, финальный ответ, ход выполнения, созданные файлы. Можно просмотреть текст файла, открыть рабочую папку и экспортировать HTML-отчёт.

Закрытие окна Skills Lab не останавливает очередь. Откройте его снова, чтобы вернуться к запуску или остановить его. Закрытие самого приложения отменяет запуск; после аварийного завершения незаконченные отчёты помечаются как прерванные. Наборы и отчёты сохраняются между запусками приложения отдельно от обычных чатов.

### Диалоговые тесты: ручной режим и ИИ-пользователь

В наборе выберите диалоговый сценарий, задайте начальную задачу, роль пользователя и ожидаемое поведение. В режиме **Тестирую сам** после каждого завершённого ответа агента появляется поле ввода. Можно выбирать варианты, уточнять, исправлять решение или нажать **Завершить и оценить**.

Весь диалог выполняется в одном процессе CLI и одной тестовой рабочей папке. Каждый новый прогон получает новый ID сессии; старый отчёт не используется как история запроса. После перезапуска приложения прерванный прогон не возобновляется автоматически. Локальные фоновые процессы после окончания/отмены теста не гарантируются; внешние операции на сервере могут продолжаться независимо от CLI.

В режиме **Тестирует ИИ** отдельная модельная роль играет пользователя. Она видит начальную задачу, заданную роль пользователя, диалог и результаты инструментов. Она выбирает ответы по фактическим вопросам, может уточнять различия вариантов и запрашивать проверку статуса с задержкой до 30 секунд. Если нужны неизвестные ей данные или модель вернула неподдерживаемый ответ, Lab передаёт вопрос настоящему пользователю. После ручного ответа автоматический режим продолжается.

**Составить сценарии с ИИ**: выберите скилл, модель, кто будет отвечать, и опишите задачу обычным текстом. Например:

> Проверь ручной и автоматический режимы. Пользователь не знает внутренние названия параметров и уточняет варианты. Проверь успех, ошибочный параметр и анализ упавшей сборки.

Планировщик читает SKILL.md и выбранные текстовые ресурсы, максимум около 30 000 символов и 16 файлов вместе с основным файлом. Это ограниченный обзор, а не полный анализ всех скачанных репозиториев. Он предложит 1–6 сценариев. Они появятся как редактируемый набор: начальная задача, поведение пользователя и **ожидаемое поведение и результат**, по одному требованию на строку. Запуск выполняется отдельной кнопкой после просмотра. При необходимости входные файлы и точные проверки добавляются в раскрывающемся блоке.

Планировщик, ИИ-пользователь и проверяющий доступны только в Lab: они не устанавливаются как глобальные скиллы, не имеют инструментов, MCP или полномочий подтверждать операции. Все роли используют выбранный профиль модели и расходуют её токены. Режим диалога и разрешения независимы: новые наборы создаются с YOLO, а в существующих сохраняется выбранный режим. Чтобы весь прогон прошёл без вопросов о shell/MCP, выберите **YOLO — разрешить все инструменты**. В режиме **Тестирую сам** вопросы по самой задаче по-прежнему ждут вашего ответа.

Проверяющий получает требования отдельно от проверяемого агента и оценивает каждое:

- **Подтверждено** — есть указанные основания.
- **Не выполнено** — есть данные о нарушении требования.
- **Не удалось подтвердить** — недостаточно данных, некорректная оценка или отсутствующие ссылки на события.

Ссылки `e1`, `e2` и т. п. открывают сообщения и результаты инструментов в отчёте. Заявление агента об успехе не является доказательством выполнения внешней операции. Смысловую оценку делает модель, поэтому её аргументы следует проверять; интерфейс не объявляет её объективной гарантией. Сочетайте её с точными проверками, когда результат можно проверить кодом. Невыполненная точная проверка или отрицательная оценка даёт **Не пройден**. Неопределённая оценка или исчерпание лимита диалога даёт **Нужна проверка**. Сбой самой CLI остаётся **Ошибкой**.

Ограничения: до 20 требований и 40 ответов агента на сценарий; по умолчанию новые диалоговые сценарии допускают 32 ответа. Активное выполнение — 15–7200 секунд, ожидание каждого ручного ответа — отдельно 30–7200 секунд. Время ручного ожидания не уменьшает активный бюджет. Вызов каждой служебной роли ограничен 90 секундами. Для десятиминутной внешней job оставьте запас активного времени, например 1800 секунд. Для длинных диалогов контекст служебных ролей сокращается с сохранением начала и последних событий; отсутствие доказательств должно приводить к ручной проверке.

История содержит все сохранённые ходы диалога в рамках лимита, до 200 фрагментов доказательств по 2000 символов, обычный ограниченный журнал и файлы. Длинные сообщения/события сокращаются, что отмечается в отчёте. После закрытия панели тест продолжается. При закрытии приложения он отменяется или восстанавливается как прерванный; автоматическое продолжение прерванного теста пока не предусмотрено.

### Очистка рабочих папок без удаления истории

В верхней панели Lab нажмите **Очистить рабочие папки**, чтобы удалить рабочие каталоги всех завершённых прогонов. В открытом отчёте есть **Очистить файлы прогона** — только для выбранного прогона. Активные прогоны защищены. Массовая очистка также убирает оставшиеся каталоги прогонов без отчёта после сбоев.

Удаляются тестовые копии скиллов, скачанные репозитории и все созданные внутри прогона файлы. Перед очисткой сохраните нужные артефакты и установите нужный результат Skill Creator. Исходные проекты, установленные скиллы, наборы сценариев, отчёты, диалоги, доказательства и ручные оценки сохраняются. Очистка необратима для удалённых рабочих файлов. Внешние job/серверы и файлы, созданные инструментами вне рабочей папки Lab, не очищаются.

После очистки отчёт помечен соответствующим сообщением. Его можно читать и экспортировать в HTML/JSON; пути артефактов остаются как запись результата, но просмотр/открытие удалённых файлов и установка удалённого результата Creator недоступны. Новые запуски набора по-прежнему работают: они создают новые папки из исходного скилла.

Операция идёт асинхронно и не блокирует главный процесс на рекурсивном удалении. Панель можно закрыть после подтверждения — очистка продолжится, пока приложение работает. Новый запуск Lab и конфликтующее удаление истории ждут завершения очистки. При ошибках показывается частичный результат; проблемные каталоги можно очистить повторно. Во время очистки не завершайте само приложение, если хотите дождаться полного результата.

### История и лимиты

В отчёте показаны фактические **Шаги модели** и **Вызовы инструментов** с их лимитами. Шаги считаются по `num_turns` результата CLI, а не по количеству фрагментов текста/thinking. Один пользовательский ответ может требовать нескольких обращений к модели и инструментам. Достижение лимита сохраняет диалог и даёт **Нужна проверка**, если уже не установлено нарушение требования.

**Удалить прогон** удаляет выбранный отчёт, резервную копию и рабочую папку. **Очистить историю** удаляет все отчёты и рабочие папки прогонов; скиллы и наборы сценариев сохраняются. Активный прогон сначала нужно остановить. Уже установленные демонстрационные скиллы/наборы не удаляются автоматически: удалите ненужные наборы в Lab, а пакеты — в Skills.

### HTML-отчёт по прогону

Откройте завершённый или текущий прогон и нажмите **HTML-отчёт**. Сохраняется один автономный файл: сводка, статусы сценариев, параметры, диалог, оценки с переходами к доказательствам, точные проверки, журнал инструментов и список файлов. Скрипты и интернет для просмотра не нужны; тема следует настройкам браузера/системы. Размер шрифта ответов единый, Markdown-таблицы и код сохраняют оформление.

Это снимок на момент экспорта, не живой монитор. Для текущего прогона в отчёте останется текущий статус. Отчёт можно открыть в браузере, передать коллеге или напечатать в PDF. Содержимое файлов артефактов не встраивается, отображаются их пути. Исходные JSON-данные остаются во внутренней истории; экспорт наборов сценариев по-прежнему JSON.

### Собственные сценарии

Создайте **Набор сценариев**, выберите установленный скилл, задайте запросы, входные текстовые файлы и критерии успеха. Каждый сценарий получает новую CLI-сессию, отдельную рабочую папку и снимок пакета скилла. Разрешения обычного чата не используются. Сценарии выполняются последовательно; одновременно работает один прогон.

Изменения сохраняются автоматически; **Запустить все** и **Запустить сценарий** сначала сохраняют текущие правки. Для незавершённого набора есть **Отменить изменения**.

| Проверка | Что задавать |
| --- | --- |
| Файл существует / отсутствует | Относительный путь к файлу |
| Файл содержит текст | Путь и ожидаемую подстроку |
| Точное содержимое файла | Путь и полный текст, включая переводы строк |
| Значение в JSON | Путь, JSON Pointer (`/summary/count`) и JSON-значение (`3`, `true`, `"ready"`, объект или массив) |
| Ответ содержит текст | Короткую ожидаемую подстроку в финальном ответе |
| Инструмент выполнен | Реальное имя инструмента Qwen, например `write_file`; неудачный вызов не засчитывается |
| Skill был загружен | Ожидаемое значение true/false; для проверки автовыбора используйте режим Auto |
| Корректный SKILL.md | Путь к файлу с валидными YAML-метаданными name/description |
| Корректный набор сценариев | Путь к JSON-набору версии 1 с валидными сценариями |

**Явный запуск** передаёт скилл через `/имя` или инструкцию прочитать SKILL.md. **Проверка автовыбора** отправляет только запрос пользователя и фиксирует вызов инструмента `skill` либо чтение тестируемого SKILL.md. В явном режиме «Skill был загружен = true» не является тестом автоматического выбора.

Статус **Пройден** означает: CLI успешно завершился и все заданные проверки прошли. **Не пройден** означает несовпадение результата с проверками. **Ошибка** означает сбой запуска/модели или превышение времени. Ответ модели «готово» сам по себе не даёт успешный результат. Набор проверок оценивает только то, что вы в нём описали.

Зарезервированы корневые `.qwen`, `.agents`, `.git`, `node_modules` и `.mcp.json`: сценарий не может подложить конфигурацию CLI в его рабочую папку. Входные файлы — UTF-8, до 40 на сценарий, суммарно до 1 МБ на набор. Сценариев 1–20, проверок 1–100 на сценарий. Время 15–7200 секунд, до 100 шагов модели и 200 вызовов инструментов. Предпросмотр и проверки читают текстовые файлы до 512 КБ. Журнал ограничен последними 120 событиями, длинные значения сокращаются; список результатов содержит до 200 путей. Сами файлы остаются в рабочей папке.

Рабочая папка — **не системная песочница**. Разрешённые shell-команды и MCP могут обращаться к внешним ресурсам. MCP изначально выключены; при включении используются разрешённые подключения исходного проекта. Входные файлы не должны содержать настоящие ключи и пароли. Проверки не запускают произвольные shell-выражения или пользовательский код оценки.

Набор сохраняет исходную папку проекта. Переключение обычного чата не переносит его на другой проект. Экспорт сценариев не включает API-ключи, внутренний ID скилла или исходный абсолютный путь. При импорте установите соответствующий скилл и откройте нужный проект. Полный отчёт содержит запросы, тестовые входные данные, результаты и локальный путь проекта — проверьте его перед публикацией.

### Skill Creator

В Skills Lab нажмите **Создать skill с ИИ**. Укажите имя, задачи, входные данные, ожидаемый результат, модель и область установки. Creator использует ту же модель Qwen; отдельная подписка Claude или Claude CLI для этого процесса не нужны.

В комплект входит зафиксированная версия `anthropics/skills/skill-creator`, её ресурсы и Apache-2.0 license. Входные инструкции адаптированы для Qwen Desktop; оригинальный SKILL.md сохранён как UPSTREAM_SKILL.md. Оригинальные вспомогательные сценарии, завязанные на Claude CLI, остаются исходными ресурсами и не запускаются автоматически Desktop-процессом.

Сначала Creator создаёт пакет и `evals/suite.json` в отдельной рабочей папке. Приложение проверяет корректность SKILL.md и формата сценариев. Затем можно просмотреть файлы, **Установить созданный skill** и **Добавить созданные сценарии**. Существующий одноимённый скилл не перезаписывается. Структурная проверка не заменяет запуск созданных сценариев и ручную проверку полезности скилла.

### Большие пакеты и скачанные репозитории

Суммарного ограничения 20 МБ и лимита 500 файлов в редакторе больше нет. Дерево получает метаданные, не загружая содержимое всех файлов. Каталоги показываются страницами по 200 записей; нажмите **Загрузить ещё**. Начальное дерево ограничено 2000 записями, остальные папки открываются по запросу. Текстовый редактор ограничен 512 КБ на файл; крупные и двоичные файлы показываются как ресурсы.

Кнопка **Скрыть папку из дерева** добавляет относительный путь в `.skillignore`. Формат — один точный путь на строку, `#` для комментариев; это не glob/gitignore. Например:

```text
# Runtime repositories downloaded by my skill
runtime/repos/
work-cache/
```

Файлы остаются на диске. `.git`, `node_modules`, виртуальные Python-окружения и распространённые кэши скрыты по умолчанию. Эти же правила исключения применяются при импорте и подготовке тестового снимка: не скрывайте ресурсы, необходимые для выполнения сценариев. SKILL.md и `.skillignore` остаются видимыми. Снимок/импорт ограничен 512 МБ и 50 000 файлов/папок; превышение даёт понятную ошибку, исходный пакет сохраняется.

## English

### Workspace cleanup

Use **Clear workspaces** in the Lab toolbar to remove completed run directories, or **Clear run files** in a report to clean just that run. Active runs are protected. Bulk cleanup also removes orphaned run folders left after interruptions.

This deletes test skill snapshots, downloaded repositories and all generated workspace files. Save required artifacts and install required Skill Creator output first. Source projects, installed skills, suites, reports, conversations, evidence and human reviews are retained. External jobs and files created outside Lab workspaces are not cleaned. The operation cannot restore deleted files.

Cleaned reports remain readable and exportable, with artifact paths retained as historical metadata; deleted file previews, workspace opening and Creator installation are disabled. Future runs create fresh workspaces from the source skill. Removal is asynchronous; closing the Lab panel does not cancel it, but quitting the app can interrupt it. Conflicting launches/history deletion are blocked during cleanup. Partial failures are reported and can be retried.

### Lab workbench

Native CLI model catalogues are loaded automatically from effective user/project settings. CLI profiles are labelled; editing their name or endpoint updates the original JSONC settings while preserving credentials, comments and other fields. System entries are read-only. Desktop profiles remain separate. Refresh the model panel to read external edits; the main selector also refreshes on window focus.

Select a separate **Reviewer model**, or keep **Same as the tested agent**. The actor uses the tested model. **Human + AI** waits at each question: request an AI suggestion, review/edit it, then send. Generating a suggestion never sends it automatically or overwrites text typed while it was generating.

During a run, **Conditions for this run** displays the immutable scenario snapshot, including requirements, inputs and checks. Open a suite and switch scenario tabs to inspect it while running; edit it after completion for the next run. **Human review** stores a good/problem verdict and comment separately from automated findings, persists across restarts and appears in HTML.

The report groups conversations, citations and tool results in collapsible sections, with descriptive labels such as **Tool result 2 · run_shell_command**. Internal legacy evidence IDs remain valid. Live updates preserve open/closed sections.

Choose **With skill / without skill** to run each scenario twice with matching task, model, fixtures and criteria. The baseline has no tested skill registration or primary SKILL.md, and the `skill` tool is excluded. Supporting files are made available to both variants in `skill-resources/`, excluding the primary SKILL.md. Choose **Compare two skill versions** to select another separately installed package; both versions are snapshotted. Each variant uses a fresh session and workspace. Skill-loading checks cannot be used to measure usefulness.

Comparisons are sequential and can perform external shell/MCP operations twice; remote state is not reset. Adaptive user conversations can differ. One pair is an observation, not statistical proof. The summary shows per-variant status, fulfilled checks/requirements, duration and available agent token counts. Missing usage is shown as “—”; helper-role tokens are not counted, and duration includes dialogue and review. Inspect individual criteria and repeat cases. Suite export preserves comparison modes and resolves reference packages by name on import; model profiles remain device-local.


**Dialogue testing:** install your own skill through Skills, then create a suite or use **Generate scenarios with AI**. Built-in demo installers have been removed. Select **I will test manually** to answer follow-up questions yourself and press **Finish and evaluate** when ready. Select **AI tests it** to let a separate model role answer adaptively, ask clarifying questions and wait for terminal outcomes. It can request human help and then continue automatically.

**Generate scenarios with AI** reads the skill instructions and selected resources (up to roughly 30,000 characters / 16 files), then proposes 1–6 editable scenarios from a plain-language goal. Each dialogue case has a persona and natural-language requirements. Fixtures and exact checks remain optional. Review scenarios before running.

The planner, AI user and reviewer are Lab-only roles with no tools, MCP or approval authority. They use the selected model and consume tokens. New suites default to YOLO, running shell commands and connected MCP tools without approval prompts. Existing suites retain their saved permission mode; choose **YOLO — allow all tools** to change it. Dialogue mode is independent: manual tests still wait for task answers. The reviewer cites recorded event IDs; invalid or missing citations become uncertain. AI judgments are reviewable assessments, not correctness guarantees. A failed requirement/check fails the case; uncertainty or exhausting the dialogue budget yields **Needs review**.

All messages in a dialogue share one live CLI process and workspace. Each new run has a fresh explicit session ID and does not replay a previous report. Background processes are not guaranteed after the test ends; remote jobs may continue independently. Up to 40 agent replies (default 32 for new cases), 20 requirements and 15–7200 seconds of active execution are allowed. Manual reply waiting has a separate 30–7200-second timeout and pauses active execution time. Each helper role has a 90-second limit. Long context is bounded and truncation is flagged; reports keep up to 200 evidence fragments. Closing the panel leaves the test running; closing the application cancels it or leaves an interrupted report, without automatic continuation.

Select the model and run a case or the whole suite. The report shows actual model-turn and tool-call counts. Model turns come from CLI results, not separate thinking/text envelopes. Genuine budget exhaustion preserves the conversation and requires review.

**Delete run** removes one report, its backup and workspace. **Clear history** removes all reports and run workspaces, preserving skills and suites. Stop the active run first. Previously installed demo suites and skills can be removed using the normal suite/skill controls; they are not automatically deleted.

Create a suite to edit prompts, UTF-8 input fixtures and objective file, JSON, answer, tool-completion or skill-loading checks. Edits autosave before running. Each scenario gets a fresh CLI session and workspace containing a skill snapshot; chat history and chat approvals are not reused. Runs are sequential. Results and suites persist across restarts; closing the panel leaves the run active. Reopen it to inspect or cancel. Interrupted runs are marked accordingly after restart.

A case passes only if CLI execution succeeds and every check passes. A model saying “done” is insufficient. Explicit invocation supplies the skill; automatic selection tests whether the model loads it. `skill-used` is an activation check only in automatic mode.

Choose **Create skill with AI** to use the bundled Anthropic skill-creator adapted for Qwen. Review generated files and scenarios before installing. Existing skills are never overwritten. The original resources and Apache-2.0 license are retained, with provenance pinned in PROVENANCE.json. Claude-dependent upstream helper programs are retained as references, not automatically executed by Desktop. Generated structural validation does not replace testing the new skill.

The default model is the app’s default profile, falling back to native Qwen configuration. MCP is off by default; enabling it uses approved connections from the source project. Test permissions apply only to the current batch. A workspace is not an OS sandbox: approved shell/MCP tools may access external resources. Runs use the model API and may incur usage charges.

Limits: 1–20 cases per suite, 1–100 checks and 40 input files per case, 1 MB total fixture text, 15–7200 seconds per case, 100 model turns and 200 tool calls maximum. Text grading/preview reads files up to 512 KB. Reports keep the last 120 trace events and up to 200 artifact paths; long trace values are truncated. Full output files remain in the workspace. Exported full reports contain prompts, fixture data and local paths: review before sharing.

Large skill directories load in pages of 200 entries; **Load more** opens subsequent pages. Initial metadata is bounded at 2000 entries. Files are not all loaded into memory, and packages above the old 20 MB/500-file limit remain editable. Text editing is limited to 512 KB per file. **Hide folder from tree** adds an exact relative path to `.skillignore`; it does not delete the folder. One path per line, comments start with `#`, no glob patterns. Exclusions also apply to import and test snapshots. `.git`, `node_modules`, Python environments and common caches are excluded by default. Snapshot/import has a separate 512 MB / 50,000-entry budget.

Use **HTML report** on a run to save one standalone, offline report with a summary, scenario settings, conversation, assessments with evidence anchors, checks, trace and artifact paths. It follows the system theme and can be printed to PDF. This is a snapshot at export time, including for active runs. Artifact contents are not embedded. Internal history and portable suite export remain JSON.

Export/import suites as version-1 JSON. Imports resolve the installed skill by name and bind the current source project. Suite exports omit keys, internal IDs and source paths. Application test fixtures remain in the source tree for automated regression tests and are excluded from packaged application examples.

### Lab navigation and filesystem checks

**Suite settings** contains the skill, models, invocation options and workspace parent. **Scenarios** contains scenario tabs, prompts, dialogue and checks. Delete the selected scenario with the red button beside its heading; deleting a suite is a separate action under its settings. Workspace cleanup and history deletion are separate actions in the library sidebar.

The selected workspace folder is a parent, not the actual process cwd. With `/Users/name/tests` selected, each scenario runs at `/Users/name/tests/qwen-desktop-tests/<run-id>/<scenario-id>/workspace/`. With no custom parent, it runs at `<app-data>/skill-tests/workspaces/<run-id>/<scenario-id>/workspace/`. The settings panel shows this layout; the report shows and copies the actual paths. Choosing a parent does not copy its existing contents into a scenario or automatically add an output location to the prompt.

File and JSON checks accept relative paths such as `output/report.json` or native absolute paths such as `/Users/name/results/report.json` and `C:\Users\name\results\report.json`. Relative paths are resolved against the scenario workspace. Absolute paths are checked exactly as supplied, independently of where the agent saved its output. Paths from another OS fail explicitly. External files are read only by the checker and are excluded from Lab workspace cleanup. Fixture inputs and artifact previews still require safe workspace-relative paths.

Use **Directory exists** / **Directory absent** for folders; **File exists** checks regular files. Existence checks inspect the state at evaluation time and do not prove a file was newly created. Shared absolute outputs also remain shared across scenarios and comparison variants. Tell the agent where to save results in the scenario prompt.


## Просмотр активного прогона и ручное принятие

Во время прогона можно открыть набор, переключать вкладки и просматривать любой сценарий. Изменение сценариев и запуск новых прогонов заблокированы до завершения текущего. Обновления событий сохраняют выбранный экран, прокрутку, раскрытые блоки и текст ответа.

После завершения прогона откройте «Ручная проверка». «Всё хорошо» принимает сценарий, «Есть проблема» отклоняет его. Ручной вердикт определяет итоговый цвет, статус и сводные счётчики в Lab и новом HTML-экспорте. Исходный автоматический статус, проверки файлов, оценки ИИ и доказательства остаются сохранены. Повторная ручная оценка заменяет текущий ручной вердикт. Ранее экспортированный HTML — неизменяемый снимок: после оценки экспортируйте отчёт заново.

## Модели в настройках CLI

«Настройки → Модели и провайдеры» позволяет добавлять, переименовывать и удалять модели в настоящем settings.json выбранной области. Здесь же выбирается модель CLI по умолчанию. При редактировании сохраняются неизвестные параметры, настройки reasoning, комментарии и существующие ключи. При внешнем изменении файла потребуется перезагрузить настройки.

Модели из системной политики доступны только для чтения. Для изменения модели из другой области переключите «Для всех проектов / Для текущей папки». Для ключа можно указать имя переменной окружения, включая раздел env в settings.json; ввод нового ключа сохраняет его в этом файле открытым текстом. Профиль, явно выбранный в чате или наборе Lab, имеет собственную модель и не переключается при смене значения CLI по умолчанию.
