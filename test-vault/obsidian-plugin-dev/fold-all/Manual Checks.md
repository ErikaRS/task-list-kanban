# Fold all — manual checks

Refs [#248](https://github.com/ErikaRS/task-list-kanban/issues/248), SPEC 0075.

Owner accepted the final single-chevron controls and authorized landing on 2026-12-17. The scenarios below remain a reusable regression checklist; individual device/theme checks were not reported as executed. Open [[Kanban-Fold-All]] with the updated plugin to run them.

- [ ] Beside the **total task count** above the board, the **Fold all** (right chevron) and **Unfold all** (down chevron) buttons with tooltips are both available at all times. Fold all hides subtasks, moved-task pointers, and notes on every displayed card, including Done. Card titles, progress, and actions remain visible.
- [ ] Unfold one card with its chevron, then click Fold all again. It folds again. Repeat with Unfold all after manually folding one card.
- [ ] Hide completed and moved subtasks on Plan launch. Fold all then Unfold all; the hide choices still apply.
- [ ] Fold all, then Add subtask on Plan launch. The card unfolds and the new row opens for editing.
- [ ] Use both commands in Table and List, grouped and ungrouped, in column- and group-dominant flow, and on mobile.
- [ ] Fold all, then filter `Plan` away and clear the filter, switch layouts, or reopen the board. Newly mounted cards start unfolded. A second open board is unaffected by commands here.
- [ ] Check keyboard access/focus, narrow widths, and another theme. The buttons remain usable.
- [ ] Inspect this note's read-only embeds. They have no folding commands and remain unchanged when using the full board's commands. Verify source Markdown is unchanged by folding.

## Read-only Table

```task-list-kanban
board: fold-all/Kanban-Fold-All.md
layout: table
```

## Read-only List

```task-list-kanban
board: fold-all/Kanban-Fold-All.md
layout: list
```
