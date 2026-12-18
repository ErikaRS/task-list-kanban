Status: COMPLETE
Implemented: 2026-12

Owner confirmed manual acceptance on 2026-12-17, as recorded in the specification index. Implemented in [#268](https://github.com/ErikaRS/task-list-kanban/pull/268). Refs [#267](https://github.com/ErikaRS/task-list-kanban/issues/267).

# SPEC 0074 — Relative-Date Columns

## Feature Request Summary

GitHub issue: [#267](https://github.com/ErikaRS/task-list-kanban/issues/267) — FR: Define columns by relative dates when a property schema is enabled.

Columns can currently match tasks by name, explicit tags, status marker, priority, literal text, or file. Fixed calendar dates are intentionally excluded because static dates go stale as days pass, but **relative calendar dates** — evaluated dynamically against today's local calendar day — stay current automatically and enable time-horizon boards such as `Overdue | Today | Tomorrow | Next 7 days | Later`.

This spec adds a seventh column match mode — **Date** (`matchMode: "date"`) — available when a board's **Property schema** is `Tasks Plugin` or `Dataview`. Each date column targets one writable date property (`due`, `scheduled`, or `start`) and defines a relative calendar-day rule supporting both **exact day offsets** (e.g., today, tomorrow, in N days) and **day ranges** (bounded ranges like `+1d..+7d`, open-future ranges like `≥ +8d`, and open-past ranges like `≤ -1d` / Overdue).

When moving or creating a task in a range column where multiple dates match, the plugin writes the **beginning of the range** (`today + minDays`). For open-past ranges with no finite beginning (e.g., `≤ today` or `Overdue ≤ yesterday`), it writes the range's upper bound (`today + maxDays`). This write-back behavior is shown live in the column settings popover and documented in `README.md`.

**Embedded board impact:** relative-date columns work identically on read-only embedded boards (SPEC 0057). Tasks are placed using the board's local calendar day through `board_snapshot.ts` → `parseBoardTasks` → `placeTaskLine`, `boardParseKey` folds the local day into its cache key when date columns are present so embeds refresh at midnight via `embedded_board_controller.ts`, and column headers show the date subtitle through `columnData.columnSubtitleTable`. All write controls remain hidden when `taskActions` is `undefined`.

## User Requirements

1. **Per-column relative-date match mode (`matchMode: "date"`):** When a board's **Property schema** is `Tasks Plugin` or `Dataview`, users can define any custom column by a relative calendar date on `due`, `scheduled`, or `start`.
2. **Exact offsets and ranges:** A date column supports:
   - **Exact day** (`delta === N`, e.g. Today `0`, Tomorrow `+1`, Yesterday `-1`, In 3 days `+3`)
   - **Bounded range** (`minDays <= delta <= maxDays`, inclusive, e.g. Next 7 days `+1..+7`, Today through next 7 days `0..+7`)
   - **On or after** (`delta >= minDays`, e.g. Later `≥ +8`, Upcoming `≥ +1`)
   - **On or before** (`delta <= maxDays`, e.g. Overdue `≤ -1`, Today & earlier `≤ 0`)
3. **Schema-agnostic rule storage:** Because `due`, `scheduled`, and `start` exist in both `Tasks Plugin` and `Dataview` schemas and parse to the same calendar-day values, relative-date column rules work seamlessly across both schemas without needing schema-specific re-entry. When `Property schema` is `None`, existing date columns stay visible in settings (read-only/preserved until a schema is re-enabled) and match no tasks on the board.
4. **Board-order precedence & Done priority:** Date columns participate in normal board-order column matching and can be mixed with name, tags, status, priority, text, and file columns. Overlapping date ranges (such as `Today` before `This week 0..+7`) resolve cleanly by column order. Done tasks always route to **Done**.
5. **Drag-and-drop & menu write-back uses the start of the range:**
   - Moving a task into a date column (via drag, `Move to`, Select bulk move, or Advance) upserts that column's date property using the active schema's native format (`📅 YYYY-MM-DD` or `[due:: YYYY-MM-DD]`).
   - Exact-day columns write `today + N`.
   - Bounded (`minDays..maxDays`) and open-future (`≥ minDays`) range columns write the **start date of the range** (`today + minDays`).
   - Open-past (`≤ maxDays`) range columns have no finite start date, so they write the range's upper bound (`today + maxDays`, e.g. today for `≤ 0`, yesterday for `≤ -1`).
   - Moving out of a date column into a non-date column (or Uncategorized) removes the source column's date property, following SPEC 0024's `remove C; add D` invariant. Moving between two date columns on different date properties removes the source property and upserts the destination property; moving between two date columns on the same property replaces that property in place.
6. **Completing and archiving always preserve dates:** Moving a task to **Done**, completing it, or archiving it never strips its `due`, `scheduled`, or `start` date (consistent with priority and text literals).
7. **Task creation sets the column's write date:** Creating a task inside a date column (desktop inline composer, mobile sheet, or **Add card** modal) sets that column's date property to its write-back date unless overridden by an explicit date picked in the creation form or a compatible same-property swimlane date.
8. **Automatic midnight rollover:** Open boards, embedded boards, and dashboard task/column counts re-evaluate relative-date columns when the local calendar day rolls over (including after OS sleep/wake) without requiring a reload.
9. **Same-axis `date × date` column × swimlane drop rules:**
   - Consistent with SPEC 0073: when a board groups by the same date property as a target date column (e.g., `due` columns × `due` swimlanes), same-lane drops into another `due` column let the column win; cross-lane drops into a date lane whose date **falls inside** the target column's range are accepted and write that **specific lane date**; cross-lane drops into a conflicting date lane (outside the range or Unassigned) are refused.
   - Orthogonal date properties (e.g., `due` columns × `scheduled` swimlanes) combine normally on diagonal drops.
10. **No destructive bulk date rewrite on settings save:** Editing a date column's rule in settings never offers **Update existing tasks**, preventing silent destruction of distinct task dates when widening, narrowing, or changing a range.
11. **Clear UI documentation & subtitles:** Settings show quick presets (`Overdue`, `Today`, `Tomorrow`, `Next 7 days`, `Later`), custom offset controls, and a live preview stating both what matches and which date is written on drop/creation. Column headers show compact subtitles (e.g., `Due: Today`, `Due: +1d..+7d`, `Scheduled: Overdue`) with full details in tooltips. `README.md` documents the range write-back rule clearly.

## High-Level Design

### Data Model & Serialization

Extend `ColumnMatchMode` and `ColumnDefinition` in `src/ui/columns/definitions.ts` and `src/ui/settings/settings_store.ts`:

```ts
export type ColumnMatchMode = "name" | "tags" | "status" | "priority" | "text" | "file" | "date";
export type DateColumnProperty = EditableDatePropertyKey; // "due" | "scheduled" | "start"

export interface ColumnDateRule {
	/** Inclusive lower bound in calendar days from today (0 = today). Undefined = unbounded past. */
	minDays?: number;
	/** Inclusive upper bound in calendar days from today (0 = today). Undefined = unbounded future. */
	maxDays?: number;
}

export interface ColumnDefinition {
	// ...existing fields
	matchDateProperty?: DateColumnProperty;
	matchDateRule?: ColumnDateRule;
}
```

Helpers in `src/ui/columns/definitions.ts`:
- `usesDateMatching(column)`: `column.matchMode === "date"`
- `hasDateColumns(columns)`: `columns.some(usesDateMatching)`
- `normalizeColumnDateRule(rule)`: validates finite integer `minDays` / `maxDays` (clamped or bounded to a sane integer range, e.g. `[-3650, 3650]`), requires at least one bound, and requires `minDays <= maxDays` when both are set; returns `undefined` otherwise.
- `getColumnDateProperty(column)`: returns `matchDateProperty` when valid and `usesDateMatching(column)`.
- `getColumnDateRule(column)`: returns normalized `ColumnDateRule` when `usesDateMatching(column)`.
- `dateMatchesColumnRule(value: Date, rule: ColumnDateRule, today: Date): boolean`:
  - Computes `deltaDays = Math.round((toCalendarDay(value).getTime() - today.getTime()) / MS_PER_DAY)` using the existing UTC-midnight calendar-day representation from `src/ui/filters/date_filter.ts`.
  - Returns `(rule.minDays === undefined || deltaDays >= rule.minDays) && (rule.maxDays === undefined || deltaDays <= rule.maxDays)`.
- `getDateColumnWriteOffset(rule: ColumnDateRule): number`:
  - Returns `rule.minDays !== undefined ? rule.minDays : rule.maxDays!`.
  - Exact day (`min === max`): `minDays` (`today + N`).
  - Bounded range (`min..max`): `minDays` (beginning of range).
  - Open future (`min..∞`): `minDays` (beginning of range).
  - Open past (`-∞..max`): `maxDays` (nearest date in range; e.g., `0` for `≤ today`, `-1` for `Overdue ≤ yesterday`).
- `resolveDateColumnWriteDate(column: ColumnDefinition, today: Date = getToday()): string | undefined`:
  - Uses `addCalendarDays(today, getDateColumnWriteOffset(rule))` (shared helper from `src/ui/tasks/quick_action.ts` or moved into `src/ui/filters/date_filter.ts`) to return `"YYYY-MM-DD"`.
- `columnRuleSignature(column)`:
  - `date:${property ?? ""}:${rule?.minDays ?? ""}..${rule?.maxDays ?? ""}`
- `getColumnHeaderSubtitle(column)`:
  - `{ kind: "date", property, label, tooltip }` (e.g., `label: "Due: Today"`, `"Due: +1d..+7d"`, `"Scheduled: Overdue"`, `"Start: ≥ +8d"`).

Data compatibility:
- `migrateColumnDefinitions` preserves `"date"` mode along with normalized `matchDateProperty` and `matchDateRule`; unknown future modes still fall back to `"name"`.
- `columnDefinitionSchema` in `settings_store.ts` adds `"date"` to `matchMode`, optional `matchDateProperty: z.enum(EDITABLE_DATE_PROPERTY_KEYS)`, and optional `matchDateRule: z.object({ minDays: z.number().int().optional(), maxDays: z.number().int().optional() })`.

### Task Reading, Placement & Subtasks

- `ColumnMatchContext` in `definitions.ts` gains:
  - `properties?: TaskPropertyMap` (or `dates?: Partial<Record<DateColumnProperty, Date>>`)
  - `today?: Date`
- In `matchesColumnDefinition(column, context)`:
  - When `usesDateMatching(column)`: checks `matchDateProperty` and `matchDateRule`; reads the task's parsed `TaskProperty` for that key (using `getPropertyByKey` or direct `properties.get(prop)` — note `due`, `scheduled`, `start` have no aliases in `normalization.ts`); matches if `value instanceof Date && dateMatchesColumnRule(value, rule, context.today ?? getToday())`.
- In `task_reading.ts`:
  - `placeTaskLine` and `resolveTaskColumn` accept optional `today?: Date` (default `getToday()`) and pass `properties: reading.properties` and `today` into `resolveMatchedColumnDefinition`.
  - `columnFromLine` includes `usesDateMatching(matched)` alongside status, priority, text, and file.
  - Note: when `propertySchema === PropertySchemaOption.None`, `NoneSchema.parseProperties` never populates `due`/`scheduled`/`start`, so date columns match nothing cleanly.
- In `task.ts` (`TaskParseContext`) and `tasks.ts` (`updateMapsFromFile`, `createCardBoard`):
  - Accept optional `today?: Date` (defaults to `getToday()`), threaded into `resolveTaskColumn` and `placeTaskLine`.
  - Date properties remain visible in card metadata according to **Show properties** (`None` / `Pretty` / `Debug`), just like priority (so users can see exact dates inside range columns).
- Subtasks (SPEC 0070):
  - A subtask with its own date matching a different column than its parent splits into its own moved subtask card automatically (same as priority/tag/status).
  - A subtask with no date inherits its parent's column and stays nested on the parent card.
  - Dragging a subtask row onto a date column writes that column's write date onto the subtask row; dragging a moved subtask card back onto its parent's column or Uncategorized removes the date that placed it.
  - No special refusal in `subtask_drops.ts` is needed except when `propertySchema === None` (or handled via write-adapter check when schema is None).

### Column Moves & Write-Back (`column_change.ts`, `actions.ts`)

- `ColumnChangeOptions` gains optional `today?: Date` (defaults to `getToday()`).
- In `changeColumnTransform(rawLine, options)`:
  - **Source cleanup:** If `source && usesDateMatching(source) && options.toColumn !== "done"`:
    - Let `sourceProp = getColumnDateProperty(source)` and `destProp = destination && usesDateMatching(destination) ? getColumnDateProperty(destination) : undefined`.
    - When `sourceProp` is set and `sourceProp !== destProp`, remove `sourceProp` via `getPropertyWriteAdapter(options.propertySchemaOption)?.removeDate(next, sourceProp)`. (When `sourceProp === destProp`, destination upsert replaces it in place without a remove+append round-trip.)
  - **Destination write:** If `destination && usesDateMatching(destination)`:
    - Let `destProp = getColumnDateProperty(destination)` and `writeDate = resolveDateColumnWriteDate(destination, options.today)`.
    - If both exist, upsert via `getPropertyWriteAdapter(options.propertySchemaOption)?.upsertDate(next, destProp, writeDate)`.
  - **Done & Archive:** `toColumn === "done"` and `archiveTransform` never remove dates (consistent with priority and text).
- When `propertySchemaOption === PropertySchemaOption.None`:
  - `getPropertyWriteAdapter` returns `null`, so moves into a date column are refused in `drop_plan.ts` (and show a `Notice` in menu/Advance moves, matching file-column guard behavior) rather than silently doing nothing.

### Drop Planning & Same-Axis `date × date` Rules (`drop_plan.ts`)

Pass `today?: Date` (default `getToday()`) into `deriveDropPlan` and `deriveCollapsedGroupDropPlan`:

1. **Schema-off guard:** If `changeColumn` and `targetColumnDef` uses date matching and `!canWriteProperties` (`propertySchema === None`), return `null` (cannot write a date without a property schema).
2. **`date × date` same-axis rule** (when `source.kind === "property"` and `targetColumnDef && usesDateMatching(targetColumnDef)` and `source.key === getColumnDateProperty(targetColumnDef)`):
   - **Same-lane drop (`!crossLane`):** falls through to `changeColumn ? { kind: "column-only", changeColumn: true } : null` — column wins and writes the target column's write date.
   - **Cross-lane drop (`crossLane`):**
     - If the target lane is the synthetic **Overdue** bucket (`secondaryId === property:${source.key}:__overdue__`):
       - Check whether the column's own write date falls in Overdue (`getDateColumnWriteOffset(rule) < 0`). If yes and `changeColumn`, return `{ kind: "column-only", changeColumn: true }` (writes `today + maxDays`, which lands in both the Overdue column and Overdue lane). Otherwise return `null` (conflict).
     - If `bucketMeta?.value instanceof Date`:
       - If `dateMatchesColumnRule(bucketMeta.value, rule, today)` is `true`: **no conflict!** Return `{ kind: "set-property", key: source.key, value: bucketMeta.value, changeColumn }` — and in `actions.ts` (`updateSwimlaneProperty`), apply the swimlane's exact date **after** the column transform (so the lane's specific date wins over the range's start date, keeping the card in the exact cell it was dropped into!).
       - Otherwise: **conflict → return `null`!**
     - If `bucketMeta?.value === null` (Unassigned lane): **conflict → return `null`** (a task with no date cannot belong to a date column).
3. **Uncategorized target with same-axis date swimlane:**
   - If `crossLane`, `column === "uncategorised"`, `source.kind === "property"`, and `bucketMeta?.value instanceof Date`: if any date column on `source.key` matches `bucketMeta.value`, return `null` (because writing that date would immediately place the task into that date column instead of Uncategorized — mirrors the `file × file` Uncategorized conflict guard in SPEC 0073!).

### Task Creation (`task_line_builder.ts`, `BoardCell.svelte`, `create_card_modal.ts`)

- In `buildNewTaskLine`:
  - Accept optional `today?: Date` (default `getToday()`).
  - If `columnDefinition` uses date matching and `adapter` exists, upsert `(destProp, resolveDateColumnWriteDate(columnDefinition, today))` before `groupProperty` and `propertyValues` are applied.
  - Because `groupProperty` runs next (when compatible) and form `propertyValues` runs last, an explicit date picked in the new-task form overrides the column's default date, and a compatible date swimlane overrides a range's start date with the lane's exact date.
- When `propertySchema === None` on a board that still has a preserved date column: disable `+ Task` / show an informative hint (just like a missing file column) rather than creating a task that immediately lands in Uncategorized.

### Midnight Rollover (Live Board, Embedded Boards, Dashboard)

- **Live board (`text_view.ts` & `tasks/store.ts`):**
  - `text_view.ts`'s `scheduleScopeRefresh()` (renamed or generalized to `scheduleMidnightRefresh()`) schedules a midnight refresh whenever `pathScopeHasDateTemplate(this.pathScope) || hasDateColumns(get(this.settingsStore).columns)`.
  - Also listen for OS sleep/wake (`visibilitychange` / `focus`) comparing the last rendered local day key against `getToday()`, so leaving Obsidian open overnight on a sleeping laptop rolls columns over immediately on wake.
  - Re-initialising from the warm `FileTaskForestCache` re-runs card derivation with the new `today` without re-parsing Markdown ASTs.
- **Embedded boards (`board_snapshot.ts`, `embedded_board_controller.ts`):**
  - `parseBoardTasks` accepts `today?: Date` (computed from `now` in `createBoardSnapshotCache.load`).
  - `boardParseKey` includes `day: formatLocalDayKey(today)` whenever `hasDateColumns(settings.columns)` is true.
  - `embedded_board_controller.ts` already reloads on its midnight timer, so embeds roll over automatically.
- **Dashboard (`dashboard/board_stats.ts`):**
  - `computeBoard` passes `today` to `parseBoardTasks`, includes `day` in the cache key when `producesAttention || hasDateColumns(settings.columns)`, and registers the board in its midnight-refresh set so per-column counts roll over at midnight.

### Settings UI & Validation

- **`settings.ts`:**
  - When **Property schema** changes in `renderTaskPropertiesSection`, call `this.columnsEditor.render()` and `this.validateSettings()` (in addition to refreshing `taskColorsEditor` and `quickActionEditor`), so newly available Date/Priority match options and validation states update live without reopening settings.
- **`columns_settings_editor.ts`:**
  - Add `"date"` (`"Date"`) to the **Match by** dropdown when `propertySchema` is `TasksPlugin` or `Dataview` (or when the column is already `matchMode: "date"`).
  - When `matchMode === "date"` and a schema is active, render:
    1. **Date field** `<select>`: `Due` (`due`), `Scheduled` (`scheduled`), `Start` (`start`).
    2. **Quick presets** chip row: `Overdue` (`≤ -1`), `Today` (`0`), `Tomorrow` (`+1`), `Next 7 days` (`+1..+7`), `Later` (`≥ +8`). Clicking a preset sets the condition and offsets.
    3. **Condition** `<select>`:
       - `Exact day` → single integer input (`Days from today`, `0 = today`)
       - `Between` → two integer inputs (`From` and `To`, inclusive)
       - `On or before` → single integer input (`Up to`, e.g. `-1` for overdue, `0` for today & earlier)
       - `On or after` → single integer input (`From`, e.g. `1` for tomorrow onward, `8` for 8+ days)
    4. **Live match & drop preview** description explaining both what matches and what date is written when dragging or adding a card (explicitly calling out "start of the range" for ranges!).
  - When `matchMode === "date"` and `propertySchema === None`: show a read-only summary with a description: *"Switch Property schema to Tasks Plugin or Dataview to edit or activate this date column."*
  - Never show **Update existing tasks** when `usesDateMatching(oldColumn) || usesDateMatching(newColumn)`.
  - Update the **Keep column metadata when completing** description to mention that dates (like priority and matching text) are always preserved on completion/archiving.
- **`column_validation.ts`:**
  - Require valid `matchDateProperty` (`due` | `scheduled` | `start`).
  - Require valid `matchDateRule` (at least one finite integer bound, `minDays <= maxDays` when both set, within `[-3650, 3650]`).
  - Block new/edited date columns when `propertySchema === PropertySchemaOption.None` (preserving unchanged existing date columns on schema switch, matching priority validation).
  - Block duplicate exact date rules (`Columns "A" and "B" match the same date rule.`).
  - Allow overlapping ranges (resolved in board order).
- **`column_rename_migration.ts`:**
  - Skip columns where `usesDateMatching(oldColumn) || usesDateMatching(newColumn)`.
- **`ColumnHeader.svelte` & `styles.css`:**
  - Render `{ kind: "date" }` subtitles cleanly (compact label + `title` tooltip explaining the range and drop date).

## Detailed Behavior

### Example Time-Horizon Board (`propertySchema: tasks`, today = `2026-12-17`)

| Column | Property | Rule (`minDays`, `maxDays`) | Matches (`due`) | Drop / Add Task Writes |
| --- | --- | --- | --- | --- |
| **Overdue** | `due` | `(undefined, -1)` | `< 2026-12-17` | `📅 2026-12-16` (yesterday) |
| **Today** | `due` | `(0, 0)` | `2026-12-17` | `📅 2026-12-17` |
| **Tomorrow** | `due` | `(1, 1)` | `2026-12-18` | `📅 2026-12-18` |
| **Next 7 days** | `due` | `(2, 7)` | `2026-12-19` .. `2026-12-24` | `📅 2026-12-19` (start of range) |
| **Later** | `due` | `(8, undefined)` | `>= 2026-12-25` | `📅 2026-12-25` (start of range) |
| **Uncategorized** | — | — | No `due` date | Removes `due` if coming from a `due` column |
| **Done** | — | — | Completed (`[x]`) | Keeps existing `due` date intact |

### Transitions

- `- [ ] Pay rent 📅 2026-12-22` (in **Next 7 days**) dragged to **Today** → `- [ ] Pay rent 📅 2026-12-17`.
- `- [ ] Pay rent 📅 2026-12-17` (in **Today**) dragged to **Next 7 days** (`+2..+7`) → `- [ ] Pay rent 📅 2026-12-19` (start of range).
- `- [ ] Pay rent 📅 2026-12-17` (in **Today**) dragged to **Uncategorized** → `- [ ] Pay rent` (`due` removed).
- `- [ ] Pay rent 📅 2026-12-17` (in **Today**) dragged to **Done** → `- [x] Pay rent 📅 2026-12-17 ✅ 2026-12-17` (`due` preserved).
- `- [ ] Pay rent 📅 2026-12-17` (in **Today**) dragged to a **Scheduled: Tomorrow** column → `- [ ] Pay rent ⏳ 2026-12-18` (`due` removed, `scheduled` added).
- Board grouped by **Due** with **Next 7 days (`+2..+7`)** column:
  - Dragging from **Today** into `(Next 7 days, 2026-12-22)` → `- [ ] Pay rent 📅 2026-12-22` (lane date satisfies range, so lane's exact date is written).
  - Dragging from **Today** into `(Next 7 days, 2026-12-30)` → drop refused (outside `+2..+7`).
  - Dragging from `(Today, 2026-12-17)` into `(Next 7 days, 2026-12-17)` (same lane, different column) → column wins → `- [ ] Pay rent 📅 2026-12-19`.

## Implementation Plan

### Phase 1: Model, Matching, Validation & Migration Safety ✅ COMPLETE
**Goal:** Boards can load, validate, and match relative-date columns (exact days and ranges) across live boards, snapshots, and nested subtasks.

1. ✅ Add `"date"` to `ColumnMatchMode`, `matchDateProperty` / `matchDateRule` to `ColumnDefinition` and `settings_store.ts`, plus normalization, matching, write-offset, signature, and subtitle helpers in `definitions.ts`
2. ✅ Thread `today` into `ColumnMatchContext`, `task_reading.ts`, `task.ts`, `tasks.ts`, and `board_snapshot.ts` (including `boardParseKey` day key when date columns are present)
3. ✅ Add date-column validation in `column_validation.ts` and exclude date columns from `column_rename_migration.ts`
4. ✅ Add unit tests for rule normalization, exact/bounded/open-ended matching, board-order overlap precedence, Dataview + Tasks schemas, nested subtasks, validation, and migration exclusion

**Deliverable:** Relative-date columns parse, validate, and place tasks accurately in live boards and snapshots.

### Phase 2: Moves, Write-Back, Same-Axis Drop Rules & Task Creation ✅ COMPLETE
**Goal:** Dragging, menus, Advance, bulk moves, and task creation write the correct relative date (beginning of range, or upper bound for open-past ranges) and enforce `date × date` drop rules.

1. ✅ Update `changeColumnTransform` (`column_change.ts`) and `actions.ts` to upsert/remove dates on column changes, preserve dates on Done/Archive, guard `PropertySchemaOption.None`, and preserve exact compatible lane dates in `updateSwimlaneProperty`
2. ✅ Update `drop_plan.ts` with schema-off guard, `date × date` conflict/compatible-lane rules, Overdue lane handling, and Uncategorized conflict guard
3. ✅ Update `buildNewTaskLine` (`task_line_builder.ts`), `BoardCell.svelte`, `NewTaskControls.svelte`, and `create_card_modal.ts` so task creation writes the column's date (and disables creation cleanly if schema is `None`)
4. ✅ Add tests in `column_change.tests.ts`, `drop_plan.tests.ts`, `actions.tests.ts`, `task_line_builder.tests.ts`, and `create_card_modal.tests.ts`

**Deliverable:** All board move and creation paths work end-to-end with exact and range relative-date columns.

### Phase 3: Midnight Rollover (Live, Embed, Dashboard) ✅ COMPLETE
**Goal:** Relative-date columns automatically re-bucket tasks across local midnight rollovers and sleep/wake everywhere.

1. ✅ Extend `text_view.ts` local-midnight & wake refresh (`createTodayStore`) to trigger when `hasDateColumns(settings.columns)` is true
2. ✅ Extend `dashboard/board_stats.ts` to pass local `today`, include local day in cache key, and schedule local-midnight refresh for boards with date columns
3. ✅ Verify `embedded_board_controller.ts` + `board_snapshot.ts` rollover at local midnight
4. ✅ Add deterministic fake-timer local-midnight rollover tests for embedded controller and dashboard stats (including late-evening local time checks)

**Deliverable:** Live boards, embedded boards, and dashboard counts stay accurate across local midnight without manual reload.

### Phase 4: Settings UI, Column Header Subtitles, Docs & Quality Gates ✅ COMPLETE
**Goal:** Users can configure relative-date columns with presets and custom bounds, see clear range write-back documentation in the UI and README, and pass all quality gates.

1. ✅ Add Date mode editor (property selector, presets, condition mode, offset inputs, live match & write-back preview) in `columns_settings_editor.ts`, and refresh `columnsEditor` + validation when **Property schema** changes in `settings.ts`
2. ✅ Render `{ kind: "date" }` subtitles in `ColumnHeader.svelte` and style in `styles.css`
3. ✅ Update `README.md`, `README.architecture.md`, and `specs/README.md` (explicitly documenting the beginning-of-range drop/creation behavior and open-past backdating behavior)
4. ✅ Add settings round-trip tests, then run `npm run build`, `npm test`, `npm run lint`, and `npm run communitylint`

**Deliverable:** Complete, documented, tested feature ready for manual verification.

## Manual Verification Checklist (for Owner)

- [ ] Enable **Tasks Plugin** schema in Board Settings; add columns for **Overdue** (`due ≤ -1`), **Today** (`due = 0`), **Next 7 days** (`due +1..+7`), and **Later** (`due ≥ +8`) using presets and custom offsets; verify live preview copy, summary pills, and column header subtitles.
- [ ] Verify open tasks with matching due dates land in the right columns, undated tasks land in **Uncategorized**, and completed tasks land in **Done** while keeping their due dates.
- [ ] Drag a card into **Today**, **Next 7 days**, **Later**, **Overdue**, and **Uncategorized** (plus test `Move to`, Select bulk move, and Advance): verify exact date writes, start-of-range writes (`+1d` for Next 7 days, `+8d` for Later), upper-bound write for open-past, and date removal on Uncategorized.
- [ ] Click `+ Task` in a range column (desktop inline, mobile sheet, and **Add card** command): verify the new task gets the start-of-range date unless overridden in the form.
- [ ] Group by **Due** with **Due** columns: verify dropping into a compatible date cell inside a range writes that lane's exact date, dropping into an out-of-range date cell is refused, and same-lane column moves update the date to the target column.
- [ ] Switch **Property schema** to **Dataview**: verify existing date columns work seamlessly with `[due:: YYYY-MM-DD]` syntax.
- [ ] Switch **Property schema** to **None**: verify date columns remain saved in settings with a read-only notice, show empty on the board, and refuse drops without errors.
- [ ] Check an embedded board (`task-list-kanban` block) and dashboard counts for a board with relative-date columns.
- [ ] Verify nested subtasks with their own matching date split into the date column and reattach cleanly when dragged back to the parent's column.

## Decisions

1. **Open-past ranges (e.g., `Overdue` = `≤ -1`):** Owner confirmed on 2026-12-17 to allow backdating — open-past ranges write `today + maxDays` (so `Today & earlier ≤ 0` writes today and `Overdue ≤ -1` writes yesterday).
2. **Local midnight:** All day calculations (`localCalendarDay`, `getToday`, `createTodayStore`, `board_snapshot.ts`, `board_stats.ts`, `embedded_board_controller.ts`) evaluate against the user's **local** calendar day and roll over at **local midnight**, never UTC.
