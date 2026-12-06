Status: IN_PROGRESS — implemented on feature branch; owner manual acceptance pending

# SPEC 0064: Task Accent Colors by File, Tag, Status, or Priority

## Feature Request Summary

Refs [#168](https://github.com/ErikaRS/task-list-kanban/issues/168).

The request is to color the bar on a task card by its source file or a tag,
instead of always using its column's color. The discussion considers an
automatic palette, explicit mappings, and color metadata on individual tasks.
The [owner's latest proposal](https://github.com/ErikaRS/task-list-kanban/issues/168#issuecomment-7445517607)
is a choice of color source, type-specific mappings in board settings, and a
default color. Column headers keep their column colors when cards use a
different source.

**Scope confirmed in this discussion:** include recursive folder rules within
File mode, plus Status and Priority modes using the board's selected task
schema. Status and Priority are available only when a schema is specified.
Archived cards never receive colors; Done cards use the normal matching rules.

**Agreed design:** use explicit mappings for these sources, retaining Column
as the default. Unmatched cards use a configurable default color whose built-in
default is the same theme grey as uncolored columns. Tag rules use ordered
first-match. Reuse the existing file/path picker; rename tracking is out of
scope. Colors are board settings with global defaults, excluded from saved
views. Implementation details below describe the feature branch; manual acceptance remains open.

## User Requirements

1. Choose **Column**, **Path**, **Tag**, **Status**, or **Priority**
   as the card accent source. Existing boards keep their current appearance
   without configuration. Status and Priority require a non-None task schema
   and read only that schema's values.
2. Add only the values that need colors. New unmapped values receive the
   configured fallback. Folder rules include all descendant files; an exact
   file or deeper folder rule overrides a broader folder rule.
3. Keep column header colors and destination/drop indicators tied to columns.
   A custom accent changes only the task card's existing accent bar.
4. Use the column editor's color-picker interaction, with an editable
   `#RRGGBB` value, swatch, and clear/reset behavior.
5. Make multiple-tag matches predictable, and keep assignments stable when
   tasks are filtered, sorted, regrouped, completed, or reloaded.
6. Apply the same mapping to Table, desktop List, mobile, and read-only embeds,
   including matching Done cards. Archived cards stay uncolored in every mode.
7. Changing color settings never edits task Markdown, moves tasks, or changes
   which tasks a board includes.

## High-Level Design

### Board settings

Add **Task colors** near the Columns section. Keep column colors in the
existing column editor. Show the mapping editor only for the selected source.

```text
Task colors
Color cards by    [Tag                 v]

Default color     [swatch] #RRGGBB

Tag                Color                 Match order
#urgent            [swatch] #C05050       [↑] [↓] [Remove]
#project/alpha     [swatch] #5078B8       [↑] [↓] [Remove]
[Add tag color]

First matching tag wins. Unmatched cards use the default color.
Column headers keep their column colors.
```

Path mode reuses the existing file/path picker and path-entry interaction for
vault-relative Markdown files and folders (`TaskSourcePathSuggest` in
`settings/suggest.ts`). Each rule has just its path and color, with no type
selector or vault-root option. Existing vault metadata determines file versus
folder, including folders named `Something.md`; for not-yet-existing paths,
`.md` means file and other paths mean folder. The internal target kind stays
in settings for matching. Default color covers unmatched files without needing
a vault-root rule. Explain: "Exact file wins, then the deepest matching folder."

Default color is an ordinary color picker, initially displaying the current
theme fallback when no value was specified. It does not save that value until
edited. There is no grey reset button or special grey selection.

One native labeled Obsidian `Setting` row owns the source, default color, and
mapping rules as one configuration. The source name carries the normal inheritance
control. Its default and rules sit in a compact connected group beneath
it, with no mapping-list header or full setting-row separators. Mapping rows align
target, swatch/hex, and compact icon actions. Use X icons for removal, drag
grips for tag order, and a single left-aligned Add button beneath the
mapping list, like Add column. Narrow
containers wrap each target above its color/actions, keeping controls readable.

Tag mode offers tag suggestions and manual entry. Use known vault values for
suggestions, not only the currently visible cards, and allow mappings for
paths/tags that do not exist yet. Do not enumerate every file or tag as a row.

Status mode offers known checkbox markers, including Unchecked, Done,
cancelled markers, and a custom single-marker input. Store the actual marker,
not a translated label or a done/open category. Priority mode offers the
selected schema's values: named levels with their familiar symbols for Tasks
Plugin, and scalar text/number values for Dataview, with an optional **No
priority** row in either schema. Omit Status and Priority from the source
selector when Property schema is None, rather than showing disabled options.
There is no independent color schema selector.

Changing source keeps every mapping list and the fallback for later use.
Changing schema preserves separate Status/Priority mappings for each schema.
Rows support add, edit, and remove; tag rows also support handle-only drag
reordering with before/after insertion indicators, without up/down arrows.
Cancelled, self, and unrelated drops do not change the configuration.
File/folder and property rows need no reorder controls
because specificity or exact value decides the match. No additional control
is needed on individual cards in the first version.

### Proposed persistence

One optional `taskColors` board setting, using the existing sparse settings
and global board-default mechanism. Illustrative shape:

```ts
type TaskColorSettings = {
  source: "column" | "file" | "tag" | "status" | "priority";
  defaultColor?: string; // absent = same theme grey as uncolored columns
  files: Array<{ kind: "file" | "folder"; path: string; color: string }>;
  tags: Array<{ tag: string; color: string }>; // priority order; no leading #
  status: Partial<Record<"tasks" | "dataview",
    Array<{ marker: string; color: string }>>>;
  priority: Partial<Record<"tasks" | "dataview",
    Array<{ value: string | number | null; color: string }>>>;
  // Priority: null = No priority; other values use schema-native parsed
  // scalars (Tasks weights 1–5; Dataview text or number).
};
```

Absent setting resolves to Column with empty mapping collections and the
default column-grey fallback. Missing collections in a persisted object
resolve to empty ones. The default grey uses the same existing theme token as
uncolored column headers and cards (`--background-modifier-border-hover`),
not a hard-coded grey or a configured column color; it follows theme changes.
One object keeps source, fallback, and mappings together: a board override
replaces the entire inherited object, with the usual pin/reset behavior.
Global defaults can supply shared mappings. Rows are not merged with global
rows, which would make tag priority ambiguous. An explicit empty list must
remain distinguishable from an absent override.

**Configuration scope:** board settings and global board defaults, with the
usual inheritance/pin/reset behavior. Saved views neither capture nor apply
color definitions. A saved view applied to a board or embed keeps the board's
effective color configuration, including its global defaults.

### Rendering and ownership

- Put the decision in a pure resolver, proposed as
  `src/ui/board/task_colors.ts`. Inputs are the task's source path, original
  header tags, active property schema and its parsed header properties,
  archive state, column accent, and resolved color settings. Archived tasks
  return no color before any mapping or fallback is considered. Otherwise
  return one accent or `undefined` for the theme fallback. Do not store colors
  on Task instances or derive them from the visible matrix's order.
- `boardDisplayProps` in `board_presentation.ts` supplies the color setting to
  Table/List and through them to `BoardCell`. Resolve per task before passing
  `accentColor` to `src/ui/components/task.svelte`; currently `BoardCell`
  supplies the same column accent to every card in the cell.
- Keep column accent props/CSS variables separate. `BoardCell`'s drop
  indicators and Table/List headings continue to describe their column.
  Do not replace a section's `--column-color` with a task's resolved accent.
- `Task.tags` is a display-oriented set that removes placement tags. Match
  against `getTagsFromContent(task.originalLine)` instead, using the existing
  header tag parser. This also avoids dependence on tag consolidation. A
  parser-context input is unnecessary; if implementation introduces one,
  wire it through both the tasks store and `boards/board_snapshot.ts`.
- Status/Priority read properties from the selected schema's existing header
  parser and normalization helpers. Do not use column matching's ability to
  inspect priority syntax from multiple schemas: colors use only the selected
  schema. Explicitly gate both sources when the schema is None, even though
  the None parser currently exposes a universal status property.
- `archive_column.svelte` renders its own articles, not `task.svelte`. Leave
  those cards neutral; do not wire color settings or custom accents into the
  archive pane. The resolver's archive guard also protects future consumers.

**Embedded board impact:** all color modes reach both renderers through
`boardDisplayProps`; embeds show the same colors with no new controls or
writes. Presentation rules stay shared, and any future card control must be
hidden when `taskActions` is undefined. Embeds still omit the archive pane.

## Detailed Behavior

### Matching and precedence

| Mode | Matching rule | No matching mapping |
| --- | --- | --- |
| Column | Existing column accent, including current neutral behavior | Existing theme fallback |
| Path | Exact file, otherwise deepest ancestor folder including recursive descendants | Configured default; built-in default is column grey |
| Tag | First configured row whose exact tag is on the task's own header | Configured default; built-in default is column grey |
| Status | Exact checkbox marker parsed by the selected task schema | Configured default; built-in default is column grey |
| Priority | Exact normalized priority value parsed by the selected task schema, or an explicit No priority rule | Configured default; built-in default is column grey |

The table applies to non-archived cards, including Done. Archived cards never
receive a column, mapped, or default color. Other modes never silently fall
back to the column color: otherwise the same bar would mean a property for
some cards and workflow state for others. Column headings still show workflow
colors in every mode.

- File matching follows canonical vault paths and preserves case; it is not
  the search bar's case-insensitive substring matching. Normalize separators
  and reject absolute paths and `..` traversal. Basenames are insufficient:
  `Work/Tasks.md` and `Home/Tasks.md` are distinct.
- Folder matching is recursive and uses path-segment boundaries: `Work`
  includes `Work/Tasks.md` and `Work/Project/Tasks.md`, but not
  `Workshop/Tasks.md`. Exact file wins over every folder; otherwise the
  matching folder with the most path segments wins, independent of row order.
  Canonicalize trailing separators. A blank target is invalid; there are no
  vault-root, glob, substring, or regex rules. Default color handles files
  without a matching path rule.
- Strip an optional leading `#` and surrounding whitespace from tag input.
  Use exact, case-sensitive tag matching, consistent with the existing task
  tag parser. `project` does not imply `project/alpha`; parent-tag and prefix
  rules are deferred. Explain this in the editor.
- A task tagged `#urgent #project/alpha` uses the first matching configured
  row regardless of tag order in Markdown. Reordering those rows can change
  the accent; sorting/grouping/filtering the board cannot.
- Placement tags and tags hidden by **Hidden tags** still match. Tags excluded
  with **Excluded task tags** still exclude tasks; color rules never bring
  hidden tasks back. File frontmatter tags and descendant tags do not match
  a parent task. Tags use the existing header parser's semantics, without
  introducing a second Markdown tag parser in this feature.
- Done/cancelled cards use the same source rule as active cards if visible.
  Completion reevaluates current values, not the task's previous accent: a
  retained file/tag/priority match stays colored, while a removed tag or new
  status marker may select another rule or the fallback. Moving between
  files, editing properties, or cycling status recomputes the accent.
- Archiving removes all coloring, even if file, tag, status, or priority still
  matches and even if a custom fallback exists. Restoring to Done reevaluates
  the rules from the restored task. Colors never change archive visibility.
- Nested rows inside a card do not get separate accent bars. With nested mode
  off, a nested task's separate card uses its own header tags and source file.

### Schema-dependent Status and Priority

- Use the board's effective `propertySchema` (Tasks Plugin or Dataview),
  including inherited defaults. Matching reads only the task's own header;
  **Show properties** affects display, not whether colors can match.
- Status matches the schema's parsed `status` value literally. Preserve the
  unchecked marker as a single space, display it as **Unchecked**, and do not
  trim it into an empty string. `x` and `X` are distinct rules; a Done rule
  does not implicitly match every marker configured as done. The status
  picker spec (0063) is not a dependency: existing marker edits already
  provide the values this feature reads.
- Tasks Plugin priorities use its parsed numeric weights and existing
  `TASKS_PRIORITY_OPTIONS` labels/symbols: Highest (5), High (4), Medium (3),
  Low (2), Lowest (1). The user selects a named level, not a raw number.
  Dataview `[priority:: high]` text does not match in Tasks Plugin mode.
- Dataview priorities use the parsed scalar: trim/case-fold text for equality
  as existing Dataview priority matching does, and compare numeric values
  numerically (`2` and `2.0` are one value). The editor parses entered values
  with the same scalar rules. Tasks Plugin emoji weights do not match in
  Dataview mode. Unsupported parsed types, such as a date, use the fallback.
- **No priority** is an optional explicit rule for a missing, null, or empty
  parsed priority, separate from the default for all unmatched priorities.
  Dataview numeric zero is a value, not missing. Literal text `none` remains
  a Dataview text value, distinct from the No priority sentinel. Without a
  matching value or No priority rule, use the configured fallback.
- If the schema becomes None while Status/Priority is selected, retain the
  stored selection and mappings and render the configured fallback on
  non-archived cards. The source selector shows a neutral choice prompt, with
  no unavailable Status/Priority options or explanatory warning. Do not read
  status through None or auto-switch to Column. Choosing another color source
  works normally; reenabling a schema resumes its saved mappings.
- Switching Tasks Plugin ↔ Dataview immediately uses that schema's saved
  mapping collection; never reinterpret another schema's priorities. With no
  mappings for the new schema, use the fallback until configured. Global
  defaults follow the same rule on boards with different schemas.

### Validation, lifecycle, and compatibility

- Mapped rows require a valid target and six-digit hex color. Duplicate
  `(kind, path)` file/folder targets, tag keys, status markers within a schema,
  or normalized priority values within a schema are validation errors. A
  status marker is one supported Unicode code point, including literal space;
  at most one No priority row is allowed per schema. Use the
  existing settings Save/dirty-state flow; errors do not discard the draft.
  Custom fallback requires a valid hex value; no specified value uses the theme fallback.
- Suggestions are conveniences, not validity checks. Missing/out-of-scope
  paths, unused tags, and currently unused valid status/priority values remain
  editable mappings. Removing tasks or changing scope, schema, or configured
  marker roles never deletes a rule. New matching tasks reuse it.
- Paths are literal settings. Renames do not rewrite color mappings; there
  is no rename tracking or migration for this feature. At the new path,
  ordinary matching against the retained rules determines the color.
- Invalid persisted color data must degrade locally: ignore invalid rows,
  keep the first valid duplicate, use default column grey for an invalid fallback, and
  use Column for an unknown source. A recognized Status/Priority source with
  no active schema is retained as unavailable, not treated as unknown.
  Malformed rows in one schema do not erase another's mappings. It must not
  reset unrelated settings such as columns or scope. Tolerant loading and
  stricter editor validation are separate responsibilities.
- Loading an older board must not materialize `taskColors` as a board
  override; it must still inherit global defaults. Merely viewing a board or
  embed never persists a migration. Existing settings writes retain their
  source-formatting and failed-write guarantees.
- Refresh non-archived cards when settings/global defaults or the selected
  schema change. Color-only changes do not rescan the archive or lose its
  page, because archived cards remain uncolored.
- Preserve current geometry, selection/focus indicators, and theme-based
  checkbox styling. Custom colors affect only the accent, not text or card
  backgrounds. File paths/tags remain available through existing card and
  source views; color is an extra cue, not a new exclusive status signal.

### Concrete examples

1. File mode maps `Projects/Launch.md` to blue. Tasks from that file stay blue
   across Doing and Done, while both columns keep their own header colors.
   An unmapped task is neutral even in a red column.
2. Tag mode maps `urgent` to red before `project/alpha` to blue. A card with
   both tags is red. Moving the blue rule above urgent makes it blue without
   changing Markdown. A task with neither uses the configured fallback.
3. A placement tag `#doing` can have a color rule even though its tag is
   hidden on the card. Moving the task to a column that replaces that tag
   recomputes its accent from the remaining header tags.
4. File mode maps folder `Projects` to blue, `Projects/Launch` to green, and
   file `Projects/Launch/Urgent.md` to red. Those files use their most specific
   match; `Projects-old/Tasks.md` matches none. Row order changes nothing.
5. With Tasks Plugin selected, Status maps `/` to orange and `x` to green.
   Completing `[/]` to `[x]` makes the Done card green. Archiving it removes
   the color, and restoring it to Done makes it green again if `[x]` is restored.
6. Priority maps Tasks Plugin High to red. A task with `⏫` stays red when
   completed if its priority remains. With Dataview selected, only Dataview
   priority fields and that schema's mappings apply. With None selected,
   Status/Priority are unavailable and their retained selection uses fallback.

## Alternatives and Possible Additions

| Option | Benefit | Cost / recommendation |
| --- | --- | --- |
| Explicit mappings + column-grey/custom fallback | Predictable, small configuration; directly supports latest proposal | Selected design; setup grows with mapped values |
| Unmatched cards keep column color | Less setup; one of the owner's earlier suggestions | Not selected: fallback uses default column grey or the configured default color |
| Rotate through a user palette | Covers every dynamic value automatically | Visible-order rotation reshuffles colors; hashing is stable but collides; persisted assignment needs lifecycle/rename rules. Defer |
| Per-task `color:red` or `color:AA0000` metadata | Portable and directly editable in Markdown, as the requester suggested | New syntax, parsing, write controls, and conflict rules; does not itself assign colors by file/tag. Consider separately |
| Color by arbitrary property | Extends the now-in-scope Status/Priority modes | Additional multi-value/type rules; add other properties when a concrete use case warrants them |
| Color by current swimlane | Reuses the visible grouping | Couples colors to group/view changes; can be a separate explicit source later |

Useful small additions: a preview swatch beside each target, an optional
named preset palette for choosing explicit colors, and an opt-in legend
for boards shared through embeds. A palette picker need not imply automatic
assignment. None of these is required to validate the initial feature.

## Recorded Decisions

Confirmed by the owner in this discussion:

1. **Sources:** Column, Path, Tag, Status, and Priority. Folder rules
   recurse, with exact-file and deeper-folder rules taking precedence.
2. **Schema:** Status and Priority use the selected task schema and are
   available only with a schema specified.
3. **Fallback:** configurable; its built-in default is the same theme grey as
   uncolored columns, rather than any particular column's configured color.
4. **Tag conflicts:** ordered first-match, with drag handles for reordering
   rules and no up/down arrow controls. Paths still match by specificity.
5. **File identity:** reuse the existing file/path picker. Rename tracking is
   outside this feature's scope; mappings retain their literal paths.
6. **Configuration:** board setting with global defaults, using the normal
   inheritance behavior. Saved views do not define colors.
7. **Completion/archive:** Done cards use normal matching. Archived cards
   never have colors applied.
8. **Settings simplicity:** no grey reset button, path-type selector, or
   vault-root option. The default picker starts at the actual fallback;
   Status/Priority options are hidden without a schema.
9. **Settings consistency:** use one labeled setting with subordinate default
   and override controls, inheritance beside the source name, aligned compact
   mappings, and X removal icons.

No blocking product questions remain. Details such as schema-switch retention,
No priority matching, and invalid-setting recovery are specified above and can
be refined during implementation without expanding the agreed scope.

## Implementation Plan

All four implementation slices are in place. Automated validation passed;
manual acceptance remains open for the owner.

### Phase 1: Working file/folder accents — implementation ready; manual acceptance pending

**Goal:** Configure file/folder colors and a fallback, save/reopen, and see
consistent accents on non-archived board/embed cards while Column stays default.

1. ✅ Use the recorded decisions as the implementation scope.
2. ✅ Add the optional setting, tolerant loader, global-default eligibility,
   and whole-object inheritance/pin/reset behavior.
3. ✅ Add File/Column settings and file/folder/fallback color editors reusing
   the existing file/path picker and color-picker interactions, validation,
   and draft/save behavior. Default fallback uses the column-grey theme token.
4. ✅ Implement the resolver and shared display-prop wiring; apply File/folder
   accents in Table, List/mobile, and embeds. Guard archived tasks and keep
   the archive pane uncolored, including when custom fallback is configured.
5. ✅ Verify exact-file/deepest-folder precedence, path boundaries,
   unmatched fallback, old-board compatibility, inheritance/reset, and
   persistence at their owning layer.
6. [ ] Run `npm run build` and `npm test`; perform the applicable manual checks
   below, and document the working behavior in README/architecture.

**Deliverable:** A usable file/folder-color feature with no changes to task source.

**Implemented by:** [db944e4](https://github.com/ErikaRS/task-list-kanban/commit/db944e4), [#239](https://github.com/ErikaRS/task-list-kanban/pull/239) (draft; owner manual acceptance pending).

### Phase 2: Working ordered tag accents — implementation ready; manual acceptance pending

**Goal:** Configure tag colors, resolve overlapping matches, and switch sources
without losing mappings, on every surface supported by Phase 1.

1. ✅ Add ordered Tag rows with suggestions/manual entry, add/edit/remove
   actions, and drag handles for reordering; keep all source lists when switching.
2. ✅ Match original header tags, including placement/hidden tags, using the
   shared resolver; preserve existing filtering and nested-task rules.
3. ✅ Verify tag rule order, exact nested-tag behavior, header-only matching, and
   movement/completion updates in the owning helper/model tests.
4. ✅ Add representative renderer/embed wiring checks where existing
   tests cannot catch a lost prop or stale settings update; avoid repeating
   the resolver's full case matrix through components.
5. [ ] Run both quality gates, complete applicable manual checks, and update
   README, architecture, this spec, and the index with implementation links.

**Deliverable:** File/folder and Tag modes work end to end; archives stay neutral.

**Implemented by:** [db944e4](https://github.com/ErikaRS/task-list-kanban/commit/db944e4), [#239](https://github.com/ErikaRS/task-list-kanban/pull/239) (draft; owner manual acceptance pending).

### Phase 3: Working schema-dependent status accents — implementation ready; manual acceptance pending

**Goal:** Color cards by their current checkbox marker with the selected schema,
including Done cards, while preserving mappings across schema changes.

1. ✅ Add Status settings, schema-keyed persistence, known-marker suggestions,
   custom marker validation, and explicit Unchecked handling.
2. ✅ Gate Status/Priority options on a selected task schema; retain an
   unavailable saved source and mappings with fallback when the schema is None.
3. ✅ Resolve status from the active schema's parsed header and update colors
   after status actions or schema changes, on every non-archived surface.
4. ✅ Verify exact markers, unchecked space, distinct `x`/`X`, schema switching,
   inheritance, Done matching, and archive/restore behavior at the owning layers.
5. [ ] Run both quality gates, perform applicable manual checks, and document
   status coloring and schema-unavailable behavior.

**Deliverable:** Schema-gated Status coloring works in live boards and embeds.

**Implemented by:** [db944e4](https://github.com/ErikaRS/task-list-kanban/commit/db944e4), [#239](https://github.com/ErikaRS/task-list-kanban/pull/239) (draft; owner manual acceptance pending).

### Phase 4: Working schema-dependent priority accents — implementation ready; manual acceptance pending

**Goal:** Color cards by priority as parsed by the selected task schema, with
separate mappings for each schema and an optional No priority match.

1. ✅ Add Tasks Plugin level selection and Dataview scalar-value entry,
   schema-keyed mappings, No priority, and normalized duplicate validation.
2. ✅ Resolve only the active schema's parsed priority; preserve colors for
   matching Done cards and keep all archived cards uncolored.
3. ✅ Verify schema isolation, level/weight mapping, Dataview text and numeric
   equality, zero versus missing, explicit No priority versus unmatched values,
   unsupported types, and switching through None at the owning layers.
4. ✅ Add representative interaction/lifecycle checks for the property editor
   and schema changes; reuse resolver coverage rather than repeating it.
5. [ ] Run both quality gates, complete remaining manual checks, and update
   README, architecture, this spec, and the index with implementation links.

**Deliverable:** All five sources satisfy the agreed behavior end to end.

**Implemented by:** [db944e4](https://github.com/ErikaRS/task-list-kanban/commit/db944e4), [#239](https://github.com/ErikaRS/task-list-kanban/pull/239) (draft; owner manual acceptance pending).

### Automated verification — 2026-12-05

- ✅ `npm run build` under Node 22 (TypeScript, Svelte checks, production build).
- ✅ `npm test`: 87 files, 1,258 tests passed, with file isolation enabled.
- ✅ `npm run lint`.
- Resolver coverage lives in `board/tests/task_colors.tests.ts`; sparse
  persistence and global inheritance/pin/reset extend the existing settings
  suites. Editor interaction tests exercise invalid draft recovery, ordering
  and focus, schema retention and hidden options, path inference, the initial default
  picker color, and immediate normalized matching. Existing List and embed suites cover the shared renderer wiring.
- README and architecture are updated. Manual checks below are reserved for
  the owner and have not been marked passed.

### Validation strategy and manual acceptance

Extend `settings_store.tests.ts` / `global_settings.tests.ts` for persistence,
malformed-setting isolation, and sparse inheritance. Put precedence and
fallback cases in one pure resolver suite. Inspect existing board/embed/card
tests before adding representative interaction or lifecycle coverage; color
wording and CSS class assertions do not validate the feature.

All checks below are unverified:

- [ ] Existing unconfigured boards keep their current appearance, including
  Done, Uncategorized, and the archive pane.
- [ ] With colored columns and mapped/unmapped tasks, verify custom/default
  accents in Table, transposed Table, desktop List, mobile, and both embed
  layouts. Built-in fallback matches the default column grey across themes;
  header and drop colors still describe the destination column.
- [ ] Tag conflicts follow the configured drag order after save/reopen;
  cancelled/self drops leave order alone. Sorting, filtering, grouping, and
  saved-view changes do not reassign colors. Paths retain specificity matching.
- [ ] Hidden/placement tags still match; excluded tasks remain excluded;
  parent and separately rendered nested-task cards use their own headers.
- [ ] Exact file beats nested folder beats parent folder, regardless of
  rule order. Folder matches include descendants and respect path boundaries.
- [ ] Moving a task between files or replacing a matching tag updates its
  color. Done cards keep normal rule matching; completion reevaluates current
  tags, status, and priority without remembering the previous accent.
- [ ] Archived cards receive no color in any mode, even with matching rules
  or a custom fallback. Restoring to Done reevaluates the current matching rule.
- [ ] Status/Priority are hidden with schema None. A retained unavailable
  selection uses fallback; reenabling or switching schemas restores only that
  schema's mappings. Unchecked space and distinct done markers match literally.
- [ ] Tasks Plugin priorities use named native levels; Dataview handles text,
  numeric values, and zero. No priority is distinct from unmatched priorities
  and literal Dataview text `none`; other-schema syntax never supplies a match.
- [ ] An open board/embed refreshes colors after a board/global-default or
  schema change. Embeds expose no new editing controls or writes, and the
  archive page stays uncolored without rescanning for color-only changes.
- [ ] Save/reopen preserves all mapping collections, fallback, and tag order;
  global defaults, board overrides, pin/reset, and invalid input behave as
  specified. Applying or saving a view never changes color definitions.
- [ ] The existing file/path picker selects files and folders; rules for paths
  with no current tasks remain editable and reusable.
- [ ] Keyboard navigation, invalid-input recovery, narrow/mobile settings,
  and light/dark themes work in the test vault and another theme/configuration.
- [ ] Default picker starts at the current fallback color; changing it persists
  normally. There is no dedicated grey reset button.
- [ ] The source selector says Path. Path rows have no type or vault-root
  selector, and Status/Priority are absent from the selector without a schema.
- [ ] Task colors reads as one labeled setting: default and override controls
  are visibly grouped beneath the source without separate setting dividers.
  Inheritance sits beside the source name, and mapping rows use compact X
  buttons with accessible remove labels.
- [ ] Changing color settings leaves task source bytes untouched, including
  multiline content, nested items, and line endings.
