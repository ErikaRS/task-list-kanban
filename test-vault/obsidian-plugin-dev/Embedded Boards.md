# Embedded boards (SPEC 0057)

Manual test note for read-only embedded boards. Check each one in Reading
view and Live Preview. Clicking a card or the board name opens the board;
Cmd/Ctrl-click opens it in a new tab. Links in cards behave normally.

## The board as saved

```task-list-kanban
board: Kanban-Whee
```

## Embed-only filter and height

```task-list-kanban
board: periodic/Kanban-Tasks.md
filter: #soonish
height: 260
```

## Saved view

```task-list-kanban
board: Kanban-Whee
view: Extra wide
```

## Forced List layout

Should match the board's List layout, including folded cells.

```task-list-kanban
board: Kanban-Whee
layout: list
```

## Automatic layout

Drag this note into a narrow pane or the sidebar: below 560px wide, embeds
with `layout: auto` (the default) switch to List.

## Text-matching board

```task-list-kanban
board: [[Kanban-Text]]
```

## Errors

```task-list-kanban
board: No Such Board
```

```task-list-kanban
board: Welcome
```

```task-list-kanban
board: Kanban-Whee
height: tall
colour: blue
```

```task-list-kanban
board: Kanban-Whee
filter: (a OR
```

## Lazy loading

Scroll down: this last embed should load only as it comes near.

<br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br>
<br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br>
<br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br><br>

```task-list-kanban
board: Kanban-Whee
```
