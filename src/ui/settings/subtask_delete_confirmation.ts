import type { GlobalSettings, GlobalSettingsStore } from "./global_settings";

export const SUBTASK_DELETE_CONFIRMATION = Symbol("subtask-delete-confirmation");

export interface SubtaskDeleteConfirmation {
	isRequired(): boolean;
	skip(): Promise<void>;
}

export type SubtaskDeleteConfirmationForBoard = (path: string | null) => SubtaskDeleteConfirmation | undefined;

export function createSubtaskDeleteConfirmation(
	store: GlobalSettingsStore,
	save: (settings: GlobalSettings) => Promise<void>,
): SubtaskDeleteConfirmationForBoard {
	let pendingSave: Promise<void> | undefined;
	return path => path ? {
		isRequired: () => !(store.get().skipSubtaskDeleteConfirmationFor ?? []).includes(path),
		skip() {
			const addBoard = (settings: GlobalSettings): GlobalSettings => ({
				...settings,
				skipSubtaskDeleteConfirmationFor: [...new Set([...(settings.skipSubtaskDeleteConfirmationFor ?? []), path])],
			});
			const remember = async () => {
				// Save before publishing; failed writes keep the prompt on this board.
				await save(addBoard(store.get()));
				store.update(addBoard);
			};
			// Two open boards can confirm at once; each write includes the last one.
			pendingSave = pendingSave ? pendingSave.catch(() => {}).then(remember) : remember();
			return pendingSave;
		},
	} : undefined;
}
