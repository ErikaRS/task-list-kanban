# Architecture Guide

## Project Structure
- `src/entry.ts` - Plugin entry point
- `src/ui/` - Svelte UI components and views
- `src/ui/tasks/` - Task model, store, and actions
- `src/parsing/` - Parsing utilities (tags, kebab case)
- `src/ui/settings/` - Settings store and configuration
- `src/ui/embed/` - Read-only embedded boards (`task-list-kanban` code blocks)
- `specs/` - Design documents (tracked in git)
- `tmp_specs/` - Temporary planning artifacts (gitignored)

## System Architecture

This plugin follows a modular architecture with clear separation between parsing, UI, and business logic layers.

### Core Components

**Plugin Entry** (`src/entry.ts`)
- Main plugin class extending Obsidian's Plugin
- Handles view registration and file menu integration
- Manages plugin lifecycle and workspace events

**View Layer** (`src/ui/`)
- `text_view.ts`: Main view controller extending TextFileView
- `main.svelte`: Primary Svelte component for the kanban interface
- Component-based UI with reactive stores for state management

**Desktop Board Rendering** (`src/ui/board/`)
- `board_matrix.ts` retains the canonical category × group matrix and semantic visibility rules.
- `desktop_matrix_projection.ts` selects visual axes and resolves each intersection back to canonical buckets and cells.
- `DesktopMatrixGrid.svelte` owns tracks, continuous row bands, sticky layers, collapse geometry, and visual-role typography without branching on semantic kind or flow.
- `DesktopAxisHeader.svelte` supplies category controls or group labels; category accents use the full-width decoration slot for visual columns and the left edge for visual rows.
- `board_matrix_desktop.svelte` connects the projection, header adapters, and unchanged `BoardCell` task interactions. It renders the Table layout.

**List Board Rendering** (`src/ui/board/`, SPEC 0038 and SPEC 0055)
- `board_list.svelte` (`BoardList`) renders the matrix as stacked sections: always on mobile, and on desktop when the board's `layout` is `list`. `shouldUseListRenderer` in `list_layout.ts` makes that choice; platform-only behavior (rail dock, sheets, mobile editors, floating add action) keys off `Platform.isMobile` instead.
- `list_layout.ts` derives the hierarchy (column- or group-dominant from flow direction), task counts, and per-cell folds (`collapsedCells`, List only; Table ignores them).
- `ListSectionHeader.svelte` renders group headings in the list. List cards pass `dense` to `task.svelte` for the one-line card with its inline toolbar.
- CSS classes in the list keep their historical `mobile-*` names.

**Empty Section Collapse** (`board/board_presentation.ts`, SPEC 0065)
- Optional `collapseEmptySections` is a view setting controlled in **View**,
  inherited through the global default view, and captured/applied by saved views.
  Legacy global board defaults migrate to the default view; board values keep
  their existing key. Embeds apply saved views through the same helpers.
- After filtering/grouping, presentation resolves each axis/cell's effective
  `collapsed` and automatic `defaultCollapsed` state. The synthetic ungrouped
  lane stays open. Renderers and embeds consume the same result.
- Manual collapsed ids and `expandedSections` persist only exceptions to the
  current default. `presentBoard` returns normalized fold state; the full board
  saves expired exceptions. Keys distinguish columns, groups, and cells. Missing
  groups from the current grouping count as empty; other groupings retain their
  preferences. Embeds consume the resolved result without writing settings.
- `tasksReadyStore` prevents preference cleanup during an incomplete/failed scan.
  Scan generations reject obsolete reads before cache mutation; an invalid filter
  also suspends cleanup. The shared toggle helper stores only exceptions.

**Task Accent Colors** (`src/ui/board/task_colors.ts`, SPEC 0064)
- `taskColors` is one optional board setting eligible for global board defaults;
  saved views exclude it. Its loader normalizes valid rows and isolates bad
  color data without resetting unrelated settings. Inheritance/pin/reset applies
  to the entire color configuration.
- `settings/task_colors_editor.ts` edits drafts in both the board modal and
  global-defaults editor, using one native labeled `Setting` row with its default
  and mapping controls grouped beneath it, existing path/tag suggestions, and
  the native color-picker interaction.
  The board modal places inheritance beside the source setting's name. Valid
  drafts publish canonical paths/tags/values;
  invalid drafts retain input and block saving.
- `boardDisplayProps` supplies the setting to Table/List and `BoardCell`, which
  resolves an accent per task. Column headings/drop indicators retain column
  colors. File rules beat the deepest ancestor-folder rule; tag rules use
  configured order and the original header, including hidden placement tags.
  Status/Priority read only the selected schema's original-header properties
  and are gated when that schema is None. Separate schema mappings are retained.
- `task.svelte` uses the resolved accent and its existing theme-grey fallback.
  Done cards match normally. `archive_column.svelte` receives no color settings,
  so archive cards stay neutral. No task parser inputs or write paths change.

**Configurable Quick Action** (`src/ui/tasks/quick_action.ts`, SPEC 0071)
- `quickAction` is one optional sparse board setting eligible for global board
  defaults and excluded from saved views. `parseQuickAction` isolates malformed
  subfields and sheds empty configs to `undefined`; `isQuickActionConfigured`
  enables the UI only when at least one field applicable to the active
  `propertySchema` is set (a name alone does not activate it).
- `settings/quick_action_editor.ts` renders the shared compact chip-based
  editor at the end of board settings and global defaults with single-unit
  inheritance, gating Due/Scheduled/Start date chips and Priority on the active
  schema while preserving saved values across schema switches.
- `boardDisplayProps` supplies `quickAction` to Table/List renderers,
  `BoardCell`, `ColumnHeader`, and `task.svelte`. Open cards show a
  `lucide-zap` button (`.card-action-row` in Table, `.dense-toolbar` in List),
  and non-Done columns in Select mode offer it in the bulk menu; Done cards and
  read-only embedded boards (`taskActions === undefined`) omit all controls.
- When no date fields are enabled, triggering Quick action applies immediately
  in one click. When date fields are enabled, `components/QuickActionPopover.svelte`
  (portal-mounted via `quick_action_popover.ts`) opens a one-click date preset
  menu (**Tomorrow**, **In 3 days**, **In 1 week**, **In 1 month**) plus a
  **Pick date…** custom view syncing `In N days` with separate per-field date
  pickers. `taskActions.applyQuickAction` applies `applyQuickActionTransform`
  in one batched per-file surgical header edit, skipping Done tasks and
  unchanged lines.

**Embedded Boards** (`src/ui/embed/`, SPEC 0057)

A `task-list-kanban` code block renders a read-only board in a note. It is a
second board renderer, so it shares everything it can with the full board:

```
board file + global settings, in-scope files
  → boards/board_snapshot.ts      settings ⊕ scope ⊕ parse (no TextFileView, no tasks store)
  → board/board_presentation.ts   filter → matrix → count label (also used by main.svelte)
  → board_matrix_desktop / board_list → headers, BoardCell → task.svelte → TaskSourceRow
    (the board's own components, given no taskActions)
```

- `embed_block.ts` parses the block (`board`, `view`, `filter`, `height`, `layout`).
- `embedded_board_controller.ts` is Obsidian-free: it resolves the board,
  applies the block's `view`/`filter` on top of the board's settings, loads the
  snapshot, and runs `presentBoard`. It debounces refreshes, skips unchanged
  ones, and refreshes at midnight.
- `embedded_board_child.ts` is the `MarkdownRenderChild`: lazy mounting with
  an `IntersectionObserver`, vault/metadata/settings events, and opening the
  board.
- `embedded_board.svelte` only chooses Table or List
  (`shouldEmbedUseListRenderer` in `list_layout.ts`) and passes
  `boardDisplayProps` to the board's own renderer.
- `boards/board_snapshot.ts` resolves settings and scope exactly as a live
  board does and parses with the live parser (`updateMapsFromFile`). Dashboard
  counts (`dashboard/board_stats.ts`) use the same functions. Embeds load
  through the plugin-wide `createBoardSnapshotCache` (16 boards), so embeds of
  one board share a parse.

**Read-only mode.** Embeds have no `taskActions`. Every component they render
(`board_matrix_desktop`, `board_list`, `DesktopAxisHeader`,
`ListSectionHeader`, `ColumnHeader`, `BoardCell`, `task.svelte`,
`TaskSourceRow`) renders read-only when `taskActions` is undefined: collapse
glyphs stay but don't toggle, and there are no editors, menus, drag and drop,
drop targets, selection, or creation controls. Cards call
`onOpenCard` instead. The embed never writes: it has no vault write path and only
reads settings, through a read-only store.

**Keeping the two renderers in step:**
- Visual changes to the board's components reach embeds automatically.
- A new button, menu, editor, or drop target in one of the components above
  must be hidden when `taskActions` is undefined, or embeds show a control
  that can't work.
- Rules for which tasks show and where go in `board_presentation.ts`, never
  inline in `main.svelte`.
- Display settings passed to the renderers as props come from
  `boardDisplayProps` in `board_presentation.ts`, which both `main.svelte` and
  `embedded_board.svelte` spread. Add new ones there.
- A new input to the task parser must be passed from both the tasks store and
  `board_snapshot.ts`.
- Styles must not assume the `.task-list-kanban-view` container, and headings
  must hold up inside a note's `.markdown-rendered`.
- Check display changes in `test-vault/obsidian-plugin-dev/Embedded Boards.md`
  as well as on a board.

**Board-wide task folding** (`board/task_folding.ts`, SPEC 0075): `main.svelte`
provides a board-local, non-replaying command channel through Svelte context.
The task-count bar's independent Fold all / Unfold all commands update each
mounted card's existing local `folded` value. Cards unsubscribe on destruction;
new cards start unfolded. No board setting, parser input, or display prop is
added. Embeds have no toolbar or command provider and remain read-only.

**Multiple Sort Orders** (`parsing/properties/comparators.ts`, `board/board_matrix.ts`, `components/SortOrderEditor.svelte`, SPEC 0076):
- `sortOrders: SortOrderCriterion[]` is a board-local setting (`SETTING_DESCRIPTORS.sortOrders`) included in `PRESENTATION_SETTING_KEYS` and `SavedView.sort` (`{ orders }`). Legacy `columnOrderMode`/`sortProperty`/`sortDirection` overrides and single-sort saved views migrate at parse time; `resolveSortOrders` preserves backward compatibility for callers passing legacy fields.
- `deriveBoardMatrix` splits `sortOrders` around `Manual` (`splitSortOrdersAtManual`): criteria before `Manual` partition each cell into contiguous reorder bounds (`BoardCell.manualBounds`, `isBoundedManualSort`), while criteria after `Manual` plus implicit file order sort the unpinned tail within each bound. `ManualOrderStore` keeps its existing per-cell shape.
- `BoardCell.svelte` reads `cell.manualBounds` so mouse and touch `dropZone` checks refuse out-of-bound reorder drops, scope `reorderTask` to the dragged card's bound, and toggle `.in-reorder-bound` / `.out-of-reorder-bound` during drag only.
- One shared `SortOrderEditor.svelte` component powers both `view_editor.svelte` (`allowEmpty: false`, with active schema/Dataview keys) and `GlobalSettingsTab.renderGlobalSavedViews` (`allowEmpty: true`, `availableSortKeys: []`). Embedded boards render the sorted matrix read-only through `board_presentation.ts` with no drag or pin controls.

**Task Management** (`src/ui/tasks/`)
- `task.ts`: `Task`, the card type components use, with display and serialization
- `task_tree.ts`, `task_reading.ts`, `task_cards.ts`: the task tree and what each board derives from it (below)
- `markdown_source.ts`: Source-positioned Markdown item/block parsing, reversible container indentation, and legacy-break conversion limited to text-edit drafts
- `store.ts`: Reactive task store with file system integration
- `actions.ts`: Task manipulation operations (move, done, cancel/restore, archive, delete)

**Task Tree and Derivations** (`src/ui/tasks/`, SPEC 0069)

> The model is what the Markdown says. Everything that mentions a board is
> derived from it.

```
file rows
  → buildSourceTree      SourceBlockNode rows (render and write), each task's visibility
  → buildTaskForest      TaskForest: TaskNode / NoteNode, line facts and parent links only
  → deriveCards          the board's CardPolicy: which nodes are cards, and each card's scope
  → new Task(...)        reads its line (task_reading) and follows its scope
```

- **Model** (`task_tree.ts`): every task line is a `TaskNode` (row, raw line,
  status marker, text, tags, block link, parent, nested items); other list
  items are `NoteNode`s. No board setting touches it. It is a fresh,
  read-only parse each time: writes edit lines, then the file is parsed
  again. `enclosingTask` finds the task an item sits under, through notes.
  Node ids use the card id formula (text + path + row), so a card's id is its
  node's id.
- **Reading** (`task_reading.ts`): pure functions of a line's facts and the
  board's settings. `taskVisibility` (visible, ignored, archived),
  `readTaskLine` (done, properties), and `placeTaskLine` (the matched column,
  the column the line places the task in, and the column its tags name).
  Placement is one pass over the board's columns in board order, so a `[ ]`
  status column listed before a tag column wins over that tag.
- **Cards** (`task_cards.ts`): a `CardPolicy` is the only code that reads
  nested mode. `parentOf` names the task a node sits under on the board (the
  nearest enclosing task that isn't ignored); `isCard` says which visible or
  archived nodes are cards; `coverage` says how far a card's preview,
  progress, and filters reach: `subtree` (all nested items and the task's
  continuation lines), `own` (nested items that are not cards of their own),
  `pointers` (every nested item, but a nested card keeps only its own line,
  with nothing under it), or `line` (the first line alone). The policy asks a
  `CardBoard` (`cardBoardFromSourceTree` in `tasks.ts`) for each node's
  visibility, whether it is cancelled, and its column.

  | Policy | Card | Preview | Progress | Filters |
  |---|---|---|---|---|
  | Nested off | every task | `own` | `subtree` | `line` |
  | Nested on | no placing parent, or a column other than its parent's (SPEC 0070) | `pointers` | `pointers` | `pointers` |

  Columns come from `taskColumn` in `task_reading.ts`. A top-level task is
  placed as always (including exact `matchFile` matching for file columns, SPEC 0073). A subtask takes its parent's column unless its own line
  places it elsewhere; done and cancelled subtasks, an open `[ ]` status, and
  the parent's file never place one. `deriveCards` resolves parents first and memoizes each
  node's column. It gives each card a `CardScope`: the coverage, the nested
  rows that are cards of their own with their columns (`separateCards`), and,
  for a nested card, its parent and the parent's column. The board derives
  visible cards and the archive archived ones. `Task` applies the scope
  through `coveredSourceNodes` in `previewSourceChildren`, `subtaskProgress`,
  `searchedSourceChildren`, and `searchedContinuation`; filters read the last
  two. Preview rows that are cards of their own render as faded pointer rows
  (`Task.pointerColumn`).
- **Subtask drops** (`subtask_drops.ts`, SPEC 0070): which board columns a
  moved card or a subtask row can be dropped on, and whether a moved card
  reattaches (loses the signal it moved by), moves, or is refused (including
  other file columns, SPEC 0073). Cards pass
  their refused columns in `DraggingData`; rows pass a `canDropOnColumn`
  check in `subtaskDraggingStore`, so board cells need no column logic.
  `actions.ts` writes the drops (`editTaskColumns`, `moveSourceRowToColumn`)
  with the same `changeColumnTransform` as any column change.
- **File columns and drop planning** (`columns/definitions.ts`, `board/drop_plan.ts`, `tasks/actions.ts`, SPEC 0073): a column with `matchMode: "file"` matches open tasks by exact vault-relative `matchFile` path. Moving tasks into a file column (via drag, task/bulk menu, Advance, or diagonal swimlane drop) moves the complete Markdown block to that file through `actions.ts`'s shared `moveEntriesToFile` path, and task creation (`BoardCell`, `NewTaskControls`, `create_card_modal.ts`) locks directly onto that file. `deriveDropPlan` enforces column-wins and refuses conflicting cross-lane drops whenever columns and swimlanes share a single-valued axis (`file × file`, `priority × priority`, `status × status`). `BoardContext` exposes `columnDefinitions` so cells and collapsed group headers evaluate the same drop rules.
- **File-column Header destinations and Header grouping** (SPEC 0077): File columns retain `matchMode: "file"` and gain optional `matchHeading: { level, text }`; malformed restrictions remain an invalid sentinel rather than silently matching the whole file. `parsing/headings.ts` owns exact identities/selector parsing; `markdown_source.ts` captures document headings and each item's nearest preceding heading in its existing AST pass, and `TaskNode` retains this board-independent fact. Every heading, regardless of depth, ends the preceding flat section. `heading_sections.ts` inserts root blocks into exact sections or preambles and creates missing headings only on explicit writes. Reading, snapshots, dashboard counts, and archives share those source facts through the forest cache. `heading_placement.ts` validates final placement with the normal matcher.
  - `actions.ts` extends File-column moves with complete-span same-file atomic relocation and destination-first cross-file writes, duplicate occurrence retention/first selection, nested-card restrictions, and exact snapshot validation before source removal. `source_line_editor.ts` can preserve already-planned mixed line endings and require exact full-file contents for structural moves. No document serialization or automatic empty-heading cleanup occurs.
  - Header groups use `(file path, exact heading)` or a file-qualified preamble sentinel, encoded in stable namespaced IDs. `drop_plan.ts` combines file/section restrictions and refuses conflicting cross-lane targets, while `cell_creation.ts`, `NewTaskControls`, mobile sessions, and Add card share fixed destination semantics. Embeds render the same matching and grouping with no task actions or write controls.
- **Relative-date columns** (`columns/definitions.ts`, `filters/date_filter.ts`, `tasks/task_reading.ts`, `tasks/column_change.ts`, `board/drop_plan.ts`, SPEC 0074): a column with `matchMode: "date"` matches `due`, `scheduled`, or `start` dates against signed local-calendar-day bounds `matchDateRule: { minDays?, maxDays? }` (inclusive) when `propertySchema` is Tasks Plugin or Dataview. Moving or creating a task writes the beginning of the range (`today + minDays`, or `today + maxDays` for open-past ranges like Overdue `≤ -1`); completing/archiving preserves dates, and settings edits skip `column_rename_migration`. `deriveDropPlan` + `updateSwimlaneProperty` allow `date × date` cross-lane drops into dates inside the range (preserving the lane's exact date) while refusing out-of-range lanes. Local-midnight rollover runs through `createTodayStore` in `text_view.ts`, `boardParseKey` day keys + `embedded_board_controller.ts` for embeds, and `board_stats.ts` for dashboard counts.

**Changing board behavior:** a new way to show tasks (roll-ups, a tree
view) is a new policy or derivation, not a change to the tree or to `Task`. A new line fact every reader agrees on goes
in the tree; anything that needs a board setting to read goes in
`task_reading.ts`. `src/ui/tasks/tests/task_tree.tests.ts` pins each card's
column, preview, progress, and filter matches for both policies; a change
that moves them is a behavior change and needs a spec.

**Parsing Layer** (`src/parsing/`)
- `frontmatter.ts`: Shared YAML frontmatter extraction used by both board frontmatter (`kanban_frontmatter.ts`) and note-tag reading (`tags/note_tags.ts`).
- `text_literals/`: Shared case-sensitive token matching, validation, and surgical text edits for column placement and swimlanes. Task parsing retains original content for lane matching; card rendering keeps matched text literals visible in task descriptions.
- `kebab/`: String normalization utilities for consistent naming
- `tags/`: Tag extraction (`tags.ts`, with `(?<!-)` so `-#tag` is not parsed as a tag) and note-level frontmatter tag inheritance (`note_tags.ts`, SPEC 0067). When `inheritNoteTags` is enabled (an inheritable parse setting in `PARSE_SETTING_KEYS`, `getMarkerSettings`, and `archiveResetKey`), `updateMapsFromFile` and `ArchivePageReader` read the file's frontmatter `tags`/`tag` once per file and compute effective tags (line tags + uncancelled note tags) in `task_reading.ts` and `Task`. Surgical write paths (`column_change.ts`, `actions.ts`, `archive_reader.ts`, `task_line_builder.ts`, `quick_action.ts`, `column_rename_migration.ts`) apply the write rule so removing a note tag writes `-#tag` and adding one clears `-#tag` without editing note frontmatter. Non-placing note tags render on cards identically to ordinary tags (inline when Consolidate tags is off, in `.task-tags` when on).

**Configuration** (`src/ui/settings/`)
- Settings store with reactive updates
- Column management and color configuration
- Scope and filtering preferences

### Data Flow

```
Obsidian Files → File System Events → Task Parsing → Reactive Stores → Svelte UI
                     ↓                                    ↑
                 Task Actions ← User Interactions ← UI Components
```

**File Monitoring**: The plugin watches for file changes using Obsidian's vault events and automatically updates the task store when markdown files are modified.

**Task Parsing**: `mdast-util-from-markdown` supplies Markdown list-item and block positions. The existing task-header parser recognizes supported checkbox/status markers only within real list items; code, YAML, HTML blocks, and blockquotes do not create task cards. Source spans and continuation bodies are retained in both nested-task modes; the board's card policy decides which tasks are cards and what each covers (see Task Tree and Derivations). Tags, placement, and properties remain tied to the task's first source line.

**State Management**: Svelte stores provide reactive state management, automatically updating the UI when tasks or settings change.

**Bidirectional Sync**: Changes made in the kanban UI are serialized back to the original markdown files, maintaining consistency between the kanban view and file content.

**Write Paths**: Actions preserve raw Markdown rather than serializing the display model:
- Header changes (`editTaskSourceRows` / `editTasks`) transform only the selected raw header. Columns, status, dates, priority, and tag/text/property swimlane changes preserve the continuation body.
- Text edits use validated source-range replacements. An editor captures only its rendered block's editable span and exact source when opened; the write rejects stale content even when a body-only edit leaves the task ID unchanged. Replacements use `Vault.process` where available, preserve the file's line-ending convention, and skip unchanged saves. Mobile parent-text/date edits are combined in one replacement.
- Structural actions use complete Markdown item/block spans, including blank-separated paragraphs and code. Moves coalesce selected ancestor/descendant spans, write the destination before deleting the source, and validate the source again before removal. Row-based structural helpers preserve BOM and line-ending conventions.

The Markdown AST supplies positions only; it is never serialized back to the vault. Legacy `<br />` conversion occurs only in text-edit drafts and is persisted by saving that edit. Indexing, rendering, and header-only actions do not migrate files. Archive scans share the same source parsing and cache at most one file's syntax positions while retaining paginated Task objects.

**Item Editing**: Preview and editing share `editableMarkdownSource`: a list
item's leading paragraph/block is editable separately from its descendants
and later blocks. The parent editor restores its managed task wrapper;
nested item editors expose their own list/checkbox markers through
`markdownBlock` and write them literally through `replaceMarkdownBlock`.
Desktop fields share `MarkdownBodyEditor`; mobile fields share
`MobileEditorSheet`, with the parent wrapper adding date controls.
`TaskSourceRows` renders the card's `Task.previewSourceChildren`, which its
card scope covers. With nested mode on that is every nested node. With it
off, nested tasks are their own cards, so each non-ignored nested task is left
out with its subtree (SPEC 0061); raw and ignored-status rows stay. This is
display only: row actions and writes use `sourceChildren`, and filters use
`searchedSourceChildren`. The archive column previews the same children. A generated outer list wrapper is unwrapped
because the row supplies its own marker; inner Markdown retains its formatting.

### Key Design Patterns

- **Observer Pattern**: File system events trigger task store updates
- **Brand Types**: Type-safe string validation for markers and identifiers
- **Reactive Stores**: Svelte-based state management for UI consistency
- **Command Pattern**: Task actions encapsulate operations for undo/redo support
