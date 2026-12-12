Status: IN_PROGRESS

# SPEC 0069: Movable Subtask Cards (Jira-Style)

## Feature Request Summary

Refs [#246](https://github.com/ErikaRS/task-list-kanban/issues/246) and
[#222](https://github.com/ErikaRS/task-list-kanban/issues/222) (second half:
subtasks should be movable independently while **Treat nested tasks as
subtasks** is on). Contributed in
[#247](https://github.com/ErikaRS/task-list-kanban/pull/247); first drafted as
SPEC 0068, renumbered because 0068 is the Board Intent Banner.

With nested mode on, a board shows only the root task as a card, so there is
nothing to drag into another column — moving "the card" moves the parent.

Core idea, as in Jira: a subtask becomes its own card in another column when
its own line carries explicit placement info for a column other than its
nearest owning card's column. Otherwise it stays a row inside the parent card.
Either way it is never shown twice. No new Markdown, no new frontmatter.

## User Requirements

1. With nested mode on, a nested task with its own column placement tag
   becomes a movable card in that column. There is no separate setting: this
   is what a tagged subtask is expected to do. Its card shows a parent hint
   (the parent card's text) at the top.
2. A subtask without its own placement info — or with a tag for the parent's
   column — stays inside the parent card, as before.
3. The subtask is interactive in exactly one place, its card. The parent card
   keeps it in the progress count and shows a faded, read-only pointer row
   with a `→ <column>` chip, without its subtree. **Hide moved subtasks**, a
   per-card filter on the progress row next to **Hide completed subtasks**,
   drops the pointer rows.
4. Detachment resolves against the nearest owning *card*; rows in between
   (attached subtasks with no card) don't block it.
5. Writes still act on the complete Markdown item: moving the parent moves the
   subtask's lines with it, and the subtask keeps its own column tag. The
   existing column move (Drag to another card) only rewrites the subtask's
   placement tag. Progress, row actions, and filters keep using the full
   `sourceChildren`.
6. Moving a subtask (its detached card or its row) into the parent card's
   column reattaches it by removing every column's placement info from its
   line, so it inherits the parent's column and follows the parent's later
   moves. It never gains the parent's tag, which would pin it in place.
7. A subtask row dropped in the column it was dragged from changes nothing,
   silently. Such a drop is usually a reorder that missed its target row.
8. Dropping a subtask on Done completes it. With **Keep column metadata when
   completing** off (the default) its tag is removed, so it returns to the
   parent card as a checked row instead of staying a card in Done.
9. Without the new setting, or with nested mode off, behavior is unchanged.

## High-Level Design

- **Parse** (`updateMapsFromFile` in `tasks.ts`): when
  `treatNestedTasksAsSubtasks` is on, each visible
  nested task is parsed as a `Task`. If its `taggedColumn ?? column` differs
  from the nearest owning card's effective column (`done` / `column` /
  `uncategorised`), it is cached as a card with `parentTask` set and
  `includeDescendantsInFilters` off (spec-0061-style preview: its own notes
  show, its nested tasks never repeat), and the owning card records the row in
  `detachedSubtaskRows` (rowIndex → column id). Parents are always earlier
  rows, so a single pass fills the card map. Archived nested rows are not
  detached (SPEC 0050).
- **Display** (`task.svelte`): the parent's preview filters
  `previewSourceChildren` through `withoutDetachedSubtreeNodes`
  (`source_block.ts`), keeping detached rows as copy rows without their
  subtree, or dropping them under the card's Hide moved filter. Kept rows
  render read-only and faded (`TaskSourceRow`'s `movedLabel`) with a
  `→ <column>` chip. A detached card renders a parent hint at the
  top: a label only, since the board can't navigate to another card.
- **Placement**: detached cards are ordinary tasks; the matrix places them by
  their own tags. No matrix changes.
- **Settings**: none. The first draft added `movableSubtaskCards` and
  `showMovedSubtaskRows`; Phase 6 removed both.

**Embedded board impact (SPEC 0057):** embeds render the same components and
spread `boardDisplayProps(settings)`, so they show the same cards, hints, and
parent links; interactions (opening the parent, dragging) stay off because
`taskActions` is undefined.

## Detailed Behavior

```markdown
- [ ] Plan launch #todo
  - [ ] Book venue #planning      → own card in "Planning"
  - [ ] Make schedule             → row inside the parent card
  - notes from kickoff            → row inside the parent card
```

- "Book venue" card: in Planning, parent hint "↳ Plan launch" on top, shows
  its nested notes, never its nested tasks.
- "Plan launch" card: progress 0/2; hint row "Book venue → Planning"; rows
  "Make schedule" and "notes from kickoff" unchanged.
- Dragging "Book venue" onto another column (any cell) rewrites its row's
  placement tag so it becomes that column's card; dragging it back to the
  parent's column — or to uncategorised — reattaches it and normal row.
- Moving **Plan launch** still moves all five lines, as before.

## Implementation Plan

### Phase 1: Detached cards are parsed and shown
**Goal:** A nested task with its own column tag is a card in that column, with
parent link and hint rows; without the setting nothing changes.

1. ✅ `Task.markDetachedSubtaskRow` / `detachedSubtaskRows` / `parentTask`.
2. ✅ Parser pass in `updateMapsFromFile` with nearest-card resolution.
3. ✅ `withoutDetachedSubtreeNodes` + parent card preview in `task.svelte`.
4. ✅ Tests: detach / attach / reattach / nearest-card / settings-off
   (`tasks.tests.ts`, movable subtask cards).
5. ✅ `npm run build`, `npm test` (1313 passing), `npm run lint`.

**Deliverable:** Boards and embeds render detached cards read-correctly.

### Phase 2: Moves and reattachment
**Goal:** The first move and the return work from the board UI directly.

1. ✅ New action `moveSourceTaskRowToColumn` (`actions.ts`): rewrites only a
   subtask row's placement fragments via the existing
   `changeColumnTransform`; `Task.sourceRowColumn` resolves the row's own
   column the same way `taggedColumn` does.
2. ✅ `BoardCell`'s cell drop zone also accepts a dragged subtask row when
   `movableSubtaskCards` is on: dropping on another column detaches it,
   dropping on the parent's column reattaches it.
3. ✅ Reattach test: same-column tag parses without a card; stale rows
   reject without writing (`actions.tests.ts`, SPEC 0069 describe).
4. ✅ Parent hint click calls `taskActions.viewFile(parentTask.id)`; disabled
   without actions.

**Deliverable:** Subtasks can be moved and pulled back from the board UI.

### Phase 3: Two detached subtasks of one parent render as one card
**Goal:** In a column that holds two or more detached subtasks of the same
parent, they render as a single Jira-style card.

1. ✅ `deriveBoardCellItems` (`board/subtask_group.ts`): a presentation rule
   that collapses the cell's detached subtasks per parent into one item (two
   or more) while keeping the cell's order; rows carry the parent-card
   preview, stripped of each row's subtree.
2. ✅ `SubtaskGroupCard.svelte`: parent hint over the parent's rows rendered
   through `TaskSourceRows`, so status, row editing, reorder, delete, and
   onto-column drags keep working; read-only without `taskActions`.
3. ✅ Tests: two rows collapse, order and singletons, different parents stay
   separate (`board/tests/subtask_group.tests.ts`).
4. ✅ `npm run build`, `npm test`, `npm run lint`.

**Deliverable:** Same-parent subtasks in one column share one card;
singletons keep the full card features.

**Embedded board impact (SPEC 0057):** the grouping is part of the shared
cell rendering, so embedded boards collapse identically and show the group
read-only.

### Phase 4: Settings, docs, spec index
**Goal:** The two settings are reachable everywhere and documented.

1. ✅ Settings UI toggles with override chips.
2. ✅ `movableSubtaskCards` in `PARSE_SETTING_KEYS`; `showMovedSubtaskRows` in
   `boardDisplayProps`; prop chains for Table & List.
3. ✅ README, README.architecture.md, this spec, spec index.
**Deliverable:** Feature is configurable per board (frontmatter) and globally.

### Phase 5: Review fixes (#247 review)
**Goal:** Moves never leave hidden metadata behind, and every subtask stays
visible.

1. ✅ Reattach removes placement info instead of writing the parent's tag, for
   both the row drag and the detached card drag (`subtaskTargetColumn` in
   `actions.ts`, `Task.cardColumn`). Test: reattach, then move the parent; the
   subtask follows.
2. ✅ A subtask row drag records its board column (`fromColumn`); a cell in
   that column refuses it (`subtaskRowDropFor`). Test in
   `subtask_group.tests.ts`.
3. ✅ Spec renumbered from 0068 to 0069; Done drop documented in the README.
4. ⬜ Nested subtasks at any depth: a grandchild under a detached subtask is
   currently shown nowhere, and same-parent detached rows below the top
   level group into an empty card.
5. ⬜ Status, priority, and done markers should not detach a subtask: only
   explicit placement info should (`taggedColumn ?? column` reads both today).

### Phase 6: No settings; read-only pointer rows
**Goal:** Moving subtasks is simply part of nested mode, and the parent's
copy of a moved subtask is a pointer, not a second working row.

1. ✅ Remove `movableSubtaskCards`: nested mode always lets tagged subtasks
   become cards (settings UI, store, `PARSE_SETTING_KEYS`,
   `boardDisplayProps`, prop chains).
2. ✅ Remove `showMovedSubtaskRows`; add the per-card **Hide moved subtasks**
   toggle on the progress row, sharing Hide completed's styling
   (`progress-filter-toggle`).
3. ✅ Moved rows in the parent are faded and read-only (no status button,
   edit, delete, or drag) with a `→ <column>` chip. Component test in
   `task_folding.tests.ts`.
4. ✅ README, README.architecture.md, this spec.
5. ✅ Pointer rows are purely visual: a click does nothing, even on a
   read-only card that would otherwise open the file.
6. ✅ Hide completed and Hide moved are card settings: both show on every
   editable card with a progress bar, not only when there is something to
   hide (this changes SPEC 0059's Hide completed, which appeared only with a
   closed subtask). Test in `task_folding.tests.ts`.
7. ✅ The parent hint on moved cards and group cards is a plain label, no
   longer a button that opened the file (replaces Phase 3 item 4).
8. ✅ Test vault fixtures in `periodic/2025-10-21.md` with a dedicated board,
   `periodic/Kanban-Movable-Subtasks.md`.

### Manual acceptance checks

- ⬜ Manual: nested mode on: a subtask with its own tag shows as a card in
  its column, with parent hint; the parent shows a faded `→ Column` pointer
  row that can't be checked, edited, deleted, or dragged.
- ⬜ Manual: Hide moved subtasks drops the pointer rows and keeps the
  progress count; it and Hide completed show on every card with a progress
  bar (MV-2 too).
- ⬜ Manual: reattach a subtask, then move the parent; the subtask moves with
  it.
- ⬜ Manual: release a subtask reorder over the parent card's title or
  padding; the file is unchanged.
- ⬜ Manual: drag detached card to a third column; it moves and keeps its hint.
- ⬜ Manual: drag it back to the parent's column; it reintegrates.
- ⬜ Manual: an embedded board matches the board.
- ⬜ Manual: moving the parent card moves the detached row's lines with it.
