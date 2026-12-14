Status: COMPLETE
Implemented: 2026-12-13

# SPEC 0066: Fill-Width Columns

## Feature Request Summary

Refs [#213](https://github.com/ErikaRS/task-list-kanban/issues/213).

The issue asks for matrix boards such as an Eisenhower matrix. The Table
layout can already build one: tag columns (`#urgent`, Uncategorized) crossed
with a grouping (an `important` property or a tag prefix) give a 2×2 grid.

What it can't do is use the screen. Every column is exactly one card wide, so a
2×2 board shows four narrow cells in the top-left corner of a wide window, each
holding one long line of cards. A matrix wants few, wide cells with cards
side by side.

This spec adds a per-view **Columns: Fixed / Fill** setting. **Fixed** is
today's behavior. **Fill** stretches columns to share the board's width, and
each cell lays its cards out in as many side-by-side tracks as fit. Fill never
makes a column narrower than Fixed would: when the columns don't fit the board
at card width, Fill looks exactly like Fixed and the board scrolls
horizontally.

## User Requirements

1. A view can set **Columns** to **Fixed** (default) or **Fill**. The setting
   only applies to the Table layout on desktop.
2. **Fixed** is unchanged: each column is one card wide.
3. **Fill**, when the columns fit the board at card width: every expanded
   column gets an equal share of the board's width, and its cells place cards
   side by side, as many per row as fit at the minimum card width.
4. **Fill**, when the columns don't fit at card width: every column stays at
   card width, exactly as in Fixed, and the board scrolls horizontally. Fill
   never makes a column narrower than Fixed, and never stretches some columns
   while others overflow.
5. **Card width** keeps its slider and range (200–600px). In Fill it is the
   minimum card width; cards stretch to fill their row.
6. Cards in a cell keep their order, reading left to right and then down.
   Sorting and manual order work as today.
7. Dragging to reorder inside a cell that shows more than one card per row
   places the card before or after the hovered card by horizontal position,
   with a vertical drop indicator.
8. **Columns** is its own saved-view property, like Width or Layout: a view
   can carry it alone, it has its own badge, and global saved views can set
   it. It also has a plugin-wide default and reaches embedded boards.
9. The setting's labels and the README make requirement 4 explicit, so users
   know Fill on a many-column board scrolls just like Fixed.

## High-Level Design

### Column tracks

Today `DesktopMatrixGrid` builds `grid-template-columns` from one fixed track
width (`columnWidth`, from the Card width slider), and each cell's card is
`columnWidth − 34px` (the cell's 16px side padding and its border).

Fill keeps fixed pixel tracks but computes their width from the board's
measured width.

**Card width and track width are separate inputs.** Today the grid's single
`columnWidth` prop sets both the tracks and `--cell-card-width`
(`calc(columnWidth − 34px)`). If the resolved track width were passed through
that prop, the minimum card would grow with the column and cells would never
wrap. So `DesktopMatrixGrid` takes two values:

- `cardWidth`: the Card width setting (after the narrow-window clamp in
  `responsiveColumnWidth`). Always drives `--cell-card-width`, in both modes.
- `trackWidth`: the resolved width from the helper below. Drives only
  `grid-template-columns`.

In Fixed the two are equal, so nothing changes. A pure helper in `board/` does
the math:

```ts
resolveColumnTrackWidth({
  sizing,          // "fixed" | "fill"
  cardWidth,       // Card width after the narrow-window clamp
                   // (responsiveColumnWidth in main.svelte), e.g. 300
  viewportWidth,   // measured board width (see "Measuring the board"); 0 if unknown
  expandedCount,   // visual columns that are not folded
  foldedCount,     // folded visual columns, each AXIS_FOLDED_WIDTH
  borderWidth,     // the grid's outer border, counted on both sides
}): { trackWidth: number; cardsPerRow: number; fits: boolean }
```

- `fixed`, or `viewportWidth` is 0 (not measured yet), or `expandedCount` is 0:
  `trackWidth = cardWidth`, `cardsPerRow = 1`, `fits = false`.
- `fill`: `available = viewportWidth − 2 × borderWidth − foldedCount × AXIS_FOLDED_WIDTH`.
  `trackWidth = max(cardWidth, floor(available / expandedCount))`.
  `fits = expandedCount × cardWidth ≤ available`.
- `cardsPerRow = max(1, floor((trackWidth − CELL_INSET + gap) / (cardWidth − CELL_INSET + gap)))`,
  where `CELL_INSET` is 34 (the cell's side padding and border) and `gap` is
  8 (`--size-4-2`). This is the same count CSS `auto-fill` produces for the
  cell's card grid (below), so the script and the screen agree.

**Shared constants.** `AXIS_FOLDED_WIDTH` (28) and `CELL_INSET` (34) move to
one TS module in `board/`. `DesktopMatrixGrid` sets `--axis-folded-width` and
the `--cell-card-width` offset from them, so the helper can't drift from the
CSS. `borderWidth` is read once when the grid mounts, from
`parseFloat(getComputedStyle(gridEl).borderLeftWidth)` (themes can change
`--border-width`), falling back to 1.

The `max` is requirement 4: when `expandedCount × cardWidth > available`, every
track is `cardWidth`, the grid is wider than the board, and `.columns` scrolls
as it does today. There is no partial state where some columns stretch.

Computing the width in script instead of CSS (`minmax(cardWidth, 1fr)`) is
deliberate. The grid is `width: max-content` so it can overflow and scroll, and
`fr` tracks inside a max-content grid would have no definite width to divide.
A pixel width also keeps the cell's card grid (below) well defined.

Rounding down leaves at most `expandedCount − 1` pixels unused at the right
edge. That's not visible.

### Scrollbar feedback

`viewportWidth` is `.columns`' `clientWidth`, which excludes a vertical
scrollbar. `.columns` is `overflow-y: auto` (and so is `.tlk-embed-scroll` in
embeds). In Fill, a width change rewraps cards and changes row heights, which
can add or remove the vertical scrollbar, which changes `clientWidth` again.
With classic (non-overlay) scrollbars on Windows and Linux that can loop: the
board flickers between two widths.

Fill sets `scrollbar-gutter: stable` on `.columns` and on `.tlk-embed-scroll`,
so the vertical scrollbar's space is always reserved and `clientWidth` doesn't
depend on whether it shows. Fixed doesn't change. The measurements are
`clientWidth` and `offsetWidth`, which are whole pixels, so sub-pixel jitter
can't retrigger layout either.

### Cards inside a cell

In Fill, `.tasks` in `BoardCell.svelte` changes from a flex column to a grid:

```css
.tasks.fill {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--column-width)), 1fr));
  align-items: start;
  gap: var(--size-4-2);
}
```

`--column-width` is already the cell's card width (`cardWidth − 34px`), so a
Fill column that resolves to `cardWidth` shows one full-width card per row,
just like Fixed. A cell shows `k` cards per row once its track is at least
`k × (cardWidth − 34) + (k − 1) × 8 + 34` px wide. Cards stretch to fill the row
and don't stretch vertically, so a row is as tall as its tallest card.

Card slots and the inline add-task input use the cell's full width in Fill
instead of the fixed `--column-width` (`.task-slot`, `.task` in the
`vertical-flow` branch, and `.new-task-input.vertical-flow` in
`NewTaskControls.svelte`).

Fixed mode doesn't add the `fill` class, so its CSS is unchanged.

### Drop position in wrapped cells

`reorderZone` in `BoardCell.svelte` sets `reorderPlaceBefore` from the pointer's
y position, and the indicator is a horizontal line above or below the slot.

In a cell with more than one card per row, the decision uses x instead:
`placeBefore = point.x < rect.left + rect.width / 2`, and the indicator is a
vertical bar with its dot, in the gap to the left or right of the slot.
`BoardCell` gets a `cardsPerRow` prop from the helper's result, passed down by
`board_matrix_desktop`. It does not read the computed grid: jsdom can't
resolve `repeat(auto-fill, …)`, and a prop keeps the decision a plain input
that tests can set. Only Fill can show more than one card per row, and a Fill
cell with `cardsPerRow` 1 keeps the vertical behavior.

`computeTargetIndex` doesn't change: manual order is still one list per cell,
and reading order is list order.

Cross-cell drops, multi-select drops, and the cell's own drop zone are
unchanged.

### Settings

- `SettingValues.columnSizing?: "fixed" | "fill"`, parsed with
  `z.enum(["fixed", "fill"]).catch("fixed").optional()` in both the board and
  saved-view schemas. Fixed is the default and isn't stored.
- `GlobalDefaultViewProperties` picks `columnSizing` too, stored only when it
  differs from Fixed, as `columnWidth` already does.
- **Saved views:** `columnSizing` is a first-class view property with its own
  entry in `SAVED_VIEW_PROPERTIES` (`{ key: "columnSizing", label: "Columns" }`).
  It is captured when the board overrides `columnSizing` and applied when the
  view carries it, independently of Width. A view can carry Columns alone,
  Width alone, or both. A view without `columnSizing`, including every view
  saved before this spec, leaves the board's Columns setting as it is, the
  same as any other property a view doesn't carry.
- **Global saved views (plugin settings):** the "Save global view" form gets a
  **Columns** row after **Card width**: a toggle to include it, and a Fixed /
  Fill dropdown. `buildSavedViewProperties` takes a `columnSizing` input.
- **View editor:** a **Columns** row directly under **Card width**, and so
  above **Intent** (which SPEC 0068 placed after Card width), with a two-button
  segmented control, **Fixed** and **Fill**, shown under the same condition
  as Card width (`showCardWidth`: Table layout, not mobile). Helper text under
  the control: *"Fill: columns share the board's width and fit cards side by
  side. When the columns don't fit at card width, the board scrolls, the same
  as Fixed."*
- **Plugin settings, Default view block:** a **Default columns** dropdown
  (Fixed / Fill) after **Default card width**, hidden when the default layout
  is List, as the card width slider is.

### Where Fill doesn't apply

- **List layout and mobile:** the control is hidden and the stored value is
  ignored. Switching back to Table on desktop restores it.
- **Rows:** Fill only widens visual columns. Rows keep their content height;
  cells never scroll internally.
- **Vertical flow (TTB/BTT):** visual columns are groups, and the same rule
  applies to them. `desktop_matrix_projection.ts` already swaps the axes
  before cells render.
- **Folded columns** keep `--axis-folded-width` and don't take a share.
- **Archive column:** see "Measuring the board" below. The archive column
  stays at card width.

### Measuring the board

Without the archive column, `viewportWidth` is `.columns`' `clientWidth`, as
today. `.columns` is `flex: 1 1 0`, so that width doesn't depend on the grid.

With **Show archived** on, `.columns` is `width: max-content`, so its
`clientWidth` is the grid's own width and can't be used: Fill would measure
its own output. In Fill, `viewportWidth` is instead `.board-panes`'
`clientWidth` minus the archive column's `offsetWidth`, which doesn't depend
on the grid. Then:

- While the columns fit (`fits` is true), `.columns` uses `flex: 1 1 0`, as
  the list layout already does, and the grid gets `fillViewport`, so the
  board fills the space left of the archive column.
- When they don't fit, `.columns` stays `width: max-content`, exactly as in
  Fixed: `.board-panes` scrolls and the archive column scrolls with it. This
  keeps requirement 4 true with the archive column shown.

Because the measurement never depends on `.columns`' width, switching between
the two doesn't feed back into the next measurement.

**Embedded board impact:** shown through `boardDisplayProps`. The helper's
`sizing` input comes from `settings.columnSizing`, and an embed measures its
own `viewportWidth`, so an embedded Fill board fills the note's width. There
are no new controls to hide in read-only mode.

## Detailed Behavior

Window 1400px wide, board width about 1380px, Card width 300 (card 266px):

| Board | Fixed | Fill |
|---|---|---|
| 2 columns (Eisenhower) | Two 300px columns, one card per row, 780px empty | Two 689px columns, 2 cards per row (about 320px each) |
| 2 columns, Card width 220 (card 186px) | Two 220px columns | Two 689px columns, 3 cards per row (about 210px each) |
| 4 columns | Four 300px columns, 180px empty | Four 344px columns, one wider card per row |
| 6 columns | Six 300px columns, scrolls | Same as Fixed: six 300px columns, scrolls |
| 6 columns, 2 folded | Four 300px + two 28px | Four 330px + two 28px, one card per row |

The 6-column row is requirement 4: 6 × 300 is more than the board, so Fill
looks exactly like Fixed.

Resizing the window recomputes the tracks. A Fill board crosses smoothly into
the Fixed look as the window narrows below `expandedCount × cardWidth`.

Folding or unfolding a column recomputes the tracks, so the other columns widen
or narrow.

## Implementation Plan

### Phase 1: Fill on the full board ✅ COMPLETE

**Goal:** A board's view editor can switch to Fill. Columns stretch, cells wrap
cards, and drag-reorder works in wrapped cells.

1. ✅ Add `columnSizing` to `SettingValues` and the board settings schema. Test
   that a missing or invalid value parses as Fixed.
2. ✅ Add `resolveColumnTrackWidth` with unit tests: Fixed, Fill that fits, Fill
   that doesn't fit (returns `cardWidth` for every column and `fits` false),
   folded columns, zero viewport, zero expanded columns, and `cardsPerRow` for
   the Detailed Behavior rows (2 and 3 per row at card width 300 and 220).
3. ✅ Split `DesktopMatrixGrid`'s `columnWidth` into `cardWidth` (drives
   `--cell-card-width`) and `trackWidth` (drives the tracks), and move
   `AXIS_FOLDED_WIDTH` and `CELL_INSET` to shared constants. Use the helper
   for `trackWidth`, and pass a `fill` flag and `cardsPerRow` to `BoardCell`.
   Add `scrollbar-gutter: stable` to `.columns` in Fill. With Show archived
   on, measure as in "Measuring the board" and switch `.columns` to
   `flex: 1 1 0` only while the columns fit.
4. ✅ Add `columnSizing` to `boardDisplayProps`, not as a separate prop in
   `main.svelte` (AGENTS.md). The embedded board gets it the same way, and
   because the helper runs inside the shared Table grid, embeds get Fill in
   this phase. Add `scrollbar-gutter: stable` to `.tlk-embed-scroll` in Fill.
   `BoardList` also receives the prop through the spread and declares it
   unused, so Svelte doesn't warn about an unknown prop.
5. ✅ Add the `fill` grid CSS to `BoardCell.tasks`, and full-width card slots and
   add-task input.
6. ✅ Add the x-axis drop decision and the vertical indicator. Component test: in
   a cell rendered with `cardsPerRow` 2, hovering the right half of a card
   marks drop-after and dropping calls `reorderTask` with the next index.
   Cells with `cardsPerRow` 1 keep the y-axis decision (same test file).
7. ✅ Add the **Columns** control and helper text to the view editor.
8. ✅ Manually check, on desktop in the test vault (owner confirmed 2026-12-13):
   - [x] A 2×2 Eisenhower board in Fill fills the window, with several cards
     per row in each quadrant.
   - [x] A 6-column board in Fill looks identical to Fixed and scrolls.
   - [x] Narrowing the window moves a Fill board into the Fixed look with no
     jump or half-stretched state.
   - [x] Folding a column widens the others; unfolding narrows them.
   - [x] Drag-reorder in a wrapped cell: the vertical indicator shows on the
     correct side, and the card lands there, including across a row break.
   - [x] Dragging a card to another cell, and a multi-select drag, still work.
   - [x] TTB flow in Fill widens the group columns.
   - [x] With Show archived on, the Fill board fills the space left of the
     archive column; a 6-column Fill board with Show archived scrolls the
     whole pane, archive column included, exactly like Fixed.
   - [x] With a narrow window (760px or less), Fill uses the clamped card
     width and doesn't stretch past the window.
   - [x] An embedded Fill board fills the note's width, and an embedded
     6-column Fill board scrolls like Fixed.
   - [x] Inline add-task in a Fill cell spans the cell.
   - Waived (not run): On Windows or Linux with classic scrollbars, resize
     a Fill board slowly across the point where the vertical scrollbar
     appears: no flicker, and the board settles at one width. No Windows or
     Linux machine was available; the owner waived it on 2026-12-13, and a
     flicker report should be filed as a bug.
   - [x] In Fill, raising Card width reduces cards per row (the minimum card
     follows Card width, not the column).

**Deliverable:** On a desktop board, choosing Fill turns a 2×2 matrix into four
wide quadrants with cards side by side, while a many-column board is
unchanged. An embed of that board does the same in a note.

**Implemented by:** [c6f9c73](https://github.com/ErikaRS/task-list-kanban/commit/c6f9c73) ([#262](https://github.com/ErikaRS/task-list-kanban/pull/262))

### Phase 2: Saved views, default, and docs ✅ COMPLETE

**Goal:** Fill travels with saved views, can be the plugin-wide default, and
is documented. (Embeds already get Fill in Phase 1.)

1. ✅ Add `columnSizing` to the saved-view schema and as its own **Columns**
   entry in `SAVED_VIEW_PROPERTIES`, with capture and apply in
   `saved_views.ts`. Tests: a board that overrides only `columnSizing`
   captures Columns and not Width; applying a view without `columnSizing`
   leaves the board's setting unchanged.
2. ✅ Add the **Columns** row to the "Save global view" form and a `columnSizing`
   input to `buildSavedViewProperties`. Test that the row's toggle controls
   whether the property is saved. (`buildSavedViewProperties` moved to
   `settings/global_view_draft.ts` so it can be tested without the
   Obsidian settings UI.)
3. ✅ Add it to `GlobalDefaultViewProperties` and the **Default columns** dropdown
   in the plugin settings tab, hidden with **Default card width** for the List
   default. Test that Fixed isn't stored.
4. ✅ Update the README: the view controls (Card width section), saved views,
   and the Default view settings. Say that Fill on a board too wide for the
   screen looks like Fixed and scrolls. Add a short Eisenhower matrix recipe
   using tag columns and a property grouping.
5. ✅ Add an Eisenhower board to the test vault
   (`eisenhower/Kanban-Eisenhower.md`, with Fill, Fixed, and Width-only saved
   views, and `eisenhower/Embedded-Eisenhower.md`).
6. ✅ Manually check (owner confirmed 2026-12-13):
   - [x] A saved view with Columns: Fill restores Fill; a view saved with only
     Width leaves Columns as it was. The view's badges show "Columns".
   - [x] A global saved view created in plugin settings with Columns: Fill
     applies Fill.
   - [x] A new board picks up a Fill default from plugin settings.
   - [x] An embed of a board whose saved view sets Fill shows Fill.
   - [x] On mobile, the Columns control is hidden and a Fill board shows the
     list as today.

**Deliverable:** A saved "Eisenhower" view with Fill works on the board, as the
plugin default, and embedded in a note. The README explains it.

**Implemented by:** [ae9b389](https://github.com/ErikaRS/task-list-kanban/commit/ae9b389) ([#262](https://github.com/ErikaRS/task-list-kanban/pull/262))

## Design Notes and Open Questions

- **Why not a separate column-width slider?** Column and card widths set
  independently leave dead space whenever the column isn't a multiple of the
  card (500px column, 300px cards: one card and 200px empty). Fill derives the
  column from the board's width, so space only goes unused when there's
  nothing to put in it.
- **Why a grid, not masonry or CSS columns?** Masonry and multi-column layout
  pack cards with less empty space, but their visual order doesn't match the
  list order, which breaks manual order and makes drop positions confusing. A
  grid keeps rows aligned and order readable, at the cost of some space under
  short cards.
- **Why not stretch rows too?** Making a 2×2 fill the window vertically would
  need cells that scroll internally, which conflicts with sticky axis headers
  and board-level scrolling.
- **Open:** per-column width overrides (one wide "Doing" column on a Fixed
  board) are out of scope. Fill could later accept a per-column weight.
- **Open:** a one-click "matrix board" template (2×2 columns and grouping) is a
  separate feature that would also address #213.
