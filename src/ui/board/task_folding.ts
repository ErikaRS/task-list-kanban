/** One-time commands for currently mounted cards; new cards always start unfolded. */
export const TASK_FOLD_ACTIONS = Symbol("task-fold-actions");

export function createTaskFoldActions() {
	const listeners = new Set<(folded: boolean) => void>();
	return {
		setFolded(folded: boolean) {
			for (const listener of listeners) listener(folded);
		},
		subscribe(listener: (folded: boolean) => void) {
			listeners.add(listener);
			return () => { listeners.delete(listener); };
		},
	};
}

export type TaskFoldActions = ReturnType<typeof createTaskFoldActions>;
