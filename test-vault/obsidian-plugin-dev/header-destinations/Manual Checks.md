# File columns and header destinations — manual checks

Refs [#78](https://github.com/ErikaRS/task-list-kanban/issues/78), SPEC 0077.

Open [[Kanban-Headers]] in this worktree's test vault with its branch build.
The board reads only this folder and excludes this checklist. All checks below
are for the owner; none have been marked as manually verified.

## Expected starting board

| Column | Initial cards | Source / destination |
| --- | ---: | --- |
| Inbox — whole file | 3 | All sections of [[Inbox]] |
| Work — Todo | 2 | Exactly `## Todo` in [[Work]] |
| Work — Doing | 2 | Both occurrences of exactly `## Doing` in [[Work]] |
| Work — Review (create header) | 0 | `## Review` is intentionally absent from Work |
| Work — other sections | 4 | Whole-file fallback after the specific Work columns |
| Missing file — disabled | 0 | `Does not exist.md` is intentionally absent |
| Done | 1 | Completed example in Work |

Nested child rows are part of the Todo parent card, not additional cards.
`#`, `##`, `###`, spaces, and case are literal heading identity. The differently
leveled/cased headings and Child section should be caught by the whole-file
fallback. No columns are automatically generated from those headings.

## Quick checks

- [ ] Drag **Inbox preamble** into **Work — Doing**. Its complete source block moves from Inbox to Work, beneath the first `## Doing` and before `### Doing`.
- [ ] Drag **Todo parent** into **Work — Doing**, then back to Todo. Its continuation text, nested child/note, and second paragraph travel together. Empty headings remain.
- [ ] Use **Move to** or **Advance** on Todo single. Verify the configured destination file and header are used, and no placement tags are added.
- [ ] Add a new card to **Work — Doing**, including through **Add card** or mobile creation. It targets the first matching Work heading. Toggle **New tasks → Insert at top** to compare section top/bottom placement.
- [ ] Drag or add into **Work — Review (create header)**. This creates exactly `## Review` in Work, and creates no new file or board column.
- [ ] Move a Doing card to **Work — other sections**. It moves before the first heading so the narrower section column no longer claims it.
- [ ] Confirm **Missing file — disabled** rejects drops and additions without creating a file or falling back to Inbox.
- [ ] Confirm both initial Doing occurrences share one column. A card already in the second occurrence stays there for an otherwise redundant move; incoming/new cards use the first.
- [ ] Rename a heading or file in raw Markdown / the file explorer. Column selectors stay literal. Restore the original name afterward; adding into a missing header recreates the configured heading only when its file still exists.

## Grouping and read-only checks

Use the saved views above the board:

- **Columns** restores the initial ungrouped Table layout.
- **Header groups** shows file-qualified sections, including a separate No header group for each file's preamble. Inbox and Work `## Doing` groups are distinct.
- **File groups** checks whole-file / section columns against File lanes.
- **Header groups — List** checks group-dominant List layout and mobile-style sections.

- [ ] In Header groups, verify labels include the file and exact heading. The two Work `## Doing` occurrences merge, while Inbox's identical heading stays separate.
- [ ] Try a compatible column/group cell, a conflicting one, and a collapsed group header. Compatible destinations move/create in that file/section; conflicts refuse the action without changing source files.
- [ ] Attempt to move the nested child into another document section. Nested mode must not detach it from its parent.
- [ ] Complete and reopen a card; check Done placement and preserved file/section. Test light/dark themes, narrow widths, and mobile touch/creation as needed.
- [ ] View the embeds below. They should update after source edits and expose no editing, creation, checkbox, or drop controls.

### Read-only columns

```task-list-kanban
board: header-destinations/Kanban-Headers.md
view: Columns
```

### Read-only Header groups

```task-list-kanban
board: header-destinations/Kanban-Headers.md
view: Header groups
layout: list
```

## Reset

These steps intentionally modify Inbox, Work, and sometimes the board settings.
For a fresh baseline, restore only this fixture folder from this branch's
committed files after preserving any changes you want to keep. The missing
file and Review header should be absent again. Keep the whole-file Work column
after its section columns when editing the fixture.
