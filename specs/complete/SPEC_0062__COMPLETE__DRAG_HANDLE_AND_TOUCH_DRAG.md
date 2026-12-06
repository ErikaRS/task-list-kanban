Status: COMPLETE

Implemented: 2026-12 ([#237](https://github.com/ErikaRS/task-list-kanban/pull/237), released in 2.28.0). Owner confirmed all manual acceptance checks, desktop and mobile, on 2026-12-05.

# SPEC 0062: Drag from the Handle (Mouse) and Long-Press Drag (Touch)

## Feature Request Summary

Today a card or subtask row drags from anywhere on it, through native HTML5
drag and drop on every platform. That has three problems:

- **Mouse users can't select text.** A mouse drag across card text moves the
  card instead of selecting the text.
- **The grip crowds the color strip.** SPEC 0060 added a hover-only grip left
  of the checkbox. It sits against the card's color strip.
- **Touch dragging isn't ours to control.** Dragging on touch is left to each
  operating system's native drag, and the board can't decide when a long-press
  should pick up a card.

This spec changes dragging on both platforms:

- **Mouse and trackpad:** only the drag handle (the grip left of the checkbox)
  starts a drag. The handle is larger, faintly visible at rest, and clear of
  the card's color strip.
- **Touch and pen:** press and hold anywhere on a card or subtask row to pick
  it up, then drag. This is a small touch-drag controller of our own, so the
  plugin, not the operating system, decides what a long-press does.

This change is worth making on its own. It also lets
[SPEC 0063](../SPEC_0063__IN_PROGRESS__STATUS_PICKER.md) (status picker,
[#175](https://github.com/ErikaRS/task-list-kanban/issues/175)) give a
long-press on the status marker a different meaning.

Both changes alter long-standing habits. They are called out in the README and
must lead the release notes ([Release notes](#release-notes)). They amend
requirement 7 of [SPEC 0060](SPEC_0060__COMPLETE__CARD_ACTIONS.md),
which made the grip a hover-only hint while the whole row stayed draggable.
There is deliberately no setting to restore the old behavior. The owner may
reconsider if people object.

## User Requirements

1. **Mouse drags from the handle only.** With a mouse or trackpad, cards and
   subtask rows start a drag only from their drag handle. Dragging anywhere else
   on a card selects text. The handle is easy to hit, and there is clear space
   between it and the card's color strip.
2. **Touch drags from anywhere.** With touch or a pen, a long-press anywhere on
   a card or subtask row picks it up. Moving the finger then drags it, and
   lifting drops it. A quick swipe still scrolls, and a quick tap does what it
   does today.
3. **Same drops.** Drop targets and what a drop does (column, lane, manual
   order, subtask position, and multi-select) are the same for mouse and
   touch, and the same as today.
4. **Grip on phones.** The grip isn't shown on phones, where it isn't needed.
5. **Documented change.** The README describes both changes, and they lead the
   release notes as behavior changes.
6. **Mobile.** Dragging works on iOS and Android phones and tablets, in the
   List layout boards use on mobile. VoiceOver and TalkBack users can move
   cards through **Move to** in the ⋯ menu, as today.
7. **Opt-out hook.** A control on a card can opt out of starting a touch drag.
   SPEC 0063 uses this for the status marker.

**Embedded board impact:** hidden in read-only mode. Embeds have no
`taskActions`, so they show no drag handle, register no touch-drag handlers,
and have no drop zones.

## High-Level Design

### Today

- `task.svelte` sets `draggable` on the whole card and handles `dragstart`
  there. `TaskSourceRow.svelte` does the same for subtask rows.
- The card root has `cursor: grab`.
- `TaskLineRow.svelte` draws a 14px grip, positioned from the marker with
  `right: calc(100% - 2px)`, that is only visible on hover and `aria-hidden`.
- The card's color strip is an 8px `.task::before`, and the row's left padding
  is `--size-4-2 + 8px` (16px). The grip's box therefore starts about 4px from
  the card's edge, inside the strip, and its dots sit right against the color.

### Mouse: dragging only from the handle

- **Draggable element.** For mouse input, the grip becomes the only
  `draggable="true"` element. The card and row roots lose `draggable`, and
  their `dragstart` handlers move to the grip, with the same rules: no drag
  while editing, and dragging a selected card in Select mode drags every
  selected card.
- **Drag image.** The grip calls `dataTransfer.setDragImage` with the whole
  card or row, offset to the pointer. The drag therefore looks like today's.
  The multi-card "Moving N tasks" ghost is unchanged.
- **Clearance from the strip.** Measured from the card's left edge:

  ```text
  |<- 8px strip ->|<- ≥6px gap ->|<- 16px grip icon ->|<- ≥4px ->| marker
  |▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓|              |        ⋮⋮          |          | ☐ Task
                  |<------- grip hit area, about 26px ------->|
  ```

  The grip is laid out in the row's left padding, not positioned from the
  marker. The padding becomes strip width + gap + icon + gap (about 34px, up
  from 16px), so the marker and text shift right by about 18px. The hit area
  starts at the strip's inner edge and never covers the strip. Subtask rows use
  the same base padding, so markers stay aligned, and the grip follows each
  row's indentation as today. The strip width and the gaps become CSS
  variables shared by `task.svelte` and `TaskLineRow.svelte`, so the two can't
  drift apart again.
- **Visibility.** The grip is drawn faintly at rest (`--text-faint`, about 40%
  opacity) and fully when the row is hovered, with `cursor: grab` on the grip
  only. The card root's `cursor: grab` goes, so cards show the normal cursor.
- **Text selection.** With the card no longer draggable, a mouse drag across
  card text selects it. `handleFocus` (mouseup opens the editor) skips opening
  the editor when the mouseup ends a non-empty text selection inside the card,
  so the text can be copied.

### Touch: long-press anywhere to drag

Native HTML5 drag and drop on touch lifts on the operating system's schedule
and its own gesture rules. That differs between iOS and Android, and it can't
be coordinated with other long-press gestures on the card. So touch and pen
input (`pointerType` other than `"mouse"`) gets a small drag controller of its
own, `src/ui/dnd/touch_drag.ts`. Mouse input keeps native drag from the grip.

**Gesture:**

| Step | Behavior |
|---|---|
| Press | `pointerdown` on a card or subtask row starts a 500 ms timer, unless the press is on an opted-out control |
| Before lift | Moving more than 10 px, `pointercancel`, or lifting the finger cancels it. A swipe scrolls as usual, and a quick tap does what it does today. |
| Lift | The source card dims (`is-dragging`, as today). A floating copy of the card, `pointer-events: none`, follows the finger at the point where it was grabbed. Android gets a short `navigator.vibrate(10)` where available. The click that follows is swallowed, so lifting a card never opens its editor or activates a button. |
| Drag | A non-passive `touchmove` listener calls `preventDefault`, so the board doesn't scroll under the finger. The board's scroll container auto-scrolls when the finger is within about 56 px of its top or bottom edge, faster nearer the edge. |
| Over a target | `elementFromPoint` finds the drop zone under the finger, and the zone shows the same highlight and insertion marker as a mouse drag. |
| Drop | Lifting the finger over a zone that accepts the drop runs that zone's drop. Anywhere else, the floating copy returns to the card and nothing is written. |
| Abort | `pointercancel`, a second finger, the app going to the background, an orientation change, or the board view unmounting cancels the drag without writing |

- **What can be dragged:** a card drags itself, or every selected card when it
  is a selected card in Select mode, as with a mouse. A subtask row drags only
  that row, within its card, and wins over the card that contains it. Cards
  that are being edited, and read-only cards, can't be dragged.
- **Anywhere on the card:** the long-press works on text, the status marker,
  the toolbar buttons, the ⋯ button, links, and the fold chevron. A long-press
  that lifts swallows the click, so the button underneath doesn't also fire.
- **Opting out:** a control marked `data-touch-drag="ignore"` never starts a
  drag. The controller checks `closest('[data-touch-drag="ignore"]')` on
  `pointerdown`. Nothing uses this in this spec. SPEC 0063 marks the status
  controls with it, so a long-press there opens the status picker instead.
- **CSS:** cards and subtask rows use `-webkit-touch-callout: none` and
  `user-select: none` under touch, so iOS shows no callout, link preview, or
  text selection on a long-press. Selecting card text on mobile happens in the
  card's editor, which is already how mobile editing works.
- **Grip on mobile:** under `Platform.isMobile`, the grip is rendered only when
  a fine pointer is available (`@media (any-pointer: fine)`, for example a
  tablet with a trackpad), so phone List cards keep today's width. On a
  desktop touchscreen, the grip stays for the mouse, and touch uses the
  controller everywhere, including the grip. A `dragstart` on the grip that
  follows a touch `pointerdown` is cancelled, so native drag and the
  controller never both run.
- **Floating add button:** hidden while a card is lifted, so it can't cover
  drop targets.

### Shared drop zones

Today `BoardCell` (cells and manual reordering), `ListSectionHeader`,
`DesktopAxisHeader`, and `TaskSourceRow` each handle native `dragover`, `drop`,
and `dragleave` events. Their decisions already go through `deriveDropPlan` and
`executeDropPlan`, and the drag payload lives in `isDraggingStore` and
`subtaskDraggingStore`. A new Svelte action, `use:dropZone`
(`src/ui/dnd/drop_zone.ts`), registers each target's adapter:

```ts
{ accepts(point): boolean; over(point): void; leave(): void; drop(point): Promise<void> }
```

The native handlers call these adapters with `clientX` and `clientY`. The touch
controller calls them from its hit test. It tries zones from the innermost
outward, mirroring how native events bubble: a manual-reorder zone on a card
before its cell, and a subtask row before its card. Mouse behavior is
unchanged by the refactor.

### Mobile

Boards on mobile always use the List layout, with dense one-line cards.

| Concern | Behavior |
|---|---|
| Moving a card | Long-press anywhere, then drag. Or use ⋯ → **Move to**. |
| Moving into a collapsed section | Drop on its section header, as with a mouse today |
| Reordering a subtask | Long-press anywhere on the subtask row, then drag within the card |
| Scrolling | A swipe that moves more than 10 px before 500 ms is a scroll, never a drag |
| Scrolling during a drag | Auto-scroll near the top and bottom edges. The page doesn't move under the finger. |
| Long-press opening the editor or a button | The click after a lift is swallowed |
| iOS callout, link preview, text selection | Turned off on cards under touch. Text is selected in the editor. |
| Grip | Not shown on phones, so dense cards keep today's width. Shown on a tablet with a trackpad. |
| Floating add button | Hidden while a card is lifted |
| Orientation change | Cancels a drag in progress |
| VoiceOver and TalkBack | ⋯ → **Move to**, as today |

### Release notes

The release that ships this spec opens with a **Behavior changes** heading,
above **Features**, containing:

> **Dragging cards and subtasks has changed.**
> - **Desktop:** drag only by the grip to the left of the checkbox. Dragging
>   anywhere else on a card no longer moves it; it selects text instead. The
>   grip is larger, faintly visible at rest, and no longer crowds the card's
>   color strip.
> - **Phones and tablets:** press and hold anywhere on a card or subtask to pick
>   it up, then drag it.
>
> You can still move a card with **Move to** in its ⋯ menu.

Both phases ship in the same release, so the notes describe one change.

- **Commits:** `feat(cards): drag cards and subtasks only by their handle` and
  `feat(cards): long-press anywhere to drag on touch`, each with a
  `Behavior change:` paragraph in the body, so whoever writes the release notes
  finds them. Neither uses `!` or `BREAKING CHANGE`: no data or settings break,
  so this isn't a major-version change.
- **PR:** the description repeats the same callout.

## Implementation Plan

### Phase 1: Mouse drags only from the handle ✅ COMPLETE

**Goal:** With a mouse, cards and subtask rows drag only from a larger grip that
sits clear of the color strip. Touch behavior is unchanged until Phase 2.

1. ✅ Move `draggable` and the `dragstart` handlers from the card and row roots
   to the grip in `TaskLineRow`. Set the whole card or row as the drag image.
   Keep multi-select dragging and the editing guard. Under
   `Platform.isMobile`, keep today's whole-card native drag until Phase 2
   replaces it.
2. ✅ Lay the grip out in the row's left padding, with shared CSS variables
   for the strip width and the gaps, per the clearance diagram. Draw it faintly
   at rest and fully on hover. Move `cursor: grab` from the card to the grip.
3. ✅ Skip opening the editor on a mouseup that ends a text selection inside
   the card.
4. ✅ Update the component tests (`task_folding.tests.ts` and neighbors):
   - the card root and subtask row aren't draggable, and their grips are;
   - `dragstart` on the grip records the dragged IDs, including selected
     cards;
   - a read-only or editing card has no draggable grip;
   - a mouseup after selecting text doesn't open the editor.
5. ✅ Manually check desktop, in Table and List: moving between columns and
   lanes, manual-order reordering, multi-select drag, subtask reordering, text
   selection, and the gap between the strip and the grip at every subtask
   depth.

**Deliverable:** On desktop, dragging works only from the grip, which is easy
to hit and clear of the color strip.

**Implementation notes:**

- The grip stays inside the marker box, absolutely positioned to its left,
  with its width set to the hit area (gap + icon + gap). Because the card's
  left padding is now strip + hit width, the hit area starts exactly at the
  strip's inner edge at depth 0 and moves with each subtask's indentation.
- The card owns the shared variables (`--task-strip-width`,
  `--task-grip-gap-before`, `--task-grip-icon-size`, `--task-grip-gap-after`,
  `--task-line-base-padding-left`), so the tag, property, footer, and card
  action rows and the subtask drop indicator move with the marker.
- The phone rule from Phase 2 (no grip without a fine pointer) already ships
  here as CSS, so phone List cards keep today's width at this checkpoint.
- The card and row roots keep their `dragstart` listeners, but only act on
  them when the whole row is the drag source (mobile, until Phase 2). On
  desktop they ignore drags of selected text or links that bubble up.

**Implemented by:** [#237](https://github.com/ErikaRS/task-list-kanban/pull/237)

### Phase 2: Touch long-press drag ✅ COMPLETE

**Goal:** On touch, a long-press anywhere on a card or subtask row picks it up
and drags it to the same targets as a mouse drag.

1. ✅ Add the `use:dropZone` action and move the native handlers in
   `BoardCell`, `ListSectionHeader`, `DesktopAxisHeader`, and `TaskSourceRow`
   onto adapters. Mouse behavior stays the same, and the existing drop tests
   still pass.
2. ✅ Add `touch_drag.ts`:
   - the press, lift, drag, drop, and cancel steps;
   - the floating copy and auto-scroll;
   - click suppression after a lift;
   - innermost-first zone resolution;
   - the `data-touch-drag="ignore"` opt-out.

   Wire it to cards and subtask rows for non-mouse pointers. Hide the grip on
   phones, turn off the touch callout and selection on cards under touch, and
   hide the floating add button while a card is lifted.
3. ✅ Unit-test the controller with fake timers:
   - a press held 500 ms lifts;
   - movement or lifting before then cancels;
   - after a lift, the click is swallowed;
   - zones resolve innermost first;
   - a drop outside every zone writes nothing;
   - `pointercancel` aborts;
   - an opted-out control never lifts.
4. ✅ Add one component test: a touch long-press on a card body, a move over
   another column's cell, and a lift move the card through `executeDropPlan`.
5. ✅ Update the README's Task Actions **Move** bullet, the subtask grip
   sentence, and Manual sorting for both input types, with a short
   "Changed in *version*" note. Add the "Amended by SPEC 0062" note to SPEC
   0060's requirement 7. Write the commit bodies and PR callout per
   [Release notes](#release-notes).
6. ✅ Manually check on iOS and Android, phone and tablet, portrait and
   landscape:
   - moving a card between columns, including into a collapsed section;
   - manual-order reordering;
   - reordering a subtask;
   - multi-select drag;
   - auto-scroll in a long list;
   - scrolling never lifts a card;
   - a long-press on a button or link lifts the card without activating it;
   - a tablet with a trackpad drags from the grip.

**Deliverable:** On phones and tablets, press, hold, and drag moves cards and
subtasks. The README and commits describe both drag changes for the release
notes.

**Implementation notes:**

- Adapter methods also receive the zone element (`over(point, zone)`), so
  per-card reorder slots and subtask rows can measure themselves without a
  binding each.
- Native `dragleave` ignores moves onto the zone's own children, so zones no
  longer flicker as the pointer crosses card content.
- The drop handlers no longer fall back to `text/plain` drag data: every drag
  they accept comes from the drag stores.
- A press inside a subtask row is claimed by the row, so its card never also
  starts a timer. Read-only and editing rows register or start nothing.
- The floating add button is hidden through a `body.tlk-touch-dragging` class.
  Compact empty cells keep theirs, because it sits in the normal flow.
- The README's "Changed in" note names 2.28.0, the next minor release.

**Implemented by:** [#237](https://github.com/ErikaRS/task-list-kanban/pull/237)

## Design Notes and Open Questions

1. **No opt-out (decided).** There is no setting to restore dragging from
   anywhere with a mouse. This is how dragging should have worked from the
   start. The owner may reconsider if people object.
2. **Own touch drag instead of native.** Native touch drag and drop differs
   between iOS and Android, and it can't share a long-press with other card
   gestures. The cost is a small controller and the drop-zone refactor. Mouse
   input keeps native drag.
3. **Wider left padding on desktop.** Clearing the strip moves card content
   right by about 18px. Phones aren't affected, because the grip is hidden
   there.
4. **Grip at rest.** It is faintly visible at rest, because it is now the only
   mouse drag target. The owner has no preference, so this can change in
   review.
