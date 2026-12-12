Status: DRAFT

# SPEC 0070: Task Tree Model

## Feature Request Summary

Refs [#246](https://github.com/ErikaRS/task-list-kanban/issues/246). Grew out
of reviewing SPEC 0069 (movable subtask cards,
[#247](https://github.com/ErikaRS/task-list-kanban/pull/247)).

Today a `Task` is a card. The nested task tree exists only as anonymous
`SourceBlockNode` rows hanging off cards, and every nested-mode decision is
baked into the parse: which rows become cards, which rows a card shows, which
rows its filters and progress reach. SPEC 0069 had to add card-specific state
for each of those decisions (`includeDescendantsInFilters`,
`withoutSeparateCardNodes`, `detachedSubtaskRows`,
`withoutDetachedSubtreeNodes`, `parentTask`, `parentLabel`), and changing any
policy, such as how progress counts a subtask that moved, means changing that
state.

This spec splits the two:

> **The model is what the Markdown says.** Every task line parses into a
> task node in one read-only tree. **Everything that mentions a board** (its
> columns, its cards, its counts, its filters) **is derived** from that tree.

The model does not change with the nested-mode setting or with any display
policy. The setting only picks which derivation runs. This gives no new
features on its own; it is the base for later ones (roll-ups such as earliest
due date, subtree moves, a tree view, links between tasks).

It also settles how nested rows are placed (SPEC 0069 Phase 5, item 5):
status moves a subtask like any other placement, except the open and done
statuses, which never do.

## User Requirements

1. **The Markdown file is the source of truth.** The tree is a fresh,
   read-only parse of the files each time. Every write is a line edit
   followed by a parse; nothing edits the tree in memory.
2. **The model holds only line facts**, the ones every reader agrees on: a
   task node has its file and row, raw line, indentation, status marker,
   text, tags, and block link, plus its parent and its nested items (tasks
   and notes) in file order. Anything that needs a board setting to read
   (done, cancelled, ignored, archived, priority, dates, column) is derived,
   as are cards and counts.
3. **Columns are derived per board**, from that board's column definitions,
   with one precedence chain:

   | Layer | Nested off | Nested on |
   |---|---|---|
   | 1. The row's own signals | ✓ | ✓ |
   | 2. The parent's column | — | ✓ (nested rows only) |
   | 3. Default values | ✓ | ✓ |
   | 4. Uncategorized | ✓ | ✓ |

   Top-level tasks have no parent, so they resolve the same way in both
   modes. With nested mode off, every task resolves exactly as on `main`.
   The difference comes only from the setting, never from where a task sits
   in the tree.
4. **Own signals** are what is written on the row's own line: a placement
   tag, a text literal, a priority, or a status marker. **Default values**
   are matches a row gets with nothing written beyond `- [ ] text`: a column
   that matches the open status `[ ]` is the case today. A default value is
   never an own signal.
5. **In nested mode, open and done never place a subtask.**
   - *Open* (`[ ]`) is the status every row has when nothing is set, so it
     cannot be told apart from "unset" (requirement 4). A column matching
     `[ ]` still governs top-level tasks, and every task with nested mode off.
   - *Done* (the markers that send a top-level task to Done) is already
     shown on the parent card by its progress bar. A done row rides with its
     parent whatever else its line carries, the same way done already
     overrides tags on a top-level task.
   - *Cancelled* counts as done here. A cancelled top-level task is hidden
     from the board rather than moved to Done, and a cancelled subtask
     already stays in its parent; that stays true.
   - Every other status places a subtask like a tag does: setting a child
     to `/` moves it to the column that matches `/`; setting it back to
     `[ ]` returns it to its parent card.
6. **Cards are derived per board.**
   - Nested off: every visible task node is a card.
   - Nested on: a node is a card when it is top-level or its column differs
     from its parent's column (the SPEC 0069 tree rule). A card shows its
     node's whole subtree, except that a child that is its own card appears
     only as an inert `→ Column` pointer row (hidable per card, SPEC 0069),
     with nothing under it.
   - Every card has exactly one top-level task. A card's id is its node's
     id.
7. **Moving a card back.** Dropping a moved card on its parent card's
   column removes the signal of the column it left, so it inherits again.
   One rule for every kind of signal: a tag or text literal is removed, a
   priority is cleared, a status resets to open.
8. **Moving a parent** carries every child without an own signal. A child whose own column matches the parent's new column rejoins the
   parent's card.
9. **Subtask drops a column cannot express are refused silently.** Besides
   the column the row came from (SPEC 0069), a column that matches only the
   open status refuses a subtask row: writing `[ ]` would not move it. Drops
   on Done keep their SPEC 0069 meaning (tick the row; it stays in its
   parent card).
10. **Counting and filters are policies over a card's own tree.** With
    nested mode on:
    - **Progress** counts each task node on the card once: its subtree rows
      and its pointer rows, by each one's own checkbox. Rows under a pointer
      count only on their own card.
    - **Filters** match a card by its node, its shown subtree, and its
      pointer rows' own lines; rows under a pointer match only their own
      card.

    With nested mode off, progress and filters stay as on `main`.
11. **Ids are unchanged.** Every node takes today's id formula (text, file
    path, row), so cards keep the ids that manual order, pins, and selection
    already store.
12. **No new settings.** If someone needs a `[ ]` column to take subtasks,
    that becomes a setting then, not now.

**Embedded board impact (SPEC 0057):** the tree is board-independent and
every derivation takes the board's own columns, so embedded boards derive
their cards the same way and show them read-only. No new controls.

## High-Level Design

### Model (`tasks/task_tree.ts`)

```ts
type TreeItem = TaskNode | NoteNode;
type TaskNode = {
	kind: "task";
	id: string;                    // today's formula: text + path + row
	path: string;
	rowIndex: number;
	rawLine: string;
	indentation: string;
	source: MarkdownSource | undefined;
	status: string;                // the checkbox marker, " " when empty
	content: string;               // text without a trailing block link
	blockLink: string | undefined;
	tags: ReadonlySet<string>;     // tags on the line itself
	parent: TreeItem | undefined;  // the item it is nested under, task or note
	items: TreeItem[];             // nested items, in file order
};
type NoteNode = { kind: "note"; rowIndex; rawLine; indentation; source; parent; items };
type TaskForest = { path; roots: TreeItem[]; tasks: TaskNode[]; byRowIndex };
```

`buildTaskForest` builds it from the `SourceBlockNode`s `buildSourceTree`
already produces. `parseTaskLineFacts` and `createTaskNodeId` are shared
with `Task`, so node and card ids cannot drift. `enclosingTask(item)` is the
task an item sits under, through any notes between.

**Reading settings are derivations too.** A board reads a line with its own
settings before it places it: which status markers mean done, cancelled,
ignored, or archived; which property schema gives priority and dates; which
tags exclude a task. Those differ per board, so they stay out of the tree
along with columns: visibility, done-ness, priority, and dates are derived
like the column is. The tree holds only what every reader agrees on.

### Derivations (pure functions of forest + board + mode)

- `ownPlacement(node, board)`: layer 1. The column the line's own signals
  match, or none. In nested mode, open and done rows have none.
- `defaultPlacement(node, board)`: layer 3.
- `columnOf(node, board, mode)`: the chain. Memoized per derivation pass;
  parents resolve before children.
- `deriveCards(forest, board, mode): Card[]` with
  `Card = { node, column, pointers: { node, column }[] }`. The card's parent
  hint is `node.parent`; the card it moved out of is the card holding
  `node.parent`.
- `cardProgress(card)` and `cardMatches(card, filter)`: requirement 10.

### What goes away

From `Task`: `includeDescendantsInFilters`, `previewSourceChildren` filtering
(`withoutSeparateCardNodes`, `withoutDetachedSubtreeNodes`),
`detachedSubtaskRows` and `markDetachedSubtaskRow`, `sourceRowColumn`,
`parentTask`, `parentLabel`, and the parse loop's card decisions in
`tasks.ts`. Row actions take a `TaskNode` instead of `(card, rowIndex)`.

### Transition

`Task` stays the card type the components use, wrapping its `TaskNode`, so
components change little. Writes keep going through the existing line
transforms (`changeColumnTransform` and friends).

**Performance:** one node per task line. Nested-off boards already build a
`Task` per line; nested-on boards already build one per nested line and
discard it. Each derivation is one pass over the forest.

## Detailed Behavior

A status board: Todo (`[ ]`), Started (`/`), Review (`?`), Done. Nested mode
on.

```markdown
- [/] Ship release                  → card in Started
  - [ ] Write notes                 → stays on Ship release (open never places)
  - [?] Check build                 → own card in Review, "↳ Ship release"
    - [ ] Fix flaky test            → on Check build's card (inherits Review)
  - [x] Tag commit                  → stays on Ship release, ticked (done never places)
  - [/] Bump version                → stays on Ship release (same column)
```

- **Ship release** shows Write notes, Tag commit, Bump version, and a
  `→ Review` pointer for Check build. Progress 1/4: Write notes, Check
  build (by its own checkbox), Tag commit, Bump version. Fix flaky test
  counts only on Check build's card.
- Setting Write notes to `?` moves it to Review as its own card, next to
  Check build: two cards, each "↳ Ship release".
- Dragging Check build onto Started resets it to `[ ]`. It rejoins Ship
  release and Fix flaky test comes with it.
- Dragging Write notes onto Todo does nothing: Todo matches only `[ ]`.
- Ticking Fix flaky test on Check build's card keeps it there, ticked.
- Ship release itself set back to `[ ]` lands in Todo through the default
  value (it is top-level). Write notes, Tag commit, and Bump version come
  along; Bump version, at `/`, now differs from its parent and moves to
  Started as its own card.

A tag board behaves as in SPEC 0069: a child with its own `#tag` moves; an
untagged child inherits.

With nested mode off, every line above is its own card in the column its own
line resolves to, as on `main`.

## Open Questions

1. ✅ **Cancelled markers** (decided 2026-12-12): treated like done for
   subtasks (requirement 5).
2. **Sequencing with SPEC 0069.** SPEC 0069 lives on #247's branch, not on
   `main`. This spec is implemented on `main` first; #247 is then either
   dropped or redone on top of it, with SPEC 0069 rewritten to match. To
   decide once Phase 1 shows the size of the change. Until then, "SPEC 0069"
   here means the behavior on #247's branch.

## Implementation Plan

### Phase 1: Tree parse, boards unchanged ✅ COMPLETE
**Goal:** Every task line parses into a `TaskNode`; boards look and
behave exactly as before.

1. ✅ Pin today's behavior: tests that parse a nested fixture (tags,
   statuses, notes, done and cancelled rows, three levels deep) with nested
   mode on and off, and record each card's column, preview rows, progress,
   and filter matches.
2. ✅ `task_tree.ts`: `TaskNode`, `NoteNode`, `TaskForest` built from
   `buildSourceTree`, with parent links and line facts.
3. ✅ `Task` holds its `TaskNode` (`task.node`), set by both parsers (board
   and archive); ids unchanged.
4. ✅ Answer open question 1 (cancelled counts as done).
5. ✅ `npm run build`, `npm test`, `npm run lint`.
6. ✅ Manual: boards, ids (manual order, pins), block links, nested mode on
   and off, archive, and embedded boards behave as before (2026-12-12).

**Deliverable:** No visible change; the pinned tests pass on the tree.

**Implemented by:** [ab0983f](https://github.com/ErikaRS/task-list-kanban/commit/ab0983f)

### Phase 2: Column chain
**Goal:** Columns come from the precedence chain; in nested mode, status
moves subtasks except open and done.

1. ⬜ `ownPlacement`, `defaultPlacement`, `columnOf` (requirements 3–5).
2. ⬜ Parse and row moves use `columnOf`; remove `sourceRowColumn` and the
   `taggedColumn ?? column` comparisons.
3. ⬜ Move back resets the left column's signal, status included
   (requirement 7).
4. ⬜ Refuse subtask drops on open-only columns (requirement 9).
5. ⬜ Tests: the Detailed Behavior example; nested off unchanged; a `[ ]`
   column still takes top-level tasks.
6. ⬜ Gates.

**Deliverable:** The status board example behaves as specified. Closes SPEC
0069 Phase 5, item 5.

### Phase 3: Cards from the tree
**Goal:** `deriveCards` decides cards, card contents, and pointers.

1. ⬜ `deriveCards` replaces the card decisions in the `tasks.ts` parse loop.
2. ⬜ Remove the fields listed under "What goes away"; the parent hint and
   move-back read `node.parent`.
3. ⬜ Row actions take a `TaskNode`.
4. ⬜ Gates; the Phase 1 pinned tests still pass.

**Deliverable:** Same board as after Phase 2, with the card state gone.

### Phase 4: Counts and filters over a card's own tree
**Goal:** Requirement 10.

1. ⬜ `cardProgress`: rows under a pointer count only on their own card.
2. ⬜ `cardMatches`: rows under a pointer match only their own card.
3. ⬜ Update the pinned tests that encoded double counting.
4. ⬜ Gates.

**Deliverable:** Progress and filter matches agree with what each card shows.

### Phase 5: Docs and manual checks
1. ⬜ README (nested mode: status placement, open and done, refused drops),
   `README.architecture.md` (model vs derivations).
2. ⬜ Test vault: a status board fixture with the Detailed Behavior tree.

### Manual acceptance checks
- ⬜ Manual: on a status board, setting a subtask to another status moves it
  as its own card; setting it back to `[ ]` returns it.
- ⬜ Manual: ticking a subtask leaves it on its card; dropping a subtask on
  Done ticks it there.
- ⬜ Manual: dragging a subtask onto a `[ ]`-only column does nothing.
- ⬜ Manual: dragging a moved card onto its parent's column returns it with
  its subtree.
- ⬜ Manual: progress on a parent counts a moved subtask once and nothing
  under it.
- ⬜ Manual: nested mode off looks as on `main`.
