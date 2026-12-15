import { Notice, type App } from "obsidian";
import type { BoardMatrix } from "../board/board_matrix";
import type { TaskActions } from "../tasks/actions";
import type { GroupSource } from "../tasks/task_grouping";
import type { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { getPropertyWriteAdapter } from "../../parsing/properties/write";
import { getToday } from "../filters/date_filter";
import { ConfirmModal } from "../settings/confirm_modal";
import {
	getReschedulableDateKey,
	getReschedulableOverdueTasks,
} from "../tasks/reschedule_overdue";
import {
	getVisibleBoardTasks,
	getVisibleSelectedTaskIds,
} from "./board_command_targets";

export interface BoardBulkCommandsHost {
	readonly app: App;
	readonly taskActions: TaskActions;
	getActiveMatrix(): BoardMatrix;
	getSelectedTaskIds(): Map<string, boolean>;
	isDashboardOpen(): boolean;
	getPropertySchemaOption(): PropertySchemaOption;
	getGroupSource(): GroupSource | undefined;
	clearTaskIdSelections(ids: string[]): void;
}

export interface BoardBulkCommands {
	getSelectedCommandTaskIds(): string[];
	hasVisibleSelectedCards(): boolean;
	markSelectedCardsDone(): Promise<boolean>;
	archiveSelectedCards(): Promise<boolean>;
	cancelSelectedCards(): Promise<boolean>;
	duplicateSelectedCards(): Promise<boolean>;
	deleteSelectedCardsCommand(): Promise<boolean>;
	hasReschedulableOverdueTasks(): boolean;
	rescheduleOverdueTasks(): boolean;
}

/**
 * Selected-card bulk actions and overdue-task rescheduling commands shared
 * between the board toolbar and Obsidian command palette callbacks.
 */
export function createBoardBulkCommands(host: BoardBulkCommandsHost): BoardBulkCommands {
	function getSelectedCommandTaskIds(): string[] {
		return getVisibleSelectedTaskIds(
			host.getActiveMatrix(),
			host.getSelectedTaskIds(),
			host.isDashboardOpen(),
		);
	}

	async function runSelectedCardsAction(
		action: (ids: string[]) => Promise<void>,
	): Promise<boolean> {
		const ids = getSelectedCommandTaskIds();
		if (ids.length === 0) {
			return false;
		}
		await action(ids);
		host.clearTaskIdSelections(ids);
		return true;
	}

	async function deleteSelectedCards(ids: string[]): Promise<boolean> {
		try {
			await host.taskActions.deleteTasks(ids);
			host.clearTaskIdSelections(ids);
			return true;
		} catch (error) {
			console.error("Failed to delete selected cards", error);
			new Notice("Failed to delete selected cards.");
			return false;
		}
	}

	function getReschedulableTaskIds(): string[] {
		if (getPropertyWriteAdapter(host.getPropertySchemaOption()) === null) {
			return [];
		}
		return getReschedulableOverdueTasks(
			getVisibleBoardTasks(host.getActiveMatrix(), host.isDashboardOpen()),
			host.getGroupSource(),
			getToday(),
		).map((task) => task.id);
	}

	return {
		getSelectedCommandTaskIds,

		hasVisibleSelectedCards() {
			return getSelectedCommandTaskIds().length > 0;
		},

		markSelectedCardsDone() {
			return runSelectedCardsAction((ids) => host.taskActions.moveTasksToColumn(ids, "done"));
		},

		archiveSelectedCards() {
			return runSelectedCardsAction((ids) => host.taskActions.archiveTasks(ids));
		},

		cancelSelectedCards() {
			return runSelectedCardsAction((ids) => host.taskActions.cancelTasks(ids));
		},

		async duplicateSelectedCards() {
			const ids = getSelectedCommandTaskIds();
			if (ids.length === 0) {
				return false;
			}
			try {
				await host.taskActions.duplicateTasks(ids);
				host.clearTaskIdSelections(ids);
				return true;
			} catch (error) {
				console.error("Failed to duplicate selected cards", error);
				new Notice("Failed to duplicate selected cards.");
				return false;
			}
		},

		async deleteSelectedCardsCommand() {
			const ids = getSelectedCommandTaskIds();
			if (ids.length === 0) {
				return false;
			}
			if (ids.length === 1) {
				return deleteSelectedCards(ids);
			}
			new ConfirmModal(host.app, {
				title: "Delete selected cards?",
				body: `Delete ${ids.length} selected cards from their source files.`,
				note: "This removes each selected card's owned source block.",
				confirmText: "Delete cards",
				onConfirm: async () => {
					await deleteSelectedCards(ids);
				},
			}).open();
			return true;
		},

		hasReschedulableOverdueTasks() {
			return getReschedulableTaskIds().length > 0;
		},

		rescheduleOverdueTasks() {
			const key = getReschedulableDateKey(host.getGroupSource());
			const count = getReschedulableTaskIds().length;
			if (key === null || count === 0) {
				return false;
			}
			const taskNoun = count === 1 ? "task" : "tasks";
			const todayValue = getToday().toISOString().slice(0, 10);
			new ConfirmModal(host.app, {
				title: `Reschedule ${count} overdue ${taskNoun} to today?`,
				body: `Their ${key} date will be set to ${todayValue}.`,
				note: "Other dates and task text are unchanged.",
				confirmText: "Reschedule",
				onConfirm: async () => {
					// Recompute so a task that changed while the modal was open is
					// not written with a stale view of the board.
					const ids = getReschedulableTaskIds();
					if (ids.length === 0) return;
					await host.taskActions.updateSwimlaneProperty(ids, key, getToday());
					new Notice(`Rescheduled ${ids.length} ${ids.length === 1 ? "task" : "tasks"} to today`);
				},
			}).open();
			return true;
		},
	};
}
