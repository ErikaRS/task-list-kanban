Status: COMPLETE
Implemented: 2026-12-13

# SPEC 0067: Apply Note Tags to Tasks

## Feature Request Summary

Refs [#24](https://github.com/ErikaRS/task-list-kanban/issues/24).

A note can carry a tag in its `tags` property (for example `tags: [hass]`)
while the checklist items inside it carry no tags of their own. Today a board
whose filter is `#hass` shows none of those tasks, because the board reads
tags only from the task line. The reporter confirmed that "note tag" means the
note's `tags` property, not a tag written anywhere in the note body.

When the issue was filed, columns were tags, so filtering by a tag and
placing tasks in a column were close to the same thing. This spec covers both.

This spec adds one board setting. When it is on, each tag in a note's `tags`
property is treated exactly like a tag written on every task in that note.
Columns, swimlanes, filters, colors, and every other tag-based behavior use
it with no special precedence. The only difference is in how the board
writes:

- When the board would remove a tag that the note supplies, it writes `-#tag`
  on the task instead. That marker cancels the note tag for that task.
- When the board would add a tag that the note supplies, it removes the
  task's `-#tag` marker instead of writing `#tag`.

When the setting is off (the default), only tags on the task line count, as
today.

## User Requirements

1. A board setting, **Apply note tags to tasks**, off by default.
2. When it is on, every task in a note behaves exactly as if each tag from
   that note's `tags` property were written on the task line. No board
   feature ranks task-line tags above note tags or below them.
3. A task cancels one note tag by carrying `-#tag` (for example `-#doing`).
   A cancelled note tag doesn't apply to that task anywhere.
4. When a board action would remove a tag that the note supplies, the board
   writes `-#tag` instead. When it would add one, the board removes `-#tag`
   instead of writing `#tag`. The board never edits the note's `tags`
   property.
5. When the setting is off, boards behave exactly as they do today, and
   `-#tag` text is ordinary task text.
6. Changing a note's `tags` property updates the board the same way editing a
   task line does.
7. Embedded boards, dashboard counts, and the archive column parse tasks the
   same way as the board.

## High-Level Design

### Which tags are note tags

Note tags come only from the note's YAML frontmatter `tags` property. The
legacy `tag` key also counts, because Obsidian accepts it too. Tags written in
the note body are not note tags. A body tag still counts for the line it's on
(for example a tag on a task line, or in a task's continuation or subtasks for
filters), as today. It just isn't applied to every other task in the note.

The value is read the way Obsidian reads it:

- A YAML list (`tags: [a, b]` or a block list) or a string. A string is split
  on commas and whitespace.
- A leading `#` on any entry is dropped.
- Entries that aren't valid tags (`isValidTag`) are ignored. Nested tags such
  as `project/hass` are kept whole.
- Malformed YAML, no frontmatter, or an unclosed frontmatter block gives no
  note tags and no error.

The parser reads the frontmatter from the file contents it already loads in
`updateMapsFromFile`, not from `metadataCache`. The note tags are then always
read from the same text as the tasks, and dashboard counts, the archive
reader, and embeds get them through the same path.

### Effective tags

A task's **effective tags** are its line tags plus the note's tags, minus any
note tags it cancels with `-#tag`, deduplicated case-insensitively. Note tags
are treated as if they were written at the end of the task line. Order only
matters where today's code already takes the first matching tag (tag
swimlanes with no include list).

Every place that reads a task's tags today reads its effective tags instead:

| Area | Behavior |
| --- | --- |
| Column placement | Effective tags go into the existing column resolution (`resolveMatchedColumnDefinition`), so "whichever applies first" is unchanged. |
| `#done` and `#archived` | Act like any tag. A note tagged `done` puts its unchecked tasks in Done, and a note tagged `archived` archives its tasks. |
| Filters (`#tag`, `-#tag`, OR groups) | Match effective tags. |
| Filter and settings tag suggestions | Include note tags. |
| Excluded task tags | A note tag on the excluded list hides every task in that note that doesn't cancel it. |
| Tag accent colors (SPEC 0064) | Match effective tags in the configured rule order. |
| Group by tag / tag-prefix swimlanes | Resolve from effective tags, with the include-list order as today. |
| Placement tags hidden from cards and `tags` | A note tag that places the task is left out of `tags`, the same way a line placement tag is today. |

### Opt-out markers

`-#tag` on a task line means "this task doesn't get `tag` from its note". It
uses the same syntax as filter negation in the filter bar.

- A marker only counts when the setting is on and the note's `tags` property
  has that tag (compared case-insensitively). Otherwise it is ordinary task
  text. The board never deletes a marker on its own, so a marker left after
  the note drops the tag stays visible as text, and the user can delete it.
- Markers are detected, added, and removed with the text-literal helpers
  (`createTextLiteralMatcher`, `addTextLiteral`, `removeTextLiteral` in
  `src/parsing/text_literals/`). Their left boundary (whitespace, `(`, `[`,
  quotes) already keeps a `#doing` text-match column from matching inside
  `-#doing`, and their right boundary keeps `-#doing` from matching
  `-#doing/sub`.
- Users can type markers by hand.
- On cards, active markers are hidden from the card preview, as placement tags
  are, while staying visible in the plain-Markdown editor (consistent with
  placement tags after SPEC 0056) so users can also add or delete `-#tag`
  directly.

**Tag parsing change.** `tagsRegex` in `src/parsing/tags/tags.ts` matches `#`
with nothing required on its left, so today `-#doing` is read as the tag
`doing`. That would undo the marker. Add a `(?<!-)` lookbehind so a `#` right
after `-` doesn't start a tag. The change applies whether or not the setting is
on, matching Obsidian's own tag parsing (confirmed by the owner on #24). The
compatibility cost is small: a task that today relies on `-#doing` counting as
`#doing` stops matching.

### The write rule

Every board action that changes a task's tags goes through one rule, applied
per tag `T`. "Note tag" means `T` is in the note's `tags` property and the
setting is on.

| Action | `T` is not a note tag | `T` is a note tag |
| --- | --- | --- |
| Remove `T` | Remove `#T` from the line (today). | Remove `#T` from the line if it's there, and add `-#T`. |
| Add `T` | Add `#T` to the line (today). | Remove `-#T` if it's there. Write no `#T`. |

The rule applies wherever the board removes or adds a tag today. That covers
more than tag columns, because the board removes a placement tag whenever a
card leaves a tag-placed column:

- Column moves (`changeColumnTransform` / `replacePlacementTags`), including
  subtask drops and column rename migrations (`column_rename_migration.ts`).
  Leaving a column removes the tags that placed the card there. Entering a tag
  column adds its placement tag. The target can be a tag, text, status, or
  priority column, Done, or Uncategorized.
- Swimlane moves (`updateSwimlaneTag` -> `replacePlacementTags`).
- Archiving and unarchiving with the `#archived` tag (`archiveTransform`,
  `ArchivePageReader.restore`).
- `#done` placement tags, Quick Action tag writes (`applyQuickActionTransform`),
  and any other tag write a card action makes.
- New tasks (`buildNewTaskLine`, SPEC 0049 lane inheritance, and column
  placement for a new task): a tag the destination note supplies isn't written,
  and a note tag that would place the task in the wrong column is cancelled
  with `-#tag`.

Today's rules for which tags get removed or added don't change. In particular,
the board still removes only the tags that placed the card in its column. A
note tag that matches some other column is left alone, just as a line tag
would be.

Example, in a note with `tags: [doing]` and a task `- [ ] Fix sensor`.
Backlog is a tag column and Review is a status column (`/`):

| Action | Task line afterward | Column |
| --- | --- | --- |
| (start) | `- [ ] Fix sensor` | Doing |
| Drag to Backlog | `- [ ] Fix sensor -#doing #backlog` | Backlog |
| Drag to Doing | `- [ ] Fix sensor` | Doing |
| Drag to Uncategorized | `- [ ] Fix sensor -#doing` | Uncategorized |
| Drag to Doing | `- [ ] Fix sensor` | Doing |
| Drag to Review | `- [/] Fix sensor -#doing` | Review |

The same rule in a swimlane board grouped by tag, in a note with
`tags: [hass]`:

| Action | Task line afterward | Lane |
| --- | --- | --- |
| (start) | `- [ ] Fix sensor` | hass |
| Drag to home | `- [ ] Fix sensor -#hass #home` | home |
| Drag to hass | `- [ ] Fix sensor` | hass |
| Drag to Unassigned | `- [ ] Fix sensor -#hass` | Unassigned |

## Detailed Behavior

### Setting

- Key: `inheritNoteTags?: boolean`, default `false`.
- Placement: board settings modal, **Task properties** section, right below
  **Treat nested tasks as subtasks**. The section description becomes "Property
  parsing, card property display, note tags, and nested task behavior."
- Name: **Apply note tags to tasks**.
- Description: "Treat tags in a note's tags property as if they were on every
  task in that note. Add -#tag to a task to cancel one note tag. Moving a card
  writes -#tag instead of editing the note."
- Can be set in global board defaults (add it to the global defaults key
  list) and gets the usual override chip. Saved views leave it out, because it
  changes parsing rather than display.
- It is a parse setting. Add it to `PARSE_SETTING_KEYS` in
  `boards/board_snapshot.ts`, to `getMarkerSettings` in `tasks/tasks.ts`, and
  to `archiveResetKey` in `main.svelte`. Toggling it re-parses the board.

### Parsing

- `updateMapsFromFile` reads the note tags once per file when the setting is
  on and passes them in the parse context (`noteTags: ReadonlySet<string>`).
  When the setting is off it passes an empty set and doesn't parse YAML.
- For each task, active markers are found first, then effective tags are
  built from line tags and the uncancelled note tags.
- `buildSourceTree` uses effective tags for **Excluded task tags**, and
  archive detection (`isArchivedTaskString`) checks effective tags for
  `archived`, so the main board and the archive reader agree.
- `Task` runs its existing tag loop (done, placement, consolidation) over
  effective tags. It records which placing tags came from the note, so its
  write paths can apply the write rule.
- Every task in the note gets the note tags, nested tasks and subtasks
  included. Descendant tag matching in filters already merges the parent
  card's `tags`, so the parent's note tags count once.
- Task IDs don't change. They come from content, path, and row.

### Task model

| Accessor | Contents |
| --- | --- |
| `lineTags` | Tags written on the task line (today's `_tags` source) |
| `noteTags` | The note's tags, from the parse context |
| `cancelledNoteTags` | Note tags with an active `-#tag` marker on the line |
| `effectiveTags` | Effective tags (line + uncancelled note tags) before placement stripping |
| `tags` | Effective tags, minus placing tags, as today |

`serialise`, `replaceTag`, and all surgical write paths write line tags and
markers only, through the write rule, so a note tag never lands in a task line,
even with **Consolidate tags** on.

### Card display

Note tags display identically to ordinary task tags — no special styling,
tooltip, or separate footer rules (owner decision on #24):

- Non-placing note tags appear inline at the end of the card preview when
  **Consolidate tags** is off, and in the `.task-tags` footer when
  **Consolidate tags** is on.
- A note tag that placed the card isn't shown, matching how line placement tags
  are hidden.
- **Excluded tags** (the display setting) hides note tags the same way as line
  tags in both inline and consolidated modes.
- Note tags are never injected into the raw Markdown editor or saved onto the
  task line. To opt a task out, drag the card or add `-#tag` in the editor.

### Updates

- Editing a note's frontmatter changes the file, so the existing vault
  `modify` handler re-parses it. No new event wiring is needed.
- Embedded boards and dashboard counts already re-parse on file changes and on
  changes to `PARSE_SETTING_KEYS`.

**Embedded board impact:** a new task-parser input passed by both the tasks
store and `board_snapshot.ts` through `getMarkerSettings` and
`PARSE_SETTING_KEYS`. The write rule only runs through `taskActions`, which
embeds don't have. Note tags render through `task.svelte`, so embeds show them
read-only identically to line tags. No new controls.

## Implementation Plan

### Phase 1: Note tags for filters, exclusion, and colors ✅ COMPLETE

**Goal:** Turning on the setting makes tasks in a `tags: [hass]` note match a
`tag:hass` filter.

1. ✅ Add `getNoteTagsFromContents(contents)` in `src/parsing/tags/note_tags.ts`,
   sharing frontmatter extraction via `src/parsing/frontmatter.ts` with
   `kanban_frontmatter.ts`.
2. ✅ Add the `inheritNoteTags` setting to the schema, defaults, global defaults
   keys, `PARSE_SETTING_KEYS`, `getMarkerSettings`, `archiveResetKey`, and the
   Task properties section UI (plus settings column-tag suggestions).
3. ✅ Pass `noteTags` through the parse context. Add `lineTags`, `noteTags`,
   `cancelledNoteTags`, and `effectiveTags` to `Task`, with `tags` returning
   non-placing effective tags and `task_colors.ts` reading `effectiveTags`.
   Keep `serialise` and surgical writes from ever writing note tags to lines.
4. ✅ Apply note tags in `taskVisibility` (used by `buildSourceTree` for
   `excludedTaskTags` and archive detection).
5. ✅ Unit tests (verified with Vitest):
   - Parser: list form, string form with commas and spaces, `#` prefixes, the
     `tag` key, nested tags, invalid entries, no frontmatter, unclosed/malformed YAML.
   - `Task`: `tags` is line + note tags with case-insensitive dedupe;
     `serialise` writes no note tag with Consolidate tags on or off.
   - `updateMapsFromFile`: note tag on excluded list hides tasks; filter matches
     through note tag; setting off ignores note tags.
   - `task_colors.ts`: tag colors match note tags and respect `-#tag`.
   - `embedded_board_controller.tests.ts`: embedded board snapshot applies `inheritNoteTags`.
6. ✅ Test vault: added `test-vault/obsidian-plugin-dev/note-tags/` (`Hass.md`,
   `Doing.md`, `Kanban-Note-Tags.md`, `Embedded-Note-Tags.md`).
7. Manual checks (confirmed by owner on 2026-12-13):
   - [x] Setting off: `tag:hass` filter shows no tasks from the tagged note.
   - [x] Setting on: `tag:hass` filter shows them. `-tag:hass` hides them.
   - [x] `hass` appears in filter tag suggestions.
   - [x] Editing the note's `tags` property updates the board without
     reopening it.
   - [x] With Consolidate tags on, editing a card doesn't write `#hass` into
     the task line.
   - [x] An embedded board of this board with a `tag:hass` filter shows the same
     tasks.

**Deliverable:** Tag filters, excluded task tags, tag colors, and dashboard
counts see note tags.

**Implemented by:** [62e4288](https://github.com/ErikaRS/task-list-kanban/commit/62e4288)

### Phase 2: Note tags in columns, with the write rule ✅ COMPLETE

**Goal:** A `tags: [doing]` note puts its tasks in Doing, and each card can
still be dragged to any column.

1. ✅ Marker syntax `-#tag` confirmed by owner on #24 (Obsidian does not parse
   `-#tag` as a tag).
2. ✅ Add the `(?<!-)` lookbehind to `tagsRegex`.
3. ✅ Parse active `-#tag` markers case-insensitively with text-literal
   boundaries in `src/parsing/tags/note_tags.ts`. Add `cancelledNoteTags` to
   `Task`. Hide active markers from card preview (`task.content`) and round-trip
   them in `serialise`.
4. ✅ Run `task_reading.ts` (`effectiveTaskLineFacts`, `taskVisibility`,
   `isArchivedTaskString`), `tasks.ts` (`cardBoardFromSourceTree`), `Task`, and
   `ArchivePageReader` over effective tags so note tags drive column placement,
   `#done`, and `#archived`.
5. ✅ Apply the write rule in `column_change.ts` (`replacePlacementTags`,
   `changeColumnTransform`, `archiveTransform`), `ArchivePageReader.restore`,
   `task_line_builder.ts`, `quick_action.ts`, and `column_rename_migration.ts`.
6. ✅ Unit tests (verified with Vitest):
   - `tagsRegex`: `-#doing` isn't a tag; `#doing` and `x #doing` still are.
   - Write rule: each cell of the write-rule table, including a tag that is
     both on the line and in the note.
   - Column moves: each row of the column example, including the status
     column, Uncategorized, and name-matched camelCase note tags.
   - Note tags `done` and `archived` place tasks in Done and the archive, and
     moving out / restoring writes `-#done` or `-#archived`.
   - A marker cancels a note tag for placement, filters, and excluded task
     tags. A marker for a tag the note doesn't have stays plain text.
   - `serialise` round-trips a line with a marker and a block link unchanged.
   - Column rename migration writes `-#old #new` for note-tag-placed tasks.
7. Manual checks (confirmed by owner on 2026-12-13):
   - [x] Setting on: tasks in the `tags: doing` note appear in Doing.
   - [x] Drag one to Backlog: the line gets `-#doing #backlog`.
   - [x] Drag it back to Doing: both are removed and nothing is added.
   - [x] Drag it to Review: the status changes and the line gets `-#doing`.
   - [x] Drag it to Uncategorized, then back to Doing: `-#doing` is written,
     then removed.
   - [x] The card preview never shows `-#doing`, and the raw Markdown editor
     keeps it on save.
   - [x] Remove `doing` from the note: a task with `-#doing` shows the marker
     as plain text.
   - [x] Setting off: tasks stay Uncategorized and `-#doing` is plain text.

**Deliverable:** Note tags place tasks in columns exactly like line tags, and
every drag lands where it was dropped without touching the note's properties.

**Implemented by:** [62e4288](https://github.com/ErikaRS/task-list-kanban/commit/62e4288), [457b275](https://github.com/ErikaRS/task-list-kanban/commit/457b275)

### Phase 3: Note tags in tag swimlanes ✅ COMPLETE

**Goal:** Group by tag puts tasks into lanes by their note tags, and dragging
between lanes writes markers instead of editing the note.

1. ✅ Lane bucket discovery and `resolveTaskGroupTag` use `task.tags`
   (effective non-placing tags).
2. ✅ Apply the write rule in `actions.ts` (`updateSwimlaneTag` ->
   `replacePlacementTags`) and in new-task lane inheritance (`createTask` ->
   `buildNewTaskLine`).
3. ✅ Unit tests (verified with Vitest): each row of the swimlane example, the
   include-list note-tag-over-line-tag drag case, and new-task creation in a
   tagged note.
4. Manual checks (confirmed by owner on 2026-12-13):
   - [x] Group by tag shows a `hass` lane holding the untagged tasks.
   - [x] Drag one to `home`: the line gets `-#hass #home`.
   - [x] Drag it back: both are removed.
   - [x] Drag it to Unassigned: the line gets `-#hass`.
   - [x] Add a task in the `hass` lane of a board whose default destination
     is the `hass` note: no `#hass` is written.

**Deliverable:** Tag lanes treat note tags like line tags, and every drag
lands where it was dropped.

**Implemented by:** [62e4288](https://github.com/ErikaRS/task-list-kanban/commit/62e4288), [457b275](https://github.com/ErikaRS/task-list-kanban/commit/457b275)

### Phase 4: Show note tags on cards ✅ COMPLETE

**Goal:** Users can see note tags on cards the exact same way line tags display
today.

1. ✅ Render non-placing note tags inline when **Consolidate tags** is off and
   in `.task-tags` when **Consolidate tags** is on, with ordinary tag styling
   and **Excluded tags** filtering (`task.svelte`).
2. ✅ Component test (verified with Vitest): inline preview, excluded tags,
   consolidated footer, and raw editor save without leaking note tags.
3. Manual checks (confirmed by owner on 2026-12-13):
   - [x] A card in a `hass` note shows `#hass` inline (Consolidate tags off)
     or in the tag footer (Consolidate tags on), desktop and mobile list.
   - [x] A card placed in Doing by its note doesn't show `#doing`.
   - [x] Adding `hass` to Excluded tags hides it.
   - [x] The embedded board shows the same card tags, read-only.

**Deliverable:** Note tags display identically to ordinary task tags across
boards and embeds.

**Implemented by:** [62e4288](https://github.com/ErikaRS/task-list-kanban/commit/62e4288), [82f0b19](https://github.com/ErikaRS/task-list-kanban/commit/82f0b19)

## Resolved Questions

1. **Marker syntax.** Confirmed `-#tag` (owner comment on #24).
2. **Card display.** Identical to ordinary line tags — no special muted style
   or tooltip (owner feedback).
3. **Setting name & location.** **Apply note tags to tasks** (`inheritNoteTags`),
   placed under **Task properties**.
4. **Leftover opt-out markers after direct frontmatter edits.** Removing a tag
   directly from a note's `tags` property does not strip existing `-#tag`
   markers from task lines (direct file edits do not run board write logic);
   documented in `README.md`.
