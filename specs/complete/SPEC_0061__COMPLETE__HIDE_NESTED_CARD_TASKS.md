Status: COMPLETE

Implemented: 2026-12

# SPEC 0061: Hide Card-Owning Nested Tasks From Parent Cards

## Feature Request Summary

Refs [#222](https://github.com/ErikaRS/task-list-kanban/issues/222).

With **Treat nested tasks as subtasks** off, every nested task gets its own
board card. [SPEC 0056](SPEC_0056__COMPLETE__PLAIN_MARKDOWN_TASK_CONTENT.md)
also kept those tasks inline in the parent card's preview, so each nested task
shows up twice: once as its own card and again inside its parent. After a
nested task's card moves to another column, its old copy is still in the
parent, and the two look like they disagree.

The owner's clarification on the issue: subtasks are not shown in the parent,
but other nested non-task entries still are.

This spec replaces SPEC 0056's rule that the setting "does not filter children
out of parent previews" for nested-off mode. Nested-on mode is unchanged.

## User Requirements

1. With nested mode off, a card does not show a nested task that has its own
   card. The task's nested content (notes, bullets, deeper tasks) is hidden
   from the parent with it, because it belongs to the task's own card.
2. Other nested content still shows in the parent: plain bullets, paragraphs,
   code blocks, and tasks with no card of their own (ignored statuses and
   excluded tags). Hiding a task under a plain bullet leaves the bullet.
3. Archived nested tasks have their own archive-column cards, so the rule
   applies to them too, both on board cards and in the archive column.
4. Nested-on mode is unchanged: every nested row shows in the root card.
5. Only the display changes. Moving, duplicating, deleting, archiving, and
   restoring a parent still act on its complete Markdown item, hidden nested
   tasks included. Parent edits never drop or change a hidden row.

## High-Level Design

`Task.previewSourceChildren` is the nested source a card previews:

- Nested mode on: `sourceChildren`, unchanged.
- Nested mode off: `withoutSeparateCardNodes(sourceChildren)` in
  `source_block.ts`. It drops every task node whose visibility is not
  `ignored` (visible tasks become board cards, archived ones archive cards),
  with its subtree. Raw and ignored nodes are kept as copies with their
  children filtered the same way. Row indexes are unchanged, as in
  `filterCompletedSourceNodes` (SPEC 0059).

`task.svelte` renders, folds, and hides completed rows from
`previewSourceChildren`, so a card whose only nested content is tasks has no
fold chevron. `archive_column.svelte` builds its preview from the same
children. Writes, row lookup, progress, and descendant filters keep using the
full `sourceChildren`.

**Embedded board impact:** embeds render `task.svelte`, so they get the
change with no extra wiring; there are no new controls or settings.

## Detailed Behavior

Example, nested mode off:

```markdown
- ✅ Plan launch
  - [ ] Book venue
    - ask about parking
  - notes from kickoff
    - [ ] Send invite
  - [?] Question          (ignored status)
```

- **Plan launch** card: shows `notes from kickoff` and `[?] Question`.
- **Book venue** card: shows `ask about parking`.
- **Send invite** card: its own card, not shown under the bullet.

Moving **Plan launch** still moves all six lines, as before.

## Implementation Plan

### Phase 1: Leave card-owning nested tasks out of parent previews ✅ COMPLETE

**Goal:** With nested mode off, no nested task appears twice.

1. ✅ Add `withoutSeparateCardNodes` and `Task.previewSourceChildren`.
2. ✅ Render, fold, and hide completed rows on cards from `previewSourceChildren`.
3. ✅ Use `previewSourceChildren` for archive-column previews.
4. ✅ Test: tasks/ignored/raw/archived classification and nested-on passthrough (`tasks.tests.ts`).
5. ✅ Test: a nested-off card leaves out the nested task and has no chevron when only tasks are nested (`task_folding.tests.ts`).
6. ✅ Test: parent edits keep the hidden child row unchanged (`task_markdown_editing.tests.ts`).
7. ✅ Update README, README.architecture.md, and the spec index.

**Deliverable:** Nested-off boards show each nested task once.

**Implemented by:** [#233](https://github.com/ErikaRS/task-list-kanban/pull/233)

### Manual acceptance checks — owner confirmed 2026-12-05

- ✅ Nested mode off: a parent with a nested task and a nested note shows the note only; the nested task has its own card.
- ✅ Nested mode off: move the nested task's card to another column; the parent card doesn't change.
- ✅ Nested mode off: move the parent card; the nested task's lines move with it in the file.
- ✅ Nested mode off: a parent whose only nested content is tasks has no fold chevron.
- ✅ Nested mode off: an ignored-status nested task still shows inside its parent.
- ✅ Nested mode off: the archive column doesn't repeat archived nested tasks inside their archived parent.
- ✅ Nested mode on: cards show every subtask and note, as before.
- ✅ An embedded board in nested-off mode matches the board.
