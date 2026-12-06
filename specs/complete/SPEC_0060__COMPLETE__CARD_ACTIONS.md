# SPEC 0060 — Card Actions

Status: COMPLETE

Implemented: 2026-12

Hindsight spec: written alongside the implementation to record the design.

## Feature Request Summary

In the List layout, the card's "+ Date" control is a calendar icon in a toolbar
that appears on hover, while Table cards showed a "+ Date" text row at the
bottom. The two looked like different controls, so the List control was easy to
miss ([#225](https://github.com/ErikaRS/task-list-kanban/issues/225)). Table cards
also spent two full-width rows on actions ("+ Subtask" and "+ Date") whether or
not they were used.

This spec gives both layouts the same card actions, drawn the same way:
**Edit task dates** (calendar icon) and **Add subtask** (list-plus icon). List
cards keep them on the task line; Table cards get an action row under the task
content, because a card has more vertical room than horizontal room.

It supersedes the "+ Date" and "+ Subtask" placement in SPEC 0025 (subtask
button at the bottom of the card), SPEC 0055 (dense list toolbar contents and
the Table card mockup, and its hover-only toolbar), SPEC 0059 rule 2 (folding
hides "+ Subtask"), and the manual-order drag handle position from SPEC 0020.

## User Requirements

1. Edit task dates and Add subtask are icon buttons that look the same in Table
   and List, with the same accessible names and tooltips.
2. List cards show both buttons on the task line, before go to file and the task
   menu. The toolbar is always visible: it takes the space either way, and
   hiding it left a gap that looked like broken spacing.
3. Table cards show both buttons in an action row where "+ Subtask" used to be,
   below the task content and nested rows. The action row is not on the task
   line.
4. The date row appears only when the task has dates or the date editor is open,
   in both layouts.
5. Add subtask stays visible on a folded card. Using it unfolds the card so the
   new subtask row is visible.
6. Each button appears only when it applies: Edit task dates when the property
   schema can write dates, Add subtask when nested tasks are treated as
   subtasks. A Table card with neither has no action row.
7. Cards and subtask rows show a drag handle (grip) just left of their checkbox
   while the row is hovered, because both can be dragged. A row shows it only
   when it can be dragged: not on read-only cards or while it is being edited.
   The grip no longer sits in the card's action slot in manual order.
   *Amended by [SPEC 0062](../SPEC_0062__IN_PROGRESS__DRAG_HANDLE_AND_TOUCH_DRAG.md):
   with a mouse, the grip is now the only drag source, drawn faintly at rest;
   touch drags with a long-press anywhere on the row.*
**Embedded board impact:** both buttons, the action row, and the drag handles
render only when `taskActions` is defined, so read-only embedded boards
(SPEC 0057) show none of them.

## High-Level Design

```text
Table card                            Dense list card
┌───────────────────────────┐         ○ Task text          [📅+] [☰+] [↗] [⋯]
│⠿○ Task text      📌  [⋯] │  ← grip on hover; pin in manual order         ○ Other task  📅 Nov 24  [📅+] [☰+] [↗] [⋯]
│   nested rows…            │           (date chips: second line only if set)
│ [📅+] [☰+]                │
├───────────────────────────┤
│ 📅 Nov 24                 │  ← only when the task has dates
├───────────────────────────┤
│ ↗ path/to/file.md         │
└───────────────────────────┘
```

- `task.svelte` declares a `cardActions` snippet with the two buttons and
  renders it in the dense toolbar (List) or a `.card-action-row` (Table). Both
  use the `.card-action` button style, which the list's go-to-file button
  shares.
- `TaskDateFields.svelte` no longer draws its own button. It renders only the
  date editor, opened through `openEditor()`, so each card keeps a single
  persistent editor instance.
- The date row stays mounted and is hidden with `.is-empty` when there are no
  dates and the editor is closed, so the editor can open in place.

- `TaskLineRow.svelte` takes a `dragHandle` flag and draws the grip in the
  row's left padding, positioned against the marker so it follows subtask
  indentation. `.task-line-row:hover` reveals only the hovered row's grip, not
  its parent's or children's.

## Detailed Behavior

- **Order.** Edit task dates, then Add subtask, in both layouts. In List they
  come before go to file and the task menu.
- **Table action row position.** After the task line and nested rows (outside
  the fold), before consolidated tags, properties, the date row, and the file
  footer. Pin, drag handle, and the task menu stay on the task line.
- **Folding.** Folding hides nested rows only. Add subtask unfolds the card,
  then adds the row.
- **Editing text.** Editing a task's text still shows the date inputs beneath
  it, which un-hides the date row while editing.
- **File path.** Unchanged: Table cards keep the path footer; List cards keep
  the go-to-file button.

## Implementation Plan

### Phase 1: Shared card actions ✅ COMPLETE

**Goal:** Both layouts show the same Edit task dates and Add subtask buttons, with
Table cards using an action row and an on-demand date row.

1. ✅ Add the `cardActions` snippet and `.card-action` style; render it in the
   dense toolbar and a Table `.card-action-row`.
2. ✅ Remove `TaskDateFields`' built-in "+ Date" button and `showAddButton`.
3. ✅ Hide the empty date row in both layouts (`.is-empty`).
4. ✅ Replace the "+ Subtask" row; keep Add subtask on folded cards and unfold on
   use.
5. ✅ Test (`task_dense.tests.ts`, `task_folding.tests.ts`): List exposes both
   buttons on the task line and no action row; Table has the action row, hides
   the empty date row, shows it for a dated task, and opens the editor from the
   row; Add subtask on a folded card unfolds it.
6. ✅ Update the README.

**Deliverable:** Consistent card actions in Table and List.

**Implemented by:** [#231](https://github.com/ErikaRS/task-list-kanban/pull/231)

### Phase 2: Always-visible toolbar and left drag handles ✅ COMPLETE

**Goal:** List toolbars stop leaving hover gaps, and every draggable row shows
a grip on hover.

1. ✅ Remove the list toolbar's hover/focus visibility rule and the
   `dense-toolbar-visible` state.
2. ✅ Add the `dragHandle` flag to `TaskLineRow`; pass it from cards and
   subtask rows; remove the action-slot grip and `showDragHandle`.
3. ✅ Test (`task_folding.tests.ts`): a card and each subtask row get a grip;
   a read-only card gets none.
4. ✅ Update the README.

**Deliverable:** Always-visible list actions and hover grips on cards and
subtasks.

**Implemented by:** [#231](https://github.com/ErikaRS/task-list-kanban/pull/231)

### Manual acceptance checks ✅ COMPLETE

Confirmed by the owner in Obsidian on 2026-12-05.

- ✅ Table card with no dates: action row shows both icons; no date row; Edit
  task dates opens the editor below and Done closes it.
- ✅ Table card with dates: date chips show in their own row.
- ✅ List card: toolbar icons are always visible, with no gap on the right.
- ✅ Hovering a card or subtask row shows its grip left of the checkbox, only
  for that row; dragging still moves cards and reorders subtasks. The grip does
  not overlap the column accent strip.
- ✅ Folded card (both layouts): Add subtask unfolds it and adds a row.
- ✅ Schema set to None and nested-as-subtasks off: no action row on Table
  cards, no extra toolbar buttons in List.
- ✅ Embedded board: no action row or toolbar buttons.
- ✅ Light and dark themes: icons and hover states are legible.
