# Collapse empty sections — manual checks

Refs [#221](https://github.com/ErikaRS/task-list-kanban/issues/221), SPEC 0065.
Owner confirmed this checklist complete on 2026-12-05.

Open [[Kanban-Empty-Sections]] after reloading the updated plugin. This board
starts in column-dominant List with the option enabled. Tasks remain in this
folder, separate from the other test boards.

- [x] **Setting:** Display → Collapse empty sections starts on. Turn it off:
  automatically folded sections open. Turn it on again: empty sections fold.
- [x] **Independent sections:** Doing/work and Next/home contain cards. The
  Doing/home and Next/work sections fold despite their columns having tasks.
  Waiting is completely empty and folds to its outer column header.
- [x] **Add a task:** Expand Waiting, then expand an inner section. Add a task;
  it appears in that section. Complete, move, or delete it to check emptiness.
- [x] **Group-dominant List:** Choose group-dominant flow. Empty later and
  Unassigned groups fold; empty columns within populated groups also fold.
  Expand an outer group and then an inner section to add a task there.
- [x] **Table:** Switch to Table. Waiting and Done fold; empty later and
  Unassigned group tracks fold. Check column-dominant and group-dominant flow,
  including their reversed directions. Headers remain visible and expandable.
- [x] **Filtering:** Filter for `#project/work`; sections with no remaining
  cards fold. Clear the filter; populated sections open again.
- [x] **Persistent expansion exception:** Expand an empty section, then switch
  boards or reopen; it stays expanded. Add a task: it stays open. Remove that
  task: it now folds, because arrival cleared the exception.
- [x] **Persistent folded exception:** Collapse a populated section. Reopen or
  add another task: it stays folded. Remove all its tasks: it stays folded, but
  its exception clears. Add a task again: the section now opens automatically.
- [x] **Return to default:** Expand an empty section, then fold it again. Adding
  a task opens it. Likewise, fold a populated section and expand it again;
  removing its tasks folds it automatically.
- [x] **Filter transitions:** Fold a populated section, filter out its tasks,
  then clear the filter. It opens: becoming empty cleared its folded exception.
- [x] **Dynamic groups:** Group by file, fold a populated group, remove its last
  task, then add a task to that file. The group returns expanded.
- [x] **Inheritance:** Set the option in global board defaults. On a separate
  board with no override, check inheritance, an explicit off override, pin,
  and reset. Saved views must not change the option.
- [x] **Embeds:** The views below show automatic folds and cannot toggle or
  offer task-creation controls. Test in Reading view and Live Preview.
- [x] **Mobile/theme:** Check List on mobile, and settings/headers in another
  theme or vault configuration.

## List embed

```task-list-kanban
board: empty-sections/Kanban-Empty-Sections.md
layout: list
```

## Table embed

```task-list-kanban
board: empty-sections/Kanban-Empty-Sections.md
layout: table
```
