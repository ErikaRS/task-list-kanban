Status: IN_PROGRESS
Implemented: 2026-12
Created: 2026-12-20
Revised: 2026-12-20 — Owner agreed to File columns with optional exact header destinations and file-qualified Header grouping.

# SPEC 0077 — File Columns with Header Destinations and Header Grouping

## Feature Request Summary

Refs [#78 — Markdown Kanban Boards](https://github.com/ErikaRS/task-list-kanban/issues/78). Extend the File columns from SPEC 0073 with an optional **Header** destination. A column identifies one file, optionally restricted to the flat section under an exact heading such as `## Doing`. Adding or moving a card targets that file and section, including moves across files. Group by Header uses the same destination identity: **file + heading**, with separate per-file groups for tasks before any heading.

The reference is [Obsidian Kanban](https://github.com/community-archive/obsidian-kanban), whose headings define a flat sequence of board sections. In TLK, columns remain explicitly configured; document headings never create column definitions automatically. Keep this work on #78.

This replaces the earlier proposal for a standalone Header column type applying independently across source files. It also replaces the earlier restriction that header moves stay in each card's original file. File columns retain their existing behavior when Header is blank.

**Embedded board impact:** matching and grouping use the shared source facts, `board_snapshot.ts`, and `board_presentation.ts`; new subtitles flow through `boardDisplayProps` where necessary. Every creation, edit, menu, selection, and drop control stays hidden when `taskActions` is undefined. New task-parser inputs must reach both live tasks and snapshot/dashboard readers.

## User Requirements

1. Extend the existing File column type with an optional exact Header selector; do not add a separate Header match mode or synthesize tags. A user explicitly configures the file and, optionally, a heading including its level.
2. With Header blank, match the whole file and retain existing File-column creation and move behavior. With Header specified, match only tasks directly in that exact section of that exact file.
3. Match headings by level and exact text, including spaces, case, punctuation, and inline Markdown source. `## Foo`, `# Foo`, and `## foo` are different selectors. No tag normalization or ancestor paths apply.
4. Use flat sections: each document heading starts a new section, ending at the next heading of any level. A selected header excludes tasks under its subheaders.
5. Adding or moving to a column targets its configured file and optional section. Cross-file moves are allowed and expected. If that file exists but the heading is missing, create the specified heading there as part of the successful operation.
6. If the file is missing or outside board scope, retain existing File-column empty/disabled behavior; never create the file or fall back to a default file for that destination.
7. Repeated exact headings in one file all match the same section column. A task already in a matching occurrence stays there; otherwise the first exact occurrence wins for insertion.
8. File paths and heading selectors remain literal across renames/deletions. Settings edits never rename headings, move tasks, or automatically update source content.
9. Whole-file and section columns may overlap. Normal board-order matching applies; users should put narrower section columns before broader whole-file columns.
10. Group by Header identifies file + heading, not heading text shared across files. Group drops and creation target that concrete destination using the same planner as columns.
11. Preserve complete Markdown task blocks, nested-card policies, Done priority, scope/filter behavior, failed-write protection, BOM/frontmatter, and line-ending conventions.
12. Cover drag, task/bulk Move to, Advance, desktop/mobile creation, Add card, Table/List layouts, saved grouping views, embeds, and dashboard counts through shared rules.

## Agreed Decisions

Confirmed by the owner on 2026-12-20:

- The feature is a **File column with an optional Header destination**; existing whole-file columns remain valid.
- Exact header text needs no tag normalization, including for spaces.
- Columns must be explicitly defined; no automatic generation from headings.
- Create a missing heading in the configured existing file. A missing file retains existing File-column behavior.
- Preserve a task's current duplicate occurrence if it matches; otherwise insert under the first exact occurrence.
- Follow neither file nor heading renames automatically.
- Resolve whole-file/section overlap in board order.
- Header groups include the file in their identity and label so every group has an unambiguous destination.

## High-Level Design

### Settings and UI

Keep `matchMode: "file"` and its existing `matchFile`; add one optional field:

```ts
interface HeadingTarget {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string; // source content without structural heading marks
}

interface ColumnDefinition {
  // ...existing fields
  matchFile?: string;
  matchHeading?: HeadingTarget; // meaningful only for File matching
}

// Add to the existing GroupSource union:
// { kind: "heading" }
```

The File matching editor retains its File picker and adds an optional **Header** input, for example `## Doing`, with explanatory text that blank means the whole file. Suggest headings from the selected file and accept a new selector. Keep the destination separate from the column's display title. Summaries/subtitles show the file and optional exact selector; make both visible in tooltips when truncated.

Parse configured selectors as one single-line ATX heading: one through six opening hashes, a separator, and nonempty content. Remove outside whitespace and optional structural closing hashes under Markdown rules; preserve internal text, case, punctuation, and inline source. Persist level/text. Reject line breaks, control characters, empty content, or non-heading input. Clearing Header removes the optional restriction; it does not move any task.

Existing boards and saved views need no migration: absent `matchHeading` means current whole-file behavior. Column definitions participate in existing global board defaults. Group by Header participates in view settings, saved views, and global saved views. Malformed new settings must not reset unrelated settings; never interpret a malformed nonempty header restriction as permission to silently broaden a column to the whole file. Follow existing invalid-column handling and surface a repairable configuration.

### Shared source facts and destination planning

Extract real document headings and task item spans in the same Markdown AST pass. Retain each heading's level/text, occurrence span, and section end (the next document heading or EOF). Attach the nearest preceding document-heading occurrence, or preamble context, to task facts. These are board-independent source facts; no hierarchy stack or column definitions enter the source tree.

Suggested module boundaries:

- `markdown_source.ts`, `task_tree.ts`, `file_forest_cache.ts`: retain cached section facts alongside complete item spans without parsing the same file twice.
- New `tasks/heading_sections.ts`: shared selector parsing, exact identity, occurrence selection, insertion, and same-file relocation planning.
- `columns/definitions.ts`, `column_validation.ts`, `settings_store.ts`: extend File matching, rule signatures, destination/subtitle helpers, validation, and persistence.
- `task_reading.ts`, `Task`, `tasks.ts`, `task_grouping.ts`: consume file + heading context without adding it to tags or task-text search.
- `board/drop_plan.ts` and creation helpers: resolve combined file/section/column/group constraints once. Components render and execute that plan.
- `actions.ts`, `task_creation_actions.ts`, and `create_card_modal.ts`: extend the existing File-column destination path with optional section insertion, reusing the cross-file safe-write machinery.

A destination planner must distinguish **any section of file F** (whole-file column), **exact heading H in F**, and **preamble of F** (a no-header group). Blank Header in Columns settings always means the first, not the preamble.

Task-free-file parsing shortcuts can stay for reading/grouping because groups derive from cards. Write planning must parse the latest configured destination file, even when it contains no tasks, before deciding a heading is missing.

## Detailed Behavior

### 1. Exact headings and flat sections

Recognize root-level document ATX H1–H6 and Setext headings. Ignore heading-like text in YAML, fenced/indented code, HTML blocks, blockquotes, and list items. A heading inside a task's nested Markdown stays part of that task block and does not split the document section.

A section ends at the next document heading of **any level**. Tasks before the first heading belong to the file's preamble. A parent heading never resumes ownership after a subheading without another explicit heading occurrence.

For a column configured as File `Work.md`, Header `## Foo`:

```markdown
# Bar
- [ ] A
## Foo
- [ ] B
### Child
- [ ] C
## Foo
- [ ] D
```

B and D match that column; A and C do not. A task under `## Foo` in `Other.md` also does not match. Other matching rules, including a later whole-file Work.md column, may place A or C normally.

Heading identity is `(level, text)` after structural syntax is removed. `## Foo ###` equals `## Foo`; `## **Foo**` differs from `## Foo`. A literal slash is ordinary text with no path meaning. An equivalent Setext heading matches its logical level/text, and existing Setext source formatting is preserved. For multiline Setext headings, preserve line breaks in identity: they can form Header groups, but cannot be entered through the single-line column selector. A group move to an existing multiline heading reuses it; if that destination heading has disappeared, reproduce the same Setext text/level as part of the move, subject to round-trip validation.

Done/ignored/archive handling is unchanged. Header facts create no tags and do not alter tag filtering, tag colors, inherited tags, or task-text search.

### 2. Column validation, precedence, and settings edits

Match a section column only when both the configured file path and exact heading match. A whole-file column continues matching all sections/preamble in that file. Use normal board order, with Done priority unchanged.

Update duplicate-file validation: reject only identical destinations `(matchFile, optional exact heading)`, not all repeated `matchFile` values. Permit multiple section columns for one file and a whole-file column alongside them. Two selectors differing only in syntactic closing hashes are the same destination; different levels or text remain distinct. Keep stable column IDs independent of destination text.

Recommend placing specific section columns before whole-file columns; do not invent a specificity override or automatically reorder the board. Verify planned moves/creation against actual final placement. If an earlier column would capture the destination, refuse with a useful configuration explanation rather than silently landing elsewhere.

Changing or clearing File/Header settings changes matching only. Never offer Update existing tasks for these rule changes. A file or heading rename is not followed: the column retains its literal selector. If the file remains but the selected heading no longer exists, that column is empty until an explicit add/move recreates the selected heading. A missing/out-of-scope file keeps the existing disabled destination behavior. Neither settings saves nor scans create headings or files.

### 3. Destination resolution and insertion

Resolve the configured file first using the existing File-column scope/existence checks. Never search another file or use a default/remembered/daily-note file when this column fixes a file.

When Header is specified:

1. If the task already occupies an exact matching occurrence in that destination file, retain its position/occurrence; perform only any separately requested metadata edit.
2. Otherwise choose the first exact matching heading in destination file order, regardless of parent hierarchy.
3. If missing, append the specified heading at its specified level to that existing file, then insert the task. No ancestor creation, forced H1/H2, or file creation applies.
4. Insert after that heading and before the next document heading of any level. Existing-task moves append and preserve source order for a batch. New tasks honor Insert at top within the section, otherwise append there.
5. Preserve existing heading spelling/formatting; use canonical ATX for newly created single-line headings. Validate generated Markdown by reparsing before writing so the inserted item has the intended section identity.

A Header group's exact-section destination follows the same rules. A no-header group inserts before the first document heading, after BOM/frontmatter. Explicit section/preamble destinations override New tasks → Heading; whole-file columns without an explicit section retain current insertion preferences for new tasks and existing block-placement behavior for moves.

Create a missing heading only as part of an explicit operation's destination write. Keep empty source headings. Add only required blank separation to avoid adjacent list/code containers absorbing inserted content. A no-op, refused action, failed destination write, settings save, embed, or background scan must not create a heading. If destination writing succeeds but cross-file source removal later fails, preserve data and report the partial move as described below.

### 4. Group by Header

Derive one group per **(source file path, exact heading identity)** represented by cards, plus a separate **(source file path, no header)** group when that file has preamble cards. Do not merge identical header text from different files or use a global Unassigned group that lacks a destination file. Repeated identical occurrences in one file merge into one group, matching section-column behavior.

Labels include the file and selector, for example `Work.md → ## Doing` and `Work.md → No header`; use enough path detail to distinguish equal basenames. Use unambiguous namespaced group IDs encoding the full file path and heading identity or a separate preamble sentinel, so a real heading named No header cannot collide. Apply existing group direction and fold-state behavior; sort ascending by file path, then heading level and exact text, with preamble first within each file, and reverse using the existing direction control. Group identity must not depend on source row offsets or task order.

Groups are derived from cards, following TLK's existing grouping model; empty headings do not generate configured empty groups. Saved views store the grouping source, not generated columns. Group file/heading identities update after external source changes; configured column selectors remain literal.

A group drop targets that group's file and section, including cross-file moves. Adding there fixes both file and section rather than consulting the board-wide remembered file. A stale group's missing/out-of-scope file is refused; a missing captured heading in an otherwise valid destination file follows the same create-on-operation rule as a section column.

### 5. Combined destinations, moves, and creation

Solve column and group requirements together before writing:

| Column / group | Combined destination |
| --- | --- |
| Section File column × Header group | File and exact heading must agree; a no-header group conflicts. |
| Whole-file column × Header group | Files must agree; the group supplies the exact section or preamble. |
| Section File column × File group | Files must agree; the column supplies the section. |
| File/section column × tag/text/property group | Column fixes file/optional section; apply lane metadata in the same planned move. |
| Non-file column × Header group | Group fixes file/section; apply normal column metadata and verify final placement. |

Column-only/same-lane column moves use the destination column as authority and may consequently change the displayed Header/File group, following SPEC 0073. An explicit cross-lane drop must satisfy both targets; refuse conflicts rather than route somewhere else. Collapsed outer group headers preserve the source column; inner headers also specify their column. Use the same planner for expanded cells, collapsed headers, move menus, bulk actions, Advance, and creation.

Moving to a whole-file column must be able to leave a narrower section column in the same file. Retain the task's current section if final matching already resolves to the requested column; otherwise try the destination file's preamble without deleting headings. Accept only if the requested column and any explicit group constraints are satisfied. Do not leave a task unchanged under an earlier section column and report a successful move to the whole-file column.

Moving to a non-file active column applies its usual writes. Retain the current file/section if it now resolves correctly; a section restriction may be escaped through the same file's preamble if that satisfies the complete plan. The existing whole-file-to-Uncategorized restriction remains: a whole-file column cannot be escaped by a heading change alone. A section-column-to-Uncategorized move may use the preamble only if no whole-file or other earlier rule captures it. Completing/archiving retains the current file and section. Moving from Done to a section column reopens and targets that exact destination normally.

Creation locks the file for both whole-file and section columns as today; an optional header narrows placement. Header groups likewise fix file/section, including with non-file columns. Missing files never fall back or auto-create through these fixed destinations. Where neither axis fixes a file, existing picker/default/remembered/daily-note behavior stays unchanged. Do not change remembered-file behavior as part of #78.

### 6. Nested cards and safe writes

Task descendants share their document file/heading context. With nested mode on, section matching is a container fact like file matching: it never separates a subtask into a different card by itself. Existing own-line placement signals still work under SPEC 0070.

Retain SPEC 0073's nested-card restrictions for File columns. Refuse a move of a nested source row or moved subtask card that would detach it from its parent by changing its file/section or moving to a preamble. Reattachment to the parent's column may still remove the subtask's own signal without relocating. Apply equivalent checks to Header-group drops, even when the column does not change. With nested mode off, use existing independent-card structural rules and reversible indentation.

Move complete item spans, including continuation paragraphs, blank-separated blocks, code, nested notes/tasks, and block IDs. Coalesce overlapping parent/descendant selections. Descendants carried with a parent change context together, including those currently shown as separate cards.

For **same-file moves**, combine heading creation, insertion, removal, and metadata changes in one validated Vault.process transformation over current source. Revalidate the selected block and relevant section context, recompute offsets, and reject stale/unsafe plans without changes. Never split a same-file relocation into separate insertion/deletion writes.

For **cross-file moves**, extend the existing destination-first, source-revalidation, source-removal flow. Plan missing-heading creation and all moved blocks in the destination's validated write; preserve destination note-tag semantics in header metadata cleanup. A destination-write failure leaves sources untouched. If the source changes/fails after the destination write, retain source content and report the incomplete move accurately; do not risk source data loss or blindly roll back a destination that may have concurrent edits. Existing cross-file duplicate-on-failure recovery remains applicable.

For bulk actions, preflight all known compatibility errors before writes, coalesce spans, and batch per affected file. Report partial write failures accurately; do not imply a vault-wide transaction. Preserve unrelated bytes, BOM/frontmatter, line endings, item formatting, and failed-creation drafts. Whole-document serialization and automatic empty-heading cleanup are excluded.

## Implementation Plan

Both implementation phases are complete in [be83161](https://github.com/ErikaRS/task-list-kanban/commit/be8316172a1e70c4588485b793951819172eb0f5). This spec remains IN_PROGRESS because the owner's manual acceptance checklist below has not been run or waived.

Automated validation on 2026-12-20, using Node.js 22.23.5:

- `npm run build`: passed, including TypeScript, Svelte checks (0 errors/warnings), and production bundling.
- `npm test`: passed, 1,534 tests in 104 files.
- `npm run lint`: passed.
- `npm run communitylint`: passed (including Stylelint).

Regression coverage includes exact/flat headings and invalid restrictions, live/shared parser placement, file-qualified groups and conflicts, same-file complete-block moves, duplicate occurrence retention, missing-header creation, cross-file destination failures and source races, mixed line endings, inherited note-tag opt-outs, Add card placement, desktop group creation, and captured mobile destinations. Existing source-integrity and nested-policy suites were retained.

### Phase 1: Optional header destinations on File columns end to end — ✅ IMPLEMENTED

**Goal:** Explicitly configure one file's exact section, see its tasks, and move/create complete cards there from the same or another file across live boards and read-only renderers.

1. [x] Add cached document-section facts and exact level/text matching; extend existing File destination/schema/signature/subtitle helpers without adding a match mode.
2. [x] Add the optional Header editor to File matching, selected-file suggestions, validation, defaults, and repeated-file/distinct-section support. Preserve existing whole-file settings and migrations.
3. [x] Extend shared File actions and creation with existing-section insertion, missing-heading creation, same-file atomic relocation, and cross-file safe writes. Wire drag, menus, bulk moves, Advance, mobile, and Add card.
4. [x] Implement overlap/final-placement handling, section-to-whole-file transitions, missing/out-of-scope files, fixed rename rules, Done/archive behavior, and nested-card restrictions.
5. [x] Wire source facts and invalidation through live tasks, snapshots, dashboard counts, archive reading, and embeds, with read-only controls hidden.
6. [x] Extend parser/planner/validation tests for exact text/level, all-depth flat boundaries, duplicate occurrence retention/first selection, missing headers/files, same-file overlap, malformed restrictions, and whole-file compatibility. Reuse integrity cases for complete spans, source/destination note tags, BOM/line endings, failed writes, source races, and overlapping selections. Add representative action/creation/read-only wiring checks.
7. [x] Run focused checks, npm run build, and npm test.

**Deliverable:** Explicit Work.md → ## Todo and Work.md → ## Doing columns support complete-block moves between sections or from another source file, with existing File columns unchanged when Header is blank.

**Implemented by:** [be83161](https://github.com/ErikaRS/task-list-kanban/commit/be8316172a1e70c4588485b793951819172eb0f5).

### Phase 2: File-qualified Header grouping end to end — ✅ IMPLEMENTED

**Goal:** Header groups identify concrete file/section destinations and share the File-column planner across move and creation surfaces.

1. [x] Add Header GroupSource, file-qualified labels/IDs, per-file preamble groups, stable ordering/folding, saved views, and global saved view support.
2. [x] Extend combined drop/creation planning with compatible file/section refinement and conflict refusal. Wire expanded cells, collapsed headers, Table/List/mobile, and creation.
3. [x] Add pure grouping/drop-plan cases for identical headers in different files, duplicates within one file, preamble identity, same-lane authority, explicit cross-lane conflicts, nested restrictions, and target file/section locking. Add component checks only for wiring or lifecycle not covered below them.
4. [x] Update README/architecture and #78 implementation references to describe File plus optional Header, exact flat boundaries, duplicate/rename behavior, overlap ordering, grouping, and its distinction from New tasks → Heading.
5. [x] Run focused checks, npm run build, and npm test. Keep the spec active until owner manual acceptance is confirmed or explicitly waived.

**Deliverable:** Group by Header provides concrete file + section destinations with consistent column/group behavior in every layout.

**Implemented by:** [be83161](https://github.com/ErikaRS/task-list-kanban/commit/be8316172a1e70c4588485b793951819172eb0f5).

## Manual Test Fixture

Open [Kanban-Headers.md](../test-vault/obsidian-plugin-dev/header-destinations/Kanban-Headers.md) in the feature worktree's test vault. The fixture includes Inbox/Work source notes, whole-file and exact-section columns, repeated/case/level variants, an intentionally missing heading and file, and saved Header/File grouping views. [Manual Checks.md](../test-vault/obsidian-plugin-dev/header-destinations/Manual%20Checks.md) contains the expected baseline, repeatable checks, and read-only embeds. The checklist is excluded from the board's source scope. Owner manual acceptance remains pending.

## Owner Manual Acceptance

The owner performs manual testing; agents do not operate Obsidian. Checks remain unchecked until explicitly verified.

1. [ ] Configure File Work.md with Header ## Foo and File Work.md with Header # Bar; verify exact levels/text/spaces, flat subheader boundaries, explicit columns only, and file/header subtitles.
2. [ ] Add a whole-file Work.md column alongside section columns; verify both board-order precedence and moves from a section into the broader column. Leave Header blank on an existing column and confirm unchanged behavior.
3. [ ] Drag, Move to, Advance, bulk move, and create across sections in one file and from another file. Confirm the configured destination file is used and a missing heading is created at its specified level there.
4. [ ] Repeat with duplicate exact headings: cards already in either occurrence stay there; incoming/new cards use the first. Keep emptied source headings and complete nested blocks.
5. [ ] Rename/delete the configured file or heading. Verify literal selectors, disabled missing-file behavior, and recreation of a missing heading only on an explicit successful move/add into an existing file.
6. [ ] Group by Header with identical heading names in two files and preamble cards in each. Verify separate file-qualified groups, correct file/section creation targets, group direction, saved views, group-dominant layouts, and collapsed-header drops.
7. [ ] Exercise compatible/conflicting section/whole-file × Header/File group destinations, tag/property groups, Done/archive transitions, Uncategorized limitations, and nested-mode refusals. Rejected actions must not create headings or alter content.
8. [ ] Verify desktop/mobile/Add card creation, touch moves, top/bottom insertion, fixed file controls, unaffected remembered/default/daily-note flows elsewhere, failed-write drafts, and keyboard/accessibility interactions.
9. [ ] Check ATX/Setext, header-only external edits, embeds, and dashboard counts. Confirm read-only controls remain absent and new controls hold up in light/dark themes and narrow layouts.

## Remaining Implementation Defaults

The destination model and missing-file/missing-heading, duplicate, rename, overlap, and group identity rules are settled above. Retained implementation defaults are: exact AST heading identity including Setext equivalents; no automatic deletion of empty source headings; first destination occurrence for new cards; per-file No header groups for preamble cards; and refusal of nested-mode subtask detachment. Implementation may adjust helper/module names without changing those behaviors.

Automatic column creation, heading renames/reordering, ancestor/path modes, tag normalization, reference-plugin import/export compatibility, and per-column remembered files are outside this spec. Implementation is complete; owner manual acceptance is pending.
