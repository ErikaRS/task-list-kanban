Status: COMPLETE
Implemented: 2026-12

Owner confirmed manual acceptance on 2026-12-17. Implemented in [490e867](https://github.com/ErikaRS/task-list-kanban/commit/490e867). Refs [#263](https://github.com/ErikaRS/task-list-kanban/issues/263).

# SPEC 0073 — File-Matched Columns and Same-Axis Drop Conflict Rules

## Feature Request Summary

GitHub issue: [#263](https://github.com/ErikaRS/task-list-kanban/issues/263) — FR: Define columns by file (related to [#78](https://github.com/ErikaRS/task-list-kanban/issues/78)).

Columns can currently match tasks by name, explicit tags, status marker, priority, or literal text. This spec adds a sixth column match mode — **File** — that defines a column by a single vault-relative Markdown file path, so every open task in that file belongs to that column.

Alongside file columns, this spec enforces a unified **"column wins; conflicting cross-lane drops are refused"** rule whenever a board's columns and swimlanes share a single-valued axis (`file × file`, `priority × priority`, and `status × status`). Note: in the existing codebase, `status` swimlanes are already non-writable (`isWritableSwimlanePropertyKey("status") === false`), while `priority` swimlanes are writable and currently overwrite/re-route on cross-lane drops; the unified rule covers all three axes consistently.

**Embedded board impact:** file columns work identically on read-only embedded boards (SPEC 0057). Tasks are placed by `filePath` through the shared `board_snapshot.ts` → `updateMapsFromFile` → `placeTaskLine` path, and column headers show the file subtitle through `columnData.columnSubtitleTable`. All write controls (drag/drop, Add task, column/task move menus) remain hidden when `taskActions` is `undefined`.

## User Requirements

1. **Single-file column match mode (`matchMode: "file"`):** A custom column can be configured to match a single vault-relative Markdown file (`matchFile`), showing every open task from that file in that column. Folder or multi-file matching is out of scope because drops need one destination file.
2. **Board-order precedence & Done priority:** File columns participate in normal board-order column matching (can be mixed with name, tag, status, priority, and text columns). Done tasks still go to **Done** regardless of file.
3. **Moving into a file column moves the task block into that file:** Dragging a card onto a file column — or moving via task menu (`Move to …`), bulk Select menu, or Advance — moves the task's complete Markdown block (including nested subtasks and continuation lines) into that column's file, applying normal column transition cleanup (removing source column tags/text/priority/status, reopening if leaving Done, respecting destination note tags). Moving out of a file column to Done stays in the file; moving from a file column to Uncategorized without also changing file via a file swimlane is refused.
4. **"Add task" targets the column's file:** Creating a task from a file column — desktop inline composer, mobile creation sheet, and the **Add card** command palette modal — targets that column's file directly without falling back to the board's default task file.
5. **Renames are not followed:** A file column keeps its configured `matchFile` path. If the file is renamed or deleted, tasks follow normal matching for their current paths, the column renders empty, drops onto it are refused, menu/advance moves show a notice, and Add task is unavailable for that column rather than writing to the wrong file.
6. **No automatic cross-file migration on settings edit:** Changing a column's rule to, from, or between file paths never offers "Update existing tasks" and never moves tasks between files on settings save.
7. **Subtasks (nested mode on, SPEC 0070):** Subtasks live in their parent's file, so file matching does not split subtasks away from their parent into separate cards. Dragging a subtask row or a moved subtask card onto another file column is refused; dragging a moved subtask card back onto its parent's file column reattaches it as usual.
8. **Same-axis column × swimlane drop rule (`file × file`, `priority × priority`, `status × status`):**
   - **Column wins on same-lane drops:** a same-lane drop into a different column moves the task to the destination column (allowing drops even when the destination value has no swimlane yet because it is empty).
   - **Conflicting cross-lane drops are refused:** a cross-lane drop (including onto a collapsed group header) where the target lane's value disagrees with the target column's constraint is refused instead of accepted and silently re-routed.
   - **Matching cross-lane drops are accepted:** a cross-lane drop into a cell whose lane agrees with the target column's constraint is accepted (including `status × status` into a matching status cell via column change).

## High-Level Design

### Data Model & Validation

- Extend `ColumnMatchMode` in `src/ui/columns/definitions.ts`:
  ```ts
  export type ColumnMatchMode = "name" | "tags" | "status" | "priority" | "text" | "file";
  ```
- Add `matchFile?: string` to `ColumnDefinition` and `columnDefinitionSchema` in `src/ui/settings/settings_store.ts`.
- Normalize `matchFile` via `normalizeColumnFile(value)` (trim, normalize backslashes to `/`, reject empty, leading `/`, drive letters, `..`, control chars, or non-`.md` paths).
- Helpers in `definitions.ts`:
  - `usesFileMatching(column)`
  - `getColumnFile(column)` — returns normalized `matchFile` when `usesFileMatching(column)`
  - `usesTagBasedPlacement(column)` — `column.matchMode === "name" || column.matchMode === "tags"`
  - `getColumnWriteTags(column)` — returns `[]` for `file` columns
  - `columnRuleSignature(column)` — `file:${getColumnFile(column) ?? ""}`
  - `getColumnHeaderSubtitle(column)` — `{ kind: "file", value: path, label: basename }` (with full path in tooltip)
- `ColumnMatchContext` gains `filePath?: string`.
- `column_validation.ts`:
  - Validates `matchFile` is non-empty, valid vault-relative path, and ends with `.md`.
  - Duplicate `matchFile` across columns is rejected (`Columns "A" and "B" match the same file.`).
  - Does not block saving when a configured file is missing or outside scope (so deleting/renaming a file never blocks saving unrelated settings).
- `column_rename_migration.ts` & `columns_settings_editor.ts`:
  - Skip "Update existing tasks" whenever `usesFileMatching(oldColumn) || usesFileMatching(newColumn)`.

### Task Reading & Subtasks

- `TaskLineFacts` gains optional `readonly path?: string` (already present on `TaskNode` and `fileHandle.path` in `Task`).
- `placeTaskLine` accepts `{ statusPlaces?: boolean; filePlaces?: boolean }` (both default `true`). `resolveTaskColumn` passes `filePlaces: false` when `parentColumn !== undefined`, and `Task` passes `filePlaces: !scope.parent`.
- `subtask_drops.ts`:
  - `cannotPlaceSubtask(column)` treats both `[ ]`-only status columns and `file` columns as unplaceable for subtasks (`movedCardDrop` still returns `"reattach"` first when `target === parentColumn`).

### Column Moves & Cross-File Writes

- `TaskActions` (`src/ui/tasks/actions.ts`):
  - Add a shared internal helper for moving tasks to a destination `TFile` with a per-task row transform (combining any swimlane edit + `applyColumnChangeToRow`), reusing `moveTasksToFile`'s safe write-destination-then-remove-source block coalescing and `destinationNoteTags` handling.
  - `moveTasksToColumn(ids, column)` (and `changeColumn`): when `column` is a file column:
    - Resolve `matchFile` via `vault.getAbstractFileByPath(matchFile)` and verify it is a `TFile` and within board scope (`shouldIncludeFilePath`); otherwise show a `Notice` and return without modifying files.
    - Partition tasks: skip moved subtask cards that refuse the column; tasks already in `destinationFile` edit in place (`editTasks`); tasks in other files move via `moveTasksToFile` with column transform.
  - `updateSwimlaneTag`, `updateSwimlaneText`, `updateSwimlaneProperty`: when `targetColumn` is a file column, apply both the swimlane edit and column transform while moving tasks into the file column's `TFile` (or in place if already in that file).

### Drop Planning & Conflict Detection (`src/ui/board/drop_plan.ts`)

- Pass `columnDefinitions` and `propertySchemaOption` (and `isInScope` / resolved `columnTargetFilePath`) into `deriveDropPlan` / `deriveCollapsedGroupDropPlan`.
- Add `hasColumnLaneConflict(targetColumn, columns, propertySchemaOption, bucketMeta, fileGroupTargetFilePath)`:
  - `file × file`: target column is a `file` column (`F`), lane is `file` → conflicts when `fileGroupTargetFilePath !== F`. Also when target column is `uncategorised`, lane is `file`, and a `file` column matches `fileGroupTargetFilePath` → conflicts.
  - `priority × priority`: target column is a `priority` column (`P`, schema `S`), lane is `property` with `key === "priority"` → conflicts when lane priority value (normalized for `S`) !== normalized `P` (including Unassigned `null`).
  - `status × status`: target column is a `status` column (`M`), lane is `property` with `key === "status"` → conflicts when lane status value !== `M`.
- Rules in `deriveDropPlan`:
  1. If `changeColumn` and target column is a `file` column whose `columnTargetFilePath` is `null` (missing or out of scope) → return `null`.
  2. If `changeColumn`, `column === "uncategorised"`, `fromColumn` is a `file` column, and not moving to a different file via a `file` lane → return `null`.
  3. If `crossLane` and `hasColumnLaneConflict(...)` → return `null`.
  4. If `!crossLane` and `changeColumn` → `{ kind: "column-only", changeColumn: true }` (column wins; when target column is a `file` column, `moveTasksToColumn` moves the task to the column's file).
  5. If `crossLane` and `source.kind === "property" && source.key === "status"` and `changeColumn` and target column is a `status` column whose `matchStatus === bucketMeta.value` → `{ kind: "column-only", changeColumn: true }` (matching cross-lane drop accepted!).
  6. If `crossLane` and `source.kind === "file"`: if `fileGroupTargetFilePath === columnTargetFilePath`, returns `move-to-file` (or `column-only` if all tasks already in that file).
  7. In `BoardCell.svelte`, `DesktopAxisHeader.svelte`, and `ListSectionHeader.svelte`, pass `columnDefinitions`, `propertySchemaOption`, and `columnTargetFilePath` into `deriveDropPlan` / `deriveCollapsedGroupDropPlan`.

### Task Creation (`BoardCell.svelte`, `NewTaskControls.svelte`, `create_card_modal.ts`)

- In `BoardCell.svelte`:
  - Resolve `columnFilePath = getColumnFile(columnDef)` and `columnTargetFile` (existing in-scope `TFile` or `null`).
  - When `columnFilePath` is set:
    - Fixed destination file is `columnTargetFile` (takes precedence over `fileGroupTargetFile` and `targetTaskFile`).
    - Pass `fixedTargetFile={columnTargetFile}` and `missingFixedFilePath={columnTargetFile ? null : columnFilePath}` (or `fixedFileReason`) to `NewTaskControls`.
- In `NewTaskControls.svelte`:
  - When a column fixes the target file: hide the file-picker chevron button; if the file is missing/out of scope, disable `+ Task` (desktop and mobile) and display a muted indicator (`File not found` / `Outside board scope`) instead of falling back to the default task file.
- In `create_card_modal.ts`:
  - When the selected column is a file column: automatically set and disable the File `<select>` to that column's file (or disable submit with an explanatory option when missing/out of scope). Re-enable when switching to a non-file column.

### Settings UI (`columns_settings_editor.ts`, `suggest.ts`, `ColumnHeader.svelte`)

- Add **File** option to the "Match by" dropdown in `columns_settings_editor.ts`.
- Add `MarkdownFileSuggest` in `suggest.ts` (vault `.md` files).
- Show a `File` input with `MarkdownFileSuggest` in the match popover, plus an informational note if the typed file is not found or outside the board's scope (in board mode).
- Summary pill shows the file basename (or `Needs file` when blank), with full path in `title`.
- `ColumnHeader.svelte` renders `{ kind: "file" }` subtitles (basename, full path in `title`, ellipsized).

## Implementation Plan

### Phase 1: Model, Matching, Validation & Subtasks ✅ COMPLETE
**Goal:** Boards can load, validate, and match file-based columns (including on embedded boards and with nested subtasks).

1. ✅ Add `"file"` to `ColumnMatchMode`, `matchFile` to `ColumnDefinition` and `settings_store.ts`, plus helpers in `definitions.ts`
2. ✅ Wire `filePath` matching into `task_reading.ts`, `task.ts`, `tasks.ts`, `column_change.ts`, `subtask_drops.ts`
3. ✅ Add validation in `column_validation.ts` and exclude file columns from `column_rename_migration.ts`
4. ✅ Add unit tests covering parsing, precedence, done/subtasks, validation, and migration exclusion

**Deliverable:** File columns parse, validate, match tasks in live & snapshot boards, and protect subtasks.

### Phase 2: Cross-File Moves & Same-Axis Drop Conflict Rules ✅ COMPLETE
**Goal:** Dragging, task/bulk menus, and Advance move tasks into file columns, and `file × file`, `priority × priority`, and `status × status` enforce column-wins / conflicting cross-lane refusal.

1. ✅ Extend `actions.ts` (`moveTasksToColumn`, `changeColumn`, `updateSwimlaneTag/Text/Property`, `moveTasksToFile`) to move blocks to file columns and guard missing/out-of-scope files
2. ✅ Update `drop_plan.ts` with same-axis conflict rules (`file × file`, `priority × priority`, `status × status`), missing file-column guard, and file-column-to-Uncategorized refusal
3. ✅ Wire `BoardCell.svelte`, `DesktopAxisHeader.svelte`, `ListSectionHeader.svelte`, `board_context.ts`, `main.svelte`, and `embedded_board.svelte`
4. ✅ Add tests in `drop_plan.tests.ts`, `actions.tests.ts`, and `subtask_drops.tests.ts`

**Deliverable:** All board move paths move tasks into file columns and refuse conflicting cross-lane drops.

### Phase 3: Task Creation (Inline, Mobile, Add Card Modal) ✅ COMPLETE
**Goal:** Adding a task in a file column targets that column's file everywhere, and handles missing/out-of-scope files cleanly.

1. ✅ Update `BoardCell.svelte` and `NewTaskControls.svelte` for column-fixed file targets (desktop + mobile)
2. ✅ Update `create_card_modal.ts` to lock File selection when a file column is chosen
3. ✅ Add tests in `new_task_controls.tests.ts` and `create_card_modal.tests.ts`

**Deliverable:** Task creation targets the file column's file on desktop, mobile, and command palette.

### Phase 4: Settings UI, Header Subtitle, Docs & Quality Gates ✅ COMPLETE
**Goal:** Users can configure file columns in settings, see the file subtitle on headers, and all checks pass.

1. ✅ Add `MarkdownFileSuggest` in `suggest.ts`, File mode editor in `columns_settings_editor.ts`, and file subtitle rendering in `ColumnHeader.svelte` + `styles.css`
2. ✅ Add embedded-board & settings tests
3. ✅ Update `README.md`, `README.architecture.md`, and `specs/README.md`
4. ✅ Run `npm run build`, `npm test`, `npm run lint`, and `npm run communitylint`

**Deliverable:** Complete, documented, tested feature ready for manual verification.

## Manual Verification Checklist (for Owner)

Owner confirmed manual verification on 2026-12-17.

- [x] Configure two File columns (`Backlog.md`, `Doing.md`) in Board Settings; verify autocomplete, summary pill, and column header subtitles.
- [x] Verify tasks in each file appear in the matching column; Done tasks appear in Done.
- [x] Drag a card from `Backlog` to `Doing`, and use `⋯ → Move to Doing`, Select bulk move, and Advance: verify the task block (with nested subtasks/notes) moves between files cleanly.
- [x] Click `+ Task` in a File column (desktop, mobile, and **Add card** command): verify it targets that column's file directly.
- [x] Group by **File** with File columns: verify conflicting cross-lane drops are refused, matching cross-lane drops work, and same-lane drops into another (including empty) File column move the card.
- [x] Group by **Priority** with Priority columns, and by **Status** with Status columns: verify conflicting cross-lane drops are refused and matching/same-lane column moves work.
- [x] Rename or delete a File column's file: verify the column shows empty, drops are refused, Add task indicates the missing file, and Board Settings still saves cleanly.
- [x] Check an embedded board (`task-list-kanban` block) with File columns: verify cards and file subtitles render read-only with no interactive controls.
