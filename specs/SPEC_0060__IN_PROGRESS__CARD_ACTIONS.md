# SPEC 0060 — Card Actions

Status: IN_PROGRESS (implemented; manual acceptance checks open)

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
the Table card mockup), and SPEC 0059 rule 2 (folding hides "+ Subtask").

## User Requirements

1. Edit task dates and Add subtask are icon buttons that look the same in Table
   and List, with the same accessible names and tooltips.
2. List cards show both buttons on the task line, before go to file and the task
   menu, with the toolbar's existing hover/focus visibility (desktop) and
   always-visible behavior (mobile).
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

**Embedded board impact:** both buttons and the action row render only when
`taskActions` is defined, so read-only embedded boards (SPEC 0057) show neither.

## High-Level Design

```text
Table card                            Dense list card
┌───────────────────────────┐         ○ Task text          [📅+] [☰+] [↗] [⋯]
│ ○ Task text        ⠿  [⋯] │         ○ Other task  📅 Nov 24  [📅+] [☰+] [↗] [⋯]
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

**Implemented by:** branch `feat/card-icon-actions` (link the PR once opened)

### Manual acceptance checks

- ☐ Table card with no dates: action row shows both icons; no date row; Edit
  task dates opens the editor below and Done closes it.
- ☐ Table card with dates: date chips show in their own row.
- ☐ List card on desktop: icons appear on hover and keyboard focus; on mobile
  they are always visible.
- ☐ Folded card (both layouts): Add subtask unfolds it and adds a row.
- ☐ Schema set to None and nested-as-subtasks off: no action row on Table
  cards, no extra toolbar buttons in List.
- ☐ Embedded board: no action row or toolbar buttons.
- ☐ Light and dark themes: icons and hover states are legible.
