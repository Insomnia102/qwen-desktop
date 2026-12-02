# Changelog

## 1.1.1

### Added

- Manage the native Qwen CLI model catalogue in **Settings → Models and providers**: add, edit, delete and select models in the actual `settings.json`.
- Use absolute paths in file and JSON checks, check whether directories exist, and see the resolved check paths and scenario working directory.
- Use a manual review as the final scenario verdict in the interface, comparison tables and HTML report. Automatic assessments and evidence remain available.

### Improved

- Clearer light and dark interfaces, suite/scenario navigation, visible destructive actions and a compact MCP switch.
- Browse scenario definitions while a test suite is running, with editing locked until completion.
- Preserve live report scroll position, expanded sections, text selection and reply drafts as model events arrive.
- Keep input files and additional checks expanded while editing a scenario.

### Fixed

- Updating a live run no longer replaces the entire visible report or sends the reader back to the top.
- Late report responses no longer replace a different screen opened by the user.
- Lab roles retry once with a private compatibility configuration when an API rejects the `reasoning` parameter. The user's model settings are not rewritten.
- Manual acceptance and rejection now update final badges, colours and result totals consistently.

### Notes

- An explicit model profile selected for a chat or Lab suite can override the CLI default model.
- Export HTML again after manual review: previously exported reports remain snapshots.
