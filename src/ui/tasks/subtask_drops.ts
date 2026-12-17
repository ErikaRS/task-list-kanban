// What dropping a subtask on a board column does (SPEC 0070 requirements
// 13–17). A moved card and a subtask row on its parent's card follow the
// same idea: a drop writes a signal only where that signal places the
// subtask, and a drop that can't move anything is refused silently.
import type { ColumnDefinition, ColumnTag, DefaultColumns } from "../columns/columns";
import { usesDateMatching, usesFileMatching, usesStatusMatching } from "../columns/definitions";
import type { BoardColumn } from "./task_reading";

/** A column only an open status reaches, which never places a subtask. */
export function placesOnlyOpenStatus(column: ColumnDefinition | undefined): boolean {
	return !!column && usesStatusMatching(column) && column.matchStatus === " ";
}

/** A column that a subtask line's own metadata cannot place it into (SPEC 0070, 0073, 0074). */
function cannotPlaceSubtask(column: ColumnDefinition | undefined, canWriteProperties = true): boolean {
	return placesOnlyOpenStatus(column)
		|| (!!column && usesFileMatching(column))
		|| (!!column && usesDateMatching(column) && !canWriteProperties);
}

const definitionOf = (columns: ColumnDefinition[], target: string) => columns.find((column) => column.id === target);

export type MovedCardDrop =
	/** Remove the signal of the column it left, so it rides with its parent again. */
	| "reattach"
	/** Change its column as for any card: replace its signal, or tick it on Done. */
	| "move"
	| "refuse";

/**
 * A moved card dropped on a column: onto Done it is ticked (and returns to
 * its parent); onto its parent's column or Uncategorized it reattaches;
 * onto a column only an open status reaches, or a file column other than its
 * parent's, nothing on its line could place it.
 */
export function movedCardDrop(
	parentColumn: BoardColumn,
	target: ColumnTag | DefaultColumns,
	columns: ColumnDefinition[],
	canWriteProperties = true,
): MovedCardDrop {
	if (target === "done") return "move";
	if (target === parentColumn || target === "uncategorised") return "reattach";
	return cannotPlaceSubtask(definitionOf(columns, target), canWriteProperties) ? "refuse" : "move";
}

/**
 * Whether a subtask row on a card in `fromColumn` can be dropped on a
 * column: not the column it is already in, nor Uncategorized, a file column,
 * or a column only an open status reaches (it would just ride along or cannot
 * move files without detaching), nor Done when the row is already done.
 */
export function acceptsSubtaskRowDrop(
	fromColumn: BoardColumn,
	target: string,
	columns: ColumnDefinition[],
	rowDone: boolean,
	canWriteProperties = true,
): boolean {
	if (target === fromColumn || target === "uncategorised") return false;
	if (target === "done") return !rowDone;
	return !cannotPlaceSubtask(definitionOf(columns, target), canWriteProperties);
}
