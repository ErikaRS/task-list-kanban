import type { GlobalSettings, GlobalSettingsStore } from "./global_settings";

export const SUBTASK_DELETE_CONFIRMATION = Symbol("subtask-delete-confirmation");

export interface SubtaskDeleteConfirmation {
	isRequired(): boolean;
	setRequired(required: boolean): Promise<void>;
}

export function createSubtaskDeleteConfirmation(
	store: GlobalSettingsStore,
	save: (settings: GlobalSettings) => Promise<void>,
): SubtaskDeleteConfirmation {
	return {
		isRequired: () => store.get().confirmBeforeDeletingSubtasks !== false,
		async setRequired(required) {
			const value = required ? undefined : false;
			// Publish only after saving: a failed save must keep prompts enabled
			// in other open boards, too. Preserve unrelated in-memory updates.
			await save({ ...store.get(), confirmBeforeDeletingSubtasks: value });
			store.update(settings => ({ ...settings, confirmBeforeDeletingSubtasks: value }));
		},
	};
}
