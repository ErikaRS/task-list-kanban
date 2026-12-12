Status: IN_PROGRESS

# SPEC 0071 — Configurable Quick Action

## Feature Request Summary

Refs [#245](https://github.com/ErikaRS/task-list-kanban/issues/245).

Users often want a fast way to "snooze" a task — pushing it to tomorrow or a
later date, and optionally marking it with a status, tag, priority, or text
literal so their board's own filters, columns, or swimlanes move it out of the
way until it's time to act. Because every vault uses a different combination of
dates (`start`, `scheduled`, `due`), statuses, tags, and text conventions, a
hard-coded snooze rule wouldn't fit most workflows.

Instead of inventing a separate snooze/hiding system, this spec adds a
configurable **Quick action** per board (inheritable from plugin-wide board
defaults). A user gives it an optional name (such as "Snooze", "Defer", or
"Waiting") and picks any combination of metadata to add or upsert in one step.
It is purely a write shortcut: how affected cards display or disappear remains
entirely up to the board's existing filters, columns, and swimlanes.

## User Requirements

1. **Board setting with global defaults:** Quick action is configured per board
   and inherits from plugin-wide board defaults (with standard pin/reset in
   board settings). It is not part of saved views.
2. **Customizable name:** Users can set an optional display name (for example,
   `Snooze` or `Defer`). Leaving it blank displays `Quick action`.
3. **Auto-enabled by configuration (no separate toggle):** Quick action starts
   empty by default. Its UI controls appear only when at least one *applicable*
   metadata field is configured for the board's current settings. Setting a name
   alone does not enable it.
4. **Pure add/upsert writes (no clearing, no special hiding):** Applying the
   quick action only adds or updates configured metadata on the task's header
   line in one surgical write:
   - **Due date**, **Scheduled date**, and **Start date** *(each independently
     toggleable; available only when a non-None property schema is active;
     `created` is not included)* — upserts each enabled date field in the
     schema's native format.
   - **Priority** *(single value; available only when a non-None property schema
     is active)* — upserts priority in the schema's native format.
   - **Status marker** *(single character)* — replaces the task's checkbox
     marker. Column/status interactions follow normal board rules.
   - **Tags** *(zero or more)* — purely additive; skips tags already present on
     the line.
   - **Text literals** *(zero or more)* — purely additive; skips literals
     already matched on the line.
5. **Schema gating:** When **Property schema** is `None`, date and priority
   fields are hidden in Quick action settings and ignored when evaluating or
   applying the action, while previously saved date/priority values are retained
   in case a schema is re-enabled later. Status, tags, and text literals remain
   usable without a schema.
6. **Card surface (card-level only):** When active, open cards show a zap icon
   (`lucide-zap`), acting on the top-level task of that card (including moved
   subtask cards, never on nested subtask rows inside a card):
   - **Table / Card layout:** in `.card-action-row` next to **Add subtask**
     (visible even when nested content is folded).
   - **List layout (`dense`):** inline on the task line with the other card
     actions.
   - **Hidden on Done cards** and omitted from the individual card `⋯` menu.
7. **Consistent popover interaction:** Clicking the zap icon (or choosing Quick
   action from bulk Select) **always** opens a compact popover — whether or not
   any date fields are enabled — so the control behaves consistently across
   boards and avoids accidental one-click writes.
   - When one or more date fields are enabled: the popover shows an **In `N`
     days** control (default `1`, editable directly or via up/down controls,
     always counting from **today**) synced with a separate date picker for each
     enabled date field (`Due`, `Scheduled`, `Start`). Changing `N` updates all
     enabled pickers to `today + N`; editing an individual picker lets the user
     adjust that date independently.
   - Any configured non-date changes (status, priority, tags, text literals) are
     previewed in the popover before applying.
8. **Bulk Select support:** In Select mode, non-Done column menus include
   `{Name} ({count} selected)…`, opening the same popover, batching writes per
   file, and clearing the column selection after applying.
9. **No command palette action:** Quick action is not added to the command
   palette (avoiding a headless date-picker flow).

**Embedded board impact:** hidden in read-only mode (`taskActions === undefined`).
Read-only embedded boards (SPEC 0057) show no zap button, popover, or bulk menu
item. `quickAction` is passed through `boardDisplayProps` so full and embedded
renderers share one prop contract, and all controls remain gated on
`taskActions`.

## High-Level Design

### Data model & persistence

Add one optional board setting `quickAction?: QuickActionSettings` to
`SettingValues` (`src/ui/settings/settings_store.ts`) and include `"quickAction"`
in `BOARD_DEFAULT_SETTING_KEYS` (`src/ui/settings/global_settings.ts`), following
the same single-unit inheritance pattern as `taskColors` (SPEC 0064). Exclude it
from `SavedView`.

```ts
export interface QuickActionDateFlags {
	due?: boolean;
	scheduled?: boolean;
	start?: boolean;
}

export interface QuickActionPriorityBySchema {
	tasks?: string;    // TasksPriorityValue ("highest" | "high" | "medium" | "low" | "lowest")
	dataview?: string; // arbitrary non-empty trimmed scalar (e.g. "high", "low", "2")
}

export interface QuickActionSettings {
	name?: string;
	dates?: QuickActionDateFlags;
	priority?: QuickActionPriorityBySchema;
	status?: string;
	tags?: string[];
	textLiterals?: string[];
}
```

- **Sparse normalization (`parseQuickAction`):**
  - Unknown or malformed subfields are dropped individually without failing the
    rest of board settings parsing.
  - `name` is trimmed; blank becomes omitted.
  - `dates` keeps only `true` flags; an empty `dates` object is omitted.
  - `priority.tasks` accepts only known `TASKS_PRIORITY_OPTIONS` values
    (case-insensitive, canonicalized lowercase); `priority.dataview` trims
    whitespace and omits blanks. Both survive switching schemas or switching to
    `None`.
  - `status` accepts a single code point (excluding `[` and `]`, which would
    break checkbox syntax). Empty string becomes omitted.
  - `tags` strips any leading `#`, trims whitespace, drops empty/invalid entries,
    and deduplicates while preserving order.
  - `textLiterals` trims entries, validates with `text_literals` rules (non-empty,
    single-line, does not start with `#`), and deduplicates while preserving
    order.
  - If every field is empty/omitted, `parseQuickAction` returns `undefined` so
    an empty configuration leaves no key in board frontmatter.
- **Active check (`isQuickActionConfigured(quickAction, propertySchema)`):**
  - Returns `true` iff at least one *applicable* field is set:
    - When `propertySchema` is `TasksPlugin` or `Dataview`: any of
      `dates?.due`, `dates?.scheduled`, `dates?.start` is `true`, **or** the
      corresponding `priority` entry for that schema is non-empty.
    - For any schema (including `None`): `status !== undefined`, **or**
      `(tags?.length ?? 0) > 0`, **or** `(textLiterals?.length ?? 0) > 0`.
  - `name` alone returns `false`.
- **Display label (`getQuickActionLabel(quickAction)`):**
  - `quickAction?.name?.trim() || "Quick action"`.

### Settings UI

Add a **Quick action** section in the shared board settings editor
(`src/ui/settings/quick_action_editor.ts`, mounted by `settings.ts` for both the
board settings modal and plugin-wide board defaults in `global_settings_tab.ts`).

```text
Quick action                                   [Inherited · Pin / Reset]
Apply preset dates, status, priority, tags, or text to a task in one step
(for example, to snooze, defer, or triage). Shows on cards once any field is set.

  Name              [ Snooze                                      ]

  Due date          [ ]                                              ← hidden when schema is None
  Scheduled date    [x]                                              ← hidden when schema is None
  Start date        [x]                                              ← hidden when schema is None
  Priority          [ Unchanged                                 v ]  ← hidden when schema is None

  Status marker     [ s ]  (leave blank for unchanged)

  Add tags          #snoozed [×]  #later [×]
                    [ Add tag…                         ] [Add]

  Add text          @waiting [×]
                    [ Add text literal…                ] [Add]
```

- Uses one logical `quickAction` setting for inheritance/pin/reset (matching
  `TaskColorsEditor`), with the inheritance badge beside the section heading /
  leading `Setting` row.
- When `propertySchema` is `TasksPlugin`, **Priority** is a dropdown of
  `Unchanged` plus the five Tasks Plugin levels with their emojis (`🔺 Highest`
  … `⏬ Lowest`).
- When `propertySchema` is `Dataview`, **Priority** offers `Unchanged`, the
  standard levels, or a custom text value (matching `task_colors_editor.ts` /
  Dataview priority handling).
- **Status marker** accepts a single character (including space `" "` via an
  explicit option or single space entry if desired — see Detailed Behavior) and
  shows inline validation if invalid.
- **Add tags** reuses `TagSuggest` from `src/ui/settings/suggest.ts` for vault
  tag autocomplete while allowing new tags.
- **Add text** reuses `text_literals` validation rules (matching
  `TextLiteralList.svelte` / text column validation).
- Invalid draft inputs keep user text visible, show an inline validation
  message, and block saving in the board settings modal (matching
  `TaskColorsEditor`).

### Card & Bulk UI

```text
Table / Card layout                    List layout (dense)
┌─────────────────────────────┐        ⠿ ○ Task text    [📅] [🚩] [☰+] [⚡] [↗] [⋯]
│ ⠿ ○ Task text          [⋯]  │
│     nested rows…            │        (Done cards omit [⚡])
│ [☰+] [⚡]                   │
├─────────────────────────────┤
│ 🚩 ⏫ High                  │
│ 📅 ⏳ 2026-12-15            │
├─────────────────────────────┤
│ ↗ path/to/file.md           │
└─────────────────────────────┘
```

- **Table card (`!dense`):** `.card-action-row` renders when
  `taskActions && !dense && (treatNestedTasksAsSubtasks || showQuickAction)`.
  `Add subtask` (when enabled) appears first, followed by the Quick action
  button (`lucide-zap`, `size={16}`, class `card-action quick-action-button`).
  The row stays outside `{#if !folded}` so Quick action remains accessible on
  folded cards.
- **List card (`dense`):** Quick action renders inside `cardActions()` in
  `.dense-toolbar`, immediately after `Add subtask` (when enabled) and before
  `Go to file` and `⋯`.
- **Bulk Select (`ColumnHeader.svelte`):** When `isSelectMode && selectedCount > 0`,
  `column !== "done"`, and `isQuickActionConfigured(...)`, add
  `{label} ({selectedCount} selected)…` to the column menu (grouped with the
  other task actions, separated from column moves). Clicking it opens the same
  popover anchored to the column menu button via `window.setTimeout(..., 0)` so
  focus stays in the popover after Obsidian's `Menu` closes (matching
  `Choose status…` in `task_menu.svelte`).

### Quick Action Popover

Implemented as a portal-mounted anchored dialog
(`src/ui/components/QuickActionPopover.svelte` +
`src/ui/components/quick_action_popover.ts`), reusing the viewport placement and
mobile visible-area conventions from `status_picker.ts` (`placeStatusPicker`,
`mobileVisibleBottom`, `MOBILE_NAV_BAR_PX`).

```text
With enabled dates:                     Without enabled dates:
┌──────────────────────────────────┐    ┌──────────────────────────────────┐
│ Snooze                           │    │ Waiting                          │
│                                  │    │                                  │
│ In  [−] [ 1 ] [+]  days          │    │ Will apply:                      │
│                                  │    │ • Status: [w]                    │
│ Scheduled  [ 2026-12-13 📅 ]     │    │ • Add tags: #waiting             │
│ Start      [ 2026-12-13 📅 ]     │    │ • Add text: @followup            │
│                                  │    │                                  │
│ Also applies:                    │    │              [Cancel]  [Apply]   │
│ • Status: [s]  • #snoozed        │    └──────────────────────────────────┘
│                                  │
│              [Cancel]  [Apply]   │
└──────────────────────────────────┘
```

In bulk mode, the header shows the target count: `{label} · {count} tasks`.

### Write Pipeline

Add a pure transform `applyQuickActionTransform` in
`src/ui/tasks/quick_action.ts` and wire `applyQuickAction` on `TaskActions`
(`src/ui/tasks/actions.ts`):

```ts
applyQuickAction: (
	ids: string[],
	dates?: Partial<Record<EditableDatePropertyKey, string>>,
) => Promise<void>;
```

All updates to a task happen in **one pass** over the task's raw header line
through `editTaskSourceRows` / `editTasks`, preserving indentation, list bullet,
continuation lines, subtasks, line endings, BOM, and trailing block links. Bulk
calls batch edits per file so a multi-task quick action writes each affected
Markdown file at most once.

## Detailed Behavior

### 1. Date calculation and popover synchronization

- **Baseline date:** Always uses local `today` (`getToday()` /
  `formatLocalDate()`, never relative to a task's existing date).
- **Initial state on open:**
  - `N` starts at `1`.
  - Each enabled date picker (`due`, `scheduled`, `start` — rendered in
    canonical `EDITABLE_DATE_PROPERTY_KEYS` order) initializes to
    `addDays(today, 1)` formatted as `YYYY-MM-DD`.
- **Editing `N`:**
  - Accepts non-negative integers (`N >= 0`, so `0` sets today and `1` sets
    tomorrow). The `−` button disables at `0`; `+` increments by `1`.
  - Whenever `N` changes to a valid non-negative integer, **all** enabled date
    pickers immediately update to `addDays(today, N)`.
- **Editing an individual date picker:**
  - Updates only that date field's value.
  - Recomputes `N`: if every enabled date picker holds the **same** valid date
    `d` and `d >= today`, `N` updates to the calendar-day delta `d - today`.
    Otherwise (dates diverge across fields, a date is before today, or a picker
    is blank), `N` displays empty without disturbing the individual pickers.
- **Validation on Apply:**
  - **Apply** is disabled if any enabled date picker is empty or not a valid
    `YYYY-MM-DD` date.
  - Otherwise, submitting passes `{ [key]: value }` for every enabled date field.

### 2. Source-line write order and idempotency

Given a task's raw header line `rawLine`, `applyQuickActionTransform` applies
applicable fields in deterministic order:

1. **Status marker** *(if `quickAction.status` is set)*:
   `replaceStatusMarker(line, status)`. Does not synthesize or remove a
   completion date; normal board rules decide how the resulting status marker
   renders or places the card (for example, moving into a status-matched column
   or hiding if configured as ignored/archive).
2. **Dates** *(if schema has a write adapter)*:
   For each enabled key in `["due", "scheduled", "start"]` with a supplied
   `YYYY-MM-DD` value, `adapter.upsertDate(line, key, value)` — replaces an
   existing date for that key in place (preserving any existing Tasks Plugin
   emoji variant such as `⏰` for `scheduled`) or appends before a trailing
   block link.
3. **Priority** *(if schema has a write adapter and priority for that schema is
   set)*:
   `adapter.upsertPriority(line, priority)` — replaces existing priority in
   place or appends before a trailing block link.
4. **Tags** *(if `quickAction.tags` is non-empty)*:
   Calls `replacePlacementTags(line, [], tags)` — appends only tags not already
   present on the line, before any trailing block link.
5. **Text literals** *(if `quickAction.textLiterals` is non-empty)*:
   For each literal, calls `addTextLiteral(line, literal)` — appends only when
   `findTextLiteralMatches(line, literal)` finds no existing match, before any
   trailing block link.

Additional write guarantees:
- **No-op skip:** If the transformed header equals `rawLine`, no file write is
  performed for that task.
- **Done tasks skipped:** `applyQuickAction` skips any task where `task.done` is
  `true` (defensive guard in addition to hiding the UI on Done cards and the
  Done column).
- **Continuation & subtasks untouched:** Quick action acts strictly on the
  top-level task of the card (never on nested subtask rows inside a card). Only
  that task's header line is rewritten; nested content, notes, subtasks, and
  sibling lines stay verbatim.
- **Subtask cards and parent/child placement:** Moved subtask cards receive
  Quick action like any other open card. Resulting placement follows normal
  board rules on re-parse: setting a moved subtask card's status to open
  (`[ ]`), done, or cancelled returns it to its parent card; moving a parent
  card to another column carries its unplaced children along; and date filters
  evaluate the card's own dates cleanly without interference from undated
  children.

### 3. Status marker edge cases

- A single non-empty character (e.g., `s`, `>`, `/`, `?`, `!`, `-`) sets
  `[s]`, `[>]`, etc.
- To support resetting a task's status to unchecked `[ ]` without conflating
  "blank input = unchanged" with a literal space, the status setting provides an
  explicit way to choose **Unchecked (`[ ]`)** (or distinguishes `""` =
  unchanged from `" "` = unchecked) — concrete control: a small mode/preset
  dropdown or checkbox alongside the 1-character marker input, or a dropdown
  with `Unchanged`, `Unchecked [ ]`, known board markers, and `Custom…`
  (reusing the pattern in `TaskColorsEditor`'s status selector).
- Rejects `[` or `]` and multi-code-point strings (grapheme/length > 1) with an
  inline error.

### 4. Keyboard, focus, and mobile behavior

- **Initial focus:**
  - When ≥1 date field is enabled: focus the `N` days input and select its value
    so typing a number and pressing `Enter` completes a snooze in two
    keystrokes.
  - When no date fields are enabled: focus the **Apply** button so pressing
    `Enter` confirms immediately.
- **Keyboard dismissal & submission:**
  - `Escape` closes the popover without writing and returns focus to the
    trigger button.
  - `Enter` inside the `N` input or a date picker submits (when valid).
  - Clicking outside the popover closes it without writing.
- **Anchor removal:** If the card or column header unmounts while the popover is
  open (for example, vault edit removes the task), the popover closes cleanly
  without restoring focus to a detached element.
- **Mobile:** Uses the same portal popover constrained above
  `mobileVisibleBottom` / `MOBILE_NAV_BAR_PX`, keeping the inputs reachable
  above the virtual keyboard and Obsidian's mobile nav bar.
- **Styling:** Popover and card-action styles follow `README.development.md`'s
  Obsidian theme rules (using CSS variables and explicit layout properties;
  portal-scoped `.tlk-quick-action-popover` styles in `styles.css` so Obsidian
  theme input rules don't override compact controls).

### 5. Embedded boards & other views

- **Embedded boards (SPEC 0057):** `taskActions` is `undefined`, so
  `task.svelte` and `ColumnHeader.svelte` render no Quick action button or menu
  item.
- **Archived column (`archive_column.svelte`):** Archive cards do not expose
  Quick action.
- **Saved views:** Do not capture or overwrite `quickAction`.
- **Dashboard:** No dashboard changes required; counts reflect whatever dates or
  statuses the quick action wrote on the next normal refresh.

## Implementation Plan

### Phase 1: Core model, settings persistence, and surgical line transform ✅ COMPLETE

**Goal:** Quick action configuration parses, normalizes, inherits through global
board defaults, and transforms raw task lines cleanly in unit tests.

1. ✅ Create `src/ui/tasks/quick_action.ts` with `QuickActionSettings`,
   `parseQuickAction`, `quickActionValidationError`, `isQuickActionConfigured`,
   `getQuickActionLabel`, `getEnabledQuickActionDateKeys`, date-offset helpers
   (`addCalendarDays`, `calendarDayDiff`), and `applyQuickActionTransform`.
2. ✅ Add `quickAction` to `settingsObject` / `SettingValues` in
   `src/ui/settings/settings_store.ts` and to `BOARD_DEFAULT_SETTING_KEYS` in
   `src/ui/settings/global_settings.ts`.
3. ✅ Add `applyQuickAction` to `TaskActions` in `src/ui/tasks/actions.ts`
   (batched per file, skipping done tasks and unchanged lines).
4. ✅ Add unit tests (`src/ui/tasks/tests/quick_action.tests.ts`) covering:
   - Sparse parsing, normalization, deduplication, and empty-to-`undefined`
     shedding; malformed input isolation.
   - `isQuickActionConfigured` across `None`, `TasksPlugin`, and `Dataview`
     (including name-only returning `false`, and schema-gated fields retained
     but inactive under `None`).
   - `applyQuickActionTransform` combining dates (Tasks Plugin & Dataview,
     upsert & append, preserving `⏰` variant), priority, status marker,
     additive tags, additive text literals, continuation bodies, and trailing
     block links.
   - `applyQuickAction` action wiring (per-file batching, done tasks skipped).

**Deliverable:** Tested data model, settings persistence/inheritance, and
surgical write action.

### Phase 2: Shared Quick Action settings editor (Board settings + Global defaults) ✅ COMPLETE

**Goal:** Users can configure Quick action in Board Settings and Plugin-wide
Board Defaults, with inheritance, schema gating, and validation.

1. ✅ Create `src/ui/settings/quick_action_editor.ts` (`QuickActionEditor`)
   rendering Name, independent Due/Scheduled/Start toggles (schema-gated),
   Priority (schema-gated, Tasks Plugin & Dataview modes), Status marker,
   additive Tags (with `TagSuggest`), and additive Text literals (reusing
   `text_literals` validation).
2. ✅ Mount `QuickActionEditor` in `src/ui/settings/settings.ts` (both Board
   Settings modal with pin/reset inheritance and Global Board Defaults) and
   re-render when `propertySchema` changes; block Save on invalid draft input.
3. ✅ Add styles for the settings editor in `styles.css`.
4. ✅ Add tests (`src/ui/settings/tests/quick_action_editor.tests.ts`) covering
   settings editor rendering under `None`, `TasksPlugin`, and `Dataview`,
   retaining date/priority across schema switches, inheritance decoration, and
   validation errors.

**Deliverable:** Working Quick action configuration UI in Board Settings and
Global Defaults.

### Phase 3: Quick Action popover and card trigger (Table + List + Mobile) ✅ COMPLETE

**Goal:** Configured boards show the `lucide-zap` button on open cards in Table
and List layouts, opening the synced popover and writing changes to task files.

1. ✅ Pass `quickAction` through `boardDisplayProps` in
   `src/ui/board/board_presentation.ts` and thread it into `board_matrix_desktop`,
   `board_list`, `BoardCell`, and `task.svelte`.
2. ✅ Build `src/ui/components/QuickActionPopover.svelte` and
   `src/ui/components/quick_action_popover.ts` (portal mounting, viewport +
   mobile visible-area placement, synced `In N days` + separate per-field date
   pickers, non-date change summary, keyboard focus/Enter/Escape, outside click,
   and anchor-unmount cleanup).
3. ✅ Add the `lucide-zap` button to `task.svelte` in `.card-action-row` next
   to Add subtask (Table) and inside `cardActions()` in `.dense-toolbar` (List),
   gated on `!readonly && !task.done && isQuickActionConfigured(...)`.
4. ✅ Add popover and button styles in `styles.css`.
5. ✅ Add component/interaction tests (`src/ui/components/tests/quick_action_ui.tests.ts`) covering:
   - Button visibility matrix (configured vs. unconfigured, open vs. done,
     `None` schema with only date fields vs. with status/tag, read-only
     embedded board).
   - Popover date syncing (`N` ↔ multiple pickers, diverging pickers clearing
     `N`, `N = 0` for today, invalid/empty date disabling Apply).
   - Popover without dates (omits date inputs, shows change summary, auto-focuses
     Apply).
   - Escape dismissal, focus return, and unmount cleanup.

**Deliverable:** End-to-end single-card Quick action on desktop (Table & List)
and mobile.

### Phase 4: Bulk Select integration and documentation ✅ COMPLETE

**Goal:** Users can apply Quick action to multiple selected cards from a column
bulk menu, and docs reflect the new feature.

1. ✅ Thread `quickAction` (and `propertySchemaOption`) to
   `ColumnHeader.svelte` and add `{Name} ({count} selected)…` to the Select-mode
   bulk menu on non-Done columns, opening `QuickActionPopover`, applying via
   `taskActions.applyQuickAction`, and clearing column selection.
2. ✅ Add component tests in `src/ui/components/tests/quick_action_ui.tests.ts`
   confirming bulk menu visibility (hidden when unconfigured or on Done column),
   popover open/apply, and selection clearing.
3. ✅ Update `README.md` and `README.architecture.md`.

**Deliverable:** Complete Quick action feature with single-card, bulk select,
settings inheritance, and up-to-date documentation.

### Manual acceptance checks

- [ ] **Default/unconfigured board:** No zap icon on cards and no Quick action
  entry in bulk Select; setting only a Name still hides it.
- [ ] **Tasks Plugin snooze flow:** Configure Name `Snooze`, `Start date` +
  status `s` + tag `#snoozed`; click zap on an open card in Table and List,
  confirm `In 1 day` updates Start to tomorrow, click Apply, verify source
  Markdown updates in one line and preserves subtasks/notes/block links.
- [ ] **Multi-date sync:** Enable both `Scheduled` and `Start`; change `N` to
  `3` and verify both date pickers move to `today + 3`; tweak `Scheduled`
  independently and verify `N` clears while both chosen dates write accurately.
- [ ] **Dataview board:** Configure date + Dataview priority + text literal;
  verify `[scheduled:: YYYY-MM-DD]` and `[priority:: …]` upsert cleanly.
- [ ] **Schema = None:** Switch schema to `None`; confirm date/priority settings
  hide without losing saved values; with status/tag/text configured, clicking
  zap opens the dateless preview popover with Apply focused and Enter applies.
- [ ] **Done cards & Done column:** No zap button on Done cards; no bulk Quick
  action item in the Done column menu.
- [ ] **Bulk Select:** Select multiple tasks across multiple files, run
  `Snooze (N selected)…` from column menu, verify all selected tasks update and
  selection clears.
- [ ] **Global defaults inheritance:** Set Quick action in plugin-wide board
  defaults; verify boards inherit it, can pin/override, and can reset.
- [ ] **Embedded board (`test-vault/obsidian-plugin-dev/Embedded Boards.md`):**
  Verify no zap button renders in Table or List embeds.
- [ ] **Mobile & themes:** Check popover positioning above mobile nav bar /
  keyboard, and check light & dark themes.
