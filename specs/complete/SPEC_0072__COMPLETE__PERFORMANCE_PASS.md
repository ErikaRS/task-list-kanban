# SPEC 0072 — Performance Pass (UI Reactivity, Vault I/O, and Hot Loops)

Status: COMPLETE
Implemented: 2026-12
Implemented by: [b5af552](https://github.com/ErikaRS/task-list-kanban/commit/b5af552)

## Summary

Explicit performance pass across the board UI, vault scanning/archive/dashboard I/O, and task parsing/matching/filtering/sorting hot loops while keeping the existing architecture and data model clear and unchanged.

**Embedded board impact:** Embedded boards (`src/ui/embed/`, SPEC 0057) automatically benefit from the shared `Task`, `task.svelte`, `icon.svelte`, `board_presentation.ts`, and `board_snapshot.ts` improvements with no read-only behavior changes.

## Guiding Principles

1. **Architecture and data model clarity stay first priority.** No denormalized mutable state on `TaskNode` / `TaskForest`, no virtual scrolling rewrite, and no splitting of `board_presentation.ts`'s pure-function contract.
2. **Behavior-preserving.** Every optimization must preserve exact user-facing behavior, formatting, Unicode status matching, and read-only embed parity.
3. **Targeted regression tests.** Cover behavioral invariants (such as mode switching without losing checkbox state, incremental rename handling, time-sliced archive pagination, and Unicode status fast-paths) at the lowest layer that owns each decision.

## Design & Scope

### Phase 1: UI & Reactivity (Large Boards)
- **`task.svelte`**:
  - Decouple `cardActionMode` from `MarkdownRenderer.render` so toggling Done / Advance / Select updates the primary checkbox DOM attributes/listeners directly instead of re-rendering Obsidian Markdown for every card.
  - Compute `renderTaskMarkdown()` once per render instead of once for `markdownKey` and again inside `renderMarkdown()`.
  - Skip `toDisplayProperties(task.properties)` when `propertyDisplay === PropertyDisplayMode.None` and `!dateEditingEnabled`.
- **`icon.svelte`**:
  - Eliminate duplicate `setIcon(element, name)` invocation on mount (triggered once by `$:` when `bind:this` resolves and again by `onMount`).
- **`main.svelte`**:
  - Isolate `presentBoard` from pure display/chrome settings (such as `columnWidth`, `columnSizing`, `intent`, `cardActionMode`, `showFilepath`, `taskColors`, `quickAction`, `lastUsedTaskFile`, `defaultTaskFile`, `savedViews`) so dragging the card-width slider or toggling card modes does not re-filter, re-sort, and re-group the board.
  - Batch `pinOverrides` calls in `applySavedView` into a single store commit.
  - Gate `updateMobilePanelPosition()` on an open mobile panel (`viewEditorExpanded || sourceFilePopoverExpanded`) to avoid forced layout reads on every mobile scroll event.

### Phase 2: Vault Scanning, Archive & Multi-board I/O (Large Vaults)
- **`archive_reader.ts`**:
  - Replace per-file `yieldToUI()` + `state.update` with time-sliced checkpoints (~16ms budget) so cached or task-free files scan without 4ms nested timer stalls or per-file Svelte re-renders.
- **`store.ts`**:
  - Handle `vault.on("rename", (file, oldPath) => ...)` incrementally: ignore out-of-scope renames and update only the affected file when tracked or in scope instead of running a full `initialise()`.
  - Suppress `debounceSetTasks()` publishes while an `initialise()` batch is in flight so partial task lists are not rendered mid-load.
- **`text_view.ts`**:
  - In `onLocalSettingsChange`, only call `initialiseTasksStore()` when at least one `PARSE_SETTING_KEYS` field or `pathScope` changed.
- **`board_index.ts`**:
  - Update the discovered board map incrementally on `metadataCache.on("changed")` and `metadataCache.on("deleted")`, keeping full vault scans for initial load, `resolved`, and `rename`.
- **`board_snapshot.ts` & `board_stats.ts`**:
  - Read in-scope files in `parseBoardTasks` with bounded concurrency instead of strictly serial awaits.
  - Avoid O(boards × vaultFiles) linear `.find()` loops in `board_stats.requestCounts` and `resolveBoardScope`.

### Phase 3: Parsing, Matching, Filtering & Sorting Hot Loops
- **Fast-paths before regex scans**:
  - `tasks_schema.ts`: single pre-compiled metadata-emoji regex guard before running the 9 `matchAll` passes.
  - `dataview_schema.ts`: short-circuit when `!rawLine.includes("::")`.
  - `note_tags.ts`: short-circuit opt-out marker checks/stripping when `!content.includes("-#")`.
  - `task.ts` & `task_markdown.ts`: only strip tags present on the task line (skip inherited frontmatter tags) and short-circuit when `!content.includes("#")`.
- **Column matching (`definitions.ts`)**:
  - Cache derived `kebab(column.label)` and compiled text-literal matchers per `ColumnDefinition` (validated against the current label so mutated objects cannot go stale) and cache `kebab()` lookups for repeated tag names.
- **Status matching (`task_reading.ts`)**:
  - Fast-path single non-surrogate code units in `isStatusMatch` without allocating two `Array.from()` arrays per call.
- **Task getters & filtering (`task.ts`, `filter_query.ts`)**:
  - Memoize `searchedSourceChildren`, `previewContinuation`, and `subtaskProgress` getters on `Task` (matching `previewSourceChildren`).
  - Avoid copying `new Set(task.tags)` in `taskMatchesFilterQuery` when `searchedContinuation` and `searchedSourceChildren` are empty.
- **Comparators & sorting (`comparators.ts`, `store.ts`, `board_matrix.ts`, `task_grouping.ts`)**:
  - Cache status-marker rank maps in `comparators.ts` instead of rebuilding two `Map`s and three arrays on every sort comparison.
  - Reuse a module-level `Intl.Collator` instead of bare `String.prototype.localeCompare` inside sort comparators.
- **Tree construction (`task_tree.ts`)**:
  - Extract line 0 via `indexOf` instead of splitting the full nested `source.raw` block with `sourceLines()`.
  - Use an accumulator push in `descendantsOf` / `flattenTreeItems` instead of recursive `.flatMap` intermediate arrays.

## Implementation Plan

### Phase 1: UI & Reactivity (Large Boards) ✅ COMPLETE
1. ✅ Decouple `cardActionMode` checkbox updates from `MarkdownRenderer.render` and eliminate duplicate markdown/property work in `task.svelte`
2. ✅ Remove duplicate `setIcon` on mount in `icon.svelte`
3. ✅ Isolate `presentBoard` from display-only settings, batch `pinOverrides` in `applySavedView`, and gate `updateMobilePanelPosition` in `main.svelte`
4. ✅ Add/update focused tests and verify `npm run build` and `npm test`

### Phase 2: Vault Scanning, Archive & Multi-board I/O (Large Vaults) ✅ COMPLETE
1. ✅ Time-slice checkpoints and progress updates in `archive_reader.ts`
2. ✅ Incremental single-file rename handling and suppressed mid-`initialise()` debounce in `store.ts`
3. ✅ Gate `initialiseTasksStore()` on `PARSE_SETTING_KEYS` + `pathScope` changes in `text_view.ts`
4. ✅ Incremental `changed`/`deleted` handling in `board_index.ts`
5. ✅ Bounded concurrency in `parseBoardTasks` and O(1) board lookup in `board_stats.ts` / `board_snapshot.ts`
6. ✅ Add/update focused tests and verify `npm run build` and `npm test`

### Phase 3: Parsing, Matching, Filtering & Sorting Hot Loops ✅ COMPLETE
1. ✅ Add string/regex fast-paths in `tasks_schema.ts`, `dataview_schema.ts`, `note_tags.ts`, `task.ts`, and `task_markdown.ts`
2. ✅ Cache column matchers/kebab keys in `definitions.ts` and fast-path `isStatusMatch` in `task_reading.ts`
3. ✅ Memoize `Task` getters (`searchedSourceChildren`, `previewContinuation`, `subtaskProgress`) and avoid tag-set copies in `filter_query.ts`
4. ✅ Cache marker rank maps in `comparators.ts`, share `Intl.Collator` in sort loops, and avoid unnecessary allocations in `task_tree.ts`
5. ✅ Run full quality gates (`npm run build`, `npm test`, `npm run lint`, `npm run communitylint`)

## Manual Verification Checklist (Owner) — Verified 2026-12-15
- ✅ Toggle Done / Advance / Select card action modes on a board with many cards and verify checkboxes/action icons update immediately and remain interactive.
- ✅ Drag the Card width slider and toggle display-only settings in SettingsModal (`taskColors`, `showFilepath`, `collapseEmptySections`) and verify smooth updates without clearing/flashing cards.
- ✅ Open the Archive column on a board with many notes and verify pagination/progress remains responsive and accurate.
- ✅ Rename a note inside and outside a board's scope and verify the board updates cleanly without flashing empty.
- ✅ Spot-check an embedded board (`test-vault/obsidian-plugin-dev/Embedded Boards.md`) and dashboard counts.
