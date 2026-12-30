# Task List Kanban

Task List Kanban is a free, open source Obsidian plugin that turns Markdown tasks from your vault into a kanban board. Tasks stay in their original files, and changes made from the board are written back to Markdown.

Use it to:
- collect tasks from one folder, selected folders, or the whole vault
- move tasks between columns matched by tags, text, status, priority, relative dates, or file
- manage multiple boards from a dashboard and board rail
- edit, complete, cancel, archive, duplicate, and bulk-update tasks
- filter by content, tag, file, or date with a single search query
- save reusable views that combine filters, sorting, grouping, layout, and width
- group tasks into swimlanes by folder, file, tag, text, or property, then flip group order to put the lanes you need first
- sort tasks by file order, parsed task properties, or manual pinned order
- display, sort, group, and edit Tasks Plugin or Dataview date metadata
- keep nested Markdown blocks attached to their parent cards when you want subtasks
- embed a live, read-only view of a board in any note

![Task List Kanban Screenshot](https://github.com/ErikaRS/task-list-kanban/assets/80379257/ddde01aa-3098-4cfc-8860-6af34f0ece57)

## Getting Started

### Create a Board

Click the **New Kanban board** ribbon icon, run **Create new kanban board**
from the command palette, or open the dashboard and choose **New board**. Each
flow lets you choose the destination folder.

You can also right-click the folder where you want the board file, then choose
**New kanban**.

![Creating a new kanban](https://github.com/ErikaRS/task-list-kanban/assets/80379257/fbe25c3f-824f-4feb-b1b3-5acbdf1c8901)

### Dashboard And Board Rail

Open the dashboard from the board rail or run **Show board dashboard** while a
kanban view is focused. The dashboard lists every board in the vault, shows
task counts plus updated/opened timestamps, and lets you create or switch
boards without hunting through files.

Cards show open/done totals and an expandable per-column count breakdown.
Boards with a due-date property schema also show overdue and due-today badges,
independent of the board's current filter.

From the dashboard, right-click a board card to rename, hide, show, or delete
that board. Delete asks for confirmation and moves the board file through
Obsidian's trash flow. Drag cards to choose the dashboard order; hidden boards
move under **Other boards** instead of becoming inaccessible.

When your vault has more than one board, the board rail gives one-click board
switching. Drag rail items to reorder boards. In plugin settings, dock the rail
on the left or across the top; the left rail can also be resized.

### Add Tasks

Create Markdown tasks in any included file:

```markdown
- [ ] Write release notes #this-week
```

Task List Kanban supports the standard Markdown task bullets `-`, `*`, and `+`.

With the default name-matched columns, tasks without a column tag appear in **Uncategorized**. Add the column tag in Markdown or drag the task to that column on the board. You can also configure columns to match text, status markers, or priority. Placement tags are hidden from task cards; matching text stays visible.

Click **Add new** at the bottom of a column to create a task from the board. If a default or recently used task file is available, the input opens immediately; otherwise, choose a file first.

In board settings, **New tasks** groups the **Default task file**, **Daily
note path**, optional **Heading**, and **Insert at top** controls. Turn **Insert at top** on to insert
at the top of that heading's section, or leave it off to insert at the bottom.
Heading defaults to blank; “E.g., tasks” is only an example placeholder.
Leave Heading blank to use the whole file. The same heading and position apply to every file you create tasks in, including file
swimlanes, mobile creation, and **Add card**. Plugin-wide board defaults can
supply the heading and position, with normal board overrides.

Headings match their exact text (without `#` marks), using the first matching
ATX heading at any level. A missing heading is created as `## Heading` at the
selected end of the file. A section includes its deeper subsections. At top of
the whole file means after YAML frontmatter. Existing boards continue to append
to the file until you change these settings: Heading is blank and Insert at top
is off by default. These preferences affect new tasks;
duplicates, subtasks, and moved tasks keep their existing placement behavior.

#### Today's Daily Note

The file picker offers **Today's daily note** above the folder list, and
**Default task file** can be set to **Today's daily note** instead of a
specific file. Either way, each new task goes to the note for the day you add
it, so a board left open overnight moves on to the next day's note by itself.
If today's note doesn't exist yet, adding a task creates it (with any missing
folders) and puts the task in it.

By default, the note's location comes from Obsidian's core **Daily notes**
plugin. New notes use the core plugin's template when one is set. To use a
different location, set
**Daily note path** in **New tasks** to a path with the date in double braces,
such as `daily/{{YYYY-MM-DD}}.md` or `Journal/{{YYYY}}/{{YYYY-MM-DD}}.md`.
Dates use [Moment.js format tokens](https://momentjs.com/docs/#/displaying/format/).
The core template still applies at that location. Like the heading and
position, Daily note path can be set once in the plugin-wide board defaults.
A daily note outside the board's scope is never offered or created.

## Board Configuration

Open board settings with the settings icon in the top-right corner, or run
**Open current board settings** while a kanban view is focused.

Board settings inherit from plugin-wide board defaults unless the board has its
own override. In the settings modal, inherited fields can be pinned to freeze
the current board value, or reset so the board follows the defaults again. The
command palette also includes **Use current board settings as global defaults**
and **Prune board settings that match the defaults** for keeping older boards
tidy.

Plugin settings include:
- **Board rail**: choose whether the board rail docks left or top.
- **Board defaults**: set default columns, status markers, scope, tag display,
  property behavior, new task placement and daily note path, and nested subtask behavior for boards that do not
  override those fields.
- **Default view**: set plugin-wide defaults for flow direction, layout, card
  width, columns (Fixed or Fill), and empty-section collapse.
- **Global saved views**: create reusable views available from every board.

### Scope

Choose which files feed the board:
- **Same as board folder**: files beside the kanban file.
- **Every folder**: the whole vault.
- **Selected paths**: exact Markdown files and vault-relative folders. Folders include their Markdown descendants; the board folder is included only when you choose it.

Selected paths can follow a date-named daily note with a Moment-format
template such as `daily/{{YYYY-MM-DD}}.md`. The board resolves it using your
local date and refreshes at midnight. Existing boards configured with
**Selected folders** retain that legacy behavior until you convert them.
The first time you choose **Selected paths**, any saved Selected folders entries
are copied in as a starting point. Converting directly from legacy Selected
folders also keeps the board folder selected, preserving that mode's prior
coverage; you can then edit the paths normally. Selected paths must include at
least one file or folder; the board-folder toggle counts as one source.

Use **Excluded paths** to omit directories or files after scope is applied.
Boards using their folder or legacy Selected folders keep that folder
protected; in Selected paths, exclusions apply to every selected path,
including this board's folder when you choose to include it.

### Columns

Use the **Columns** section to rename, color, remove, and reorder custom columns. **Uncategorized** and **Done** stay fixed at the top and bottom of the settings list, with separate visibility and name controls.

![Column settings](https://github.com/user-attachments/assets/6b9f0e79-1cac-4976-b46b-577917d6d42c)

Column matching options:
- **Name matching**: a column named `In Progress` matches tags such as `#InProgress`, `#in-progress`, and `#In-Progress`.
- **Explicit tag matching**: configure one or more required tags for a column. A column with `status/active` and `project/alpha` matches only tasks with both tags.
- **Text matching**: choose Text and enter the literal once as the column title, such as `@office` or `[[Project A]]`. Matching is case-sensitive and uses the trimmed title directly, without tag conversion or a separate matching-text field. A Text column titled `office` matches `office`, not `#office`. It must be a standalone token: `@home` does not match an email address, `@homework`, or `@home-office`. Moving a card adds, removes, or replaces the literal in its source line. The matching text stays visible in the task description, including in its own column, so intentionally inline context and links remain readable.
- **Status marker matching**: configure a column to match an active checkbox marker such as unchecked `[ ]`, in-progress `[/]`, or blocked `[!]`. Moving a task into that column updates the checkbox marker.
- **Priority matching**: configure a column to match Tasks Plugin or Dataview priority metadata when a property schema is enabled. Moving a task into that column writes the matching priority value.
- **File matching**: configure a column to match a single vault-relative Markdown file (such as `Projects/Inbox.md`). Leave the optional **Header** blank to match the whole file, or enter an exact heading such as `## In Progress` to match only that section. Heading level, spaces, case, punctuation, and inline Markdown source all matter; there is no tag conversion. A section ends at the next document heading of any level, so its subheaders' tasks are excluded. Columns must be configured explicitly; headings do not create columns automatically.
  - Moving a card into a File column (by drag, task menu, bulk menu, or Advance) moves its complete task block, including nested content, into the configured file and optional section. **Add task** / **Add card** targets the same destination. If the file exists but the header is missing, the explicit move/add creates that header at its specified level. A missing or out-of-scope file leaves the column empty and disables moves/additions; it is never created or replaced by a default file.
  - Repeated exact headings in one file all match the section column. A card already in a matching occurrence stays there; incoming and new cards use the first occurrence. Empty source headings remain. File and heading selectors do not follow renames or deletions. Changing settings never moves tasks or renames headings.
  - Multiple section columns can share one file, alongside a whole-file column. Normal board order decides placement: put the narrower section columns first. An action that would land in an earlier matching column is refused. Moving from a section to a broader whole-file column can place the card before the first heading so it leaves the narrower section.
  - For new tasks, an explicit Header destination overrides **New tasks → Heading**, while **Insert at top** still chooses top or bottom inside that flat section. Whole-file columns retain existing insertion preferences.
- **Relative date matching**: when a **Property schema** (Tasks Plugin or Dataview) is enabled, configure a column to match a task's `due`, `scheduled`, or `start` date relative to today's local calendar day. Supports both **exact day offsets** (such as Today `0`, Tomorrow `+1`, Yesterday `-1`, or In N days `+N`) and **day ranges** (bounded ranges like `+1..+7` for Next 7 days, open-future ranges like `≥ +8` for Later, and open-past ranges like `≤ -1` for Overdue or `≤ 0` for Today & earlier), with quick presets in column settings. Columns evaluate in board order, so overlapping ranges (such as Today before This Week `0..+7`) place tasks in the first matching column, and open boards, embedded boards, and dashboard counts re-evaluate automatically at local midnight.
  - **Drop and new-task date write-back**: moving a card into a date column (by drag, task menu, bulk menu, or Advance) or adding a new card in it writes the date in the active schema's format. For **exact day** columns, it writes that day. For **bounded** (`from..to`) and **open-future** (`≥ from`) ranges where multiple dates match, it writes the **beginning of the range** (`today + from`, e.g. tomorrow for `+1..+7`, or `+8d` for `≥ +8`). For **open-past** ranges with no start date (`≤ max`), it writes the range's upper bound (`today + max`, e.g. today for `≤ 0`, or yesterday for Overdue `≤ -1`, allowing tasks to be backdated). When a board is also grouped by the same date property, dropping a card onto a date lane that falls inside the column's range writes that lane's exact date instead of the range start; out-of-range lanes are refused. Moving out of a date column to a non-date column removes that date property, while completing or archiving a task always preserves its dates.
- **Updating changed match rules**: settings can optionally update existing tasks when a name-matched column is renamed, an explicit tag mapping changes, a status marker mapping changes, a priority mapping changes, or a Text column is renamed. The **Update existing tasks** checkbox appears beneath the edited column. Leave it unchecked to change the matching rule without rewriting task text; affected cards may leave that column. Updates skip done tasks and are not offered for File or Date columns.

Column display options:
- **Colors**: add a hex color like `#FF5733` to show a color bar on the column and its cards.
- **Width**: set all columns between 200px and 600px.
- **Visibility**: show **Uncategorized** and **Done** always, never, or only when non-empty.

**Keep column metadata when completing**, below **Add column**: leave a task's column tag in place when it is completed or archived, and its text column literal when archived, for example `- [x] Write report #doing`. Done and Archived still take priority over the kept metadata, so the task shows in Done or stays hidden. Unchecking the task returns it to that column, and dragging it to another column swaps the tag or literal as usual. Completing or moving to Done always preserves text literals, priority, and dates, regardless of this setting. Status-based columns cannot be kept, because completing a task changes its status. Off by default.

### Task Colors

In **Task colors** in board settings, choose what sets each card's accent bar:

- **Column** keeps the existing column color (the default).
- **Path** maps source files or folders to colors using the existing path
  picker. Folders include all descendant files. An exact file rule wins over
  a folder rule; otherwise, the deepest matching folder wins. Paths are
  literal settings and are not updated after renames.
- **Tag** uses the first matching rule in the configured order. Drag a rule's
  grip to change that order. Tags match
  exactly, including case; `project` does not match `project/alpha`. Placement
  tags and tags hidden from card display can still match.
- **Status** matches the checkbox marker, including Unchecked and Done
  markers. **Priority** matches the selected task schema's priority values.
  Both appear only when a **Property schema** is selected under **Task properties**. Tasks Plugin
  priorities use named levels; Dataview accepts text and numbers. **No priority**
  can have its own color, separate from the default for unmapped values.

Unmatched cards use **Default color**, which starts as the same theme grey as
uncolored columns. Each mapping has a color picker and `#RRGGBB` input.
Column headings keep their own colors. Done cards use the same matching rules
as open cards; archived cards remain uncolored.

Color definitions are board settings that can inherit from global board
defaults. A board override replaces the whole color configuration. Saved
views do not capture or apply colors. Changing sources or task schemas keeps
their mapping lists; with no schema selected, a saved Status/Priority source
uses the default color until a schema is enabled again. Color settings never
write task Markdown, and embedded boards use the same colors.

### Quick Action

Configure **Quick action** in board settings (or in plugin-wide board defaults)
to add or update a preset combination of task metadata in one step — for
example, to snooze, defer, or triage tasks using your own dates, statuses,
tags, or text conventions.

- **Action name**: optional label shown on the card button tooltip, popover
  header, and bulk Select menu (defaults to **Quick action**).
- **Due date / Scheduled date / Start date**: enable any subset independently
  (shown when a **Property schema** is selected). Clicking the quick action
  button opens a quick-pick menu (**Tomorrow**, **In 3 days**, **In 1 week**,
  **In 1 month**) that applies in one click to every enabled date, plus **Pick
  date…** for a custom day offset or separate dates per field.
- **Priority**: optionally set a priority level in the active schema's format
  (shown when a **Property schema** is selected).
- **Status marker**: optionally replace the task's checkbox marker (for
  example, `[s]` or `[>]`); normal board and column status rules apply.
- **Add tags / Add text**: add one or more tags or text literals without
  duplicating values already on the line.

Quick action is pure addition/upsert: it never clears other fields or hides
tasks on its own — pair it with your board's filters (such as `start:<=$TODAY`),
date swimlanes, or status/tag columns. It appears only when at least one
applicable field is configured (a name alone does not enable it). Switching
**Property schema** to **None** hides and ignores date and priority fields
while keeping saved values intact. Saved views do not capture or overwrite
Quick action, and embedded read-only boards do not show it.

### Tag Display

Enable **Consolidate tags** in settings to move non-column tags to the card footer.

Enable **Apply note tags to tasks** under **Task properties** in board settings (or in plugin-wide board defaults) to treat tags in a note's YAML `tags` (or legacy `tag`) property as if they were written on every task in that note. Note tags work identically to task-line tags across filters, columns, tag swimlanes, excluded task tags, tag accent colors, card display, embedded boards, dashboard counts, and the archive column. Add `-#tag` to a task line to opt that task out of a single note tag; when a board action would remove a note tag (such as dragging a card to another column or swimlane, or restoring a task from an `archived`-tagged note), the board writes `-#tag` on the task line instead of editing the note's properties, and removes `-#tag` when moving the task back. Active `-#tag` markers are hidden from card previews while staying editable in the raw Markdown editor; inactive markers (for tags not on the note, or when the setting is off) stay plain text. Note that removing a tag directly from a note's `tags` property does not automatically strip existing `-#tag` markers from task lines in that note—direct file edits do not run board write logic—so any leftover markers remain in the Markdown and show as plain text until you remove them.

The **Excluded tags** setting hides configured tags from cards, tag grouping, and consolidated tag footers. A settings button can automatically exclude all tags mapped to active columns.

### Layout

Board flow controls the desktop arrangement and the leading hierarchy on mobile:
- **Column dominant ascending (LTR)**: columns lead the board in normal workflow order. Desktop uses the horizontal matrix; mobile lists columns first.
- **Column dominant descending (RTL)**: columns lead the board in reverse workflow order. Desktop uses the reversed horizontal matrix; mobile lists columns first in reverse order.
- **Group dominant ascending (TTB)**: desktop uses the transposed matrix. On a grouped mobile board, groups lead and columns appear within each group in normal workflow order.
- **Group dominant descending (BTT)**: desktop uses the transposed matrix with reversed workflow columns. On a grouped mobile board, groups still lead while columns within each group use reverse workflow order.

For an ungrouped mobile board, the group-dominant options naturally render as a simple column list. Group order remains controlled by the grouping direction setting.

Card width can be adjusted from the view controls between 200px and 600px.

**Columns**, under Card width in the view controls, sets how wide Table
columns are on desktop:
- **Fixed** (the default): every column is one card wide.
- **Fill**: columns share the board's width, and each cell places its cards
  side by side, as many per row as fit. Card width becomes the minimum card
  width, so raising it puts fewer cards in each row. Cards keep their order,
  reading left to right and then down, and dragging within a row drops before
  or after a card by horizontal position. Folded columns stay narrow and the
  others widen to use the space.

Fill never makes a column narrower than Fixed. When the board has more columns
than fit side by side at card width, Fill looks exactly like Fixed and the
board scrolls horizontally, archive column included. Columns doesn't apply
to the List layout or to mobile.

For example, an Eisenhower matrix: add an **Urgent** column (matching
`#urgent`), show **Uncategorized** always and rename it **Not urgent**, then
group by **Tag** with only `important` in the include list. Tasks without
`#important` go to **Unassigned**. The result is a 2×2 board; with **Columns**
set to **Fill**, the four quadrants fill the window with cards side by side.

On mobile, boards use full-width task rows with column-colored left edges.
View and Search sit together on the left of the toolbar; source-file options
and Settings sit on the right. Search expands when needed and stays visible
while a filter is applied. Tap the folder icon to choose and open source files.

Each expanded section that supports task creation has its own floating **+**
button. It stays within that section while scrolling, so creation retains the
column and group destination, including **Uncategorized**. New and existing tasks use the same
keyboard-aware editing sheet with explicit **Create/Save** and **Cancel**
buttons. The destination file appears in the creation sheet instead of a
repeated row on the board.
View settings and source-file options open as full-height panels on mobile.


In **View**, turn on **Collapse empty sections** to
fold empty columns and groups automatically. In List, empty sections within
each column or group also fold independently, even when the column has tasks
elsewhere. Emptiness follows the current filter. Headers stay visible; expand
one to add tasks. Manual choices survive reopening only while they differ from
the automatic default: an expanded empty section stays open until a task appears;
a folded populated section stays folded until it empties. Once a choice matches
the default, the exception is forgotten and automatic behavior resumes. This also
applies when filtering changes which sections are empty. The setting
is off by default, can inherit from **Default view** in plugin settings, and can
be captured in saved views. Uncategorized and
Done still follow their visibility settings. Embedded boards show the same folds
without interactive collapse controls.

### Obsidian Tasks plugin / Dataview integration

Enable a **Property schema** in settings to read and write task metadata from the Obsidian Tasks plugin or Dataview inline fields.

Task List Kanban can display, sort, group, and edit metadata from either integration while keeping each task in its source Markdown format.

- **Obsidian Tasks plugin**: due, scheduled, start, done, created, priority, and recurrence metadata.
- **Dataview**: due, scheduled, start, done, completion, created, priority, repeat, and arbitrary inline fields.

The **Show properties** setting controls whether parsed metadata appears on task cards:
- **None**: leave parsed properties inline as task text.
- **Pretty**: show formatted property values, with Tasks plugin dates and priorities using familiar labels and icons.
- **Debug (JSON)**: show the raw parsed data for troubleshooting schemas and unusual task lines.

When the schema is **Tasks Plugin** or **Dataview**, task cards show two buttons for task metadata, so you don't need the Tasks plugin's autosuggest to add it:

- **Edit task dates** (calendar) sets or clears due, scheduled, and start dates. The same date fields appear below the text while you edit a card.
- **Set priority** (flag) opens a menu of None, Highest, High, Medium, Low, and Lowest, with the current priority checked. On **Tasks Plugin** boards each level shows the emoji it writes, such as ⏫ High. **None** removes the priority.

On Table cards each button starts its own row, left of the task's dates or priority, the way **Go to file** starts the file row; the rows show even when empty so the buttons are always there. In the List layout they sit on the task line with the card's other controls. The mobile editor and the new-task form have date fields and a **Priority** dropdown with the same choices. A Dataview priority outside those levels, such as `[priority:: 2]`, appears as its own option and is kept unless you pick another. In the new-task form, a picked priority overrides one the task would get from its column or swimlane; **None** leaves that one in place.

Date and priority writes use the selected integration's native format, replacing an existing value in place:

```markdown
- [ ] Send invoice 📅 2026-06-15 ⏳ 2026-06-16 🛫 2026-06-17 ⏫
- [ ] Send invoice [due:: 2026-06-15] [scheduled:: 2026-06-16] [start:: 2026-06-17] [priority:: high]
```

Completing a task, moving it to Done, or archiving an open task from the board
adds a completion date when the selected schema supports it and the task does
not already have one. Both tag-based and status-based archiving use this behavior:

```markdown
- [x] Send invoice ✅ 2026-06-15
- [x] Send invoice [completion:: 2026-06-15]
```

Moving between Done and Archived preserves the existing completion date.
Archiving an already-done task changes only its archive tag or archive status:
its other metadata stays unchanged, and a missing completion date stays missing.
Reopening a task, moving it to an active column, or cancelling a done task
removes its completion date. Completing it again adds the new completion date.
Editing task text or moving between active columns leaves dates unchanged.

### Nested Tasks And Source Blocks

Task descriptions and notes are plain Markdown. Shift+Enter adds a line in the
desktop editor; Enter adds a line in the mobile editor. Newlines are saved as
physical source lines, with continuation text indented inside the list item:

```markdown
- [ ] Prepare release
  First note line
  Second note line

  Another paragraph.

  - [ ] Check package
```

Previews follow Obsidian's Markdown rendering: a soft line break can stay in
the same paragraph. Use two trailing spaces or a backslash for a hard break.
Paragraphs, lists, quotes, and code blocks keep their Markdown meaning.
Checkbox examples inside code do not become tasks.

Each rendered item has its own Markdown editor. Editing the parent changes
its text and continuation lines; nested items stay visible and interactive.
Click a nested bullet or task to edit that item, including its `-`, `- [ ]`,
or other list marker as plain text. You can change the marker or remove it
entirely. Descendants, siblings, and later Markdown blocks remain separate,
so the same text does not appear in both parent and child editors.
Failed or conflicting saves keep the draft so it can be retried or cancelled.
An unchanged Markdown save preserves the original source.

Older plugin versions stored line breaks as `<br />`. Existing files are left
alone when loaded, displayed, or updated through status/date controls. Opening
a text editor shows those legacy breaks as newlines; saving the text edit
converts them to Markdown continuation lines. Cancelling leaves the file alone.
Inline code, fenced code, and escaped text keep literal `<br />` text. Other
HTML break spellings receive normal Markdown/HTML handling.

**Treat nested tasks as subtasks** is on by default: only the root task appears
as a card while nested tasks and notes stay inside that card. Subtask checkboxes
can cycle status directly; nested items can be edited, added, deleted, and
reordered from the card. Turn this setting off in board settings—or in
plugin-wide board defaults—to give nested tasks their own board cards instead,
so a card shows its nested notes and bullets but not the nested tasks (or
anything nested under them), and no task appears twice.

Deleting a nested row asks for confirmation. Check **Don't ask again for this
board** when confirming to skip future subtask delete prompts on that board.
Other boards keep asking. The choice is remembered when the board is reopened.

Add a subtask with the card's **Add subtask** button: in the action row below the
task text on Table cards, or on the task line in the List layout. It works on a
folded card too, and unfolds the card to show the new subtask. Move a subtask
within its card the same way you move a card: with a mouse, drag its grip to the
left of the checkbox; on a phone or tablet, press and hold the subtask, then drag.
Cards with subtasks show a completion count, percentage, and progress bar.

With this setting on, a subtask rides in its parent's column until its own
line places it somewhere else, by a tag, text, priority, or status that
matches another column. Then it gets its own card there, with its whole
subtree and a faded `↳ parent` line above it, and its parent keeps a faded
`→ Column` row in its place that you can't click or edit. The moved subtask
still counts in its parent's progress. Some lines never move a subtask: an
open `[ ]` status, done and cancelled subtasks (they stay on the parent,
ticked), and subtasks under a cancelled or archived parent. A subtask whose
parent is done stays a card of its own while it is open, and so do subtasks
of an ignored task. To move a subtask, drag its row onto another column: the
row takes that column's tag, text, or status. Drag the moved card back onto
its parent's column, or onto **Uncategorized**, to remove what moved it; onto
another column to replace it; or onto **Done** to tick it, which returns it
to its parent. Drops that couldn't move it, such as onto a column only `[ ]`
matches, are ignored.

Any card with nested content has a fold chevron to hide or show all of its
nested items, including cards with only sub-bullets or notes. Cards with a
subtask progress bar also offer **Hide completed subtasks** when there are
closed subtasks, and **Hide moved subtasks**, which hides the `→ Column` rows
of subtasks that have their own cards. It hides done, cancelled, and archived subtasks with their
nested content, while keeping notes and any closed parent needed to show open
work. Cancelled subtasks count as completed in the progress bar; archived
subtasks stay out of the count. Folding and hiding affect only the display
and reset when the card remounts.

Use the **Fold all** (right chevron) and **Unfold all** (down chevron) buttons
beside the total task count above the board to fold or unfold every currently
displayed card at once, in Table or List, including on mobile. Both commands are always available as one-time
actions. You can still change individual cards afterward; cards displayed
later start unfolded. Unfold all keeps each card's Hide completed and Hide
moved choices. These commands affect only the display and never change task
Markdown, saved views, columns, or swimlanes.

Notes stay attached in either mode. Moving, duplicating, or deleting a card
operates on its complete Markdown list item, including nested content and
paragraphs separated by blank lines, even when nested tasks are their own
cards and so not shown inside it. Moving a selected parent and child together copies
the item once. Status, column, property, and archive actions change only the
selected task header and preserve the attached Markdown.

### Task Status Settings

Task status visuals come from your active Obsidian theme or plugin CSS.

Status marker settings control how checkbox characters behave:
- **Status marker order**: controls how status markers sort and group when using status as a parsed property.
- **Done markers**: characters treated as complete. Default: `xX`.
- **Ignored markers**: characters hidden from the board entirely. Default: empty.
- **Cancelled markers**: characters used by cancel/restore. Default: `-`.
- **Status cycle sequence**: characters used to advance the task status when clicking the checkbox on the board.
- **Replace `#archived` with status**: use one or more archive status markers instead of the archive tag. The first configured marker is written by Archive; all configured markers are hidden as archived. Archive markers cannot overlap other status roles. Existing `#archived` tags are left intact but ignored by boards using archive statuses, so another board can still use tag-based archiving.

For example, with archive markers set to `dD`, archiving `- [/] Review notes` writes `- [d] Review notes`. Both `[d]` and `[D]` are then treated as archived and hidden. Changing an archived marker to a non-archive status makes the task visible again.

Examples:
- `xX` recognizes `[x]` and `[X]` as done.
- `xX✓` also recognizes `[✓]`.
- ignored marker `-` hides `[-]` tasks.

Cancel and restore change checkbox markers and remove the completion date when
the task leaves Done. If a cancelled marker is also configured as ignored or
done, that marker setting determines whether the task is hidden or treated as complete.

#### Status picker

The status picker ([Choose status](#task-actions)) finds the board's statuses
itself; there is nothing to set up. Its grid has up to three labelled rows,
grouped by what picking a status does to the card:

- **Open**: the task stays open and the card stays on the board. Unchecked `[ ]`, the **Status marker order** markers, status
  columns' markers, and any other status used on a task line in the board's
  notes. They follow **Status marker order**, then the rest in alphabetical
  order, the same order status grouping uses.
- **Done or cancelled**: the task is finished. Done markers, which move the
  card to **Done**, then cancelled markers, in the order you typed them.
- **Hides card**: the card leaves the board. Archive markers (only with
  **Replace `#archived` with status** on), then ignored markers.

Each cell shows the status's checkbox and its raw marker, such as `[?]`.
Configured statuses are also named after their status column, the Done column,
or their role (**Cancelled**, **Archived**, **Ignored**).

Limitations:
- **Scope only.** A board only finds statuses used in its own scope (its
  included folders and paths, minus excluded ones). A board scoped to one note
  only sees that note's statuses. To always offer a status, add it to **Status
  marker order**.
- **Only statuses in use.** A status drops out of the grid once nothing in
  scope uses it. If the only `[?]` task changes to `[/]`, `?` disappears.
- **No names.** Statuses found in notes show only their checkbox and raw
  marker, because what a marker means differs between themes.
- **Theme dependent.** A checkbox only looks distinct if your theme or a CSS
  snippet styles that marker; otherwise every checked marker looks the same,
  which is why each cell also shows the raw marker.
- **Real list items only.** Task-like text in code blocks, HTML, or blockquotes
  isn't a task, so its markers aren't found.
- **Typos are found too.** A stray `[;]` in scope shows in the grid until the
  note is fixed.
- **Hidden gesture.** Right-click and press-and-hold can't be seen; the
  checkbox's tooltip and the **Choose status…** menu item point to them.
- **Read-only boards.** Boards embedded in a note are read-only, so they have no picker.

## Board Controls

### Column Controls

- **Collapse**: collapse columns from the board header; collapse state is saved. In a grouped board, a swimlane that has cards only in collapsed columns is hidden until a column containing one of its cards is expanded. Empty configured swimlanes remain visible.

### Task Actions

- **Edit**: click task text, edit inline, then click away or press Enter.
- **Move**: drag a task to another column, or choose **Move to** in the task menu.
  With a mouse or trackpad, drag a card by its grip, to the left of the checkbox;
  dragging anywhere else on a card selects its text. On a phone or tablet, press
  and hold anywhere on a card except its checkbox, then drag it. *Changed in 2.28.0: with a mouse,
  cards used to drag from anywhere on the card.*
- **Complete / Cycle Status**: in **Done** mode, click the task checkbox to mark a task done and move it to **Done**. If a status cycle sequence is configured, clicking the checkbox will instead advance the task status through the specified sequence.
- **Choose status**: right-click a card's checkbox (or focus it and press
  Shift+F10 or the context menu key), press and hold it on a phone or tablet, or
  choose **Choose status…** from the task menu. A grid of statuses opens; pick
  one to set it in one step. Picking a done status moves the card to **Done**,
  an archive status archives it, and an ignored status hides it. A plain click
  still completes, cycles, or advances the card as before. The same works on a
  subtask's checkbox, for that subtask only. In **Select** mode, do it on a
  selected card's selection circle to set every selected card at once; a
  status is outlined only if all of them already have it. See
  [Status picker](#status-picker) for which statuses the grid offers.
- **Quick action**: when configured in board settings, open cards show a
  lightning-bolt button (next to **Add subtask** on Table cards, or inline on
  the task line in List layout) and non-Done columns in **Select** mode offer
  it in the bulk menu. When no date fields are configured, clicking it applies
  immediately in one click; when date fields are configured, it opens a
  quick-pick menu (**Tomorrow**, **In 3 days**, **In 1 week**, **In 1 month**,
  and **Pick date…** for custom or per-field dates). Hidden on Done cards and
  read-only embedded boards.
- **Advance**: choose **Advance** from the card action mode selector beside the total task count above the board, then click a card's arrow to move it to the next configured column. The workflow runs from **Uncategorized** through custom columns to **Done**, then **Archived**, regardless of the board's visual direction or hidden columns.
- **Cancel or restore**: use the task menu to switch between cancelled and active.
- **Archive**: archive tasks from the task menu or bulk menu. By default this marks open tasks done and adds the `#archived` tag. Boards configured to replace the tag with an archive status write their first archive marker instead. Completing or archiving a task never removes its priority.
- **Duplicate**: duplicate a task directly below the original source line.
- **Open source file**: click the file path or arrow icon on a card.
- **Open matching source files**: use **Open files** beside the filter bar to
  open the persistently selected source notes represented by the current
  applied filter in new tabs. Its chevron lets you change that subset for the
  board and optionally skip Markdown files already open elsewhere in the
  workspace.
- **Add card**: run **Add card** from the command palette to create a card on a visible board without first opening that board.

### Archived Tasks

Enable **Show archived column** in **View** to browse archived tasks beside the board. This view option is saved per board and can be included in saved views. The separate pane stays on the right in every layout, with its own scrolling and controls at the top.

Archived tasks appear in file order, 50 per page, using the board's scope, filter, and tag or status archive settings. **Previous**, **Next**, and **Refresh** browse one page at a time without loading the whole archive. Collapsing or hiding the pane stops archive scans. Active task counts exclude the archive.

Archive changes refresh the first page; newly archived tasks may sort onto later pages. **Open source file** opens the original note. **Restore to Done** verifies the source row before editing it and preserves existing completion dates and nested content. On status-based boards, restoring preserves any `#archived` tag, so tag-based boards may still treat that task as archived.

### Sorting

Use **Sort** in the **View** menu to order tasks within each column:
- **File order**: use natural order from Markdown files.
- **Task name**: sort by task text, ordering embedded numbers naturally (for example, Task 2 before Task 10).
- **Property sorting**: sort by parsed task properties such as status, priority, or dates when a property schema is enabled.
- **Manual**: drag a task within a column (by its grip with a mouse, or press and hold on touch) to pin a custom order.

Click **+ Add sort** to chain multiple sort levels: tasks with identical values under the *N*th level are sorted by the *(N+1)*th level, with **File order** as the implicit final tiebreaker. Each directional level (**Task name** or a property) has its own ascending/descending toggle, and levels can be reordered or removed individually. Because **File order** never ties, selecting it resets the sort to a single level.

**Manual** can appear at most once, at any position in the sort chain:
- **After other levels** (for example, `Status ↑ → Priority ↓ → Manual`): tasks are grouped into tiers by the earlier levels, and manual dragging reorders only within the dragged card's tier. While dragging, cards outside that tier dim and refuse reorder drops while cards in the valid tier stay highlighted; cross-column and cross-swimlane drags still work normally.
- **Before other levels** (for example, `Manual → Due ↑` or `Status ↑ → Manual → Priority ↓`): pinned cards stay at the top of the column (or tier) in their pinned order, while unpinned cards follow the remaining sort levels instead of falling back straight to file order.

Pinned cards show a pin marker; click it to unpin the task and return it to the unpinned tail. When a task is first pinned, the plugin adds an Obsidian block link like `^abc123` to the source line unless one already exists, so the order survives text edits and reloads. Saved views and embedded boards preserve the full multi-sort chain.

### Filters

The search bar above the board filters tasks with a single query. A query is a space-separated list of tokens, and a task must match **every** token:

| Token | Filters by | Example |
| --- | --- | --- |
| `word` or `"quoted phrase"` | content contains the term (case-insensitive) | `fix`, `"big rocks"` |
| `tag:x` or `tag:x,y` | task has the tag; a comma list matches **any** listed tag | `tag:home,errand` |
| `file:x` or `file:x,y` | file path contains **any** listed entry (case-insensitive) | `file:projects` |
| `due:<$TODAY` | date property compared to a date | `due:<=2026-07-04` |
| `key::value` | a task property equals a value; `key::a,b` matches **any** listed value, `key::*` matches any value, and `key::<=3` compares numbers or priorities | `project::website`, `priority::>=high` |

Details:

- Separate conditions are AND-ed: `fix tag:home file:projects due:<$TODAY` keeps tasks containing "fix", tagged `home`, in a file path containing "projects", due before today.
- Prefix a content term, tag, or file condition with `-` to exclude it: `"Paul Krugman" -Keynes`, `-tag:archived`, or `-file:archive`. Date comparisons cannot be negated. Quote a literal content term beginning with `-`.
- Use a parenthesized `OR` group for alternatives, including mixed types: `(Krugman OR Friedman) -Keynes` or `(tag:reading OR file:essays)`. Groups cannot nest, and `-` applies only to one condition. Outside parentheses, `OR` remains a literal content word.
- Repeated `tag:` tokens AND together, so `tag:home tag:errand` requires both tags, while `tag:home,errand` matches either. Repeated `file:` tokens merge into one "any of" list.
- Quote values containing spaces: `file:"weekly notes"`.
- Date tokens use a date-typed property key from the active property schema (such as `due`, `scheduled`, `start`, `done`, `created`) with an operator (`<`, `<=`, `=`, `>=`, `>`) and either a `YYYY-MM-DD` date or `$TODAY`, which re-evaluates at midnight. Tasks without the referenced property are never hidden by a date token.
- Property tokens use a double colon and work with any property the active schema parses: `priority`, `status` (the checkbox marker, with `status::todo` for a space), and any Dataview inline field such as `[project:: website]`. Values match whole and ignore case (`project::web` does not match `website`). Priorities compare as highest > high > medium > none > low > lowest, and a task without a priority counts as `none`. Negate with `-`, as in `-owner::*` for tasks with no owner. Property tokens read only the task's own line, not nested subtasks. Date properties support only `due::*`; compare dates with `due:<…`.
- A token that doesn't parse as a filter (an unknown single-colon prefix like `note:` or a bad date value) is treated as plain content text.

Filtering applies when you press Enter. Invalid boolean syntax shows an error only then and keeps the last applied filter; the draft stays available to correct. As you type, suggestions appear for the token under the caret — tag names, file paths, date keys and operators, property keys and their values, and query-only saved view names. The sliders icon expands a structured editor under the bar; it and the bar are two views of the same query, so edits in either stay in sync. Filters persist per board.

**Saved views** live in the expanded view controls. A saved view can capture the
current filter, sort, grouping, flow direction, layout, card width, columns
(Fixed or Fill), empty-section collapse, and archive column visibility. A view only changes what it
captured: a view saved with Width but not Columns leaves Columns as it is. Save one with
an optional name, click it to apply its stored view properties, or delete a
board-local saved view with the × control. Query-only saved views also appear
as search bar suggestions, so the older saved-filter workflow is still there in
a more general form. Global saved views are read-only from the board and can be
edited from plugin settings.

### Bulk Actions

The gutter above the board shows a **Done / Advance / Select** card action mode selector to the left of the total task count. The icon matches the action shown on cards: square for Done, arrow for Advance, and circle for Select. Open its menu for mode names and descriptions. The chosen mode applies to every column and is saved separately for each board.

- **Done mode**: cards complete tasks.
- **Advance mode**: card arrows move tasks to the next workflow step.
- **Select mode**: cards select tasks for bulk actions.

After selecting tasks, use each column's bulk menu to move, complete, cancel,
restore, archive, duplicate, or delete them. Selected-card command palette
actions are also available for marking done, cancelling, archiving,
duplicating, and deleting. Dragging one selected task moves all selected tasks
in that column.

### Grouping And Swimlanes

Use **Group by** in the board header to split tasks into swimlanes.

- In horizontal layouts, groups appear as board-wide swimlane rows.
- In vertical layouts, groups appear as columns across the top of the transposed grid.
- Use the group direction control to switch grouped boards between ascending and descending group order.
- Dragging tasks between file, tag, or property swimlanes updates the relevant
  file, tag, or property. When columns and swimlanes share the same single-valued
  axis (file × file, priority × priority, or status × status), the column wins:
  cross-lane drops that disagree with the target column are refused, while
  matching cross-lane drops and same-lane column moves are accepted. Moving a
  card onto a folder swimlane changes only its column, because a folder lane can
  contain tasks from multiple source files.

Group and column headers stay visible while scrolling grouped boards, making large swimlane views easier to scan.

Use a swimlane header's collapse control to fold or expand that lane. Collapsed
lanes retain their header and task count, and can still receive dragged tasks.
Collapse state is saved per board and shared between desktop and mobile.

#### Group By File

Tasks are grouped by source Markdown file.

#### Group By Header

Tasks are grouped by **source file plus exact heading**, using the same flat
section rules as File columns with a Header destination. Labels include the
file and selector, for example `Work.md → ## Doing`; matching headings in
different files remain separate groups. Repeated identical headings within one
file share a group. Each file's tasks before its first heading have their own
`No header` group, distinct from a real heading named No header.

Moving or creating a task in a Header group targets that group's file and
section, including across files, and creates a missing heading in an existing
file when needed. A No header group targets the file preamble after frontmatter.
Groups derive from task cards, so empty headings do not add empty groups or
column definitions. Group direction, saved views, and group-dominant layouts
work normally. Column-only moves follow the target column; explicit cross-group
drops must satisfy both the column and group destination. Conflicting file or
header targets are refused. Nested-mode subtasks cannot detach from their
parents through a section/group move.

#### Group By Folder

Tasks are grouped by their source file's immediate parent folder. Tasks in the
vault root appear in a **Root** swimlane.

#### Group By Tag

Tasks are grouped by tag, optionally limited to a configured prefix.

- Use the include list in the grouping controls to show only specific tag swimlanes. Included swimlanes keep the configured order, and tasks without an included grouping tag appear in **Unassigned**.

#### Group By Text

Choose **Text** in **Group tasks**, then add literals such as `[[Project A]]`
and `[[Project B]]`. Reorder the list with its arrow buttons. Each listed
literal gets a lane, including when empty, plus **Unassigned**. The first
matching literal in list order decides a task's lane; reversing the displayed
group direction does not change that decision.

Dragging between text lanes replaces the source literal in place; dragging to
Unassigned removes it. A task with another listed literal then belongs to that
lane. New cards inherit both their lane's literal and their column metadata.
Column and lane literals both remain visible in task descriptions. The editor warns when a column and lane share a
literal because lane moves can change column placement.

Text matching is literal and case-sensitive, with no regex or wildcards.
For example, `@office` does not match `@Office`; differently cased column
titles and lane literals are distinct. Case-only column renames also offer
**Update existing tasks**, which skips done tasks.
Literals cannot be blank, span lines, begin with `#` (use Tags instead), or
repeat within the same list. A literal matches at the start of task content
or after whitespace, `(`, `[`, or a quote, and ends before whitespace,
punctuation, or the end of content. Letters, digits, `_`, `-`, `/`, and `@`
continue a token. Only the task's own line is searched. Renaming a linked note
updates its task links in Obsidian; edit the corresponding column title or lane
literal to follow the new name. Changing a lane list never rewrites tasks.

#### Group By Property

When a Tasks Plugin or Dataview property schema is enabled, tasks can also be
grouped by parsed properties. Date groups support **Combine past dates** so
overdue dates can collapse into one past bucket.

Tasks created within a property swimlane inherit that lane's property value.

When grouped by **due**, **scheduled**, or **start**, run **Reschedule overdue
tasks to today** from the command palette, or use the calendar button next to
the board settings gear, to set that date to today on every visible open task
whose date has passed. The button only appears when there is something to
reschedule. Filtered-out, done, and cancelled tasks are left
alone, and no other dates change.

Saved views replace the older saved grouping workflow and can reuse common
grouping setups, including folder, file, tag-prefix, include-list, and property
groups, group direction, and the surrounding layout.

## Embedded Boards

Embed a read-only, live view of a board in any note with a `task-list-kanban`
code block:

````markdown
```task-list-kanban
board: Projects/Work Board.md
```
````

The embed renders the board with its own settings: columns, swimlanes, sort,
flow direction, Table or List layout, card width, Fixed or Fill columns, property display, file
paths, saved collapse of columns, swimlanes, and List cells, and its saved
filter. It works in Reading view and Live Preview, on desktop and mobile.

Parameters, one `key: value` per line:

| Key | Required | Meaning |
| --- | --- | --- |
| `board` | yes | The board file, as a vault path or as link text resolved from this note like a `[[link]]`. `[[Work Board]]` and quoted values also work. |
| `view` | no | A saved view's name (the board's own or a global one, ignoring case). Applies the view's filter, sort, grouping, flow, layout, width, columns, and empty-section collapse to this embed only. |
| `filter` | no | A [filter query](#filters) that replaces the board's filter (or the view's) for this embed only, such as `filter: tag:urgent due:<$TODAY`. |
| `height` | no | Maximum height in pixels, such as `height: 600`. Default 420, limited to 160–1200. Taller boards scroll inside the embed. |
| `layout` | no | `table`, `list`, or `auto` (the default). `auto` uses the board's layout, and switches to List on mobile or when the embed is narrower than 560px. |

For example, this embed shows a board's "This week" view without waiting
tasks, as a List up to 600px tall:

````markdown
```task-list-kanban
board: [[Work Board]]
view: This week
filter: -tag:waiting
height: 600
layout: list
```
````

The board's filter, sort, and collapse state are read, never changed: `view`
and `filter` affect only the embed, and nothing is saved back to the board.

**Read-only.** Embeds never write to the board or any task file. They have no
drag and drop, editing, checkboxes, menus, selection, or "+ Task" controls,
and collapse arrows show the board's saved state without toggling it. Click
the board name or any card to open the full board (Ctrl/Cmd-click opens it in
a new tab). Links and tags in card text work as usual.

**Updates.** An embed refreshes on its own when tasks in the board's scope
change, when the board's settings or global defaults change, and at midnight
for date filters and date grouping. Embeds that are off screen load only when
you scroll near them, and several embeds of one board share a single parse.

**Not shown:** the archived column, the board toolbar and filter bar, the
board rail, and the dashboard.

**Problems.** A block that can't render shows a message in its place: a board
that can't be found, a file that isn't a board, a board embedding itself, an
unknown saved view, a filter that doesn't parse, or a bad `height` or `layout`
value. Unknown keys and out-of-range heights show a warning above the board
but don't stop it from rendering.

## Screenshot Refresh Candidates

The current README still uses older screenshots. Useful new or replacement screenshots would be:
- the main board screenshot, showing current card footers, properties, and the **Edit task dates** and **Set priority** buttons
- the board dashboard and rail, showing board counts, updated/opened metadata, and **Other boards**
- the saved views controls, showing combined filter/sort/group/flow/width saved views
- plugin settings, showing board defaults, default view, global saved views, and board rail dock
- the task date editor, showing due, scheduled, and start date inputs on a card
- a grouped **Group dominant ascending (TTB)** or **Group dominant descending (BTT)** board, showing the transposed grid with board columns as rows and groups across the top
- the **Task properties** settings section, showing **Property schema** and **Show properties**
- the **Status markers** settings section, showing status marker order alongside done, ignored, and cancelled markers
- a note with an embedded board, in Table and List layouts

## Development

### Prerequisites

- Node.js
- npm
- Obsidian for manual testing

### Setup

```bash
npm install
npm run dev
```

Build output is written to the repository root for Obsidian plugin loading.

### Quality Checks

```bash
npm run lint
npm run build
npm test
```

`npm run lint` runs ESLint (use `npm run lint -- --fix` for safe automatic fixes). `npm run build` runs TypeScript checking and a production ESBuild bundle. `npm test` runs the Vitest suite.

### Manual Testing

Deploy to the vendored test vault:

```bash
./tools/deploy_for_manual_test.sh
```

This runs `npm run build` and `npm test`, then copies the built plugin into `test-vault/obsidian-plugin-dev/.obsidian/plugins/task-list-kanban/`. Pass `--lint` to also run `npm run lint` and `npm run communitylint` before the build. You can pass a target directory to deploy somewhere else; `--lint` works before or after it.

### Release

1. Bump the version:

   ```bash
   npm run version
   ```

2. Commit the version changes, create an annotated tag, then push `main` and
   the tag.
3. Wait for GitHub Actions to create the draft release with built assets.
4. Edit and publish that draft from the releases page.

Do not create a release draft manually with `gh release create` or the GitHub UI; the automated draft is the one with the correct assets.
