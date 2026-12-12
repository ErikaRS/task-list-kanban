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
- Optional `collapseEmptySections` is a board setting inherited through global
  board defaults, with a Display toggle in the shared settings editor.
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

**Task Management** (`src/ui/tasks/`)
- `task.ts`: Core Task model with parsing and serialization
- `markdown_source.ts`: Source-positioned Markdown item/block parsing, reversible container indentation, and legacy-break conversion limited to text-edit drafts
- `store.ts`: Reactive task store with file system integration
- `actions.ts`: Task manipulation operations (move, done, cancel/restore, archive, delete)

**Parsing Layer** (`src/parsing/`)
- `text_literals/`: Shared case-sensitive token matching, validation, and surgical text edits for column placement and swimlanes. Task parsing retains original content for lane matching; card rendering keeps matched text literals visible in task descriptions.
- `kebab/`: String normalization utilities for consistent naming
- `tags/`: Tag extraction and processing from task content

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

**Task Parsing**: `mdast-util-from-markdown` supplies Markdown list-item and block positions. The existing task-header parser recognizes supported checkbox/status markers only within real list items; code, YAML, HTML blocks, and blockquotes do not create task cards. Source spans and continuation bodies are retained in both nested-task modes. The setting controls card extraction and descendant filter behavior. Tags, placement, and properties remain tied to the task's first source line.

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
`TaskSourceRows` renders the card's `Task.previewSourceChildren`. With nested
mode on that is every nested node. With it off, nested tasks are their own
cards, so `withoutSeparateCardNodes` leaves out each non-ignored nested task
and its subtree (SPEC 0061); raw and ignored-status rows stay. This is display
only: row actions, writes, and filters still use `sourceChildren`. The archive
column previews the same children. A generated outer list wrapper is unwrapped
because the row supplies its own marker; inner Markdown retains its formatting.

With nested tasks as subtasks (SPEC 0069), the parser lets nested tasks whose
own line places them in a column other than their nearest owning card's column
through as cards with a `parentTask` link; the card the subtask left records it
in `detachedSubtaskRows`. The parent card previews those rows via
`withoutDetachedSubtreeNodes` as read-only pointer rows (`TaskSourceRow`'s
`movedLabel`), or drops them with their subtree under the card's Hide moved
filter. A detached card previews without its subtree
(`includeDescendantsInFilters` off). Writes never change: moving the parent
still moves the subtask's lines, and the column move rewrites only the
subtask's own placement info. Moving a subtask into its parent's column
removes that info instead of writing the parent's tag (`subtaskTargetColumn`),
so the subtask follows the parent again.

### Key Design Patterns

- **Observer Pattern**: File system events trigger task store updates
- **Brand Types**: Type-safe string validation for markers and identifiers
- **Reactive Stores**: Svelte-based state management for UI consistency
- **Command Pattern**: Task actions encapsulate operations for undo/redo support
