Status: COMPLETE
Implemented: 2026-12

# SPEC 0065 — Collapse Empty Board Sections

## Feature Request Summary

Add a board-wide **Collapse empty sections** setting. The original request
was per-column; owner feedback favored a board setting that also handles empty
sections within a populated column. Refs [#221](https://github.com/ErikaRS/task-list-kanban/issues/221).

## User Requirements

1. One board setting, off by default, collapses empty sections automatically.
2. Table folds empty columns and empty group rows (including transposed flows).
3. List also folds empty column/group intersections independently, so an empty
   group section can fold even when its column has tasks elsewhere.
4. Preserve collapsed headers and task-creation access. New content opens an
   automatically folded section. Remember manual choices across reopening only
   while they differ from the automatic default; discard an exception once it
   matches the default.
5. Determine emptiness from tasks visible after filtering and grouping. Keep
   existing Uncategorized/Done visibility rules.
6. Support global board defaults with the existing board override/pin/reset
   behavior; saved views do not include this setting.

## High-Level Design

Store optional `collapseEmptySections` in board settings. Expose a native toggle
in Display, shared by board settings and the global defaults editor. Apply the
policy in `board_presentation.ts` after deriving the matrix, using complete
matrix cells. Table consumes effective axis folds; List additionally consumes
presentation-only effective `BoardCell.collapsed` for its inner sections.

Retain existing `collapsedColumns`/`collapsedGroups`/`collapsedCells` for manually
folded exceptions; add board-local `expandedSections` keyed by section kind and
id for manually expanded exceptions. Presentation returns effective folds,
automatic defaults, and normalized saved exceptions. The full board saves
exception cleanup after complete task indexing. Automatic defaults themselves
are never saved and task Markdown is never changed by folding.

The task store exposes readiness only after every initial file has loaded
successfully. Incomplete or failed scans cannot discard preferences; obsolete
scan generations cannot mutate the live task cache. Invalid filters likewise
suspend cleanup. Embeds remain read-only.

Embedded board impact: shared presentation applies the same folds to embeds;
existing collapse glyphs remain noninteractive without `taskActions`. No new
renderer setting props or task-parser inputs are needed.

## Detailed Behavior

- Missing/false means existing behavior. When true, fold a column if all its
  cells are empty, a real group if all its visible-column cells are empty, and
  each empty inner List section. Never fold the synthetic ungrouped lane.
- Filters and grouping determine cell contents before collapse is evaluated.
  A manually collapsed group still has tasks and cannot make its column empty.
  All configured empty lanes retain their headers.
- The default is folded when empty with the option on, otherwise expanded.
  Manual choices are saved only when opposite to that default. They survive
  board switches and reopening while they remain exceptions.
- **Expanded + empty:** save an expanded exception. When a task appears, the
  area remains expanded and the exception is removed. It will fold the next
  time it becomes empty.
- **Folded + populated:** save a folded exception. More tasks do not open it.
  When it empties, it remains folded and the exception is removed. The next
  arriving task then opens it.
- Clicking back to the current default immediately removes the saved exception.
  Adding/removing/moving/completing tasks and valid filter changes all use these
  rules. A group disappearing when its last task leaves counts as empty; folds
  belonging to other grouping configurations are retained.
- Turning the setting off makes expanded the default, so visible expanded
  exceptions disappear and explicit folds remain. Unknown/inactive sections
  retain their saved preferences until their defaults can be evaluated.
- Expanding an outer section does not expand its independently folded inner
  sections; each header controls its own section.
- Table's individual cells share grid tracks, so only whole axes can reclaim
  Table space. List's inner sections can fold independently in both hierarchies.
- Existing special-column visibility takes priority: hidden columns stay
  hidden; visible special columns participate in automatic folds.
- No changes to task placement, ordering, counts, Markdown, or schema parsing.

## Implementation Plan

### Phase 1: Automatic empty-section collapse ✅ COMPLETE

**Goal:** Configure and render automatic folds with usable manual expansion.

1. ✅ Add the optional board setting, global inheritance, and Display toggle.
2. ✅ Apply the shared presentation policy, List folds, and persistent exception-only overrides.
3. ✅ Verify persistence, filtered/grouped emptiness, both exception lifetimes,
   matching-default clicks, disappearing groups, List interaction, failed/partial
   indexing, and overlapping scans using focused tests.
4. ✅ Rerun full build (0 Svelte errors/warnings), all 1,307 tests in 90 files, lint, and community lint after the persistence refinement.
5. ✅ Owner confirmed manual testing complete on 2026-12-05, including the [manual checklist](../../test-vault/obsidian-plugin-dev/empty-sections/Manual%20Checks.md).

**Deliverable:** Empty board sections fold without disappearing or losing task-creation access.

**Implemented by:** [64a3d5f](https://github.com/ErikaRS/task-list-kanban/commit/64a3d5f) and [#243](https://github.com/ErikaRS/task-list-kanban/pull/243).

**Acceptance:** The owner confirmed manual testing complete and approved check-in
and release on 2026-12-05. All automated checks pass; no acceptance checks remain.
