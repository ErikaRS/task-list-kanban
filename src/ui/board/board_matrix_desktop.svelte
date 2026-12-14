<!--
	The board's Table layout. Shared by the full board (main.svelte) and the
	read-only embedded board (SPEC 0057): without `taskActions` every header
	and cell renders read-only, and `onOpenCard` is the cards' only action.
-->
<script lang="ts">
	import type { App } from "obsidian";
	import type { NewTaskTarget } from "../tasks/actions";
	import type { Readable } from "svelte/store";
	import type { BoardMatrix, PrimaryBucketId } from "./board_matrix";
	import type {
		ColumnTagTable,
		ColumnColourTable,
		ColumnMatchTagTable,
		ColumnSubtitleTable,
	} from "../columns/columns";
	import type { TaskActions } from "../tasks/actions";
	import DesktopMatrixGrid from "./DesktopMatrixGrid.svelte";
	import DesktopAxisHeader from "./DesktopAxisHeader.svelte";
	import BoardCell from "./BoardCell.svelte";
	import type { TaskColorSettings } from "./task_colors";
	import type { QuickActionSettings } from "../tasks/quick_action";
	import { PropertyDisplayMode } from "../settings/settings_store";
	import { PropertySchemaOption } from "../../parsing/properties/property_schema";
	import type { ManualOrderStore } from "../tasks/manual_order";
	import type { CardActionMode } from "../selection/card_action_mode";
	import type { ColumnTag } from "../columns/columns";
	import type { ColumnSizing } from "../settings/settings_store";

	import { deriveDesktopMatrixProjection } from "./desktop_matrix_projection";

	export let app: App;
	export let taskColors: TaskColorSettings | undefined = undefined;
	export let quickAction: QuickActionSettings | undefined = undefined;
	export let matrix: BoardMatrix;
	export let taskActions: TaskActions | undefined = undefined;
	/** Read-only boards only: a card click (outside links) opens the board. */
	export let onOpenCard: ((e: MouseEvent | KeyboardEvent) => void) | undefined = undefined;
	export let columnTagTableStore: Readable<ColumnTagTable>;
	export let columnColourTableStore: Readable<ColumnColourTable>;
	export let columnMatchTagTableStore: Readable<ColumnMatchTagTable>;
	export let columnSubtitleTableStore: Readable<ColumnSubtitleTable>;
	export let showFilepath: boolean;
	export let propertyDisplay: PropertyDisplayMode = PropertyDisplayMode.None;
	export let propertySchemaOption: PropertySchemaOption = PropertySchemaOption.None;
	export let consolidateTags: boolean;
	export let excludedTags: string[] = [];
	export let targetTaskFile: NewTaskTarget | null = null;
	export let targetFileIsDefault = false;
	export let onToggleCollapse: (columnId: PrimaryBucketId) => void = () => {};
	export let onToggleGroupCollapse: (groupId: string) => void = () => {};
	export let uncategorizedColumnName: string | undefined = undefined;
	export let doneColumnName: string | undefined = undefined;
	export let cardActionMode: CardActionMode = "done";
	export let workflowColumns: ColumnTag[] = [];
	/** Card width in px, after the narrow-window clamp. */
	export let cardWidth = 300;
	export let columnSizing: ColumnSizing | undefined = undefined;
	export let isManualOrder = false;
	export let manualOrder: ManualOrderStore = {};
	export let reorderEnabled = false;
	export let treatNestedTasksAsSubtasks = false;
	export let taskCountLabel = "";
	/** TTB/BTT: groups are visual columns and semantic columns are visual rows. */
	export let isVerticalFlow = false;

	export let viewportWidth = 0;
	export let fillViewport = true;
	/** Out: Fill only, whether every expanded column fits at card width. */
	export let fits = false;
	export let summaryHeight = 0;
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
	{cardWidth} {columnSizing} {viewportWidth} {taskCountLabel} {fillViewport} bind:summaryHeight bind:fits>
	<svelte:fragment slot="summary-action"><slot name="summary-action" /></svelte:fragment>
	<svelte:fragment slot="column-decoration" let:bucket>
		{#if bucket.kind === "column"}
			<div class="category-accent" style:--category-color={bucket.meta?.color}></div>
		{/if}
	</svelte:fragment>
	<svelte:fragment slot="header" let:bucket let:role>
		<DesktopAxisHeader {bucket} {role} tasks={bucket.kind === "column"
			? tasksByPrimary[bucket.id] ?? [] : tasksBySecondary[bucket.id] ?? []}
			{app}
			{taskActions}
			{columnTagTableStore}
			{columnColourTableStore}
			{columnMatchTagTableStore}
			{columnSubtitleTableStore}
			{onToggleCollapse}
			{onToggleGroupCollapse}
			{excludedTags}
			{propertySchemaOption}
			{quickAction}
			{uncategorizedColumnName}
			{doneColumnName}
			{cardActionMode} />
	</svelte:fragment>
	<svelte:fragment slot="cell" let:visualColumn let:visualRow let:fill let:cardsPerRow>
		{@const { cell, primaryBucket, secondaryBucket } = projection.getCell(visualColumn, visualRow)}
		<BoardCell
			{taskColors}
			{quickAction}
			{app}
			{cell}
			primaryTasks={tasksByPrimary[primaryBucket.id] ?? []}
			secondaryAxisBucket={secondaryBucket}
			primaryAxisLabel={primaryBucket.label}
			{taskActions}
			{columnTagTableStore}
			{showFilepath}
			{propertyDisplay}
			{propertySchemaOption}
			{consolidateTags}
			{excludedTags}
			{treatNestedTasksAsSubtasks}
			isVerticalFlow={projection.cellVerticalFlow}
			{targetTaskFile}
			{targetFileIsDefault}
			{doneColumnName}
			{cardActionMode}
			{workflowColumns}
			isCollapsed={primaryBucket.collapsed}
			accentColor={primaryBucket.meta?.color}
			{isManualOrder}
			manualOrderEntries={manualOrder[secondaryBucket.id]?.[primaryBucket.id]}
			{reorderEnabled}
			{onOpenCard}
			{fill}
			{cardsPerRow}
		/>
	</svelte:fragment>
</DesktopMatrixGrid>

<style>
	/* Semantic decoration fills the shared frame, independently of sticky content. */
	.category-accent {
		height: 6px;
		background: var(--category-color, var(--background-modifier-border-hover));
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-normal) 10%, transparent);
	}
</style>
