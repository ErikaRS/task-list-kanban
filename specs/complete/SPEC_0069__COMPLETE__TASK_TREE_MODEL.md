Status: COMPLETE
Implemented: 2026-12

# SPEC 0069: Task Tree Model

## Feature Request Summary

Refs [#246](https://github.com/ErikaRS/task-list-kanban/issues/246). Grew out
of reviewing [#247](https://github.com/ErikaRS/task-list-kanban/pull/247)
(movable subtask cards), which had to bolt card-specific state onto `Task`
for every nested-mode decision. The behavior #247 wanted becomes
[SPEC 0070](../SPEC_0070__IN_PROGRESS__NESTED_SUBTASK_CARDS.md), built on this model.

Today a `Task` is a card. The nested task tree exists only as anonymous
`SourceBlockNode` rows hanging off cards, and every nested-mode decision is
baked into the parse: which rows become cards (`hasOwningTaskAncestor`),
which rows a card shows (`withoutSeparateCardNodes`), which rows its filters
reach (`includeDescendantsInFilters`), and which column a line lands in (the
`Task` constructor). Changing any of those policies means changing the card.

This spec splits the two:

> **The model is what the Markdown says.** Every task line parses into a
> task node in one read-only tree. **Everything that mentions a board** (its
> columns, its cards, its counts, its filters) **is derived** from that tree.

The model never changes with a board setting or a display policy; settings
only pick which derivation runs. This spec reproduces today's boards exactly.
It adds no behavior; SPEC 0070 and later features (roll-ups such as earliest
due date, subtree moves, a tree view, links between tasks) change
derivations, not the model.

## User Requirements

1. **The Markdown file is the source of truth.** The tree is a fresh,
   read-only parse of the files each time. Every write is a line edit
   followed by a parse; nothing edits the tree in memory.
2. **The model holds only line facts**, the ones every reader agrees on: a
   task node has its file and row, raw line, indentation, status marker,
   text, tags, and block link, plus its parent and its nested items (tasks
   and notes) in file order.
3. **Reading a line is a derivation.** Whatever needs a board setting to
   read is derived per board, not stored: done, cancelled, ignored, and
   archived (status markers, archive settings, excluded tags), priority and
   dates (property schema), and the column.
4. **Columns come from reading the line.** A line's own signals (a
   placement tag, `#done`, a text literal, a priority, a status marker) are
   matched against the board's columns in one pass, in board order, with tag
   columns ranked by specificity. So a column that matches the open status
   `[ ]` and is listed before a tag column wins over that tag, as today.
   A done line has no column (the board shows it in Done) but keeps the
   column its tags name, for moving it back out.

   An **inherited column** (SPEC 0070, nested mode) applies only to a row
   that has one, and only when the row's own signals place nothing.
   Top-level tasks never have one, so they always resolve as above.
5. **Cards are derived per board.** Today's policy: with nested mode off,
   every visible task node is a card; with nested mode on, a visible task
   node is a card unless a task it sits under (other than an ignored one)
   is. A card's id is its node's id.
6. **A card's preview, progress, and filter matches are derivations over
   its tree**, reproducing today's rules, including the ones pinned in
   Phase 1 that only show with nested mode off.
7. **Ids are unchanged.** Every node takes today's id formula (text, file
   path, row), so cards keep the ids that manual order, pins, and selection
   already store.
8. **No visible change and no new settings.**

**Embedded board impact (SPEC 0057):** not applicable. The tree is
board-independent and every derivation takes the board's own settings, so
embedded boards derive the same cards as today.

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

### Derivations (pure functions of forest + board settings)

- **Reading** (`tasks/task_reading.ts`), over `TaskLineFacts` (raw line,
  status, text, tags; a `TaskNode` has them all):
  - `taskVisibility(facts, settings, excludedTags)`: visible, ignored, or
    archived. `buildSourceTree` uses it.
  - `readTaskLine(rawLine, status, settings)`: done and properties.
  - `placeTaskLine(facts, reading, columns, schema)`: the matched column,
    the column the line places the task in, and the tagged column
    (requirement 4).

  `Task` reads its own line with the same functions, which gives the same
  result as reading its node (tested). It keeps only what the card shows:
  which tags and text to display once placement tags are dropped.
- **Cards** (`tasks/task_cards.ts`): a `CardPolicy` is the only place the
  board's nested mode is read. It says which visible or archived nodes are
  cards (`isCard`) and how far each card's preview, progress, and filters
  reach (`coverage`), each one of:
  - `subtree`: every nested item, and the task's own continuation lines;
  - `own`: nested items that are not cards of their own, with their
    subtrees;
  - `line`: the task's first line alone.

  | Policy | Card | Preview | Progress | Filters |
  |---|---|---|---|---|
  | Nested off (`NESTED_TASKS_AS_CARDS`) | every task | `own` | `subtree` | `line` |
  | Nested on (`NESTED_TASKS_AS_SUBTASKS`) | no shown task above it | `subtree` | `subtree` | `subtree` |

  Nested-off progress is counted but never shown, and nested-off filters
  skip notes and continuation lines; both reproduce today (requirement 6).

  `deriveCards(forest, visibilityOf, policy, shown)` returns, in file
  order, each card's node and its `CardScope`: the policy's coverage and
  the nested rows that are cards of their own. The board derives with
  `shown` visible and the archive with archived. `Task` takes the scope:
  `previewSourceChildren`, `subtaskProgress`, `searchedSourceChildren`, and
  `searchedContinuation` apply it through `coveredSourceNodes`, which prunes
  the card's source rows (cards still render and write `SourceBlockNode`
  rows). Filters read the last two.

### What goes away

From `Task`: the column logic in its constructor (moves to `placeTaskLine`),
`includeDescendantsInFilters` (replaced by its `CardScope`), and
`withoutSeparateCardNodes`. From `tasks.ts` and the archive reader: the card
decision (`hasOwningTaskAncestor`) in the parse loops, and the source
tree's parent map, which the task tree replaces. `Task` stays the
card type the components use, wrapping its `TaskNode`; writes keep going
through the existing line transforms.

**Performance:** one node per task line, which nested-off boards already
pay. Each derivation is one pass over the forest.

## Detailed Behavior

None visible. The Phase 1 snapshots in `tasks/tests/task_tree.tests.ts`
define "unchanged": each card's column, preview rows, progress, and filter
matches for a nested fixture, with nested mode on and off. Every phase
keeps them passing untouched.

## Open Questions

1. ✅ **Cancelled markers** (decided 2026-12-12): for SPEC 0070, cancelled
   subtasks behave like done ones. Nothing here changes.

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

**Implemented by:** [2c23907](https://github.com/ErikaRS/task-list-kanban/commit/2c23907) ([#258](https://github.com/ErikaRS/task-list-kanban/pull/258))

### Phase 2: Reading and columns from the tree ✅ COMPLETE
**Goal:** A card's done-ness, visibility, and column are derived from its
node; boards unchanged.

1. ✅ `task_reading.ts`: `taskVisibility`, `readTaskLine`, `placeTaskLine`.
   Splitting own signals from default values (a `[ ]` column) would change
   which column wins when both match, so placement stays one pass in board
   order; requirement 4 says so.
2. ✅ `Task` takes its done-ness, properties, and column from them, and
   `buildSourceTree` its visibility; the constructor's column logic goes.
3. ✅ Tests (`task_reading.tests.ts`): every column kind, `#done`, done
   lines, board order, visibility, and reading a node gives its card's
   result. Phase 1 snapshots untouched.
4. ✅ Gates.
5. ✅ Manual: columns of every kind (tag, status, priority, text, Done,
   Uncategorized) look as before (2026-12-12).

**Deliverable:** No visible change; columns come from the tree.

**Implemented by:** [#260](https://github.com/ErikaRS/task-list-kanban/pull/260)

### Phase 3: Cards from the tree ✅ COMPLETE
**Goal:** `deriveCards` decides cards and what each covers; boards
unchanged.

1. ✅ `task_cards.ts`: `deriveCards` with today's two policies replaces the
   card decision in the board and archive parse loops.
2. ✅ Previews, progress, and filter matches read the card's scope; remove
   `includeDescendantsInFilters`, `withoutSeparateCardNodes`, and
   `hasOwningTaskAncestor`.
3. ✅ Tests (`task_cards.tests.ts`): both policies, archive cards, notes
   between tasks, ignored parents, and each extent. Phase 1 snapshots
   untouched.
4. ✅ Gates.
5. ✅ Manual: nested mode on and off, Hide completed, folding, and filters
   look as before (2026-12-12).

**Deliverable:** No visible change; `Task` holds no nested-mode policy.

**Implemented by:** [#260](https://github.com/ErikaRS/task-list-kanban/pull/260)

### Phase 4: Docs ✅ COMPLETE
1. ✅ `README.architecture.md`: the model and its derivations, the card
   policy table, and where new behavior goes.

**Implemented by:** [#260](https://github.com/ErikaRS/task-list-kanban/pull/260)
