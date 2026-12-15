<script lang="ts">
	import { Menu } from "obsidian";
	import { type ColumnTag, resolveDefaultColumnName } from "../columns/columns";
	import { getBoardContext } from "../board/board_context";
	import type { Task } from "../tasks/task";
	import type { TaskActions } from "../tasks/actions";
	import IconButton from "./icon_button.svelte";

	export let task: Task;
	export let taskActions: TaskActions;
	/** Opens the status picker (SPEC 0063); focus returns to the ⋯ button. */
	export let onChooseStatus: ((returnFocus: HTMLElement) => void) | undefined = undefined;

	const boardContext = getBoardContext();
	$: columnTagTable = $boardContext.columnData.columnTagTable;
	$: doneColumnName = $boardContext.doneColumnName;

	function showMenu(e: MouseEvent) {
		const menu = new Menu();

		// The ⋯ IconButton is a div with role="button", not a <button>, so take the
		// element the listener is on rather than searching for a <button> ancestor.
		const target = e.currentTarget instanceof HTMLElement ? e.currentTarget : undefined;
		if (!target) {
			return;
		}

		const boundingRect = target.getBoundingClientRect();
		const y = boundingRect.top + boundingRect.height / 2;
		const x = boundingRect.left + boundingRect.width / 2;

		menu.addItem((i) => {
			i.setTitle(`Go to file`).onClick(() =>
				taskActions.viewFile(task.id),
			);
		});

		if (onChooseStatus) {
			const choose = onChooseStatus;
			menu.addItem((i) => {
				// After the menu has closed and returned focus, so the picker keeps it.
				i.setTitle(`Choose status…`).onClick(() => {
					window.setTimeout(() => choose(target), 0);
				});
			});
		}

		menu.addSeparator();

		for (const [tag, label] of Object.entries(columnTagTable)) {
			menu.addItem((i) => {
				i.setTitle(`Move to ${label}`).onClick(() =>
					taskActions.changeColumn(task.id, tag as ColumnTag),
				);
				if (task.column === tag) {
					i.setDisabled(true);
				}
			});
		}

		menu.addItem((i) => {
			i.setTitle(`Move to ${resolveDefaultColumnName("done", undefined, doneColumnName)}`).onClick(() =>
				taskActions.markDone(task.id),
			);
			if (task.done) {
				i.setDisabled(true);
			}
		});

		menu.addSeparator();

		menu.addItem((i) => {
			i.setTitle(`Duplicate task`).onClick(() =>
				taskActions.duplicateTask(task.id),
			);
		});

		menu.addItem((i) => {
			if (task.isCancelled) {
				i.setTitle(`Restore task`).onClick(() =>
					taskActions.restoreTasks([task.id]),
				);
			} else {
				i.setTitle(`Cancel task`).onClick(() =>
					taskActions.cancelTasks([task.id]),
				);
			}
		});

		menu.addItem((i) => {
			i.setTitle(`Archive task`).onClick(() =>
				taskActions.archiveTasks([task.id]),
			);
		});

		menu.addItem((i) => {
			i.setTitle(`Delete task`).onClick(() =>
				taskActions.deleteTask(task.id),
			);
		});

		menu.showAtPosition({ x, y });
	}
</script>

<IconButton icon="lucide-more-vertical" on:click={showMenu} />
