# Task List Kanban (TLK) — Architecture & Data Model Analysis

> **Implementation Status (Dec 2026):**
> - ✅ **P0 (Quick Fixes)** — completed in `54fa5c5`
> - ✅ **P1 (Quick Wins)** — completed in `cc326f9`
> - ✅ **P1 (Cleanup)** & **P2 (Data Model)** — completed in `f502700`
> - ✅ **P2 (Settings)** — completed in `783d74b`
> - ✅ **P3 (UI & Actions)** — completed (atomic `vault.process` writes, `KanbanPluginHost`, `main.svelte` & `actions.ts` decomposition, shared markdown DOM helpers & hoisted confirm modal)
>
> *Note: Line numbers and "current state" descriptions below reflect the codebase snapshot at the time of the initial audit (prior to `54fa5c5`) and are preserved for historical reference.*

TLK has a remarkably well-structured codebase for a ~35k LOC Obsidian plugin with 71 completed specs: strict TypeScript, clear read/write separation (surgical source edits rather than AST re-serialization), shared presentation between full and embedded boards (`board_presentation.ts`), and a strong test suite.

The biggest architectural opportunity today is **finishing the shift started by SPEC 0069/0070**. The task tree (`TaskForest`) was introduced cleanly, but it currently sits *on top of* the older `SourceBlockNode` / `Task` architecture rather than replacing its internals. Completing that pivot—alongside tightening a few fragmented registries and god files—unlocks significant simplification, real performance gains, and fixes several latent bugs discovered during this review.

---

## 1. Leveraging the Task Tree Data Model (Highest Leverage)

SPEC 0069 established the right north star:

> *"The model is what the Markdown says. Every task line parses into a task node in one read-only tree. Everything that mentions a board is derived from it."*

Today, the pipeline still has **three parallel tree/node representations** (`MarkdownSource` → `SourceBlockNode` → `TaskForest`) and an inverted dependency arrow:

```mermaid
flowchart LR
    subgraph Current["Current Parse Pipeline (Per Board / Per Consumer)"]
        MD["Markdown file"] --> MS["parseMarkdownSource()<br/>MarkdownSource tree"]
        MS --> SBN["buildSourceTree()<br/>SourceBlockNode tree<br/>(bakes board taskVisibility!)"]
        SBN --> TF["buildTaskForest()<br/>TaskNode / NoteNode<br/>(re-parses line + tags)"]
        TF --> DC["deriveCards()<br/>readTaskLine + placeTaskLine<br/>(parses BOTH priority schemas)"]
        DC --> T["new Task()<br/>(re-parses line, tags,<br/>properties, AND column!)"]
        SBN -. "sourceChildren" .-> T
        TF -. "unused task.node" .-> T
    end
```

```mermaid
flowchart LR
    subgraph Proposed["Proposed Pipeline (Vault-Shared Tree → Pure Board Derivations)"]
        MD2["Markdown file"] --> CACHE["VaultTaskForestCache<br/>(content-keyed, plugin-wide)"]
        CACHE -->|"MarkdownSource → TaskForest + noteTags<br/>(zero board settings, parsed ONCE)"| DERIVE["deriveBoardCards(forest, boardSettings)<br/>visibility + reading + placement + CardScope"]
        DERIVE --> CARD["Immutable TaskCard<br/>wraps TaskNode + reading + placement + scope"]
        CACHE --> STATS["Dashboard BoardStats"]
        CACHE --> EMBED["Embedded Boards"]
        CACHE --> ARCH["ArchivePageReader"]
        CACHE --> MIG["Column Rename Migration"]
    end
```

### 1.1 Invert & Collapse the Dual Tree (`SourceBlockNode` vs. `TaskForest`)
* **Current state:**
  * [`tasks.ts`](../src/ui/tasks/tasks.ts) and [`archive_reader.ts`](../src/ui/tasks/archive_reader.ts) run `buildSourceTree` *first* (embedding board-specific `taskVisibility` into `SourceTaskNode`), then convert `SourceBlockNode` into `TaskForest` via [`buildTaskForest`](../src/ui/tasks/task_tree.ts).
  * `Task` stores `node?: TaskNode` ([`task.ts`](../src/ui/tasks/task.ts)), but **zero production code reads `task.node`** (only [`task_tree.tests.ts`](../src/ui/tasks/tests/task_tree.tests.ts) asserts on it). Every card UI, filter, progress calculation, and subtask action still reads `sourceChildren: SourceBlockNode[]`.
* **Recommendation:**
  1. Build `TaskForest` directly from `MarkdownSource[]` (single pass, zero board settings).
  2. Compute per-board `Map<number, TaskVisibility>` (and `TaskLineReading` / `TaskPlacement`) inside `deriveCards` instead of mutating visibility onto a tree node.
  3. Retire `SourceBlockNode` in favor of `TreeItem` (`TaskNode | NoteNode`) + a card-scoped visibility/pointer view. `Task` then reads `node.items`, `forest.byRowIndex`, and `node.status`/`node.content`/`node.tags` directly without re-running regexes in `sourceTaskRowStatus` or [`TaskSourceRow.svelte`](../src/ui/components/TaskSourceRow.svelte).

### 1.2 Plugin-Level Vault `TaskForest` Cache
* **Current state:** Because `TaskForest` and YAML frontmatter `noteTags` depend **only on the Markdown file**, they are 100% board-independent. Yet every consumer currently reads files and runs `mdast-util-from-markdown` independently:
  * Each open `KanbanView` ([`store.ts`](../src/ui/tasks/store.ts))
  * Every board counted by [`BoardStatsService`](../src/ui/dashboard/board_stats.ts) — 8 vault-scoped boards parse the entire vault 8 times
  * Every embedded board via [`BoardSnapshotCache`](../src/ui/boards/board_snapshot.ts)
  * [`ArchivePageReader`](../src/ui/tasks/archive_reader.ts) (only caches 1 file)
  * Saving *any* board setting ([`text_view.ts`](../src/ui/text_view.ts)) calls `initialiseTasksStore()`, re-reading every file from disk and re-running `fromMarkdown` on the whole scope
* **Recommendation:** Introduce a single plugin-level `FileTaskForestCache` in [`entry.ts`](../src/entry.ts) storing `{ fingerprint, forest, noteTags }`.
  * Live boards, dashboard counts, embeds, archive scans, and status-picker discovery all share one parse per file revision.
  * Changing columns, markers, property schema, note-tag inheritance, or nested mode becomes an instantaneous in-memory re-derivation with zero re-parsing.

### 1.3 Eliminate 4–5× Redundant Parsing & Dynamic Regex Compilation
During a single file parse in [`updateMapsFromFile`](../src/ui/tasks/tasks.ts), every task line is currently parsed **four times** (and **five times** when status/priority task colors are active):

| Pass | Location | Redundant Work |
|---|---|---|
| 1 | [`tasks.ts`](../src/ui/tasks/tasks.ts) → [`task_reading.ts`](../src/ui/tasks/task_reading.ts) | `parseSourceTaskLine` + `getTagsFromContent`, then `isArchivedTaskString` calls `parseSourceTaskLine` and `getTagsFromContent` **again** on the same line |
| 2 | [`task_tree.ts`](../src/ui/tasks/task_tree.ts) | `parseTaskLineFacts` + `getTagsFromContent` (3rd parse) |
| 3 | [`tasks.ts`](../src/ui/tasks/tasks.ts) → [`task_reading.ts`](../src/ui/tasks/task_reading.ts) | `readTaskLine` + `placeTaskLine` → `getTaskPriorityMatchValues` runs **both** `TasksPluginSchema.parseProperties` AND `DataviewSchema.parseProperties` on **every task node**, even when the board has no priority columns and `propertySchema === None` |
| 4 | [`task.ts`](../src/ui/tasks/task.ts) | `new Task(...)` discards what `deriveCards` computed and re-runs `parseTaskLineFacts`, `getTagsFromContent`, `computeEffectiveTags`, `readTaskLine`, `placeTaskLine` (both schemas again!), and `resolveMatchedColumnDefinition` |
| 5 | [`task_colors.ts`](../src/ui/board/task_colors.ts) | `resolveTaskAccent` re-calls `getSchemaImpl(schema).parseProperties(task.originalLine)` on every render instead of reading `task.properties` / `task.displayStatus` |

Compounding this, [`tasks_schema.ts`](../src/parsing/properties/tasks_schema.ts) compiles **9 new `RegExp` objects inside `parseDateFields`, `parsePriorityFields`, and `parseRecurrenceFields` on every call** to `parseProperties`.

* **Quick wins (independent of bigger refactors):**
  * Hoist the 9 regexes in `tasks_schema.ts` to module-level constants.
  * Guard `getTaskPriorityMatchValues` in `task_reading.ts` so it only parses schemas actually used by a priority column in `columnDefinitions` (typically zero!).
  * Have `taskVisibility` check `effective.status` and `effective.tags.has("archived")` directly instead of calling `isArchivedTaskString(rawLine)`.
  * Pass the pre-computed `reading`, `placement`, and `effectiveTags` from `deriveCards` into `Task` so `new Task` does zero redundant parsing.
  * Have `resolveTaskAccent` read `task.properties` / `task.displayStatus` when present.

### 1.4 New Capabilities Unlocked by Putting `TaskNode` to Work
Once `Task` wraps `TaskNode` directly (rather than duplicating into `SourceBlockNode`), several things become clean pure derivations:
* **Fast, pre-indexed subtree filtering:** [`filter_query.ts`](../src/ui/filters/filter_query.ts) currently flattens `searchedSourceChildren` and runs `getTagsFromContent(getSourceNodeText(node))` on every nested row for every filter evaluation. `TaskNode` already pre-extracted `tags` and `content`.
* **First-class subtask reading:** Subtask rows in `TaskSourceRow.svelte` can use `readTaskLine` identically to cards (enabling consistent property display, note-tag handling, or quick actions on subtasks without duplicating parsing).
* **Ancestor-aware & roll-up derivations (building on SPEC 0070):** Because `TaskNode` holds `.parent` and `.items`:
  * Roll-up derivations (earliest subtask due date, highest subtask priority, deep progress) are pure functions over a card's `TaskNode` + `CardScope`.
  * Ancestor context for moved subtask cards (e.g., breadcrumb chains `↳ Project › Milestone`, or optional swimlane inheritance so a subtask moved out of a `#project-a` card doesn't land in `Unassigned` swimlane) needs no model changes.
* **AST-safe migrations and tag discovery:** Replacing raw line scans in [`column_rename_migration.ts`](../src/ui/settings/column_rename_migration.ts) and [`settings.ts`](../src/ui/settings/settings.ts) with `TaskForest` + `task_reading.ts` fixes the code-block/blockquote hazards below and retires the last production callers of `isTrackedTaskString`.

---

## 2. Latent Bugs Surfaced During This Analysis

These are concrete behavioral bugs resulting directly from the architectural seams identified in this review:

> [!WARNING]
> **Bug 1: Archive-status settings are silently dropped from Global Board Defaults and omitted from Snapshot Cache Keys**
> * [`settings.ts`](../src/ui/settings/settings.ts) renders `replaceArchiveTagWithStatus` and `archiveStatusMarkers` with override/pin/reset chips and exposes them in Global Board Defaults.
> * However, `BOARD_DEFAULT_SETTING_KEYS` ([`global_settings.ts`](../src/ui/settings/global_settings.ts)) **omits both keys**. As a result, `pickBoardDefaultSettings` and `mergeChangedBoardDefaults` ([`global_settings_tab.ts`](../src/ui/settings/global_settings_tab.ts)) silently discard changes made in Global Board Defaults, and *"Use current board settings as global defaults"* drops them.
> * Simultaneously, `PARSE_SETTING_KEYS` ([`board_snapshot.ts`](../src/ui/boards/board_snapshot.ts)) **also omits both keys**, so changing archive-status settings does not invalidate `BoardSnapshotCache` (embeds) or `BoardStatsService` (dashboard counts).

> [!WARNING]
> **Bug 2: Collapsing an inherited global column is lost on board reload**
> * `parseSettingsOverrides` ([`settings_store.ts`](../src/ui/settings/settings_store.ts)) migrates `collapsedColumns` against `overrides.columns ?? defaultSettings.columns`.
> * When a board inherits custom columns from Global Board Defaults (`overrides.columns === undefined`), `migrateCollapsedColumns` ([`definitions.ts`](../src/ui/columns/definitions.ts)) checks each saved column ID against the 6 built-in columns (`Later`, `Soonish`, …) and silently drops any ID not in that list.

> [!WARNING]
> **Bug 3: Multi-card Delete and Duplicate fail on 2+ selected cards in the same file**
> * [`main.svelte`](../src/ui/main.svelte) implements `duplicateSelectedCards` and `deleteSelectedCards` by looping `await taskActions.deleteTask(id)` / `duplicateTask(id)` sequentially.
> * When two selected cards belong to the same file, deleting or duplicating the first card shifts all subsequent line numbers on disk while `metadataByTaskId` still holds the pre-edit `rowIndex` (until the vault `modify` event + 50ms store debounce settles). The second card then hits `checkedTaskBlock` ([`actions.ts`](../src/ui/tasks/actions.ts)) with a mismatched line and throws, notifying *"Failed to delete/duplicate one selected card."*
> * [`source_line_editor.ts`](../src/ui/tasks/source_line_editor.ts) already has `deleteRowBlocks` for reverse-order batched deletion; adding batched `deleteTasks(ids)` / `duplicateTasks(ids)` (like `moveTasksToColumn` and `moveTasksToFile`) fixes this cleanly.

> [!WARNING]
> **Bug 4: Column rename migration bypasses Markdown AST, line-ending preservation, and receives the wrong `pathScope`**
> * [`column_rename_migration.ts`](../src/ui/settings/column_rename_migration.ts) splits raw file text on `"\n"` and matches lines via `isTrackedTaskString`.
> * Task-like lines inside fenced code blocks, blockquotes, YAML, or HTML blocks can be corrupted; `excludedTaskTags` and `#done`-tagged tasks are ignored; CRLF/BOM files are rewritten as LF without BOM; and `[ ]` status column renames don't respect SPEC 0070 nested-subtask placement rules. It also duplicates `getPriorityMatchValue`/`getPriorityMatchValues` verbatim from `task_reading.ts`.
> * In addition, [`text_view.ts`](../src/ui/text_view.ts) passes `oldSettings: previousSettings` paired with the modal's *new* `pathScope` instead of `this.pathScope`.

> [!WARNING]
> **Bug 5: `KanbanView.openSettingsModal()` clobbers `SettingsModal.onClose()` (resource & listener leak)**
> * [`text_view.ts`](../src/ui/text_view.ts) assigns `settingsModal.onClose = () => { resolve(); ... }` without invoking `SettingsModal`'s own `onClose()`.
> * Every time the board settings modal closes, `taskColorsEditor.destroy()`, `quickActionEditor.destroy()`, mounted Svelte `CompactTagSelect` cleanups, and `ownerDocument` listeners for open column popovers are skipped. (Similarly, closing Global Settings within 150ms of an edit cancels `embeddedSubmitTimer` without flushing.)

> [!WARNING]
> **Bug 6: Clearing a global default `quickAction` throws `SyntaxError` (and boards cannot disable an inherited `quickAction`)**
> * When all fields are cleared in `QuickActionEditor`, `parseQuickAction({})` returns `undefined`, so `pickBoardDefaultSettings` omits `quickAction`. In `mergeChangedBoardDefaults` ([`global_settings_tab.ts`](../src/ui/settings/global_settings_tab.ts)), `JSON.parse(JSON.stringify(newRecord[key]))` runs on `undefined`, throwing `SyntaxError`.
> * In board mode, clearing `quickAction` sets it to `undefined`, which `createSettingsStore.set()` ([`settings_store.ts`](../src/ui/settings/settings_store.ts)) treats as "delete override"—so a board silently reverts to inheriting the global `quickAction` instead of disabling it.

> [!WARNING]
> **Bug 7: Single-field fault-tolerance gap in `parseSettingsOverrides`**
> * Despite [`settings_store.ts`](../src/ui/settings/settings_store.ts) promising graceful per-field degradation, `columns`, `savedViews`, and most primitive/array fields lack `.catch(...)`. One malformed field causes `settingsObject.partial().parse(parsed)` to throw into `catch { return {}; }`, wiping **every** override on that board (or all `boardDefaults`/`globalViews`).

---

## 3. Dead Code & Legacy Carryover Cleanup

### 3.1 Retire Mutable Serialization on `Task` (~200 lines of dead code)
Every production write path was migrated to surgical transforms (`column_change.ts`, `source_line_editor.ts`, `actions.ts`). Yet [`task.ts`](../src/ui/tasks/task.ts) (891 lines) still carries an entire legacy mutable write layer with **zero production callers** (confirmed via repo-wide search—only unit tests call these):
* `Task.serialise()` and its private helpers (`getPlacementTagsForColumn`, `getCurrentPlacementTags`, `getColumnDefinition`, `stripPlacementTags`, `isSuppliedByNote`, `columnPlacementTagTable` field)
* `Task.replaceTag()` and `deleteTagCaseInsensitive`
* `Task.delete()` / `_deleted`
* `Task.sourceBlockRows()`
* `Task.cycleSourceTaskRowStatus()`

Keeping this code alive imposes an ongoing maintenance tax: SPEC 0053 (text columns) and SPEC 0067 (note tags) both had to update and unit-test `serialise()` and `replaceTag()` even though production never invokes them.

Additionally, ~180 lines of status-marker branded types and validators belong in `status_markers.ts`. Removing the dead serialization code and extracting validators cuts `task.ts` from **891 lines to ~570 lines** of immutable card view logic.

### 3.2 Unify `FilterQuery` Evaluation & Serialization
[`filter_query.ts`](../src/ui/filters/filter_query.ts) maintains two parallel AST shapes: legacy flat arrays (`contentTerms`, `tagGroups`, `filePaths`, `dateConditions`) and `clauses?: FilterClause[]`. As a result, `isEmptyFilterQuery`, `serializeFilterQuery`, and `taskMatchesFilterQuery` each implement two separate code paths for the same semantics. Normalizing to `clauses` internally (with `filterQueryClauses` or a thin adapter if callers inspect flat fields) eliminates the duplicate evaluation and serialization branches.

### 3.3 Deduplicate Column-Bucketing Logic
The exact rule *"if `task.done || task.column === 'done'` → `done`, else if `archived` → ignore, else `column ?? 'uncategorised'`"* is re-implemented in three places:
* [`board_matrix.ts`](../src/ui/board/board_matrix.ts)
* [`board_stats.ts`](../src/ui/dashboard/board_stats.ts) (with a stale comment referencing `main.svelte`'s old `groupByColumnTag`)
* [`manual_order.ts`](../src/ui/tasks/manual_order.ts)

A shared `resolveBoardColumn` helper in `task_reading.ts` provides a single source of truth.

---

## 4. Settings Architecture & Registry Consolidation

### 4.1 Single Declarative Setting Registry
Today, adding a single board setting requires keeping **7+ hand-maintained lists** in sync:
1. `settingsObject` Zod schema ([`settings_store.ts`](../src/ui/settings/settings_store.ts))
2. `SettingValues` TypeScript interface ([`settings_store.ts`](../src/ui/settings/settings_store.ts)) — manually duplicated instead of derived/checked against the schema
3. `defaultSettings` ([`settings_store.ts`](../src/ui/settings/settings_store.ts))
4. `BOARD_DEFAULT_SETTING_KEYS` ([`global_settings.ts`](../src/ui/settings/global_settings.ts))
5. `PARSE_SETTING_KEYS` ([`board_snapshot.ts`](../src/ui/boards/board_snapshot.ts))
6. `archiveResetKey` ([`main.svelte`](../src/ui/main.svelte))
7. `SettingsModal` section override lists ([`settings.ts`](../src/ui/settings/settings.ts)) and `boardDisplayProps` ([`board_presentation.ts`](../src/ui/board/board_presentation.ts))

**Recommendation:** Define a typed `SETTING_DESCRIPTORS: Record<keyof SettingValues, SettingDescriptor>` specifying `{ globalDefault, affectsParse, affectsArchiveRead, section }` and **derive** `BOARD_DEFAULT_SETTING_KEYS`, `PARSE_SETTING_KEYS`, `ARCHIVE_READ_SETTING_KEYS`, and section reset keys from it. A compile-time `Record<keyof SettingValues, ...>` makes it impossible to add a new setting without explicitly deciding its inheritance and cache-invalidation behavior—preventing Bug 1 by construction.

### 4.2 Decompose `SettingsModal` (`settings.ts` — 2,340 lines) & Untangle `settings_store.ts`
[`settings.ts`](../src/ui/settings/settings.ts) is the largest file in the repository. It already has two cleanly extracted section editors—`TaskColorsEditor` and `QuickActionEditor`—that prove the right abstraction `(app, container, settings, onChange, attachOverrideChip)`.
* **Next extractions:**
  * Separate a framework-agnostic `SettingsForm` controller from `SettingsModal` (removing the `mountInline()` hack where `GlobalSettingsTab` instantiates a `Modal` subclass without opening it, and dropping 15+ `isGlobalDefaultsMode()`/`isEmbedded()` branches).
  * `ColumnsSettingsEditor` (~760 lines: column list, bookends, drag reorder, color/match popovers, rename-migration choices)
  * `ScopeSettingsEditor` (~300 lines: legacy folder scope vs. `PathScopeV2`, daily-note template validation, excludes)
  * `OverrideTracker` (~150 lines: `initialOverriddenKeys`, `pinnedKeys`, `clearedKeys`, chip & section-reset updaters)
  * Shared settings UI widgets currently duplicated across `settings.ts`, `task_colors_editor.ts`, `quick_action_editor.ts`, and `suggest.ts`: hex color swatch/picker, status-marker picker (currently hardcoding `"xX"`/`"-"` in two editors), HTML5 list drag-reorder wiring, and `AbstractInputSuggest` base class.
* **Untangle the `settings_store.ts` dependency hub:** [`settings_store.ts`](../src/ui/settings/settings_store.ts) imports runtime helpers from 9 feature domains while almost every feature imports domain enums/types (`DateFilterCondition`, `ScopeOption`, `FlowDirection`, `SavedView`, etc.) back from `settings_store.ts`, creating explicit cycles (e.g., `settings_store.ts` ↔ `filter_state.ts`, `settings_store.ts` ↔ `columns/definitions.ts`). Moving pure domain types/enums to leaf type modules breaks the hub. Also note minor drift in Global Saved Views (`global_settings_tab.ts` / `global_view_draft.ts` omit `showArchivedColumn`, property sort, and text/property grouping, and `applySavedView` in `main.svelte` pins `layout`/`columnSizing` but forgets `flowDirection`/`columnWidth`).

---

## 5. Write-Path Atomicity & `actions.ts` Decomposition

### 5.1 Split `createTaskActions` (`actions.ts` — 1,252 lines, 28 parameters)
[`actions.ts`](../src/ui/tasks/actions.ts) bundles five distinct responsibilities into one closure:
1. **Header transforms** (`editTaskColumns`, `setTaskStatus`, `applyQuickAction`, `applyPropertyEdits`, `archiveTasks`, `cancelTasks`, `restoreTasks`, swimlane updates)
2. **Subtask / source-block edits** (`updateSourceBlockRow`, `toggleSourceTaskStatus`, `setSourceTaskStatus`, `addSourceBlockRow`, `deleteSourceBlockRow`, `moveSourceBlockRow`, `moveSourceRowToColumn`)
3. **New-task creation & destination resolution** (`getTargetDestination`, `pickFileForNewTask`, `prepareTarget`, `createTask`, daily-note state)
4. **Manual order & block links** (`reorderTask`, `unpinTask`, `pruneManualOrder`, `assignBlockLinks`)
5. **File-level structural actions** (`deleteTasks`, `duplicateTasks`, `moveTasksToFile`, `viewFile`)

Splitting these into focused helper modules that `createTaskActions` composes keeps the public `TaskActions` interface unchanged while making each write domain independently readable and testable.

### 5.2 Standardize Atomic Writes on `Vault.process`
* `replaceSourceRanges` ([`source_line_editor.ts`](../src/ui/tasks/source_line_editor.ts)) uses `vault.process` (atomic in Obsidian), whereas `transformSourceRows`, `writeFileRows`, and `createTask` ([`actions.ts`](../src/ui/tasks/actions.ts)) do separate `vault.read` → `vault.modify` calls.
* Updating `transformSourceRows` and row-block mutations in `source_line_editor.ts` to use `vault.process` (when available, falling back to `read`+`modify` for test fakes) eliminates read-modify-write races across all write paths, not just text edits.

---

## 6. Svelte UI Layer: Prop Drilling, God Components & Duplication

### 6.1 Eliminate Duplication Between `task.svelte` (1,684 lines) and `TaskSourceRow.svelte` (733 lines)
Both components duplicate ~180 lines of non-trivial DOM/Obsidian logic almost verbatim:
* `interactiveTagNames` + `eventHasInteractiveTarget()` ([`task.svelte`](../src/ui/components/task.svelte) vs. [`TaskSourceRow.svelte`](../src/ui/components/TaskSourceRow.svelte))
* `MarkdownRenderer.render` lifecycle, internal-link click & `hover-link` handlers, external link `_blank`/`noopener`, checkbox disabling, and `iframe/audio/video` stripping
* `ConfirmDeleteSubtaskModal` is declared *inside* the component `<script>`, allocating a new class definition for every mounted subtask row.

**Recommendation:** Extract a shared `renderCardMarkdown` helper (or Svelte `use:` action) and `eventHasInteractiveTarget` utility in `src/ui/components/`, and hoist `ConfirmDeleteSubtaskModal` to a module file.

### 6.2 Reduce 30+ Drilled Props Using Svelte Context & Bundled Services
* **Board render tree:** Every board-level prop (`app`, `taskActions`, `onOpenCard`, 4 separate `column*TableStore` stores, and ~12 `boardDisplayProps`) is manually forwarded through `main.svelte`/`embedded_board.svelte` → `board_matrix_desktop`/`board_list` → `DesktopAxisHeader`/`BoardCell`/`ColumnHeader` → `task.svelte` → `TaskSourceRows` → `TaskSourceRow`.
  * **Recommendation:** Collapse the 4 column table stores ([`columns.ts`](../src/ui/columns/columns.ts)) into one `columnDataStore`, and provide a reactive `BOARD_CONTEXT` (`app`, `taskActions`, `onOpenCard`, `columnData`, `displayProps`) via Svelte `setContext` at the two board roots (`main.svelte` and `embedded_board.svelte`)—matching the pattern `main.svelte` already uses for `MOBILE_CREATION`, `SELECTED_CARDS`, and `SUBTASK_DELETE_CONFIRMATION`.
* **View wiring:** [`KanbanView`](../src/ui/text_view.ts) takes **16 positional constructor arguments** and passes **27 props** to `Main`. Bundling plugin-wide dependencies into one `KanbanPluginHost` interface cleans up `entry.ts`, `text_view.ts`, and `main.svelte` simultaneously.

### 6.3 Break Up `main.svelte` (2,067 lines)
`main.svelte` currently orchestrates 7 distinct UI subsystems inline. The cleanest self-contained extractions are:
1. `BoardFilterBar.svelte` — filter input, syntax error state, suggestion dropdown & keyboard navigation (~200 lines)
2. `SourceFileOpenerControl.svelte` — filtered source-file list, checkbox persistence, rename migration, and open-files popover (~160 lines)
3. `board_bulk_commands.ts` — selected-card command helpers and confirm modals (~140 lines)

---

## 7. Prioritized Roadmap

| Priority | Initiative | Impact | Risk |
|---|---|---|---|
| **P0 (Quick Fixes)** | Fix the 7 latent bugs (archive keys in `BOARD_DEFAULT_SETTING_KEYS` & `PARSE_SETTING_KEYS`, inherited `migrateCollapsedColumns`, batched `deleteTasks`/`duplicateTasks`, AST-backed `column_rename_migration` + old `pathScope`, `openSettingsModal` `onClose` leak, `quickAction` clear `SyntaxError`, per-field `.catch()` in `parseSettingsOverrides`) | High (real user-facing bugs & leaks) | Low |
| **P1 (Quick Wins)** | Stop 4–5× redundant parsing: hoist `tasks_schema.ts` regexes, gate `getTaskPriorityMatchValues` on priority columns, reuse `deriveCards` readings in `Task`, use `task.properties` in `resolveTaskAccent` | High (parse & render perf, cleaner flow) | Low |
| **P1 (Cleanup)** | Delete dead `Task.serialise()` / `replaceTag()` / `delete()` / `sourceBlockRows()` and extract status validators from `task.ts` | High (~500 lines removed from `task.ts`) | Low (tests only) |
| **P2 (Data Model)** | Invert tree construction (`MarkdownSource` → `TaskForest` directly), retire `SourceBlockNode` dual tree, and add plugin-level `FileTaskForestCache` shared by live boards, embeds, dashboard stats, and archive | Very High (realizes SPEC 0069 architecture across entire plugin) | Medium |
| **P2 (Settings)** | Introduce single `SETTING_DESCRIPTORS` registry deriving default/parse/archive key lists; extract `ColumnsSettingsEditor` & `ScopeSettingsEditor` from `settings.ts` | High (prevents future setting drift; cuts `settings.ts` >60%) | Low–Medium |
| **P3 (UI & Actions)** | Shared markdown/link-handler helper for `task.svelte` & `TaskSourceRow.svelte`; `BOARD_CONTEXT` + `KanbanPluginHost`; split `main.svelte` (`BoardFilterBar`, `SourceFileOpenerControl`) and `actions.ts`; unify `source_line_editor.ts` on `vault.process` | Medium–High (long-term maintainability) | Low–Medium |
