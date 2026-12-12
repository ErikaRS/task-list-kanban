<script lang="ts">
	import type { App } from "obsidian";
	import type { TaskActions } from "../tasks/actions";
	import type { SourceBlockNode } from "../tasks/source_block";
	import type { Task } from "../tasks/task";
	import TaskSourceRow from "./TaskSourceRow.svelte";

	export let app: App;
	export let task: Task;
	/** Omitted, rows render read-only (embedded boards, SPEC 0057). */
	export let taskActions: TaskActions | undefined = undefined;
	export let nodes: SourceBlockNode[] = [];
	/** SPEC 0069: for subtask rows moved to their own column, rowIndex → column label. */
	export let movedRowLabels: ReadonlyMap<number, string> = new Map();
	/** SPEC 0069: the board column these rows are shown in, for subtask drags. */
	export let dragColumn: string | undefined = undefined;
	export let isSelectionMode = false;
	export let depth = 0;
	/** Rows just closed under Hide completed, fading before they leave (SPEC 0059). */
	export let fadingRowIndexes: ReadonlySet<number> = new Set();
	/** #253: the row index of a freshly inserted subtask that should open its editor. */
	export let autoEditRowIndex: number | undefined = undefined;
	export let onAutoEditHandled: (() => void) | undefined = undefined;
</script>

{#each nodes as node (node.rowIndex)}
	<TaskSourceRow
		{app}
		{task}
		{taskActions}
		{node}
		movedLabel={movedRowLabels.get(node.rowIndex)}
		{dragColumn}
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
				{movedRowLabels}
				{dragColumn}
				{isSelectionMode}
				depth={depth + 1}
				{fadingRowIndexes}
				{autoEditRowIndex}
				{onAutoEditHandled}
			/>
		{/if}
	</TaskSourceRow>
{/each}
