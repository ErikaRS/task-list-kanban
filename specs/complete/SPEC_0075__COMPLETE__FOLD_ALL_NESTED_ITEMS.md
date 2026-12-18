Status: COMPLETE
Implemented: 2026-12

Owner accepted the final controls and authorized landing on 2026-12-17. Detailed device/theme scenarios were not individually reported as tested; the fixture retains them as a reusable regression checklist.

# SPEC 0075 — Fold All Nested Items

## Feature Request Summary

Add board-level commands to fold and unfold nested subtasks and notes together.
Refs [#248](https://github.com/ErikaRS/task-list-kanban/issues/248).

## User Requirements

1. Offer **Fold all** and **Unfold all** as independent commands with two single-chevron icon buttons (right for Fold all, down for Unfold all), with descriptive tooltips and accessible labels beside the total task count above the board on desktop and mobile.
2. Both commands are always available. They are one-time actions, with no toggle, saved preference, or default applied to future cards.
3. Apply the existing card folding behavior to currently rendered cards in every column and group, including Done. Fold notes and bullets as well as subtasks.
4. Preserve individual card chevrons, Add subtask's automatic unfolding, and the Hide completed / Hide moved preferences.
5. Keep commands local to the current board instance and leave task Markdown untouched.

## High-Level Design

`main.svelte` owns `createTaskFoldActions()` and provides it through a dedicated Svelte context. Task-count bar commands broadcast a boolean to subscribed cards. Each card updates its existing local `folded` value and unsubscribes on destruction. The channel retains no command or state, so new or remounted cards start unfolded as before.

This is an interaction channel, not a display setting or parser input. It does not change `boardDisplayProps`, board presentation, settings serialization, or saved views.

**Embedded board impact:** embeds do not receive the summary tools or command context. The renderers hide summary tools without `taskActions`. They retain their existing read-only rendering with no new controls or writes.

## Detailed Behavior

- Fold all hides the nested rows under every mounted card; progress and top-level card actions remain visible.
- Unfold all reveals those rows subject to each card's existing Hide completed and Hide moved choices.
- Clicking either command repeatedly reapplies it, including after individual cards were manually changed.
- Commands do not fold columns, groups, or List sections. Cards mounted later by filtering, expanding a section, changing layout, or opening a board start unfolded.
- Unrelated board updates do not replay the command. Another open board has its own command channel.
- The separate Archived pane renders Markdown previews rather than foldable task cards; its previews are outside these commands.
- Add subtask can unfold a card after Fold all as it does after an individual fold.

## Implementation Plan

### Phase 1: Board commands and existing card interaction — ✅ COMPLETE

**Goal:** Provide usable one-time folding commands throughout the existing board layouts.

1. ✅ Connect the task-count bar commands to each card's local fold state through a board-local channel with lifecycle cleanup.
2. ✅ Extend the existing card component suite with the real command buttons for broadcasting, repeated commands, local overrides, remount behavior, hide preferences, and Add subtask.
3. ✅ Document the commands and supply a manual-test fixture.
4. ✅ With single-chevron buttons: `npm run build` passes with no Svelte errors/warnings, full `npm test` passes (103 files, 1507 tests), and lint passes on Node 22.24.0.
5. ✅ Owner reviewed the control placement and icons, accepted the final single-chevron version, and authorized committing and pushing to main on 2026-12-17. The remaining manual matrix is retained in the fixture for future regression checks, without claiming each scenario was executed.

**Deliverable:** Two independent actions that fold/unfold current cards without retaining a board choice.

**Implemented by:** [29aa54e](https://github.com/ErikaRS/task-list-kanban/commit/29aa54ed54fae7c1381397a1ec5b36113c65b626), Refs #248.
