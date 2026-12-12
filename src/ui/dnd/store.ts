import { writable } from "svelte/store";

export type DraggingData = {
	fromColumn: string | undefined;
	fromSecondaryId: string;
	draggedTaskIds: string[];
	taskSecondaryIds: Record<string, string>;
};

export const isDraggingStore = writable<DraggingData | null>(null);

export type SubtaskDraggingData = {
	taskId: string;
	draggedRowIndex: number;
	draggedIndentation: string;
	/**
	 * SPEC 0069: the board column the row was dragged from. A board cell in
	 * this same column refuses the drop, so a reorder that misses its target
	 * row changes nothing. Undefined outside the board.
	 */
	fromColumn?: string;
};

export const subtaskDraggingStore = writable<SubtaskDraggingData | null>(null);
