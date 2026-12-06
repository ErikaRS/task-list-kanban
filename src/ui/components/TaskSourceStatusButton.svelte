<script lang="ts">
	import { Notice, Platform } from "obsidian";
	import type { TaskActions } from "../tasks/actions";
	import type { SourceTaskNode } from "../tasks/source_block";
	import type { Task } from "../tasks/task";
	import TaskStatusMarker from "./TaskStatusMarker.svelte";
	import { openStatusPicker, statusPickerGesture, MOBILE_NAV_BAR_PX } from "./status_picker";
	import { mobileVisibleBottom } from "../mobile_visible_area";

	export let task: Task;
	export let taskActions: TaskActions;
	export let node: SourceTaskNode;

	$: isDone = task.isSourceTaskStatusDone(node.status);
	$: isIgnored = node.taskVisibility === "ignored";
	$: isChecked = isDone || isIgnored;
	$: displayStatusIsCustom = node.status !== " ";

	let buttonEl: HTMLButtonElement;
	const label = "Advance subtask status";

	function reportFailure(error: unknown) {
		new Notice(`Could not change subtask status: ${error instanceof Error ? error.message : String(error)}`);
	}

	// SPEC 0063: right-click or long-press picks any status in one step.
	function openPicker() {
		const ownerWindow = buttonEl.ownerDocument.defaultView ?? window;
		const content = node.content.trim();
		const title = content.length > 60 ? `${content.slice(0, 59)}…` : content;
		openStatusPicker({
			anchor: buttonEl,
			sections: taskActions.getStatusChoices([task.id]),
			currentMarker: node.status,
			label: `Choose status for subtask ${title}`,
			onPick: (marker) => {
				taskActions.setSourceTaskStatus(task.id, node.rowIndex, marker).catch(reportFailure);
			},
			getVisibleBottom: Platform.isMobile
				? () => Math.min(mobileVisibleBottom(buttonEl, ownerWindow), ownerWindow.innerHeight - MOBILE_NAV_BAR_PX)
				: undefined,
		});
	}

	// Advances status in every card-action mode, including Select (SPEC 0056).
	// Failures (for example a stale source span) surface instead of vanishing.
	function toggleStatus() {
		taskActions.toggleSourceTaskStatus(task.id, node.rowIndex).catch(reportFailure);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			toggleStatus();
		}
	}
</script>

<button
	class="icon-button source-row-status status-picker-trigger"
	class:is-done={isDone}
	class:usesStatusMarker={displayStatusIsCustom}
	role="checkbox"
	aria-label={label}
	aria-checked={isChecked}
	title={Platform.isMobile ? undefined : `${label} · Right-click to choose status`}
	data-touch-drag="ignore"
	bind:this={buttonEl}
	use:statusPickerGesture={{ open: openPicker }}
	on:click|stopPropagation={toggleStatus}
	on:keydown|stopPropagation={handleKeydown}
>
	<TaskStatusMarker status={node.status} {isDone} size={16} />
</button>

<style lang="scss">
	.icon-button.source-row-status {
		display: flex;
		justify-content: center;
		align-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		border: none;
		background: transparent;
		cursor: pointer;
		border-radius: var(--radius-s);
		box-shadow: none;
		overflow: visible;

		&:hover,
		&:active {
			background: transparent;
			box-shadow: none;
		}

		&:disabled {
			cursor: default;
			opacity: 0.35;
		}

		&.usesStatusMarker {
			color: var(--text-normal);
		}

		&.is-done :global(svg) {
			color: var(--interactive-accent);
		}
	}
</style>
