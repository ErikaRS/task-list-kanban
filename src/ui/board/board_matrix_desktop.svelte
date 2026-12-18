<!--
	The board's Table layout. Shared by the full board (main.svelte) and the
	read-only embedded board (SPEC 0057): without `taskActions` every header
	and cell renders read-only, and `onOpenCard` is the cards' only action.
-->
<script lang="ts">
	import type { BoardMatrix } from "./board_matrix";
	import { getBoardContext } from "./board_context";
	import DesktopMatrixGrid from "./DesktopMatrixGrid.svelte";
	import DesktopAxisHeader from "./DesktopAxisHeader.svelte";
	import BoardCell from "./BoardCell.svelte";
	import { deriveDesktopMatrixProjection } from "./desktop_matrix_projection";

	export let matrix: BoardMatrix;
	/** Card width in px, after the narrow-window clamp. */
	export let cardWidth = 300;
	export let taskCountLabel = "";
	/** TTB/BTT: groups are visual columns and semantic columns are visual rows. */
	export let isVerticalFlow = false;

	export let viewportWidth = 0;
	export let fillViewport = true;
	/** Out: Fill only, whether every expanded column fits at card width. */
	export let fits = false;
	export let summaryHeight = 0;

	const boardContext = getBoardContext();

	$: projection = deriveDesktopMatrixProjection(matrix, isVerticalFlow);
	$: tasksByPrimary = Object.fromEntries(matrix.primaryAxis.map(bucket => [
		bucket.id, Object.values(matrix.cells[bucket.id] || {}).flatMap(cell => cell.tasks),
	]));
	$: tasksBySecondary = Object.fromEntries(matrix.secondaryAxis.map(bucket => [
		bucket.id, matrix.primaryAxis.flatMap(primary => matrix.cells[primary.id]?.[bucket.id]?.tasks ?? []),
	]));
</script>

<DesktopMatrixGrid visualColumns={projection.visualColumns} visualRows={projection.visualRows}
	showColumnHeaders={projection.showColumnHeaders} showRowHeaders={projection.showRowHeaders}
	{cardWidth} columnSizing={$boardContext.columnSizing} {viewportWidth} {taskCountLabel} {fillViewport} bind:summaryHeight bind:fits>
	<svelte:fragment slot="summary-action"><slot name="summary-action" /></svelte:fragment>
	<svelte:fragment slot="summary-tools">
		{#if $boardContext.taskActions}<slot name="summary-tools" />{/if}
	</svelte:fragment>
	<svelte:fragment slot="column-decoration" let:bucket>
		{#if bucket.kind === "column"}
			<div class="category-accent" style:--category-color={bucket.meta?.color}></div>
		{/if}
	</svelte:fragment>
	<svelte:fragment slot="header" let:bucket let:role>
		<DesktopAxisHeader {bucket} {role} tasks={bucket.kind === "column"
			? tasksByPrimary[bucket.id] ?? [] : tasksBySecondary[bucket.id] ?? []} />
	</svelte:fragment>
	<svelte:fragment slot="cell" let:visualColumn let:visualRow let:fill let:cardsPerRow>
		{@const { cell, primaryBucket, secondaryBucket } = projection.getCell(visualColumn, visualRow)}
		<BoardCell
			{cell}
			primaryTasks={tasksByPrimary[primaryBucket.id] ?? []}
			secondaryAxisBucket={secondaryBucket}
			primaryAxisLabel={primaryBucket.label}
			isVerticalFlow={projection.cellVerticalFlow}
			isCollapsed={primaryBucket.collapsed}
			accentColor={primaryBucket.meta?.color}
			{fill}
			{cardsPerRow}
		/>
	</svelte:fragment>
</DesktopMatrixGrid>

<style>
	/* Semantic decoration fills the shared frame, independently of sticky content. */
	.category-accent {
		height: 6px;
		background-color: var(--category-color, var(--background-modifier-border-hover));
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-normal) 10%, transparent);
	}
</style>
