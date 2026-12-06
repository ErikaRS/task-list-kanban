import { writable } from "svelte/store";

/**
 * Store for tracking which tasks are selected for bulk actions.
 * Key: task ID
 * Value: true if selected, false or undefined if not selected
 */
export const taskSelectionStore = writable<Map<string, boolean>>(new Map());

/**
 * Toggle selection state for a task
 */
export function toggleTaskSelection(taskId: string) {
	taskSelectionStore.update((map) => {
		const current = map.get(taskId) || false;
		map.set(taskId, !current);
		return new Map(map);
	});
}

/**
 * Check if a task is selected
 */
export function isTaskSelected(
	taskId: string,
	selectionMap: Map<string, boolean>,
): boolean {
	return selectionMap.get(taskId) || false;
}

/**
 * Clear all selections
 */
export function clearTaskSelections() {
	taskSelectionStore.set(new Map());
}

/**
 * Get count of selected tasks in a specific column
 */
export function getSelectedTaskCount(
	taskIds: string[],
	selectionMap: Map<string, boolean>,
): number {
	return taskIds.filter((id) => selectionMap.get(id) || false).length;
}

/**
 * Clear selections only for tasks in a specific column
 */
export function clearColumnSelections(columnTaskIds: string[]) {
	taskSelectionStore.update((map) => {
		for (const id of columnTaskIds) {
			map.delete(id);
		}
		return new Map(map);
	});
}

/**
 * Clear selections for a specific set of task ids, regardless of column.
 */
export function clearTaskIdSelections(taskIds: string[]) {
	taskSelectionStore.update((map) => {
		for (const id of taskIds) {
			map.delete(id);
		}
		return new Map(map);
	});
}

/**
 * SPEC 0063: the board's visible selection, for actions a single card starts
 * on every selected card (the Select-mode status picker). Set by the board;
 * absent outside one.
 */
export const SELECTED_CARDS = Symbol("selected-cards");
export type SelectedCards = {
	/** Selected cards the board shows, in board order. */
	getIds: () => string[];
	/** Clears these cards' selection, as after other bulk actions. */
	clear: (ids: string[]) => void;
};
