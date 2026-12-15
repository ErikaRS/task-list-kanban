import { Modal, Notice, type App } from "obsidian";
import type { SubtaskDeleteConfirmation } from "../settings/subtask_delete_confirmation";

export class ConfirmDeleteSubtaskModal extends Modal {
	private dismissed = false;

	constructor(
		app: App,
		private readonly subtaskText: string,
		private readonly onConfirm: () => Promise<void>,
		private readonly deleteConfirmation: SubtaskDeleteConfirmation | undefined,
		private readonly onError: (error: unknown) => void,
	) {
		super(app);
	}

	onOpen() {
		this.contentEl.addClass("task-list-kanban-confirm-modal");
		this.contentEl.createEl("h2", { text: "Delete subtask?" });
		this.contentEl.createEl("p", {
			text: `Are you sure you want to delete "${this.subtaskText}" and all its nested items? This action cannot be undone.`,
		});
		let skipCheckbox: HTMLInputElement | undefined;
		if (this.deleteConfirmation) {
			const label = this.contentEl.createEl("label", { cls: "subtask-delete-preference" });
			skipCheckbox = label.createEl("input", { type: "checkbox", cls: "subtask-delete-checkbox" });
			label.createSpan({ text: "Don't ask again for this board" });
		}

		const actions = this.contentEl.createDiv({ cls: "confirm-modal-actions" });
		const cancelButton = actions.createEl("button", { text: "Cancel" });
		cancelButton.addEventListener("click", () => this.close());

		const deleteButton = actions.createEl("button", { text: "Delete", cls: "mod-warning" });
		deleteButton.addEventListener("click", () => {
			void (async () => {
				deleteButton.disabled = cancelButton.disabled = true;
				if (skipCheckbox) skipCheckbox.disabled = true;
				try {
					if (skipCheckbox?.checked && this.deleteConfirmation) {
						try {
							await this.deleteConfirmation.skip();
						} catch {
							new Notice("Could not save subtask delete confirmation preference. Nothing was deleted. Please try again.");
							return;
						}
					}
					if (this.dismissed) return;
					await this.onConfirm();
					this.close();
				} catch (error) {
					this.onError(error);
				} finally {
					deleteButton.disabled = cancelButton.disabled = false;
					if (skipCheckbox) skipCheckbox.disabled = false;
				}
			})();
		});
		window.requestAnimationFrame(() => cancelButton.focus());
	}

	onClose() {
		this.dismissed = true;
		this.contentEl.empty();
	}
}
