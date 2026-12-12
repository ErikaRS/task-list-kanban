Status: COMPLETE

# SPEC 0070: Nested Subtask Cards

## Feature Request Summary

Refs [#246](https://github.com/ErikaRS/task-list-kanban/issues/246) and
[#222](https://github.com/ErikaRS/task-list-kanban/issues/222) (second half:
move subtasks independently while **Treat nested tasks as subtasks** is on).
Inspired by [#247](https://github.com/ErikaRS/task-list-kanban/pull/247) from
mattelacchiato and the review of it. This spec replaces #247 and its spec;
it is built fresh on the task tree model
([SPEC 0069](SPEC_0069__COMPLETE__TASK_TREE_MODEL.md)).

With nested mode on, a board shows only top-level tasks as cards, so a
subtask can never sit in a different column from its parent. In Jira terms,
a story's subtasks can't move across the board on their own.

The core idea is one rule, walking down the task tree:

> A card holds its task's whole subtree, except any child placed in a
> different column. That child takes **its whole subtree** to its own card
> in that column, and the same rule applies again inside that card.

So every card has exactly **one top-level task**, with everything else
nested under it. A subtask goes wherever its parent goes unless its own line
places it elsewhere. No new Markdown, no new settings.

## User Requirements

### Placement

1. **A subtask inherits its parent's column** unless its own line places it.
   With nested mode on, a subtask's column is what its own signals place
   (SPEC 0069 requirement 4), or else its parent's column. Top-level tasks,
   and every task with nested mode off, resolve exactly as today.
2. **Status places a subtask like any other signal, with three
   exceptions.** A tag, text literal, priority, or status marker on a
   subtask's own line places it, except:
   - **Open (`[ ]`)** never places a subtask. It is what every row has when
     nothing is set, so it can't be told apart from "unset". A column that
     matches `[ ]` still takes top-level tasks, and every task with nested
     mode off.
   - **Done** never places a subtask, whatever else its line carries, the
     same way done already beats tags on a top-level task. The parent's
     progress bar already shows it.
   - **Cancelled** behaves like done.
3. **Hidden parents hide their subtree.** Subtasks of a cancelled or
   archived task never become cards: what happens to the parent applies to
   its children. Subtasks of an ignored task stay cards, as today.
3a. **A done parent doesn't hold back an open subtask.** A placed subtask
   that isn't done becomes its own card even when its parent is done, since
   the subtask is still in progress.

### Cards

4. **The tree rule.** A subtask becomes its own card when its column
   differs from its parent's column, compared at every depth against its
   immediate parent. Its card holds its whole subtree, and the rule repeats
   inside it.
5. **One task per card.** Siblings placed in the same column are separate
   cards.
6. **The parent line.** A moved card shows "↳ parent" at its top, naming
   the task it sits under in the file (through any notes between). It is a
   plain label: it doesn't open anything.
7. **Pointer rows.** Where a moved subtask sat, its parent's card shows a
   faded, read-only row with a `→ Column` chip, and nothing under it. The
   subtask is interactive only on its own card. Clicking a pointer row does
   nothing.
8. **Hide moved subtasks**, a per-card toggle on the progress row next to
   **Hide completed subtasks**, hides the pointer rows. Both toggles show on
   every editable card that has a progress bar, even with nothing to hide.
9. **A moved card is a full card.** Editing, the status picker, adding
   subtasks, folding, selection, manual order, pins, and swimlanes treat it
   like any other card.

### Counting and filters

10. **Progress counts the card's own tree.** Each task on the card counts
    once: rows by their checkbox, and pointer rows by the moved subtask's
    own checkbox. Rows under a pointer count only on their own card.
11. **Filters match the card's own tree**: its task, its shown rows, and
    its pointer rows' own lines. Rows under a pointer match only their own
    card.

### Moving

12. **Moving a parent** carries every subtask that has no own signal. A
    subtask whose own column equals the parent's new column rejoins the
    parent's card.
13. **Dragging a subtask row onto another column** writes that column's
    signal on the row, which makes it a card there.
14. **Dragging a moved card onto its parent's column, or onto
    Uncategorized, reattaches it** by removing the signal of the column it
    left, so it inherits again. One rule for every kind of signal: a tag or
    text literal is removed, a priority is cleared, a status resets to open.
    It never gains the parent's signal, which would pin it in place.
15. **Dragging a moved card onto any other column** replaces its signal, as
    for any card.
16. **Drops that can't move anything are refused silently**: a subtask row
    dropped on the column it came from (usually a reorder that missed its
    target row), and a subtask dropped on a column that matches only `[ ]`,
    since writing `[ ]` can't place it.
17. **Dropping a subtask on Done ticks it.** It stays on (or returns to) its
    parent's card, ticked, and **Keep column metadata when completing**
    decides what happens to its tag as for any card. Ticking a moved card
    any other way returns it to its parent too.

**Embedded board impact (SPEC 0057):** cards are derived the same way, so
embedded boards show moved cards, parent lines, and pointer rows read-only.
No drags, and no Hide toggles (read-only cards show no progress toggles).

## High-Level Design

Everything here is a derivation policy over the SPEC 0069 tree; the model
does not change.

- **Columns:** one function, `taskColumn(facts, reading, parentColumn,
  board)` in `task_reading.ts`, holds the rule. Without a `parentColumn` it
  is the top-level rule, unchanged: Done when done, else where the line
  places it, else Uncategorized. With one (a subtask):
  - done or cancelled → `parentColumn` (it rides with its parent);
  - otherwise `placeTaskLine` with `statusPlaces: status !== " "`, so
    `[ ]` is not passed to the column matcher and a `[ ]` column cannot
    claim the row, while tags, text, priority, and other statuses match as
    usual; no own column → `parentColumn`.

  `placeTaskLine` takes a `statusPlaces` option and `readTaskLine` reads
  `cancelled`. A later "`[ ]` columns take subtasks" setting would only
  change what `statusPlaces` is given.
- **Cards:** `deriveCards` takes a `CardBoard` (visibility, cancellation,
  and `columnOf(node, parentColumn)` under the board's settings) and
  resolves each node's column once, parents first, through the policy's
  `parentOf`. `NESTED_TASKS_AS_SUBTASKS` now implements this spec:
  `parentOf` is the nearest enclosing task that is not ignored; a visible
  task is a card when it has none, or when its column differs from that
  parent's and no cancelled or archived task encloses it (requirement 3).
  Nested mode off keeps `parentOf` empty, so nothing inherits. Each card's
  `CardScope.separateCards` maps its nested cards' rows to their columns,
  and `CardScope.parent` is the task it sits under.
- **Parent line:** `CardScope.parent`, the policy's `parentOf` (through
  notes and ignored tasks). The card it moved out of is the card covering
  that task.
- **Preview, counts, and filters:** the `own` extent drops a separate
  card's row with its subtree. Nested mode uses a fourth extent,
  `pointers`, that keeps each separate card's own line and drops only what
  is under it: previews render those rows as pointers (requirement 7,
  `Task.pointerColumn`), and progress and filters count each pointer's own
  line once (requirements 10–11).
- **Writes:** existing line transforms. Reattach is `changeColumnTransform`
  to Uncategorized from the column the card left; a row drag writes the
  target column's signal; drop refusal is decided from the target column's
  definition.

## Detailed Behavior

A status board: Todo (`[ ]`), Started (`/`), Review (`?`), Done. Nested mode
on.

```markdown
- [/] Ship release                  → card in Started
  - [ ] Write notes                 → row on Ship release (open never places)
  - [?] Check build                 → own card in Review, "↳ Ship release"
    - [ ] Fix flaky test            → row on Check build (inherits Review)
  - [x] Tag commit                  → row on Ship release, ticked (done never places)
  - [/] Bump version                → row on Ship release (same column)
```

- **Ship release** shows Write notes, Tag commit, Bump version, and a faded
  `→ Review` row for Check build. Progress 1/4: Write notes, Check build,
  Tag commit, Bump version. Fix flaky test counts only on Check build.
- Setting Write notes to `?` makes it a second card in Review, also
  "↳ Ship release".
- Dragging Check build onto Started resets it to `[ ]`; it rejoins Ship
  release with Fix flaky test.
- Ticking Check build returns it to Ship release as a ticked row, with Fix
  flaky test under it.
- Dragging Write notes onto Todo does nothing: Todo matches only `[ ]`.
- Setting Ship release back to `[ ]` moves it to Todo (top-level tasks still
  use the `[ ]` column). Write notes and Tag commit come along; Bump
  version, at `/`, now differs from its parent and becomes its own card in
  Started.

A tag board, deeper:

```markdown
- [ ] Plan launch #todo
  - [ ] Book venue #planning        → own card in Planning, "↳ Plan launch"
    - [ ] Call venue                → row on Book venue
      - [ ] Ask about parking       → row on Book venue
    - [ ] Sign contract #later      → own card in Later, "↳ Book venue"
    - [ ] Send invites #todo        → own card in Todo, "↳ Book venue"
  - [ ] Make schedule               → row on Plan launch
    - [ ] Draft agenda #planning    → own card in Planning, "↳ Make schedule"
  - notes from kickoff              → row on Plan launch
```

- **Plan launch** shows Make schedule, the notes, and pointers for Book
  venue and Draft agenda. **Book venue** shows Call venue, Ask about
  parking, and pointers for Sign contract and Send invites.
- Book venue and Draft agenda are two separate cards in Planning.
- Send invites is compared with Book venue (Planning), not Plan launch, so
  it moves to Todo even though the top card is in Todo.
- Moving Plan launch to Later moves Make schedule and the notes with it;
  Book venue and Draft agenda stay in Planning.

## Open Questions

1. ✅ **A done parent's placed subtasks** (decided 2026-12-12): they become
   their own cards (requirement 3a).
2. ✅ **Closing #247** (decided 2026-12-12): closed with thanks and a link
   here once [#261](https://github.com/ErikaRS/task-list-kanban/pull/261)
   merged.

## Implementation Plan

Builds on [SPEC 0069](SPEC_0069__COMPLETE__TASK_TREE_MODEL.md)
(complete): `placeTaskLine` and `readTaskLine` in `task_reading.ts`, and
`CardPolicy`, `deriveCards`, and `CardScope` in `task_cards.ts`.

### Phase 1: Placed subtasks become their own cards
**Goal:** With nested mode on, a subtask whose line places it elsewhere
shows as its own card; its parent shows a pointer row. Changed through
the existing editing (status picker, text edit, ticking).

1. ✅ Nested-mode inheritance and the open, done, and cancelled exceptions
   (requirements 1–3).
2. ✅ The nested-mode card policy: tree rule, one task per card, hidden and
   done parents (requirements 3–5).
3. ✅ Parent line and inert pointer rows (requirements 6–7).
4. ✅ Progress and filters over the card's own tree (requirements 10–11);
   update the SPEC 0069 pinned snapshots on purpose.
5. ✅ Tests: both Detailed Behavior examples; nested off unchanged.
6. ✅ Gates; deploy to the test vault.

**Deliverable:** Retagging or restatusing a subtask moves it to its own
card; setting it back returns it.

### Phase 2: Hide moved subtasks
1. ✅ The per-card toggle; both Hide toggles show whenever the progress bar
   does (requirement 8).
2. ✅ Tests; gates; deploy.

**Deliverable:** Pointer rows can be hidden per card.

### Phase 3: Drags
1. ✅ Subtask row onto a column (requirement 13).
2. ✅ Moved card onto its parent's column or Uncategorized reattaches;
   onto another column replaces its signal (requirements 14–15).
3. ✅ Silent refusals (requirement 16) and Done (requirement 17). A row
   is also refused on Uncategorized, where it already rides, and a done
   row on Done; neither drop could move it.
4. ✅ Tests; gates; deploy.

**Deliverable:** Subtasks move across the board and back by dragging.

### Phase 4: Docs and fixtures
1. ✅ README: nested mode, placement exceptions, pointer rows, drags.
   `README.architecture.md`: the nested-mode policies.
2. ✅ Test vault: a status board and a tag board with the Detailed Behavior
   trees (`nested-subtasks/status` and `nested-subtasks/tags`).

### Manual acceptance checks
- ✅ Manual: on a tag board, tagging a subtask moves it with its subtree to
  its own card; removing the tag returns it (verified 2026-12-12).
- ✅ Manual: on a status board, setting a subtask to another status moves
  it; setting it back to `[ ]` returns it (verified 2026-12-12).
- ✅ Manual: ticking a moved card returns it to its parent, ticked (verified 2026-12-12).
- ✅ Manual: siblings in one column are separate cards, each with a parent
  line naming its immediate parent (verified 2026-12-12).
- ✅ Manual: pointer rows are faded and do nothing when clicked (verified 2026-12-12).
- ✅ Manual: Hide moved hides pointer rows (verified 2026-12-12).
- ✅ Manual: progress on a parent counts a moved subtask once and nothing
  under it (verified 2026-12-12).
- ✅ Manual: dragging a row onto a column, and a moved card back, work;
  refused drops change nothing (verified 2026-12-12).
- ✅ Manual: an embedded board shows the same cards read-only (verified 2026-12-12).
- ✅ Manual: nested mode off looks as before (verified 2026-12-12).
