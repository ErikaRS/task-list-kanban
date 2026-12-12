# Nested subtask cards: tag board (SPEC 0070)

- [ ] Plan launch #todo
  - [ ] Book venue #planning
    - [ ] Call venue
      - [ ] Ask about parking
    - [ ] Sign contract #later
    - [ ] Send invites #todo
  - [ ] Make schedule
    - [ ] Draft agenda #planning
  - notes from kickoff

## Manual review

Use Kanban-Nested-Tags with nested mode on.

- Plan launch shows Make schedule, the notes, and `→ Planning` rows for Book
  venue and Draft agenda.
- Book venue is in Planning, "↳ Plan launch", with Call venue, Ask about
  parking, and pointer rows for Sign contract and Send invites.
- Book venue and Draft agenda are two cards in Planning.
- Send invites is its own card in Todo, "↳ Book venue": it is compared with
  Book venue, not Plan launch.
- Move Plan launch to Later: Make schedule and the notes come along; Book
  venue and Draft agenda stay in Planning.
- Drag Book venue onto Uncategorized: `#planning` is removed and it rejoins
  Plan launch.
- Turn nested mode off: every task is its own card, as before.
