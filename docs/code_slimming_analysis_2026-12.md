# Task List Kanban (TLK) — Code-Slimming Opportunities

> **Status (Dec 2026):**
> - ✅ **#1 (Duplicated & Dead CSS)** — completed
> - ✅ **#2 (Dead / Test-Only Exports & Post-Refactor Leftovers)** — completed
> - ✅ **#3 (Retire `delete_filter_modal.svelte`)** — completed
> - ✅ **#4 (Deduplicate `suggest.ts` & Anchored Portal Popovers)** — completed
> - ✅ **#5 (Parsing & Properties Consolidation)** — completed
> - ✅ **#6 (Small Component & Schema Trims)** — completed
> - ✅ **#7 (`BOARD_CONTEXT` + Single `ColumnData` Store)** — completed
> - ✅ **#8 (Settings Editor Widgets & `QuickActionEditor`)** — completed
> - ✅ **#9 (Unify `FilterQuery` onto `clauses`-Only AST + Filter UI Trims)** — completed

Following the Dec 2026 data-model and architecture cleanup (`54fa5c5`..`5a11364`), this document captures concrete opportunities to reduce total lines of code (~1,600–2,000 net LOC across TypeScript, Svelte, and CSS) **without reducing functionality or hurting readability**.

---

## Summary Roadmap

| # | Initiative | Est. Net LOC | Risk |
|---|---|---:|---|
| 1 | Remove duplicated Svelte `<style>` blocks and dead CSS in `styles.css` | ~290–330 | Low |
| 2 | Retire dead / test-only exports & post-refactor leftovers | ~180–220 | Low |
| 3 | Replace `delete_filter_modal.svelte` with Obsidian's `ConfirmModal` | ~155–165 | Low |
| 4 | Deduplicate `suggest.ts` & anchored portal popovers (`status_picker` + `quick_action_popover`) | ~175–200 | Low |
| 5 | Consolidate property write adapters, priority metadata, and regex/token helpers | ~120–150 | Low |
| 6 | Small component & schema trims (`task.svelte`, `settings_store.ts`, `actions.ts`) | ~120–150 | Low |
| 7 | `BOARD_CONTEXT` + single `ColumnData` store (eliminate 4–5 layers of prop drilling) | ~280–350 | Low–Medium |
| 8 | Consolidate `QuickActionEditor` & shared settings UI widgets (status, color, drag-reorder) | ~240–300 | Low–Medium |
| 9 | Unify `FilterQuery` onto `clauses`-only AST + trim filter UI/state helpers | ~240–270 | Medium |

---

## Quick Wins

### 1. Remove Duplicated & Dead CSS (~290–330 net LOC)

- **Svelte `<style>` blocks duplicating `styles.css` (~240–250 LOC):**
  `README.development.md` specifies that host-overriding styles should live in `styles.css` under `.task-list-kanban-view` *instead of* being duplicated in Svelte components. Four components currently repeat rules already defined at higher specificity in `styles.css` (lines 29–641):
  - `src/ui/main.svelte` (toolbar, `.filter-bar-container`, `.view-control`, `.settings-control`, `.view-editor-toggle`, `.view-editor-popover`)
  - `src/ui/filters/BoardFilterBar.svelte` (`.filter-bar`, input, clear/expand buttons)
  - `src/ui/filters/filter_editor.svelte` (all 26 selectors overlap `styles.css`; retain any unique rules in `styles.css` cleanly)
  - `src/ui/filters/filter_suggestion_list.svelte` (`.filter-suggestions` and `li` rules)
- **Dead CSS selectors in `styles.css` (~50–65 LOC):**
  Zero occurrences anywhere in `src/`:
  - `.setting-item.column` (lines 10, 15, 2423)
  - Pre-SPEC-0029 filter editor selectors: `.date-condition-row`, `.suggestion-anchor`, `.date-value-toggle`
  - Pre-popover column editor selectors: `.column-editor-fields`, `.column-editor-fields-inline`
- **Repeated local style blocks (~35 LOC):**
  - `src/ui/view_editor.svelte`: `.view-editor-select`, `.view-editor-text-input`, and `.grouping-prefix-input` repeat identical bottom-bordered input styling.
  - `src/ui/components/task.svelte`: `.row-action` and `.card-action` repeat identical icon-button reset rules.

### 2. Retire Dead / Test-Only Exports & Post-Refactor Leftovers (~180–220 net LOC)

Verified zero production callers across `src/`:
- `src/ui/tasks/source_line_editor.ts`: `updateRow`, `deleteRows`, `deleteRowBlocks` (replaced by `processFileRows`). `writeFileRows` has only one remaining caller (`src/ui/settings/column_rename_migration.ts`), which can also use `processFileRows`.
- `src/ui/tasks/task_grouping.ts`: `taskBelongsToGroup` (replaced by `createGroupAssigner`) and `getFileGroupPath`.
- `src/ui/filters/date_filter.ts`: `describeDateConditions` and `dateConditionsEqual` (pre-SPEC-0029 leftovers).
- `src/parsing/properties/normalization.ts`: `CANONICAL_PROPERTY_KEYS`, `CanonicalPropertyKey`, `createCanonicalPropertyMap`.
- `src/ui/filters/filter_query.ts`: `parseContentTerms`, plus replacing single-caller `serializeContentTerms([value])` with `serializeContentTerm`.
- `src/ui/tasks/task.ts` + `src/ui/settings/columns_settings_editor.ts`: `isTrackedTaskString` has only one production caller left (`refreshAvailableTags`). Migrating `refreshAvailableTags` to `parseTaskForest` retires `isTrackedTaskString` and avoids matching task-like lines inside code blocks/blockquotes.
- Smaller dead exports: `createColumnTagTableStore` (`columns.ts`), `isStatusPickerOpen` (`status_picker.ts`), `isQuickActionPopoverOpen` (`quick_action_popover.ts`), `taskColumn` (`task_reading.ts`), `clearTaskIdsFromSelection` (`board_command_targets.ts`), `parseKanbanSettingsFromViewData` (`kanban_frontmatter.ts`), `setBoardDefault` (`global_settings.ts`), `parseSettingsString` (`settings_store.ts`), and `pruneEntries` (`manual_order.ts`).

### 3. Replace `delete_filter_modal.svelte` with `ConfirmModal` (~155–165 net LOC)

- `src/ui/components/delete_filter_modal.svelte` (134 lines of custom backdrop, focus-trap, and SCSS) is only used in `src/ui/main.svelte` for confirming deletion of a saved filter or saved view.
- Every other confirmation dialog in the plugin (boards, columns, global views, bulk cards, reset defaults) already uses `ConfirmModal` (`src/ui/settings/confirm_modal.ts`). Replacing those two call sites removes the entire component plus `savedFilterPendingDelete` / `savedViewPendingDelete` state in `main.svelte` and unifies modal UX.

### 4. Deduplicate `suggest.ts` & Anchored Portal Popovers (~175–200 net LOC)

- `src/ui/settings/suggest.ts` (~85–90 LOC): All 5 `AbstractInputSuggest` classes (`FolderSuggest`, `PathSuggest`, `TaskSourcePathSuggest`, `FileSuggest`, `TagSuggest`) repeat identical constructors, `renderSuggestion`, and `selectSuggestion`. A thin shared base class cuts the file from 145 lines to ~55.
- Portal popovers (~90–110 LOC):
  - `src/ui/components/quick_action_popover.ts` and `src/ui/components/status_picker.ts` duplicate singleton portal mounting, closing, `closeFor(anchor)`, and focus restoration.
  - `src/ui/components/QuickActionPopover.svelte` and `src/ui/components/StatusPicker.svelte` duplicate `reposition()`, `handleScroll()`, and scroll/resize/`visualViewport` listener setup verbatim.
  - Mobile `getVisibleBottom` computation (`Math.min(mobileVisibleBottom(...), ownerWindow.innerHeight - MOBILE_NAV_BAR_PX)`) is duplicated across `task.svelte` (2×), `ColumnHeader.svelte`, and `TaskSourceRow.svelte`.

### 5. Parsing & Properties Consolidation (~120–150 net LOC)

- `src/parsing/properties/write.ts` (~55–70 LOC): Replace the two near-identical adapter classes (`TasksPluginWriteAdapter`, `DataviewWriteAdapter`) with a small shared factory; reuse `TASKS_PROPERTY_ICONS` from `tasks_schema.ts`; avoid re-parsing `rawLine` inside `markerForExistingTasksProperty`.
- Single priority metadata table (~45–55 LOC): Export `NONE_PRIORITY_WEIGHT = 2.5` and weight lookup from `tasks_schema.ts`, removing duplicated priority tables/switches in `display.ts` (`PRIORITY_LABELS`), `comparators.ts` (`getPriorityWeight`), `filter_query.ts` (`PRIORITY_RANKS`), and `filter_suggestions.ts`.
- Shared regex & token utilities (~25–30 LOC): Deduplicate `escapeRegExp` (currently in `value_parsers.ts`, `task.ts`, `column_change.ts`, plus inline in `note_tags.ts` & `text_literals.ts`), and share token-boundary/span-removal helpers between `note_tags.ts` and `text_literals.ts`.

### 6. Small Component & Schema Trims (~120–150 net LOC)

- `src/ui/components/task.svelte` (~35–40 LOC): Reuse the existing `propertyChip` snippet for `otherDisplayProperties`; share Add-subtask and Quick-action button snippets between `cardActions` and `.card-action-row`.
- `src/ui/settings/settings_store.ts` (~65–80 LOC): Derive `SettingValues` and legacy filter interfaces from the Zod schemas via `z.infer` rather than maintaining parallel manual interfaces.
- `src/ui/tasks/actions.ts` (~20 LOC): Share the per-file `coalesceTopLevelBlocks` batching wrapper between `deleteTasks` and `duplicateTasks`.

---

## Larger Structural Slimming

### 7. `BOARD_CONTEXT` + Single `ColumnData` Store (~280–350 net LOC)

20+ board-wide values (`app`, `taskActions`, `onOpenCard`, 4 column table stores, and `boardDisplayProps`) are drilled through 4–5 component layers:
`main.svelte` / `embedded_board.svelte` → `board_matrix_desktop.svelte` (35 props) / `board_list.svelte` (32 props, rendering `<BoardCell>` twice) → `DesktopAxisHeader` / `ListSectionHeader` / `ColumnHeader` / `BoardCell` → `task.svelte`.

- Provide a reactive `Readable<BoardContext>` via Svelte `setContext` at the two board roots (`main.svelte` and `embedded_board.svelte`), matching the existing `SELECTED_CARDS` / `MOBILE_CREATION` pattern.
- Collapse the 4 column table stores in `src/ui/columns/columns.ts` into one `ColumnData` object on that context.
- Deduplicate `<BoardCell>` rendering in `board_list.svelte` with a Svelte snippet.
- Preserve embedded read-only mode (`taskActions: undefined`).

### 8. Settings Editor Widgets & `QuickActionEditor` (~240–300 net LOC)

- `src/ui/settings/quick_action_editor.ts` (717 lines): Unify `renderTagChips` and `renderTextLiteralChips`, share the trigger-vs-edit select+custom-input pattern between `renderPriorityChip` and `renderStatusChip`, and extract the repeated `Enter`/`Escape` + `focusout` wiring.
- Shared settings widgets across `columns_settings_editor.ts`, `task_colors_editor.ts`, and `quick_action_editor.ts`:
  - Known-status `<select>` + `"Custom"` text input (currently built 3×; also replace hardcoded `"xX"`/`"-"` with constants).
  - Hex swatch + hidden `<input type="color">` + hex text input (duplicated in `columns_settings_editor.ts` and `task_colors_editor.ts`).
  - HTML5 list drag-and-drop reorder wiring (duplicated in `columns_settings_editor.ts` and `task_colors_editor.ts`).

### 9. Unify `FilterQuery` onto `clauses`-Only AST + Filter UI Trims (~240–270 net LOC)

- `src/ui/filters/filter_query.ts` (~145–165 LOC): Retire the legacy flat AST fields (`contentTerms`, `tagGroups`, `filePaths`, `dateConditions`) so parsing, `isEmptyFilterQuery`, `serializeFilterQuery`, and `taskMatchesFilterQuery` each have a single `clauses`-based implementation. Preserve repeated positive `file:` merging, unparenthesized `OR`, and quoted-token semantics.
- `src/ui/filters/filter_editor.svelte` (~30–40 LOC): Merge the duplicated `property` vs non-`date` atom template branches and extract the repeated standalone positive file-clause predicate.
- Shared suggestion `keydown` handler in `filter_suggestions.ts` (~20–25 LOC) used by both `BoardFilterBar.svelte` and `filter_editor.svelte`.
- Unified comparison operators (`DATE_FILTER_OPERATORS` with `symbol` + shared `matchesOperator`) across `date_filter.ts` and `filter_query.ts` (~22–28 LOC).
- Shared `composeLegacyQuery` helper in `src/ui/filters/filter_state.ts` (~20–24 LOC) for `legacyFilterSettingsToQuery` and `savedFilterToQuery`.
