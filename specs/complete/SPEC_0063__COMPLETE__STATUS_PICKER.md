Status: COMPLETE

Implemented: 2026-12 ([#241](https://github.com/ErikaRS/task-list-kanban/pull/241)). Owner confirmed all manual acceptance checks, desktop and mobile, on 2026-12-05.

# SPEC 0063: Status Picker on the Status Marker

## Feature Request Summary

Refs [#175](https://github.com/ErikaRS/task-list-kanban/issues/175).

Today, clicking a card's status marker in **Done** mode steps to the next marker
in **Status marker order** and then to done. To get from `[ ]` to `[!]`, the user
clicks through every marker in between. On a board with status columns, each
click also moves the card, so the card can leave view before it reaches the
status the user wanted. The request is to pick the status from a list, like the
Task Status plugin's long-press menu.

Right-clicking a status marker, or long-pressing it on touch, opens a small
popover. The popover is a grid of the board's statuses, and picking one writes
it in one step. A plain click keeps cycling, as it does today.

The board discovers its statuses itself. They come from its own configuration
and from the task lines it already reads in its scope, so a `[?]` or `[>]` used
in the board's notes can be set without adding it to settings. Statuses found
this way have no names, which is why the picker is a grid of glyphs rather than
a list of names.

**Depends on [SPEC 0062](SPEC_0062__COMPLETE__DRAG_HANDLE_AND_TOUCH_DRAG.md).**
After SPEC 0062, a touch long-press anywhere on a card picks the card up. This
spec marks the status controls `data-touch-drag="ignore"` (SPEC 0062's
opt-out), so a long-press there opens the picker instead. The release notes
for this spec say so (see [Release notes](#release-notes)).

### Prior art: the Task Status plugin

The issue's screenshot comes from
[Task Status](https://github.com/vburzynski/obsidian-task-status) (v1.3.2,
reviewed 2026-12-05).

- **Status list:** a list of `{ title, character }` pairs that the user edits
  in the plugin's settings. It starts with 25 Minimal-theme statuses. Buttons
  add any missing statuses from eight built-in theme presets (Minimal, ITS,
  Things, AnuPpuccin, and others). The plugin never reads the vault, the
  theme's CSS, or the Tasks plugin. Names depend on the theme: `d` is "down"
  in Minimal and "Doing" in ITS.
- **Picker:** a `SuggestModal` that filters by substring on the title only, so
  typing `/` finds nothing. Each row shows the theme's glyph by putting
  `data-task` and `task-list-item` on the row, the same trick as our
  `TaskStatusMarker`.
- **Opening it:** a command, a ribbon icon, and an optional right-click or
  long-press (500 ms by default) on a checkbox in reading mode or live preview.
  It cancels the long-press if the pointer moves more than 10 px. It swallows
  the click that follows a long-press, so the long-press doesn't also toggle the
  checkbox. A plain click still toggles. On mobile:
  - the timer runs for every pointer type, so it is the only thing that opens
    the picker on iOS, which doesn't fire `contextmenu` on long-press;
  - Android fires `contextmenu` shortly after the timer has already opened the
    picker. Version 1.3.2 (`a3c696a`, "prevent opening of duplicate status menu
    on mobile") ignores a `contextmenu` that arrives within 1 s of a timer open;
  - the checkbox CSS sets `-webkit-touch-callout: none`, `user-select: none`,
    and `touch-action: manipulation`, so iOS shows neither its callout nor a
    text selection;
  - the picker is the same `SuggestModal` as on desktop, so it opens as a
    full-screen Obsidian modal with a search field, not anchored to the
    checkbox;
  - its checkboxes aren't draggable, so it has no drag conflict to handle.
- **Writing:** a regex swap of the character between the brackets. It has no
  done, cancelled, or completion-date handling. It also turns plain lines into
  tasks and works across multi-line selections and multiple cursors.
- **On our board:** the long-press does nothing. It only handles checkboxes
  inside a `MarkdownView`, and the board is a `TextFileView` whose marker
  inputs ignore pointer events. That is why the request came to this plugin.
  For the same reason, its capture-phase handlers never see our markers, so the
  two plugins don't conflict.

How this spec differs:

- **Opening it:** the same gesture (right-click or long-press, with click still
  cycling), on board cards and subtasks. A **Choose status…** item in the ⋯
  menu is also added, for screen readers and discoverability.
- **Source:** our statuses come from the board's configuration plus the markers
  used in its scope. Nothing needs setting up, and the grid only holds statuses
  the board actually uses. The trade-offs are that discovered statuses have no
  names, and a status nobody has used yet isn't offered unless it's configured
  (see [Limitations](#limitations)).
- **Semantics:** our writes go through the done, cancel, and archive paths, so
  completion dates and column placement stay correct.
- **Picker:** without names, a search box has nothing to match, so we use a
  grid of glyphs anchored to the marker instead of a search modal.

## User Requirements

1. **Open the picker:**
   - right-click a card's leading status control;
   - long-press it on touch or with a pen;
   - press the ContextMenu key or Shift+F10 while it is focused;
   - choose **Choose status…** from the card's ⋯ menu.

   A plain click keeps today's behavior. A long-press on the status control
   never picks up the card.
2. **The grid.** The picker is a grid of the board's statuses, each drawn as
   the theme draws it, with its raw marker underneath. The current status is
   highlighted. Picking one writes it in one step and closes the picker.
3. **Which statuses.** The grid shows every status the board discovers:
   - every status named in the board's effective configuration: unchecked,
     **Status marker order**, status-matched columns, and the done, cancelled,
     ignored, and archive markers. Ignored and archive markers are kept even
     though **Cancel task** and **Archive task** partly cover them.
   - every status used by any task line in the board's scope. This includes
     tasks that aren't shown as cards: filtered out, in collapsed or hidden
     columns, done, archived, ignored, excluded by tag, and nested subtasks.
4. **Writes.** Picking a status writes what the matching existing action
   writes: cycling, **Move to Done**, **Cancel task**, or **Archive task**.
   Picking the current status writes nothing.
5. **Subtasks.** The same gesture on a subtask's status marker opens the
   picker for that subtask (Phase 3).
6. **Selected cards.** In Select mode, the gesture on a selected card's
   selection control opens the picker for every selected card (Phase 3).
7. **Mobile.** Every part of this works on iOS and Android phones and tablets,
   in the List layout boards use on mobile:
   - touch targets are at least 44px tall;
   - a tap that closes the picker doesn't also hit what's underneath it;
   - VoiceOver and TalkBack users can reach the picker through the ⋯ menu.
8. **Scope limits.** No new card action mode, no new card icon, no dependency
   on the Tasks plugin or any other plugin, and no new settings.
9. **README.** The README documents the gesture, the discovery rules, and
   their limitations.

**Embedded board impact:** hidden in read-only mode. Embeds have no
`taskActions`, so their markers are static and don't respond to the gesture,
and they have no ⋯ menu. Discovered statuses are an output of the live tasks
store only. They aren't a parser input, so `board_snapshot.ts` doesn't need
them.

## High-Level Design

### Discovering statuses

**Configured statuses** come from the board's effective settings (board
overrides on top of global defaults):

| Source | Name (tooltip and accessible name) |
|---|---|
| Unchecked `" "` (always present) | The name of a status column that matches it, otherwise **Unchecked** |
| Each marker in **Status marker order** | The name of the first status column that matches it, otherwise none |
| Each status column's `matchStatus` | The column's name |
| Done markers | The board's Done column name (default **Done**) |
| Cancelled markers | **Cancelled** |
| Archive markers, only when **Replace #archived with status** is on | **Archived** |
| Ignored markers | **Ignored** |

**Statuses used in scope.** `buildSourceTree` (`src/ui/tasks/tasks.ts`)
already turns every list-item task line in a file into a node with a `status`,
before it decides which nodes become cards. That includes ignored, archived,
excluded-tag, and nested tasks. Collecting these statuses needs no extra file
reads and no second parse:

- `updateMapsFromFile` takes an optional
  `statusMarkersByFileHandle: Map<TFile, Map<string, number>>`. When the map
  is given, it records each task node's marker and how often it occurs in that
  file.
- `store.ts` keeps this map next to `taskIdsByFileHandle`. It deletes a file's
  entry on vault `delete`, moves it on `rename`, and clears it on a full
  re-parse, such as after a change to scope or settings.
- The store exposes `knownStatusMarkers()`, the union of all the per-file
  markers. It is a function read when the picker opens, not a Svelte store,
  so it is never a publish debounce behind an edit.

The dashboard and embed callers don't pass the map, so nothing changes for
them.

### Limitations

These go into the README too (requirement 9):

1. **Scope only.** A board discovers statuses only in its own scope: its
   included folders and paths, minus excluded paths. A board scoped to one note
   only sees that note's statuses. Reading notes outside the scope would break
   the board's scope rule, so it doesn't happen. To always offer a status, add
   it to **Status marker order**.
2. **Only statuses in use.** A status disappears once nothing in scope uses it.
   If the only `[?]` task changes to `[/]`, `?` drops out of the grid.
3. **No names.** Discovered statuses show as glyphs with their raw marker. Only
   configured roles and status columns have names. The board doesn't invent
   names, because they differ between themes.
4. **Theme dependent.** A glyph only looks distinct if the theme or a CSS
   snippet styles that marker. Otherwise every non-space marker looks like a
   plain checked box, so each cell also shows the raw marker.
5. **Real list items only.** Task-like text in code blocks, HTML, or
   blockquotes isn't a task (SPEC 0056), so its markers aren't discovered.
6. **Typos are discovered too.** A stray `[;]` in scope shows in the grid
   until the note is fixed.
7. **Hidden gesture.** Right-click and long-press can't be seen. The marker's
   tooltip, the ⋯ menu item, and the README point to them.

### Status choices

A pure helper, `getStatusChoices` (new file `src/ui/tasks/status_choices.ts`),
takes the effective status settings, the column definitions, the Done column
name, the known markers, and the current marker(s). It returns the grid's rows
as sections of `{ marker, name?, role }`, with duplicates removed. A marker
with more than one role goes in the first matching section: hidden, then
closed, then open.

| Grid row | Contains | Order |
|---|---|---|
| Open | Unchecked, Status marker order, status columns, and discovered markers with no other role | `compareStatusMarkerValues`, the same order status grouping uses: the configured order first, then everything else alphabetically |
| Closed | Done markers, then cancelled markers | Configured order |
| Hidden | Archive markers (status archiving only), then ignored markers | Configured order |

### Opening the picker

The gesture is attached to the card's leading control in `task.svelte` and,
from Phase 3, to `TaskSourceStatusButton.svelte`. Both are disabled when
`taskActions` is undefined.

| Card action mode | Leading control | Gesture opens the picker for |
|---|---|---|
| Done | Status marker | This card |
| Advance | Arrow | This card. The arrow hides the status, so this is the one way to see and set it in Advance mode. |
| Select | Selection circle | Every selected card, if this card is selected; otherwise this card only (Phase 3) |

- **Right-click:** a `contextmenu` listener on the control calls
  `preventDefault`. It also handles the ContextMenu key and Shift+F10, which
  browsers deliver as `contextmenu` on the focused element.
- **Long-press:** a `pointerdown` whose `pointerType` isn't `"mouse"` (touch or
  pen) starts a 500 ms timer, as Task Status does. The timer is cancelled by
  moving more than 10 px, `pointerup`, `pointercancel`, or `pointerleave`. When
  it fires, the picker opens and the next `click` on the control is swallowed,
  so the long-press doesn't also cycle the status. Android also fires
  `contextmenu` on long-press, shortly after the timer. As in Task Status, a
  `contextmenu` within 1 s of a timer open is ignored, so the picker doesn't
  open twice or reopen. iOS doesn't fire `contextmenu`, which is why the timer
  is needed.
- **No drag:** the status controls carry `data-touch-drag="ignore"`, so SPEC
  0062's touch-drag controller never lifts the card from them.
- **CSS:** the control sets `-webkit-touch-callout: none`, `user-select: none`,
  and `touch-action: manipulation`, as Task Status does. On mobile its hit area
  is at least 44px × 32px.
- **⋯ menu:** the card's existing Obsidian `Menu` gets a **Choose status…**
  item after **Go to file**. It opens the same picker, anchored to the card's
  leading control. This is the path for VoiceOver and TalkBack, whose
  double-tap-and-hold doesn't produce our long-press timer, and it makes the
  feature discoverable. No other menu change.
- **Discoverability:** the control's tooltip becomes, for example, "Advance
  status · Right-click to choose" on desktop. The Advance arrow carries
  `aria-haspopup="dialog"`; controls with `role="checkbox"` (the Done-mode
  marker, the selection circle, subtask markers) don't, because ARIA doesn't
  allow it on that role. The README covers the touch long-press.

### The picker popover

`StatusPicker.svelte` is mounted on the control's owner `document.body` and
positioned in fixed coordinates. Card columns and list sections scroll and clip
their content, so a popover nested inside the card would be cut off.

```text
   ◐ Plan launch party        ← right-clicked or long-pressed marker
  ┌─────────────────────────────┐
  │ Choose status            ✕  │
  │ Open                        │
  │   ☐    ◐    ⚠    ↪    ❓     │
  │  [ ]  [/]  [!]  [>]  [?]    │
  │ ─────────────────────────── │
  │ Done or cancelled           │
  │   ☑    ☑    ⊘               │
  │  [x]  [X]  [-]              │
  │ ─────────────────────────── │
  │ Hides card                  │
  │   ⊟    ·                    │
  │  [d]  [~]                   │
  └─────────────────────────────┘
```

- **Cells:** each cell is a button holding a `TaskStatusMarker` (about 20px)
  with the raw marker underneath. Its tooltip and `aria-label` are the name and
  marker, for example "Doing [/]", or just "[?]". The current status gets the
  accent outline and `aria-checked="true"`. Each row has a heading
  saying what picking from it does: **Open** (the card stays), **Done or
  cancelled** (the task is finished), and **Hides card** (archived or
  ignored). Each heading's tooltip explains it, and each row is a `group`
  labelled with its heading and explanation for screen readers.
  For a bulk pick, a cell is highlighted only when every selected card has
  that status.
- **Placement:** below the control, flipping above or shifting sideways to stay
  in view. Width at most `min(320px, 100vw - 24px)`, and cells wrap. If it is
  taller than the space available, its body scrolls.
- **Backdrop:** a transparent full-screen backdrop sits behind the popover. A
  `pointerdown` on it closes the picker, and the click that follows is
  swallowed. Without this, the tap that closes the picker would also land on
  whatever is under it, for example another card's marker, and cycle it. This
  is how native menus behave.
- **Dismissal:** the picker closes on a backdrop press, Escape, picking a
  status, Tab out of the popover, the board scrolling, and the control
  unmounting (for example, when a file change re-renders the card). A window
  or `visualViewport` resize repositions it rather than closing it, so iOS
  adjusting the visible area doesn't dismiss it. Focus returns to the control,
  or to the ⋯ button when the picker was opened from the menu, if it still
  exists. Only one picker is open at a time, and opening it closes the toolbar
  popovers.
- **Keyboard:** `role="dialog"` with an `aria-label` such as "Choose status for
  Plan launch party". It contains a group of `role="radio"` cells. Opening the
  picker focuses the current cell. The arrow keys move through the grid's rows
  and columns, and Enter or Space picks.
- **Styling:** uses Obsidian's menu variables (`--background-primary`,
  `--background-modifier-hover`, `--shadow-s`, `--radius-m`), so it matches
  the theme in light and dark modes.

Phase 1 must check that theme status CSS reaches a `TaskStatusMarker` inside
the popover. That means the default theme, Minimal, and ITS. If a theme's
selectors need a particular ancestor (for example `.markdown-preview-view`),
`TaskStatusMarker` already supplies those classes. If that isn't enough, the
popover adds them. If glyphs still don't render, the raw markers under each
cell keep the grid usable.

### Mobile

Boards on mobile always use the List layout, with dense one-line cards.

| Concern | Behavior |
|---|---|
| Opening the picker | Long-press the marker. The timer handles iOS, and the 1 s guard handles Android's extra `contextmenu`. Or use ⋯ → **Choose status…**. |
| Picker vs drag on the same press | Can't collide: the marker opts out of SPEC 0062's touch drag, so a long-press there never lifts the card |
| Long-press cycling the status too | The click after the long-press is swallowed |
| iOS callout or text selection on the marker | `-webkit-touch-callout: none` and `user-select: none` |
| Tap delay or double-tap zoom on the marker | `touch-action: manipulation` |
| The tap that closes the picker | Absorbed by the backdrop |
| Bottom navigation bar | The popover's bottom stays above `mobileVisibleBottom` and the bottom navigation bar (the same `window.innerHeight - 72` limit the mobile panels use). If it can't fit below the marker, it flips above. |
| Cell size | At least 44px × 44px |
| Narrow phones | Width `min(320px, 100vw - 24px)`; cells wrap; the body scrolls when tall |
| Orientation change, visible-area change | Reposition, don't close |
| Board scroll while open | Closes, so the picker never drifts away from its card |
| VoiceOver and TalkBack | ⋯ → **Choose status…**. The picker is a labeled dialog of radio cells. |
| Hardware keyboard on a tablet | Shift+F10 or the ContextMenu key on a focused marker, then arrows and Enter |

### Writing a status

Add `setTaskStatus(ids, status)` to `TaskActions`, and route `toggleDone`
through it (compute `nextStatus`, then call `setTaskStatus`). The click cycle
and the picker then share one write path. Writes are batched per file through
`editTasks`.

| Current | Picked | Write (same as) |
|---|---|---|
| Not done | Open marker | `changeTaskStatus`: replace the marker only (same as cycling) |
| Not done | Done marker | **Move to Done** with that marker. `ColumnChangeOptions.doneStatusMarker` already takes it. This adds the completion date and removes placement tags unless **Keep column metadata when completing** is on. |
| Done | Open marker | `changeTaskStatus`: replace the marker and remove the completion date (same as cycling out of done, except the target can be any marker) |
| Done | Another done marker | Replace the marker and keep the completion date |
| Any | Cancelled marker | `changeTaskStatus` with that marker (same as **Cancel task**) |
| Any | Archive marker | **Archive task**, writing that marker. `ArchiveOptions.archiveStatusMarker` already takes it. |
| Any | Ignored marker | `changeTaskStatus` with that marker. The card disappears, and a notice says the status is ignored on this board. |
| Any | Current marker | No write |

**Placement follows the source.** Setting a status never touches column tags,
text, or priority, except on the done and archive paths, which keep their
existing behavior. If the new marker matches a status column, the card moves
there. If the card leaves a status column for a marker with no column, it goes
to Uncategorized, just as when cycling. A card placed by tag or text stays in
its column. The difference from cycling is one move to the chosen status
instead of several, not that the card stays put.

**Subtasks (Phase 3):** `setSourceTaskStatus(id, rowIndex, status)` holds the
body of today's `toggleSourceTaskStatus`, including the stale-row checks and
the completion-date transition, and `toggleSourceTaskStatus` delegates to it.
Subtasks have no column semantics. Picking a done marker sets it and stamps a
completion date. Picking an archive marker writes that marker as a status, and
`isSourceTaskClosed` already treats it as archived. Picking an ignored marker
writes it, and the subtask drops out of the card's subtask rows. The picker's
choices for subtasks come from the same `getStatusChoices`.

**Selected cards (Phase 3):** `setTaskStatus(selectedIds, marker)` applies the
table to each card. Afterwards the selection is cleared, as after other bulk
actions.

**Errors:** a stale task ID or subtask row shows the same notice as today's
`toggleDone` and `toggleSourceTaskStatus`. The card doesn't show the new
status until the write succeeds.

## Detailed Behavior

- The grid is built when the picker opens, from the current settings and
  `knownStatusMarkers`.
- Statuses are matched one character at a time, as the parser matches them.
  Emoji markers render as text, as `shouldRenderStatusAsText` already allows.
- A card's own marker is always in the grid, because the card is in scope.
- A right-click anywhere else on the card keeps today's behavior: the browser's
  menu, or Obsidian's menu on links.

### Release notes

The status picker is a feature. Its entry mentions the one behavior change
from SPEC 0062's touch dragging:

> **Status picker.** Right-click a task's checkbox, long-press it on touch, or
> choose **Choose status…** from the task menu to pick any status in one step.
> The picker shows the statuses your board's settings name and the statuses
> used in the board's notes. Pressing and holding the checkbox now opens the
> picker instead of picking up the card; hold anywhere else on the card to drag
> it.

## Implementation Plan

### Phase 1: Picker on cards with configured statuses ✅ COMPLETE

**Goal:** Right-clicking, long-pressing, or choosing ⋯ → **Choose status…** lets
the user set any configured status in one step.

1. ✅ Add `getStatusChoices` with unit tests: section assignment when a marker
   has more than one role, open-row ordering, column-name names, archive
   markers only when status archiving is on, and duplicate removal.
2. ✅ Add `setTaskStatus` and route `toggleDone` through it. Add one action
   test per row of the write table. Include a chosen done marker with and
   without keep-column-metadata, leaving a status column, and archiving with a
   chosen archive marker.
3. ✅ Add `StatusPicker.svelte`: portal, backdrop, placement within the mobile
   visible area, grid, keyboard, and dismissal.
4. ✅ Wire `contextmenu`, the long-press timer, click suppression, the 1 s
   `contextmenu` guard, `data-touch-drag="ignore"`, and the touch CSS on the
   card's leading control in Done and Advance modes. Add **Choose status…** to
   `task_menu.svelte`. Update the tooltip.
5. ✅ Add component tests for the wiring:
   - `contextmenu` opens the picker and picking calls `setTaskStatus`;
   - a touch long-press on the marker opens it, doesn't lift the card, and the
     click that follows doesn't cycle;
   - a `contextmenu` right after a long-press doesn't open a second picker;
   - a backdrop press closes the picker without reaching the element under it;
   - the gesture does nothing when `taskActions` is undefined.
6. ✅ Manually check glyph rendering in the default theme, Minimal, and ITS,
   in light and dark modes.
7. ✅ Manually check every row of the [Mobile](#mobile) table on iOS and
   Android, phone and tablet, portrait and landscape, including VoiceOver or
   TalkBack through the ⋯ menu.

**Deliverable:** A card goes from `[ ]` straight to `[!]`, done, cancelled,
archived, or ignored with a right-click, a long-press, or the ⋯ menu. A plain
click still cycles.

**Implemented by:** [6d672c8](https://github.com/ErikaRS/task-list-kanban/commit/6d672c8), with the glyph fix in [3ce5941](https://github.com/ErikaRS/task-list-kanban/commit/3ce5941) ([#241](https://github.com/ErikaRS/task-list-kanban/pull/241))

### Phase 2: Statuses discovered in scope ✅ COMPLETE

**Goal:** Statuses used anywhere in the board's scope appear in the grid, and
the limitations are documented.

1. ✅ Collect per-file marker counts in `updateMapsFromFile` (optional map), and
   maintain them in `store.ts` on modify, delete, rename, and full re-parse.
2. ✅ Expose `knownStatusMarkers` from the store and pass it to
   `getStatusChoices`.
3. ✅ Test at the parser level that ignored, archived, excluded-tag, and nested
   task markers are collected, and that non-list-item task text isn't. Test at
   the store level that deleting or editing the last `[?]` removes `?`.
4. ✅ Document the picker gesture, the ⋯ menu item, the discovery rules, and
   every item in [Limitations](#limitations) in the README's Task Actions and
   Task Status Settings sections.
5. ✅ Add `[?]` and `[>]` tasks to the test vault, including one in a
   filtered-out note. Manually check that they appear. (Notes in
   `tasks/Status picker.md` and `tasks/Status picker deferred.md`.)

**Deliverable:** A `[?]` task anywhere in scope makes `[?]` available in every
card's picker. The README explains the gesture and what is and isn't
discovered.

**Implemented by:** [e23db1a](https://github.com/ErikaRS/task-list-kanban/commit/e23db1a) ([#241](https://github.com/ErikaRS/task-list-kanban/pull/241))

### Phase 3: Subtasks and selected cards ✅ COMPLETE

**Goal:** The picker gesture works on subtask markers, and on selected cards in
Select mode.

1. ✅ Add `setSourceTaskStatus` and delegate `toggleSourceTaskStatus` to it.
   Add action tests for picking open, done, and ignored markers on a subtask.
2. ✅ Wire the gesture, `data-touch-drag="ignore"`, and the touch CSS on
   `TaskSourceStatusButton`.
3. ✅ Wire the gesture on the Select-mode selection control. Test a
   mixed-file batch write and the "highlighted only when every selected card
   has it" rule.
4. ✅ Manually check both on desktop and mobile.

**Deliverable:** Subtasks and groups of selected cards can be set to any status
in one step.

**Implemented by:** [6606d1a](https://github.com/ErikaRS/task-list-kanban/commit/6606d1a) ([#241](https://github.com/ErikaRS/task-list-kanban/pull/241))

## Design Notes and Open Questions

1. **The ⋯ menu item.** **Choose status…** is the one addition to the ⋯ menu.
   It exists for screen readers and discoverability. Dropping it would leave
   VoiceOver and TalkBack users without a way to open the picker.
2. **Names for discovered statuses.** A named status list, like Task Status's
   seeded from theme presets, would add names but is new configuration.
   Deferred.
3. **Typing to filter.** Dropped. Discovered statuses have no names, so there
   is nothing to match. A possible small extra: pressing a character key in
   the picker moves focus to that marker's cell.
