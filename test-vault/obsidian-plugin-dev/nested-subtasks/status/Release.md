# Nested subtask cards: status board (SPEC 0070)

- [/] Ship release
  - [ ] Write notes
  - [?] Check build
    - [ ] Fix flaky test
  - [x] Tag commit
  - [/] Bump version
- [/] Clean up
  - [-] Drop old flag
    - [?] Cancelled parent hides this
  - [ ] Archive logs #later
- [x] Done parent
  - [?] Open subtask stays a card

## Manual review

Use Kanban-Nested-Status with nested mode on.

- Ship release is in Started with Write notes, Tag commit, Bump version, and
  a faded `→ Review` row for Check build. Progress is 1/4.
- Check build is its own card in Review, "↳ Ship release", with Fix flaky test.
- Set Write notes to `?`: a second card in Review. Set it back to `[ ]`: it
  returns.
- Drag Check build onto Started: it resets to `[ ]` and rejoins Ship release.
- Drag Write notes onto Todo: nothing happens, since Todo matches only `[ ]`.
- Drag Write notes onto Later: it gets `#later` and a card there.
- Tick Check build: it returns to Ship release, ticked.
- Set Ship release to `[ ]`: it moves to Todo, and Bump version becomes its
  own card in Started.
- Archive logs is its own card in Later. The cancelled subtask hides its
  `?` child.
- Done parent is in Done; its open `?` subtask is a card in Review.
