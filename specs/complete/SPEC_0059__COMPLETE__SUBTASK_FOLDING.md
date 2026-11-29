Status: COMPLETE

Implemented: 2026-11

# SPEC 0059: Subtask Folding — Sub-bullets and Completed Subtasks

## Feature Request Summary

Refs [#215](https://github.com/ErikaRS/task-list-kanban/issues/215), [#216](https://github.com/ErikaRS/task-list-kanban/issues/216).

A card's fold chevron sits in the subtask progress row. That row exists only
when the card has visible subtasks and **Treat nested tasks as subtasks** is on.

- **#215 (bug):** a card with nested sub-bullets but no subtasks has no fold
  control, so its sub-bullets can't be folded. Folding should cover every
  nested row, not just cards that happen to have subtasks.
- **#216:** besides folding everything, a card should be able to fold only its
  completed subtasks and keep the remaining work and notes visible.

The design aim is to keep the controls simple. Each card gets two controls, and
each one has a single meaning:

| Control | Shown when | What it does |
|---|---|---|
| **Fold chevron** ▼ / ▶ | The card has any nested content | Folds or unfolds *everything*: all subtasks, all sub-bullets, and all other nested Markdown. |
| **Hide completed toggle** | The card has at least one completed subtask, or the toggle is on | Hides completed subtasks only. It has no sub-bullet options. |

## User Requirements

1. Any card with nested content (subtasks, sub-bullets, or other nested
   Markdown) has a fold chevron, whether or not it has subtasks and whether or
   not **Treat nested tasks as subtasks** is on.
2. Folding a card hides all of its nested rows and the "+ Subtask" button.
3. A card with completed subtasks offers a **Hide completed** toggle.
4. Hide completed hides each completed subtask along with its own nested
   content. It never hides a sub-bullet or other non-task row on its own.
5. A completed subtask stays visible if an open subtask is nested under it,
   so the open work keeps its context.
6. Fold and Hide completed are independent. Fold wins while it is on.
   Unfolding returns the card to its Hide completed state.
7. The progress bar always counts every subtask, including hidden ones.
8. "Completed" means done **or cancelled** (or archived). Cancelled subtasks
   are hidden by Hide completed and count as done in the progress bar.
9. Folding and hiding only change what is shown. They never write to the
   Markdown source.

## High-Level Design

### Card layouts

```text
Card with subtasks, everything shown

  [ ] Plan launch
  ▼ ████████░░░░  2/4 (50%)  ☑̸        ← ☑̸ = Hide completed toggle (off)
      [x] Draft post
        - link to draft
      [ ] Book venue
      - venue shortlist
  + Subtask

Hide completed on

  [ ] Plan launch
  ▼ ████████░░░░  2/4 (50%)  ☑̸        ← toggle shown active (accent colour)
      [ ] Book venue
      - venue shortlist
  + Subtask

Folded (Hide completed on or off)

  [ ] Plan launch
  ▶ ████████░░░░  2/4 (50%)  ☑̸
```

```text
Card with only sub-bullets (no progress row)

  [ ] Call dentist
  ▼ ──────────────────              ← summary row: chevron + faint divider
      - ask about Thursday
      - insurance card in wallet

  [ ] Call dentist
  ▶ ⋯                               ← folded: Obsidian's folded-content marker
```

### Fold chevron

- Shown when `task.sourceChildren.length > 0`. Neither the subtask count nor the
  nested-task setting matters.
- It always sits at the start of a **summary row** between the card's text and
  its nested content, shifted left under the card's checkbox. It stays in the
  same place whether the card is folded or not. Cards with subtasks use the
  progress row. Cards without one get a summary row of their own:
  - Expanded: the chevron and a faint divider marking where the card's details
    start.
  - Folded: the chevron and `⋯`, the marker Obsidian's editor shows after folded
    content. Clicking `⋯` also unfolds.
- **The summary row has no count.** The only number on any card is subtask
  progress, so a number always means subtasks. An earlier draft showed "N items",
  but that counted nested blocks while progress counts subtasks, and the two read
  as the same thing.
- An earlier draft put the chevron beside the first nested row so expanded cards
  wouldn't grow. That read as folding just that row, and the chevron moved when
  folded, so it was replaced by the summary row.
- A `button` with `aria-expanded`. Its label, which Obsidian shows as the
  tooltip, names the next action: "Fold nested items", or "Unfold nested items"
  while folded. It keeps `aria-expanded`, since "Unfold…, collapsed" reads
  consistently. On mobile its hit area is at least 32×32px.

### Hide completed toggle

- An icon button at the end of the progress row, using the Lucide icon
  `list-checks`.
- Visibility:
  - If the card has no completed subtask and the toggle is off, it is not
    rendered, because there is nothing to hide.
  - Desktop: shown on card hover/focus, and always while it is on.
  - Mobile: always shown when rendered.
- Off: a faint icon with a hover fill. On: a pressed, accent-tinted chip, like
  Obsidian's active toolbar toggles. Colour alone didn't read as a toggle.
- No `title` attribute on either control. Obsidian already shows `aria-label` as
  a tooltip, so a `title` adds a second, native tooltip.
- The toggle's label names the next action: "Hide completed subtasks" when off,
  "Show completed subtasks" when on. Obsidian shows it as the tooltip. It has no
  `aria-pressed`, because a pressed state on top of an action label makes screen
  readers announce something contradictory. The pressed chip is visual only.
- The toggle is tied to subtasks, so it exists only where the progress row
  exists: nested-task setting on and at least one visible subtask.

### State model

The current `isSubtasksCollapsed` becomes two independent booleans in
`task.svelte`:

```typescript
let folded = false;
let hideCompleted = false;

$: renderedChildren = folded
	? []
	: hideCompleted
		? filterCompletedSourceNodes(task.sourceChildren, node => task.isSourceTaskClosed(node))
		: task.sourceChildren;
```

As built, folding skips rendering the nested rows and `renderedChildren` only
applies Hide completed.

**Fade-out.** A subtask that closes while Hide completed is on stays rendered
with an `is-fading-out` class. It holds fully visible in its checked state for
700ms, fades over 350ms (ease-out), and then leaves. With a fade alone, the
subtask seemed to vanish at once. The card sets both timings as CSS custom
properties. The card compares open subtask row indexes between updates to spot
rows that just closed. A Svelte `out:` transition isn't used. Rows are keyed by
row index, so adding a subtask shifts keys and would replay the transition on
unrelated rows.

Both are session state, as the fold is today. They are not persisted, because
task ids hash content + path + row and change on edit. State is lost when the
card remounts (content edit, move to another file), as it is today.

### Hide-completed visibility rule

Put a pure helper in `tasks/source_block.ts` and test it there:

```typescript
/**
 * Returns the source tree to render with completed subtasks hidden.
 * A completed task node is hidden with its whole subtree unless that subtree
 * contains an open visible task. Raw and ignored-status rows are never hidden
 * on their own.
 */
export function filterCompletedSourceNodes(
	nodes: SourceBlockNode[],
	isComplete: (node: SourceTaskNode) => boolean,
): SourceBlockNode[];
```

The helper returns a pruned copy of the tree: new node objects with filtered
`sourceChildren`, keeping the original `rowIndex` and `source`.
`TaskSourceRows` renders it unchanged. Row actions keep working because they
address rows by `rowIndex`.

Rule, applied recursively:

1. **Raw row** or **ignored-status task row**: keep it, and filter its children.
2. **Open visible task**: keep it, and filter its children.
3. **Completed task** (`Task.isSourceTaskClosed`): if any descendant is an open
   visible task, keep it and filter its children. Otherwise drop it and its
   whole subtree.

### What counts as completed

Add one helper on `Task`, used by both Hide completed and the progress bar:

```typescript
/** Done, cancelled, or archived. Used for subtask display only. */
isSourceTaskClosed(node: SourceTaskNode): boolean;
```

- It returns true when the status matches the done markers or the cancelled
  markers, or when the row is archived. It uses the board's configured marker
  settings (SPEC 0008).
- **Progress bar change:** the count moves into `Task.subtaskProgress`, which
  uses `isSourceTaskClosed` instead of `isSourceTaskStatusDone`. A cancelled
  subtask now counts toward `X/Y`. Archived subtasks stay out of the count as today,
  because `getVisibleSourceTaskDescendants` excludes them.
- `isSourceTaskLineComplete` stays as it is. `changeTaskStatus` and the subtask
  status action use it to stamp and clear completion dates, and cancelling a
  task must not stamp a done date.
- The existing done styling on subtask rows (`isSourceTaskStatusDone`) is
  unchanged. This spec does not restyle cancelled rows.

### Example

```markdown
- [ ] Plan launch
  - [x] Draft post
    - link to draft
  - [x] Pick date
    - [ ] Confirm with venue
  - notes from kickoff
    - [x] Send invite
  - [ ] Book venue
```

| State | Rendered rows under "Plan launch" |
|---|---|
| Default | all 7 rows, progress `3/5 (60%)` |
| Hide completed | Pick date › Confirm with venue · notes from kickoff · Book venue (progress still `3/5 (60%)`) |
| Folded | none (progress row `3/5 (60%)` with ▶) |

"Draft post" is hidden with its sub-bullet. "Pick date" stays because it has an
open child. "notes from kickoff" is a sub-bullet, so it stays even though its
only child is hidden.

## Detailed Behavior

- **Checking a subtask while Hide completed is on:** the row stays visible in
  its checked state for 700ms, fades over 350ms ease-out, then leaves the
  list. The progress bar updates at once. To see it again, turn the toggle off.
- **"+ Subtask":** hidden while the card is folded. Shown while Hide completed
  is on.
- **Subtask drag-reorder while Hide completed is on:** hidden rows are not drop
  targets. A drop is placed relative to the visible target row's source block,
  and hidden rows keep their source positions. `moveSourceBlockRow` already
  works on row indexes, so no new move logic is needed.
- **Filters, counts, grouping, sorting:** no change. Filters still match all
  subtask text (`includeDescendantsInFilters`), so a card can match on a hidden
  completed subtask.
- **Dense list cards (SPEC 0055):** both controls behave the same way.
- **Nested-task setting off:** nested rows still render inline (SPEC 0056), so
  the chevron works. There is no progress row in this mode, so the chevron uses
  the divider summary row and there is no Hide completed toggle.

### Embedded board impact (SPEC 0057)

Both controls are hidden when `taskActions` is undefined, as the chevron is
today. Embedded cards render all nested rows. Neither control adds a display
setting or a presentation rule.

## Alternatives Considered

- **A three-state chevron** (expanded → hide completed → folded). This gives
  one control, but the next click is hard to predict and the icon needs three
  states. Rejected to keep "chevron = fold everything".
- **Hide completed in the card's ⋯ menu.** This adds no visible control, but
  the state isn't visible on the card and it takes two clicks to undo.
- **A board-wide mode in the View panel.** Not requested. A board-level default
  could be added later on top of the same per-card state.

## Decisions

- **Cancelled subtasks** count as completed. Hide completed hides them, and the
  progress bar counts them as done (owner, 2026-11-28).
- **Hide completed icon:** `list-checks`, shown as a pressed chip while on.
- **No count on the fold row**, so the only number on a card is subtask progress
  (owner, 2026-11-28).

## Implementation Plan

### Phase 1: Fold any card with nested content ✅ COMPLETE

**Goal:** Every card with nested content can be folded, which fixes #215.

1. ✅ Show the chevron when `task.sourceChildren.length > 0`. Drop the
   subtask-count and nested-setting conditions.
2. ✅ Without a progress row, add a summary row: chevron + divider when expanded,
   chevron + clickable `⋯` when folded. No count.
3. ✅ Convert the chevron to a `button` with `aria-expanded` (`FoldChevron.svelte`).
   Use a 32px mobile hit area.
4. ✅ Keep the chevron hidden when `taskActions` is undefined.
5. ✅ Test (component): a card with only sub-bullets folds and unfolds (chevron
   and `⋯`), and its summary row has no count. A card with no nested content has
   no chevron. A read-only card has no chevron.
6. ✅ Manual: fold sub-bullet-only cards and subtask cards in Table and List
   layouts, with the nested-task setting on and off, on desktop and mobile.

**Deliverable:** Sub-bullet-only cards fold. Subtask cards fold as today.

**Implemented by:** [311bfa0](https://github.com/ErikaRS/task-list-kanban/commit/311bfa0)

### Phase 2: Hide completed subtasks ✅ COMPLETE

**Goal:** A card can hide its completed subtasks while keeping notes and open
work visible (#216).

1. ✅ Add `filterCompletedSourceNodes` to `tasks/source_block.ts`.
2. ✅ Add `Task.isSourceTaskClosed` and `Task.subtaskProgress`. Switch the progress count to it.
   Test (unit): a cancelled subtask counts as done in progress, and a cancelled
   status transition still writes no completion date.
3. ✅ Add the `hideCompleted` state and the toggle button to the progress row in
   `task.svelte`, with the visibility rules above. Render the pruned tree.
4. ✅ Fade out a subtask that becomes completed (700ms hold, then a 350ms ease-out fade).
5. ✅ Test (unit, `filterCompletedSourceNodes`): completed leaf hidden; completed
   task with raw children hidden with its subtree; completed task with an open
   descendant kept; raw row with only completed children kept; ignored-status
   row kept; cancelled subtask hidden; archived subtask hidden; input tree not
   mutated.
6. ✅ Test (component): one wiring check. The toggle hides a done subtask and
   keeps a sibling sub-bullet. Folding hides everything. Unfolding restores the
   hidden-completed view. A subtask closed while hiding holds, fades, then
   leaves after 1050ms (fake timers).
7. ✅ Manual: check a subtask while the toggle is on (it fades out and progress
   updates). Drag-reorder with hidden siblings. Check toggle visibility on hover
   (desktop) and always-on (mobile).

**Deliverable:** Fold everything and Hide completed both work per card.

**Implemented by:** [21a3a97](https://github.com/ErikaRS/task-list-kanban/commit/21a3a97)

## Verification

- ✅ `npm run build`
- ✅ `npm test`
- ✅ Manual checks listed in each phase, run in the test vault (owner confirmed
  2026-11-28).
