Status: COMPLETE
Implemented: 2026-12

# Board Intent Banner

## Feature Request Summary

Refs [#220](https://github.com/ErikaRS/task-list-kanban/issues/220).

Let a board show a short, personal statement of intent, such as "Get a hold of
planning", in a banner above the toolbar. It is cosmetic: it changes no task
placement, filtering, or writes to task files. Boards that don't use it show
nothing and lose no space.

## User Requirements

1. The View menu has an **Intent** field. Typing in it sets the board's
   intent; clearing it removes the intent.
2. When a board has an intent, a banner above the toolbar shows it. When it has
   none, no banner renders and the board takes no extra space.
3. The banner text can be edited in place. Edits there and in the View menu
   field change the same stored value, so each shows the other's changes.
4. Clearing the banner text and leaving the field removes the intent and hides
   the banner. The only way to bring it back is to type an intent in the View
   menu.
5. The intent is stored per board in the `kanban_plugin` settings. It is not
   inherited from plugin-wide board defaults and is not part of saved views.

## High-Level Design

### Data model

`SettingValues.intent?: string`, parsed by `z.string().optional()` in
`settingsObject`. There is no default. A blank or whitespace-only value is
stored as `undefined` (the override is shed), so a cleared intent leaves no
key behind in frontmatter. Non-blank values are stored as typed, so a trailing
space mid-typing survives; the banner displays the trimmed text.

`intent` is not added to `BOARD_DEFAULT_SETTING_KEYS` or to the saved-view
schema, like the other board-local toolbar state (`cardActionMode`,
`openSourceFileOpenMode`).

### UI

```
┌──────────────────────────────────────────────────────────┐
│ ◎  Get a hold of planning                                │  ← .board-intent (only when set)
├──────────────────────────────────────────────────────────┤
│ View ▾ │ Filter…                     │ Open files │ ⚙   │  ← existing toolbar
├──────────────────────────────────────────────────────────┤
│ columns …                                                │
```

- `board/BoardIntentBanner.svelte` renders a target icon and a borderless text input
  whose value is the intent. It reports each edit through `onChange`.
- The banner has an accent edge: a 4px left bar in the theme accent, a 12%
  accent tint behind it, an accent-colored 20px target-with-dart icon (inline
  SVG of Tabler's MIT `target-arrow`; Lucide has none), and larger semibold
  text, so it reads as the board's headline rather than another toolbar row.
- `main.svelte` renders the banner inside `.board-body`, before
  `.board-toolbar`, when the intent is set **or** the banner input has focus.
  Keeping it mounted while focused means emptying the text to retype it doesn't
  unmount the field under the cursor; leaving the field empty hides it.
- Enter leaves the field. Escape restores the text it had on focus, then leaves
  the field.
- The View menu's Intent row follows Card width: a single-line text input with
  the placeholder "What's your focus?".
- Like the filter bar, the banner input is styled in `styles.css` under the
  doubled view root, because Obsidian's input rules outrank Svelte's
  `:where()` component selectors.
- The banner is inert while the dashboard is open, like the toolbar.

**Embedded board impact:** not applicable. The intent is a note to the board's
own user, not a display setting; embeds don't show it, and nothing is added to
`boardDisplayProps`.

## Detailed Behavior

| Action | Result |
|---|---|
| Type "Plan Q1" in View menu Intent | `intent: "Plan Q1"` saved; banner appears showing it |
| Edit banner to "Plan Q1 well" | View menu field shows "Plan Q1 well" |
| Clear View menu field | `intent` removed; banner disappears |
| Clear banner text, keep focus | Banner stays while focused; `intent` already removed |
| …then type "Ship it" before leaving | `intent: "Ship it"`; banner stays |
| …or leave the field empty | Banner disappears |
| Escape in banner | Text reverts to the value on focus; field loses focus |
| Intent is only spaces | Treated as no intent |
| Saved view applied | Intent unchanged |

## Implementation Plan

### Phase 1: Intent setting, View menu field, and banner ✅ COMPLETE
**Goal:** A user can set, edit, and clear a board intent from the View menu or
the banner, and it persists in the board file.

1. ✅ Add `intent` to `settingsObject` and `SettingValues`
2. ✅ Add `normalizeBoardIntent` (blank → `undefined`)
3. ✅ Add the Intent row to `view_editor.svelte`
4. ✅ Add `BoardIntentBanner.svelte` and render it in `main.svelte`
5. ✅ Test: parsing keeps `intent` and normalization treats blank as unset
6. ✅ Test: View menu Intent field reports edits
7. ✅ Test: banner reports edits, Enter leaves the field, and Escape restores the text from focus
8. ✅ Manual (owner confirmed 2026-12-08): set intent in View menu, edit in banner, clear in banner, reopen the
   board; confirm the banner and View field stay in sync and the cleared
   banner stays hidden

**Deliverable:** Working board intent banner

**Implemented by:** [#251](https://github.com/ErikaRS/task-list-kanban/pull/251)
