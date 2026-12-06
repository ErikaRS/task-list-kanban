Status: DRAFT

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
8. The setting is saved with saved views, has a plugin-wide default, and
   reaches embedded boards.
9. The setting's labels and the README make requirement 4 explicit, so users
   know Fill on a many-column board scrolls just like Fixed.

## High-Level Design

### Column tracks

Today `DesktopMatrixGrid` builds `grid-template-columns` from one fixed track
width (`columnWidth`, from the Card width slider), and each cell's card is
`columnWidth − 34px` (the cell's 16px side padding and its border).

Fill keeps fixed pixel tracks but computes their width from the board's
measured width. A pure helper in `board/` does the math:

```ts
resolveColumnTrackWidth({
  sizing,          // "fixed" | "fill"
  cardWidth,       // the Card width setting, e.g. 300
  viewportWidth,   // measured board width (columnsClientWidth); 0 if unknown
  expandedCount,   // visual columns that are not folded
  foldedCount,     // folded visual columns, each --axis-folded-width (28px)
  borderWidth,     // the grid's outer border, counted on both sides
}): number
```

- `fixed`, or `viewportWidth` is 0 (not measured yet), or `expandedCount` is 0:
  return `cardWidth`.
- `fill`: `available = viewportWidth − 2 × borderWidth − foldedCount × 28`.
  Return `max(cardWidth, floor(available / expandedCount))`.

The `max` is requirement 4: when `expandedCount × cardWidth > available`, every
track is `cardWidth`, the grid is wider than the board, and `.columns` scrolls
as it does today. There is no partial state where some columns stretch.

Computing the width in script instead of CSS (`minmax(cardWidth, 1fr)`) is
deliberate. The grid is `width: max-content` so it can overflow and scroll, and
`fr` tracks inside a max-content grid would have no definite width to divide.
A pixel width also keeps the cell's card grid (below) well defined.

Rounding down leaves at most `expandedCount − 1` pixels unused at the right
edge. That's not visible.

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
vertical bar with its dot, in the gap to the left or right of the slot. The
cell counts its cards per row from the computed grid
(`getComputedStyle(tasksEl).gridTemplateColumns` track count) when a drag
enters it, so the axis always matches what's on screen. Only Fill can show more
than one card per row, and a Fill cell with one card per row keeps the vertical
behavior.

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
- **Saved views:** the existing **Width** view property captures and applies
  both `columnWidth` and `columnSizing`. A view saved before this spec that
  overrides Width has no `columnSizing`, so applying it sets Fixed. That's
  what the view looked like when it was saved.
- **View editor:** a **Columns** row under **Card width** with a two-button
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
- **Archive column:** with **Show archived** on, `.columns` is
  `width: max-content` beside the archive column. In Fill it uses
  `flex: 1 1 0` instead, as the list layout already does, so `viewportWidth`
  is the space left of the archive column. The archive column stays at card
  width.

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

### Phase 1: Fill on the full board

**Goal:** A board's view editor can switch to Fill. Columns stretch, cells wrap
cards, and drag-reorder works in wrapped cells.

1. Add `columnSizing` to `SettingValues` and the board settings schema. Test
   that a missing or invalid value parses as Fixed.
2. Add `resolveColumnTrackWidth` with unit tests: Fixed, Fill that fits, Fill
   that doesn't fit (returns `cardWidth` for every column), folded columns,
   zero viewport, zero expanded columns.
3. Use it in `DesktopMatrixGrid`/`board_matrix_desktop` for the track width
   and pass a `fill` flag to `BoardCell`. Switch `.columns` to `flex: 1 1 0`
   beside the archive column in Fill.
4. Add the `fill` grid CSS to `BoardCell.tasks`, and full-width card slots and
   add-task input.
5. Add the x-axis drop decision and the vertical indicator. Component test: in
   a cell whose computed grid has two tracks, hovering the right half of a
   card marks drop-after and dropping calls `reorderTask` with the next index.
   One-track cells keep the y-axis decision (existing tests).
6. Add the **Columns** control and helper text to the view editor.
7. Manually check, on desktop in the test vault:
   - [ ] A 2×2 Eisenhower board in Fill fills the window, with several cards
     per row in each quadrant.
   - [ ] A 6-column board in Fill looks identical to Fixed and scrolls.
   - [ ] Narrowing the window moves a Fill board into the Fixed look with no
     jump or half-stretched state.
   - [ ] Folding a column widens the others; unfolding narrows them.
   - [ ] Drag-reorder in a wrapped cell: the vertical indicator shows on the
     correct side, and the card lands there, including across a row break.
   - [ ] Dragging a card to another cell, and a multi-select drag, still work.
   - [ ] TTB flow in Fill widens the group columns.
   - [ ] With Show archived on, the Fill board fills the space left of the
     archive column.
   - [ ] Inline add-task in a Fill cell spans the cell.

**Deliverable:** On a desktop board, choosing Fill turns a 2×2 matrix into four
wide quadrants with cards side by side, while a many-column board is
unchanged.

**Implemented by:**

### Phase 2: Saved views, default, embeds, and docs

**Goal:** Fill travels with saved views, can be the plugin-wide default, works
in embedded boards, and is documented.

1. Add `columnSizing` to the saved-view schema and to the **Width** property's
   capture and apply in `saved_views.ts`. Tests: capture includes it; applying
   a view saved before this spec sets Fixed.
2. Add it to `GlobalDefaultViewProperties` and the **Default columns** dropdown
   in the plugin settings tab, hidden with **Default card width** for the List
   default. Test that Fixed isn't stored.
3. Add `columnSizing` to `boardDisplayProps` and pass it through the embedded
   board's `BoardMatrixDesktop`.
4. Update the README: the view controls (Card width section), saved views,
   and the Default view settings. Say that Fill on a board too wide for the
   screen looks like Fixed and scrolls. Add a short Eisenhower matrix recipe
   using tag columns and a property grouping.
5. Add an Eisenhower board to the test vault.
6. Manually check:
   - [ ] A saved view with Fill restores Fill; an older saved view with Width
     restores Fixed.
   - [ ] A new board picks up a Fill default from plugin settings.
   - [ ] An embedded Fill board fills the note's width, and an embedded
     6-column Fill board scrolls like Fixed.
   - [ ] On mobile, the Columns control is hidden and a Fill board shows the
     list as today.

**Deliverable:** A saved "Eisenhower" view with Fill works on the board, as the
plugin default, and embedded in a note. The README explains it.

**Implemented by:**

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
