import { writable } from "svelte/store";

export type DraggingData = {
	fromColumn: string | undefined;
	fromSecondaryId: string;
	draggedTaskIds: string[];
	taskSecondaryIds: Record<string, string>;
	/** Columns the drop is refused on (SPEC 0070: a moved subtask card on a column that can't place it). */
	refusedColumns?: readonly string[];
	hasNestedTasks?: boolean;
	taskHeadingDestinations?: Record<string, string>;
};

export const isDraggingStore = writable<DraggingData | null>(null);

type SubtaskDraggingData = {
	taskId: string;
	draggedRowIndex: number;
	draggedIndentation: string;
	headingDestinationKey?: string;
	/** SPEC 0070: whether the row can be dropped on a board column, which writes that column's signal on it. */
	canDropOnColumn?: (column: string) => boolean;
};

export const subtaskDraggingStore = writable<SubtaskDraggingData | null>(null);
