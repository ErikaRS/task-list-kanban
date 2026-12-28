Status: COMPLETE
Implemented: 2026-12

Owner confirmed manual testing and authorized merging into `main` on 2026-12-24 (`b0e7805`..`4333c80`). Individual sub-items below are retained as a reusable regression checklist in `test-vault/obsidian-plugin-dev/multi-sort/`. Refs [#185](https://github.com/ErikaRS/task-list-kanban/issues/185).

# SPEC 0076 — Multiple Sort Orders

## Feature Request Summary

GitHub issue: [#185](https://github.com/ErikaRS/task-list-kanban/issues/185) — FR: Support multiple sort orders.

Boards currently support only a single sort criterion (`columnOrderMode` + `sortProperty` + `sortDirection`). This spec adds ordered multi-level sorting (`sortOrders`), where tasks that compare equal under the *N*th criterion are ordered by the *(N+1)*th criterion (for example, `Status ↑ → Priority ↓ → Due ↑`), with `File order` always serving as the implicit final tiebreaker.

`Manual` sorting is supported **anywhere in the sort chain (at most once)**:
- Criteria **before** `Manual` partition each cell into contiguous sort tiers (bounds); manual drag-and-drop and lazy prefix-pinning operate strictly **within the dragged card's tier**, with drag-time UI affordances that dim out-of-bound cards, subtly highlight the valid bound, and reject out-of-bound reorder drops.
- Criteria **after** `Manual` order the **unpinned tail** within each tier (for example, `Manual → Due ↑` pins top cards manually while sorting unpinned cards by due date instead of file order).

One shared multi-sort editor component (`SortOrderEditor.svelte`) powers both the board **View** popover and the **Global saved views** builder in plugin settings (without exposing task properties in the global editor), so there is a single UI to maintain.

**Embedded board impact:** embedded read-only boards (SPEC 0057) automatically render tasks using the full multi-sort chain through `board_presentation.ts` → `deriveBoardMatrix` (including multi-sort saved views applied via `view:`), with `"sortOrders"` added to `PRESENTATION_SETTING_KEYS`. Because embeds pass `taskActions = undefined`, all drag-and-drop reorder targets, bound highlights, and pin controls remain hidden in read-only mode.

## User Requirements

1. **Multi-level tie-breaking sort:** Users can configure an ordered list of sort criteria on a board. Within identical values of criterion *N*, tasks are sorted by criterion *N+1*, falling back to `File order` as the implicit final tiebreaker.
2. **Independent direction per criterion:** Each directional criterion (`Task name`, any `Property`) has its own independent Ascending / Descending toggle (for example, `Status ↑ → Priority ↓ → Due ↑`). `File order` and `Manual` are non-directional.
3. **No duplicate or dead criteria:**
   - Each distinct criterion (`Task name`, `Manual`, or a given property key) may appear at most once in the list.
   - `File order` is a total order with no ties and is always the implicit final tiebreaker, so it can only appear as a single-level sort (`[File order]`) and terminates the list (no `+ Add sort` after `File order`).
4. **Manual sorting anywhere in the chain (at most once):**
   - `Manual` may be sole (`[Manual]`), final (`Status ↑ → Priority ↓ → Manual`), leading (`Manual → Due ↑`), or middle (`Status ↑ → Manual → Priority ↓`).
   - Criteria preceding `Manual` define contiguous equivalence tiers (bounds) within each cell `(groupId, columnId)`.
   - Within each bound, pinned cards form a contiguous prefix in stored manual order, and unpinned cards follow in the order defined by criteria *after* `Manual`, then `File order`.
   - Dragging a card to reorder within its cell pins lazily within **that bound only**, without disturbing pins in other bounds of the same cell or hidden filtered pins.
   - Unpinning a card returns it to the unpinned tail of its bound (sorted by any post-`Manual` criteria, then `File order`).
5. **Drag-time UI affordances for bounded manual sorting:**
   - At rest, columns keep their current uncluttered appearance (no tier dividers).
   - While dragging a card in a cell where `Manual` is preceded by one or more criteria, cards outside the dragged card's bound dim and refuse reorder drops (no insertion marker), while cards inside the dragged card's bound stay full contrast with a subtle bound highlight and accept reorder drops normally.
   - Cross-column and cross-swimlane drag-and-drop remain available for every card, including cards that are alone in their sort bound.
   - Bounded drag works identically across mouse drag, touch long-press drag, Table Fixed, Table Fill (horizontal grid), Desktop List, and Mobile List.
6. **Add, edit, reorder, and remove sort levels in View:** Users can add sort levels, change a level's criterion or direction, move levels up/down, and remove levels in the board **View** popover (desktop and mobile).
7. **Saved views & shared Global Saved Views editor:**
   - Board saved views capture and apply full multi-sort chains.
   - Global Saved Views in plugin settings reuse the **same** multi-sort editor component with task properties hidden (`Leave unchanged`, `File order`, `Task name`, `Manual`), avoiding two subtly different sort UIs.
8. **Full backward compatibility:** Existing boards with `columnOrderMode` / `sortProperty` / `sortDirection` and existing saved views with single-sort `{ mode, property, direction }` load and render identically without manual migration. Existing `manualOrder` data requires no schema migration.

## High-Level Design

### Data Model & Normalization

Add `SortOrderCriterion` and normalization helpers in `src/parsing/properties/comparators.ts` (or a sibling `src/parsing/properties/sort_orders.ts` re-exported from `comparators.ts`):

```ts
export interface SortOrderCriterion {
	mode: ColumnOrderMode;
	/** Property key when `mode === ColumnOrderMode.Property`; omitted otherwise. */
	property?: string | null;
	/** Sort direction for directional modes (`TaskName`, `Property`); `"asc"` for non-directional modes. */
	direction: SortDirection;
}
```

Key pure helpers:
- `isDirectionalSortMode(mode: ColumnOrderMode): boolean` — `mode === ColumnOrderMode.TaskName || mode === ColumnOrderMode.Property`.
- `sortCriterionKey(criterion: SortOrderCriterion): string | null`:
  - `FileOrder` → `"file"`
  - `TaskName` → `"task-name"`
  - `Manual` → `"manual"`
  - `Property` → trimmed non-empty `property` as `"prop:<key>"`, or `null` if missing/blank.
- `normalizeSortOrders(criteria: readonly SortOrderCriterion[] | undefined): SortOrderCriterion[]`:
  1. Drop invalid entries (`sortCriterionKey(c) === null`).
  2. Normalize each entry:
     - For `FileOrder` and `Manual`: `{ mode, direction: "asc" }` (no `property`).
     - For `TaskName`: `{ mode, direction: c.direction === "desc" ? "desc" : "asc" }` (no `property`).
     - For `Property`: `{ mode, property: c.property!.trim(), direction: c.direction === "desc" ? "desc" : "asc" }`.
  3. Deduplicate by `sortCriterionKey` (keep first occurrence).
  4. Handle `FileOrder`:
     - If `FileOrder` is first, return `[{ mode: ColumnOrderMode.FileOrder, direction: "asc" }]` (nothing after it can ever run).
     - If `FileOrder` appears after another criterion, truncate at `FileOrder` and drop the redundant trailing `FileOrder` (since `FileOrder` is already the implicit final tiebreaker).
  5. If the result is empty, return `[{ mode: ColumnOrderMode.FileOrder, direction: "asc" }]`.
- `resolveSortOrders(settings: Pick<SettingValues, "sortOrders" | "columnOrderMode" | "sortProperty" | "sortDirection">): SortOrderCriterion[]`:
  - If `settings.sortOrders` is defined and non-empty, return `normalizeSortOrders(settings.sortOrders)`.
  - Otherwise build a single-element list from legacy `columnOrderMode`, `sortProperty`, `sortDirection` and pass through `normalizeSortOrders`.
- `hasManualSort(orders: readonly SortOrderCriterion[]): boolean` — `orders.some((o) => o.mode === ColumnOrderMode.Manual)`.
- `splitSortOrdersAtManual(orders: readonly SortOrderCriterion[])`:
  - Returns `{ hasManual: boolean; preceding: SortOrderCriterion[]; following: SortOrderCriterion[] }`.

### Settings & Saved View Schema (`settings_store.ts`, `setting_descriptors.ts`, `saved_views.ts`)

1. **Board settings (`settings_store.ts`):**
   - Define `sortOrderCriterionSchema`:
     ```ts
     const sortOrderCriterionSchema = z.object({
     	mode: z.enum(ColumnOrderMode),
     	property: z.string().nullable().optional(),
     	direction: z.enum(["asc", "desc"]).catch("asc"),
     });
     ```
   - Add `sortOrders: z.array(sortOrderCriterionSchema).optional()` to `settingsObject` and `SettingValues`.
   - In `parsePartialSettingsRecord`: salvage valid entries from a partially malformed `sortOrders` array (mirroring `columns` and `savedViews`), so one corrupted sort entry never resets unrelated board settings.
   - In `parseSettingsOverrides`:
     - If `sortOrders` is present, normalize it via `normalizeSortOrders`.
     - If `sortOrders` is absent and any legacy field (`columnOrderMode`, `sortProperty`, `sortDirection`) is present in overrides, migrate them into `overrides.sortOrders = resolveSortOrders(partial)` and omit the legacy keys from `overrides` (same read-time migration pattern as `showProperties` → `propertyDisplay`).
     - Keep `columnOrderMode`, `sortProperty`, `sortDirection` in `settingsObject` and `SettingValues` so legacy frontmatter validates cleanly and programmatic test fixtures constructing `{ ...defaultSettings, columnOrderMode: ... }` continue to work via `resolveSortOrders`.
   - Classify `sortOrders: BOARD_LOCAL` in `SETTING_DESCRIPTORS` (`setting_descriptors.ts`).
   - Add `"sortOrders"` to `PRESENTATION_SETTING_KEYS` in `board_presentation.ts`.

2. **Saved views (`settings_store.ts`, `saved_views.ts`, `global_view_draft.ts`):**
   - Extend `savedViewSchema.shape.sort` to accept both the new multi-sort object and the legacy single-sort object, normalizing both to `{ orders: SortOrderCriterion[] }`:
     ```ts
     const savedViewSortSchema = z
     	.union([
     		z.object({ orders: z.array(sortOrderCriterionSchema).min(1) }),
     		z.object({
     			mode: z.enum(ColumnOrderMode).catch(ColumnOrderMode.FileOrder),
     			property: z.string().nullable().optional(),
     			direction: z.enum(["asc", "desc"]).catch("asc"),
     		}),
     	])
     	.transform((value) => ({
     		orders: "orders" in value
     			? normalizeSortOrders(value.orders)
     			: normalizeSortOrders([value]),
     	}));
     ```
   - `captureSavedViewProperties(settings, overrides)`:
     - When `hasOwn(overrides, "sortOrders") || hasOwn(overrides, "columnOrderMode") || hasOwn(overrides, "sortProperty") || hasOwn(overrides, "sortDirection")`, capture `properties.sort = { orders: structuredClone(resolveSortOrders(settings)) }`.
   - `applySavedViewProperties(settings, view)`:
     - When `view.sort` is present, set `next.sortOrders = structuredClone(normalizeSortOrders(view.sort.orders))` and clear legacy `columnOrderMode`, `sortProperty`, `sortDirection` to `undefined`.
   - `buildSavedViewProperties` in `global_view_draft.ts`:
     - Accept `sortOrders?: SortOrderCriterion[]`. When non-empty, set `properties.sort = { orders: normalizeSortOrders(input.sortOrders) }`; when empty/undefined, omit `properties.sort` (Leave unchanged).

### Multi-Sort & Bounded Manual Engine (`board_matrix.ts`, `manual_order.ts`, `task_manual_order_actions.ts`)

1. **Multi-criteria comparator (`board_matrix.ts` / `comparators.ts`):**
   - Extract `compareTasksByCriteria(a, b, criteria, options)` that iterates `criteria` in order:
     - `ColumnOrderMode.FileOrder` → `compareByFile(a, b)`
     - `ColumnOrderMode.TaskName` → `compareByTaskName(a, b, criterion.direction)` (numeric-aware `Intl.Collator`)
     - `ColumnOrderMode.Property` → `compareByProperty(a, b, criterion.property, criterion.direction, options)`
     - Returns the first non-zero result, or `0` if all criteria tie.
   - `deriveBoardMatrix` resolves `orders = resolveSortOrders(settings)` and calls `splitSortOrdersAtManual(orders)`:
     - Sort each primary bucket's tasks by:
       `compareTasksByCriteria(a, b, preceding, options) || compareTasksByCriteria(a, b, following, options) || compareByFile(a, b)`.
     - After secondary (swimlane) partitioning, for each cell `(pId, sId)`:
       - If `!hasManual`: `tasks = cellTasks`, no `manualBounds`.
       - If `hasManual`:
         1. Partition `cellTasks` into contiguous runs (bounds) where adjacent tasks satisfy `compareTasksByCriteria(prev, curr, preceding, options) === 0` (when `preceding.length === 0`, the whole cell is a single run).
         2. For each run, apply `computeDisplayOrder(run, cellManualOrder)`. Because `run` is already sorted by `following` + `FileOrder`, pinned tasks in that run appear first in `cellManualOrder` relative order, and unpinned tasks in that run remain in `following` + `FileOrder` order.
         3. Concatenate the ordered runs into `orderedCellTasks`.
         4. Record `manualBounds: orderedRuns.map((run) => run.map((t) => t.id))` and `isBoundedManualSort: preceding.length > 0` on `BoardCell`.

2. **BoardCell type extension (`board_matrix.ts`):**
   ```ts
   export interface BoardCell {
   	primaryId: PrimaryBucketId;
   	secondaryId: SecondaryBucketId;
   	tasks: Task[];
   	isEmpty: boolean;
   	/** Presentation-only effective fold used by inner List sections. */
   	collapsed?: boolean;
   	defaultCollapsed?: boolean;
   	/**
   	 * Present when `Manual` is in the active sort chain: task IDs grouped
   	 * into contiguous reorder bounds (one group per tie-class of criteria
   	 * preceding `Manual`).
   	 */
   	manualBounds?: ReadonlyArray<readonly string[]>;
   	/** True when `Manual` is preceded by at least one sort criterion. */
   	isBoundedManualSort?: boolean;
   }
   ```
   Placing `manualBounds` on `BoardCell` makes `board_matrix.ts` the single source of truth for both display order and legal drag bounds — `BoardCell.svelte` needs no comparator logic or schema knowledge.

3. **Persistence (`manual_order.ts` & `task_manual_order_actions.ts`):**
   - `ManualOrderStore` (`Record<groupId, Record<columnId, ManualOrderKey[]>>`) stays **unchanged**.
   - `BoardCell.svelte` passes the dragged card's **bound-local** `boundDisplayIds` (from `cell.manualBounds[draggedBoundIndex]`) and bound-local `targetIndex` to `taskActions.reorderTask(cell.secondaryId, column, boundDisplayIds, draggedId, targetIndex)`.
   - `reorderTask` runs `computeDropPlan(boundDisplayOrder, draggedId, targetIndex, existingEntries)` and merges the resulting bound prefix back into `existingEntries` while keeping pins from other bounds in the same cell (and pins hidden by active filters) untouched.
   - `pruneManualOrder` continues to prune by column only (`collectPresentManualOrderKeys`), triggered whenever `hasManualSort(sortOrders)` is true.

### Bounded Drag UI Affordances (`BoardCell.svelte`, `task.svelte`)

In `BoardCell.svelte`:
- Derive `boundIndexByTaskId: Map<string, number>` from `cell.manualBounds`.
- When `isManualReorderDrag` is active (`reorderEnabled && same cell && dragging 1 task`):
  - Look up `draggedBoundIndex = boundIndexByTaskId.get(draggedId)`.
  - `isBoundedDrag = !!cell.isBoundedManualSort && draggedBoundIndex !== undefined`.
  - For each slot `task`: `inDraggedBound = !isBoundedDrag || boundIndexByTaskId.get(task.id) === draggedBoundIndex`.
  - `reorderZone(task.id).accepts()` returns `isManualReorderDrag && inDraggedBound`.
    - Because both HTML5 mouse drag and mobile touch drag go through `dropZone` / `findDropZone` (`src/ui/dnd/drop_zone.ts`), out-of-bound drops are automatically rejected on both desktop and mobile.
  - Apply CSS classes to `.task-slot`:
    - `class:in-reorder-bound={isBoundedDrag && inDraggedBound}`
    - `class:out-of-reorder-bound={isBoundedDrag && !inDraggedBound}`
    - `drop-before` / `drop-after` only activate when `inDraggedBound` is true.
  - Visual treatment (compatible with vertical flex, List layout, and Table Fill CSS grid without breaking grid tracks):
    - `.task-slot.out-of-reorder-bound`: dimmed (`opacity: 0.35`) with a short opacity transition so non-target tiers recede cleanly.
    - `.task-slot.in-reorder-bound`: stays at full opacity with a subtle accent highlight (for example, a soft background tint and/or inset accent border using `--column-color, var(--interactive-accent)`), visually framing the valid reorder zone.
  - In `handleReorderDrop(overTaskId)`: verify `inDraggedBound`, compute `targetIndex` within `cell.manualBounds[draggedBoundIndex]`, and call `actions.reorderTask(...)` with that bound's task IDs.
- In `task.svelte`:
  - Update the pin button `aria-label` from `"Unpin task (return to file order)"` to `"Unpin task"` (keeping `title="Pinned — click to unpin"`), since unpinning now returns the card to any post-`Manual` sort order rather than always file order.

### Shared Multi-Sort Editor UI (`SortOrderEditor.svelte`)

Create a single reusable Svelte component `src/ui/components/SortOrderEditor.svelte`:

```text
Board View popover (allowEmpty = false, availableSortKeys = schema + Dataview keys):

Sort      [ Status ▾            ] [ ↑ ] [  ] [ ↓ ] [ × ]
Then      [ Priority ▾          ] [ ↓ ] [ ↑ ] [ ↓ ] [ × ]
Then      [ Manual ▾            ]       [ ↑ ] [  ] [ × ]
          [ + Add sort ]

Single-sort default state (clean, minimal):
Sort      [ File order ▾        ]

Single-sort non-File state:
Sort      [ Priority ▾          ] [ ↓ ]
          [ + Add sort ]

Global Saved Views in Plugin Settings (allowEmpty = true, availableSortKeys = []):

Sort      [ Leave unchanged ▾   ]          ← when orders = []

Sort      [ Task name ▾         ] [ ↑ ] [ × ]
          [ + Add sort ]                   ← offers Manual (the remaining unused option)

Sort      [ Manual ▾            ]       [  ] [ ↓ ] [ × ]
Then      [ Task name ▾         ] [ ↓ ] [ ↑ ] [  ] [ × ]
                                           ← no + Add sort (no unused non-File options left)
```

Props & behavior of `SortOrderEditor.svelte`:
- `orders: SortOrderCriterion[]` — current list (`[]` means "Leave unchanged" when `allowEmpty` is true; otherwise always ≥ 1 normalized item).
- `availableSortKeys: Array<{ key: string; label: string }> = []` — property keys offered under `<optgroup label="Properties">`. Omitted completely when empty (as in Global Saved Views).
- `allowEmpty: boolean = false` — `false` in `view_editor.svelte`, `true` in `global_settings_tab.ts`.
- `onChange: (next: SortOrderCriterion[]) => void`.
- **Per-row controls:**
  1. **Row label:** When `orders.length > 1`, rows `1..N-1` display a muted `"Then"` prefix (or aligned sub-row label) so tie-break precedence reads naturally top-to-bottom.
  2. **Criterion `<select>`:**
     - Row 0 when `allowEmpty`: includes `<option value="">Leave unchanged</option>`.
     - Row 0: includes `File order`, `Task name`, `Manual`, and (if `availableSortKeys.length > 0`) `<optgroup label="Properties">`.
     - Rows `1+`: omits `File order` (implicit tiebreaker) and disables or omits options already selected in other rows.
     - If a row holds a property key absent from `availableSortKeys` (e.g. schema switched to `None` or a Dataview key with 0 current tasks), render a fallback `<option>` for that key so opening the View menu never silently overwrites it.
     - Choosing `File order` on row 0 replaces the list with `[{ mode: ColumnOrderMode.FileOrder, direction: "asc" }]`.
     - Choosing `"Leave unchanged"` on row 0 (when `allowEmpty`) emits `[]`.
  3. **Direction button:** Shown only when `isDirectionalSortMode(row.mode)` (`Task name` or `Property`). Toggles `"asc"` ↔ `"desc"` for that row only (`arrow-up-narrow-wide` / `arrow-down-wide-narrow`).
  4. **Move up / Move down buttons:** Shown when `orders.length > 1`; disabled at index `0` (up) and `orders.length - 1` (down). Swaps adjacent rows and calls `onChange`.
  5. **Remove (`×`) button:** Shown when `orders.length > 1`, or when `allowEmpty && orders.length === 1` (removing the sole row in `allowEmpty` mode returns `[]` = Leave unchanged).
- **`+ Add sort` button:**
  - Shown when:
    - `orders.length > 0`
    - `orders[orders.length - 1].mode !== ColumnOrderMode.FileOrder`
    - At least one non-`FileOrder` option (from `Task name`, `Manual`, and `availableSortKeys`) is not yet in `orders`.
  - Clicking `+ Add sort` appends the first unused non-`FileOrder` option with `direction: "asc"`:
    - Preference order for the newly added default: first unused property key in `availableSortKeys`, else `Task name`, else `Manual`.

Integration:
- **`view_editor.svelte` & `main.svelte`:**
  - Replace the single `sortSelectValue` / `isDirectionalSort` / `sortDirection` / `onSortChange` / `onToggleSortDirection` props on `ViewEditor` with `sortOrders`, `availableSortKeys`, and `onUpdateSortOrders`.
  - In `main.svelte`, `onUpdateSortOrders(next)` writes `sortOrders: normalizeSortOrders(next)`, clears legacy `columnOrderMode` / `sortProperty` / `sortDirection` overrides, and calls `requestSave()`.
  - Include `sortOrders` in the reactive block calling `updateViewEditorPopoverPosition()` so the desktop popover recalculates its max-height/position as sort rows are added or removed.
- **`global_settings_tab.ts`:**
  - In `renderGlobalSavedViews`, replace the two imperative `Sort` dropdowns with a `Setting` container that mounts `SortOrderEditor` (`allowEmpty: true`, `availableSortKeys: []`, `orders: draftSortOrders`, updating `draftSortOrders` via `onChange`).
  - Destroy the mounted `SortOrderEditor` instance in `hidePage()` and before re-rendering in `renderPage()`.
  - Pass `sortOrders: draftSortOrders` to `buildSavedViewProperties`.
- **`view_editor_options.ts`:**
  - Keep `propertyOptionValue`, `propertyKeyFromOptionValue`, and criterion-to-option-value helpers (`sortOptionValueForCriterion`, `sortCriterionFromOptionValue`) shared cleanly by `SortOrderEditor.svelte` and grouping controls.

## Detailed Behavior

### Worked Examples

1. **Multi-property tie-breaking (`Status ↑ → Priority ↓ → Due ↑`):**
   - Tasks in `Doing` with `statusMarkerOrder: "/!"` (so `" "` → `"/"` → `"!"`? Note: `getOrderedStatusMarkers` prepends `" "` if absent, so `" "` is rank 0, `"/"` is rank 1, `"!"` is rank 2):
     - All `[ ]` tasks come first; within `[ ]`, `Highest` → `High` → `Medium` → `None` → `Low` → `Lowest`; within identical `(status, priority)`, earliest `due` date first, missing `due` last; within identical `(status, priority, due)`, `File order`.
     - Then all `[/]` tasks follow, sorted by `Priority ↓ → Due ↑ → File order`.

2. **Bounded manual at the end (`Status ↑ → Priority ↓ → Manual`):**
   - Cell contains:
     - Bound 0 (`[/]`, `High`): `A` (pinned), `B`, `C`
     - Bound 1 (`[/]`, `Medium`): `D` (pinned), `E`
     - Bound 2 (`[ ]`, `High`): `F`
   - At rest: displays `A, B, C, D, E, F` with pin icons on `A` and `D`. No tier dividers.
   - Dragging `C` over `B` (top half): `D, E, F` dim and refuse drops; `A, B, C` stay crisp with a subtle bound highlight; drop marker appears above `B`. Dropping pins `[A, C]` in Bound 0 (`manualOrder` becomes `[..., A, ..., C]` preserving `D`), and cell displays `A, C, B, D, E, F`.
   - Dragging `C` over `D`: `D` is dimmed and refuses the drop (no insertion bar); releasing cancels the drag with no file or settings writes.
   - Dragging `F` (sole task in Bound 2): `A, B, C, D, E` dim in the same cell; dragging `F` onto another column (e.g. `Done` or `Review`) still highlights that column and moves `F` normally.

3. **Manual before another criterion (`Manual → Due ↑`):**
   - Preceding criteria = `[]` (entire cell is one bound — no dimming during drag).
   - Following criteria = `[Due ↑]`.
   - Cell has 5 tasks: `T1` (due Jan 10), `T2` (due Jan 02), `T3` (due Jan 05), `T4` (no due), `T5` (due Jan 01).
   - Initially (nothing pinned): displays `T5, T2, T3, T1, T4` (sorted by `Due ↑`).
   - User drags `T4` above `T5` (position 0): `T4` gets a block link and is pinned. Display becomes `T4 (pinned), T5, T2, T3, T1` — unpinned tasks stay sorted by `Due ↑`!
   - A newly added task `T6` (due Jan 03, unpinned) automatically appears in the unpinned tail in due-date order: `T4 (pinned), T5, T2, T6, T3, T1`.
   - Clicking `T4`'s pin icon unpins `T4`; it returns to the end of the `Due ↑` tail: `T5, T2, T6, T3, T1, T4`.

4. **Manual in the middle (`Status ↑ → Manual → Priority ↓`):**
   - Preceding = `[Status ↑]` (bounds are status tiers); following = `[Priority ↓]`.
   - Inside `[/]`, user can pin top tasks to the top of `[/]`, while unpinned `[/]` tasks sort by `Priority ↓`, then `File order`.
   - Inside `[ ]`, user can independently pin top tasks to the top of `[ ]`, while unpinned `[ ]` tasks sort by `Priority ↓`, then `File order`.
   - Dragging a `[/]` card dims `[ ]` cards and restricts reorder to `[/]`.

5. **Property schema changed to `None`:**
   - Suppose board has `[Priority ↓, Manual]`.
   - All tasks compare `0` on `Priority` (missing value), so the entire cell collapses to one bound and `Manual` ordering works smoothly across the cell.
   - Opening **View** preserves the `Priority` row in the dropdown so the user can either remove it or keep it until switching schemas back.

6. **Task changes its preceding-sort property while pinned:**
   - Suppose `A` is pinned in `Priority ↓ → Manual` while `High`. User edits `A` to `Medium`.
   - `A` moves into the `Medium` bound. Because `A`'s key is still in `cellManualOrder`, it remains pinned inside `Medium` (and can be unpinned with one click), with no orphaned keys or errors.

7. **Filtered board + bounded manual drag:**
   - Pins for tasks hidden by the active filter stay in `cellManualOrder` in their existing relative positions, identically to single-level manual sorting.

8. **Table Fill (SPEC 0066) and List (SPEC 0055 / Mobile SPEC 0038):**
   - In Table Fill (`cardsPerRow > 1`), bounded drag still uses left/right horizontal insertion bars within `.in-reorder-bound` slots and dims `.out-of-reorder-bound` slots without breaking the CSS grid.
   - In Desktop List and Mobile List, bounded drag uses top/bottom insertion bars and works with touch long-press drag through the shared `dropZone` / `findDropZone` adapter.

## Implementation Plan

### Phase 1: Multi-Sort Data Model, Normalization, Settings & Saved Views ✅ COMPLETE
**Goal:** Boards, saved views, and embedded boards parse, persist, migrate, and evaluate multi-level sort chains (including `Manual` in any position) with full backward compatibility.

1. ✅ Add `SortOrderCriterion` and pure helpers (`isDirectionalSortMode`, `sortCriterionKey`, `normalizeSortOrders`, `resolveSortOrders`, `hasManualSort`, `splitSortOrdersAtManual`, `compareTasksByCriteria`) in `src/parsing/properties/comparators.ts` (or `sort_orders.ts`).
2. ✅ Add `sortOrders` to `settings_store.ts` (with malformed-entry salvage and read-time migration from legacy `columnOrderMode`/`sortProperty`/`sortDirection`), classify as `BOARD_LOCAL` in `setting_descriptors.ts`, and add `"sortOrders"` to `PRESENTATION_SETTING_KEYS` in `board_presentation.ts`.
3. ✅ Update `savedViewSchema`, `saved_views.ts` (`captureSavedViewProperties`, `applySavedViewProperties`), and `global_view_draft.ts` (`buildSavedViewProperties`) to support `{ orders: SortOrderCriterion[] }` while parsing legacy single-sort saved views seamlessly.
4. ✅ Update `deriveBoardMatrix` in `board_matrix.ts` to sort by the full criterion chain, partition into contiguous bounds when `Manual` is present, apply `computeDisplayOrder` per bound (preserving post-`Manual` order for unpinned tails), and populate `manualBounds` and `isBoundedManualSort` on `BoardCell`.
5. ✅ Add focused unit tests covering normalization/dedup/truncation, multi-level tie-breaking (mixed directions, missing values, status/priority/dates/task-name), `Manual` at start/middle/end, legacy settings & saved-view migration, malformed `sortOrders` salvage, and embedded board presentation via `presentBoard`.

**Deliverable:** End-to-end multi-sort engine, persistence, saved views, and embedded board presentation passing `npm run build` and `npm test`.

**Implemented by:** [b0e7805](https://github.com/ErikaRS/task-list-kanban/commit/b0e7805)
---

### Phase 2: Bounded Manual Drag-and-Drop & Drag-Time Visual Affordances ✅ COMPLETE
**Goal:** Dragging a card in a manual-sorted cell respects preceding-sort bounds (mouse and touch), dims out-of-bound cards, highlights the active bound, and updates only that bound's pinned prefix.

1. ✅ Update `main.svelte` to derive `isManualOrder = hasManualSort(sortOrders)`, keep `reorderEnabled = isManualOrder`, and trigger debounced `schedulePrune()` whenever `hasManualSort(sortOrders)` is true.
2. ✅ Update `BoardCell.svelte` to read `cell.manualBounds` and `cell.isBoundedManualSort`, restrict `reorderZone(task.id).accepts()` to the dragged card's bound, compute bound-local `targetIndex` and pass the bound's task IDs to `taskActions.reorderTask(...)`, and toggle `.in-reorder-bound` / `.out-of-reorder-bound` classes during bounded drags.
3. ✅ Add scoped styles in `BoardCell.svelte` (and `styles.css` if host/theme overrides require it) for `.out-of-reorder-bound` dimming and `.in-reorder-bound` subtle bound highlight across Table Fixed, Table Fill, and List layouts.
4. ✅ Update the pin button `aria-label` in `task.svelte` (`"Unpin task"`).
5. ✅ Add focused tests in `board_matrix.tests.ts`, `actions.tests.ts` / `manual_order.tests.ts`, and component interaction tests for `BoardCell.svelte` verifying: in-bound drops reorder & pin within that bound only while preserving other bounds' pins; out-of-bound slots refuse drops and receive `.out-of-reorder-bound`; single-card bounds still allow cross-column drops; read-only embedded cells show no drag/pin affordances.

**Deliverable:** Bounded manual drag-and-drop works accurately with clear drag-time visual feedback on desktop (Fixed, Fill, List) and mobile touch drag.

**Implemented by:** [09b7a23](https://github.com/ErikaRS/task-list-kanban/commit/09b7a23)

---

### Phase 3: Shared Multi-Sort Editor UI (Board View Popover & Global Saved Views) ✅ COMPLETE
**Goal:** Users can build, reorder, flip directions on, and remove multi-sort chains from both the board View popover and the Global Saved Views form via one shared component.

1. ✅ Update `view_editor_options.ts` with criterion ↔ option-value helpers for `SortOrderEditor`.
2. ✅ Create `src/ui/components/SortOrderEditor.svelte` supporting `orders`, `availableSortKeys`, `allowEmpty`, per-row direction toggles, up/down reorder buttons, remove buttons, duplicate prevention, `File order` terminal behavior, preserved unknown property keys, and `+ Add sort`.
3. ✅ Wire `SortOrderEditor.svelte` into `view_editor.svelte` and `main.svelte` (including popover repositioning when sort row count changes and writing canonical `sortOrders` while clearing legacy sort keys).
4. ✅ Mount the same `SortOrderEditor.svelte` inside `GlobalSettingsTab.renderGlobalSavedViews` (`global_settings_tab.ts`) with `allowEmpty: true` and `availableSortKeys: []` (no task properties exposed), ensuring proper `$destroy()` cleanup in `renderPage()` and `hidePage()`.
5. ✅ Add component and settings tests in `view_editor.tests.ts` and `global_settings.tests.ts` covering adding/reordering/removing criteria, direction toggles, duplicate prevention, `File order` truncation, unknown property preservation, `Leave unchanged` in Global Saved Views, and saving/applying multi-sort saved views.

**Deliverable:** Unified multi-sort UI working in both the board View popover (desktop & mobile) and Global Saved Views in Plugin Settings.

**Implemented by:** [d5483de](https://github.com/ErikaRS/task-list-kanban/commit/d5483de)

---

### Phase 4: Documentation, Manual Test Fixture & Quality Gates ✅ COMPLETE
**Goal:** Update user/architecture docs, provide a manual verification fixture in `test-vault`, and pass all quality gates.

1. ✅ Update `README.md` (Sorting section and Saved Views notes) and `README.architecture.md` (multi-sort and bounded manual ordering notes).
2. ✅ Add or extend a fixture board in `test-vault/` covering multi-property sort, bounded manual sort (`Status ↑ → Priority ↓ → Manual`), `Manual → Due ↑`, Table Fill, List, and an embedded board using a multi-sort saved view.
3. ✅ Run full quality gates: `npm run build` (0 errors, 0 warnings), `npm test` (103 files, 1,523 tests), `npm run lint` (0 warnings), and `npm run communitylint` (0 warnings).
4. ✅ Owner confirmed manual testing ("Works! Merge it into main!") on 2026-12-24; detailed scenarios below are retained in the fixture as a reusable regression checklist without claiming each sub-item was individually logged:
   - [ ] Board View popover (desktop & mobile): add 3 sort levels (`Status ↑ → Priority ↓ → Due ↑`), flip individual directions, reorder levels up/down, remove a level, switch to `File order` (truncates cleanly), reload board and verify persistence.
   - [ ] Bounded manual drag (`Status ↑ → Priority ↓ → Manual`): verify resting board has no extra dividers; dragging within a tier highlights the tier, dims other tiers, and reorders/pins within that tier only; dragging onto another tier shows no drop indicator and cancels; dragging a single-item tier onto another column still moves it; verify pins in other tiers survive.
   - [ ] `Manual → Due ↑`: pin a card to the top, verify unpinned cards remain sorted by due date, add a new dated task and verify it lands in due-date order in the unpinned tail, unpin the top card and verify it returns to its due-date position.
   - [ ] Layout & touch checks: verify bounded drag in Table Fixed, Table Fill (horizontal grid), Desktop List, and Mobile touch long-press drag, across light and dark themes.
   - [ ] Saved views & Global Saved Views: save a multi-sort view on a board and re-apply it; create a multi-sort Global Saved View (without task properties) in Plugin Settings, verify it appears and applies on a board; verify legacy boards/saved views still open cleanly.
   - [ ] Embedded boards: embed a board with multi-sort (and one with `view:` pointing to a multi-sort saved view) and verify task order matches the live board with no drag/pin controls shown.

**Deliverable:** Documented, verified feature ready for merge and release.

**Implemented by:** [4333c80](https://github.com/ErikaRS/task-list-kanban/commit/4333c80)
