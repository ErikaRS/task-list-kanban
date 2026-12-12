<script lang="ts">
	import type { App } from "obsidian";
	import type { TaskActions } from "../tasks/actions";
	import type { SourceBlockNode } from "../tasks/source_block";
	import type { Task } from "../tasks/task";
	import type { BoardColumn } from "../tasks/task_reading";
	import TaskSourceRow from "./TaskSourceRow.svelte";

	export let app: App;
	export let task: Task;
	/** Omitted, rows render read-only (embedded boards, SPEC 0057). */
	export let taskActions: TaskActions | undefined = undefined;
	export let nodes: SourceBlockNode[] = [];
	/** The name of a column a pointer row's chip shows (SPEC 0070). */
	export let columnLabel: (column: BoardColumn) => string = (column) => column;
	export let isSelectionMode = false;
	export let depth = 0;
	/** Rows just closed under Hide completed, fading before they leave (SPEC 0059). */
	export let fadingRowIndexes: ReadonlySet<number> = new Set();
	/** #253: the row index of a freshly inserted subtask that should open its editor. */
	export let autoEditRowIndex: number | undefined = undefined;
	export let onAutoEditHandled: (() => void) | undefined = undefined;
</script>

{#each nodes as node (node.rowIndex)}
	{@const pointer = task.pointerColumn(node.rowIndex)}
	<!-- SPEC 0070: a pointer row stands for a moved subtask, which is interactive only on its own card. -->
	<TaskSourceRow
		{app}
		{task}
		taskActions={pointer ? undefined : taskActions}
		pointerLabel={pointer ? columnLabel(pointer) : undefined}
		{node}
		{isSelectionMode}
		{depth}
		fadingOut={fadingRowIndexes.has(node.rowIndex)}
		autoEdit={node.rowIndex === autoEditRowIndex}
		{onAutoEditHandled}
	>
		{#if node.sourceChildren.length > 0}
			<svelte:self
				{app}
				{task}
				{taskActions}
				nodes={node.sourceChildren}
				{columnLabel}
				{isSelectionMode}
				depth={depth + 1}
				{fadingRowIndexes}
				{autoEditRowIndex}
				{onAutoEditHandled}
			/>
		{/if}
	</TaskSourceRow>
{/each}
