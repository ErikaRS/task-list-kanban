<!-- SPEC 0069: two or more detached subtasks of one parent card render as a
     single card in their column: a parent hint over the parent's rows. Rows
     are the parent's own block, so status, editing, reorder, delete, and
     onto-column drags keep working; without `taskActions` rows render
     read-only (embedded boards, SPEC 0057). -->
<script lang="ts">
	import type { App } from "obsidian";
	import type { TaskActions } from "../tasks/actions";
	import type { SourceBlockNode } from "../tasks/source_block";
	import type { Task } from "../tasks/task";
	import TaskSourceRows from "../components/TaskSourceRows.svelte";

	export let app: App;
	export let parentTask: Task;
	export let rows: SourceBlockNode[];
	/** The board column this group card is shown in, for subtask drags (SPEC 0069). */
	export let column: string;
	/** Omitted, rows render read-only (embedded boards, SPEC 0057). */
	export let taskActions: TaskActions | undefined = undefined;

	function openParentTask(e: MouseEvent | KeyboardEvent) {
		if (taskActions) taskActions.viewFile(parentTask.id, e);
	}
</script>

<div class="subtask-group-card" role="group">
	<button
		type="button"
		class="group-parent-hint"
		disabled={!taskActions}
		title={parentTask.content}
		on:click|stopPropagation={openParentTask}
	>
		<span class="parent-hint-glyph" aria-hidden="true">↳</span>
		<span class="parent-hint-name">{parentTask.content}</span>
	</button>
	<TaskSourceRows
		{app}
		task={parentTask}
		{taskActions}
		nodes={rows}
		movedRowLabels={new Map()}
		dragColumn={column}
		isSelectionMode={false}
		depth={0}
	/>
</div>

<style lang="scss">
	.subtask-group-card {
		background: var(--background-primary);
		border-radius: var(--radius-s);
		border: var(--border-width) solid var(--background-modifier-border);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
		padding: var(--size-4-2);
		padding-top: var(--size-2-2);
		min-width: 0;
	}

	.group-parent-hint {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		min-width: 0;
		margin-bottom: 4px;
		padding: 2px 4px;
		border: 0;
		border-radius: var(--radius-s);
		background: transparent;
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		text-align: left;
		cursor: pointer;

		&:disabled {
			cursor: default;
		}

		&:not(:disabled):hover {
			background: var(--background-modifier-hover);
			color: var(--text-normal);
		}

		&:focus-visible {
			outline: 2px solid var(--background-modifier-border-focus);
			outline-offset: 1px;
		}

		.parent-hint-glyph {
			flex: none;
			color: var(--interactive-accent);
			font-weight: 600;
		}

		.parent-hint-name {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
	}
</style>
