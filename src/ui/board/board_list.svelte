<!--
	The board's List layout (SPEC 0055). Shared by the full board and the
	read-only embedded board (SPEC 0057): without `taskActions` every header
	and cell renders read-only, and `onOpenCard` is the cards' only action.
-->
<script lang="ts">
	import type { App } from "obsidian";
	import type { NewTaskTarget } from "../tasks/actions";
	import type { Readable } from "svelte/store";
	import { getBoardCell, type AxisBucket, type BoardMatrix, type PrimaryBucketId } from "./board_matrix";
	import type {
		ColumnTagTable,
		ColumnColourTable,
		ColumnMatchTagTable,
		ColumnSubtitleTable,
	} from "../columns/columns";
	import type { TaskActions } from "../tasks/actions";
	import ColumnHeader from "../components/ColumnHeader.svelte";
	import BoardCell from "./BoardCell.svelte";
	import type { TaskColorSettings } from "./task_colors";
	import type { QuickActionSettings } from "../tasks/quick_action";
	import { PropertyDisplayMode } from "../settings/settings_store";
	import { PropertySchemaOption } from "../../parsing/properties/property_schema";
	import type { ManualOrderStore } from "../tasks/manual_order";
	import type { CardActionMode } from "../selection/card_action_mode";
	import type { ColumnTag } from "../columns/columns";
	import ListSectionHeader from "./ListSectionHeader.svelte";
	import type { ColumnSizing } from "../settings/settings_store";
	import { getBoardTaskCount } from "../board_counts";
	import {
		deriveListHierarchyMode,
		getListCellTaskCount,
		getPrimaryBucketTasks,
		getSecondaryBucketTasks,
		hasVisibleListGroupHeaders,
		listCellKey,
		resolveListCellFold,
	} from "./list_layout";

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
	export let isManualOrder = false;
	export let manualOrder: ManualOrderStore = {};
	export let reorderEnabled = false;
	export let treatNestedTasksAsSubtasks = false;
	export let taskCountLabel = "";
	export let isVerticalFlow = false;
	/** Platform mobile uses the floating add action; desktop List uses the inline composer (SPEC 0055). */
	export let mobileCreation = true;
	/** Table-only (SPEC 0066); arrives with boardDisplayProps and is ignored here. */
	export const columnSizing: ColumnSizing | undefined = undefined;
	/** List-only single-cell folds (SPEC 0055); see listCellKey(). */
	export let collapsedCells: string[] = [];
	export let onToggleCellCollapse: (primaryId: PrimaryBucketId, secondaryId: string) => void = () => {};

	$: tasksByPrimary = Object.fromEntries(
		matrix.primaryAxis.map((bucket) => [bucket.id, getPrimaryBucketTasks(matrix, bucket.id)]),
	);

	$: showGroupLabels = hasVisibleListGroupHeaders(matrix);
	$: hierarchyMode = deriveListHierarchyMode(matrix, isVerticalFlow);
	$: groupDominant = hierarchyMode === "group-dominant";
	$: foldedCells = new Set(collapsedCells);
	// Inner headers fold one cell; the inner axis's board-wide fold is ignored.
	$: isCellFolded = (pBucket: AxisBucket<PrimaryBucketId>, sBucket: AxisBucket) => resolveListCellFold(hierarchyMode, {
		columnCollapsed: pBucket.collapsed,
		groupCollapsed: sBucket.collapsed,
		cellCollapsed: showGroupLabels && (getBoardCell(matrix, pBucket.id, sBucket.id).collapsed
			?? foldedCells.has(listCellKey(sBucket.id, pBucket.id))),
	}).cellCollapsed;
	const cellToggleLabel = (folded: boolean, inner: string, outer: string) =>
		`${folded ? "Expand" : "Collapse"} ${inner} in ${outer}`;
	$: tasksBySecondary = Object.fromEntries(
		matrix.secondaryAxis.map((bucket) => [bucket.id, getSecondaryBucketTasks(matrix, bucket.id)]),
	);
	function isCollapsibleGroup(bucket: import("./board_matrix").AxisBucket) {
		return bucket.meta?.source?.kind !== "none" && bucket.meta?.source !== undefined;
	}

	function setStickyOffset(node: HTMLElement) {
		const section = node.closest<HTMLElement>(".mobile-outer-section");
		const update = () =>
			section?.style.setProperty("--mobile-outer-header-height", `${node.offsetHeight}px`);
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
	}
</script>

<div class="mobile-board-list">
	{#if taskCountLabel}
		<div class="mobile-task-summary">
			<slot name="summary-action" />
			<span class="mobile-task-count" aria-live="polite">{taskCountLabel}</span>
		</div>
	{/if}
	{#if !groupDominant}
		{#each matrix.primaryAxis as pBucket (pBucket.id)}
			<section class="mobile-outer-section mobile-column" style:--column-color={pBucket.meta?.color}>
				<header class="mobile-outer-header mobile-column-header" use:setStickyOffset>
				<ColumnHeader
					column={pBucket.id}
					tasks={tasksByPrimary[pBucket.id] ?? []}
					{taskActions}
					{columnTagTableStore}
					{columnColourTableStore}
					{columnMatchTagTableStore}
					{columnSubtitleTableStore}
					isCollapsed={pBucket.collapsed}
					onToggleCollapse={() => onToggleCollapse(pBucket.id)}
					{uncategorizedColumnName}
					{doneColumnName}
					{cardActionMode}
					{propertySchemaOption}
					{quickAction}
					compactMobileHeader={true}
					headingId={`mobile-column-${pBucket.id}`}
				/>
			</header>

			{#if !pBucket.collapsed}
				{#each matrix.secondaryAxis as sBucket (sBucket.id)}
					<div class="mobile-cell" class:compact-empty={getBoardCell(matrix, pBucket.id, sBucket.id).isEmpty}
						class:cell-folded={isCellFolded(pBucket, sBucket)}>
						{#if showGroupLabels}
							<ListSectionHeader
								bucket={sBucket}
								count={getListCellTaskCount(matrix, pBucket.id, sBucket.id)}
								headingLevel={3}
								className="mobile-inner-header mobile-group-label"
								collapsible={true}
								isCollapsed={isCellFolded(pBucket, sBucket)}
								onToggleCollapse={() => onToggleCellCollapse(pBucket.id, sBucket.id)}
								toggleLabel={cellToggleLabel(isCellFolded(pBucket, sBucket), sBucket.label, pBucket.label)}
								{app}
								{taskActions}
								{excludedTags}
								{propertySchemaOption}
								column={pBucket.id}
							/>
						{/if}
						{#if !isCellFolded(pBucket, sBucket)}
							<BoardCell
							{taskColors}
							{quickAction}
							{app}
							cell={getBoardCell(matrix, pBucket.id, sBucket.id)}
							primaryTasks={tasksByPrimary[pBucket.id] ?? []}
							secondaryAxisBucket={sBucket}
							primaryAxisLabel={pBucket.label}
							{taskActions}
							{columnTagTableStore}
							{showFilepath}
							{propertyDisplay}
							{propertySchemaOption}
							{consolidateTags}
							{excludedTags}
							{treatNestedTasksAsSubtasks}
							isVerticalFlow={false}
							{targetTaskFile}
							{targetFileIsDefault}
							{doneColumnName}
							{cardActionMode}
							{workflowColumns}
							accentColor={pBucket.meta?.color}
							{isManualOrder}
							manualOrderEntries={manualOrder[sBucket.id]?.[pBucket.id]}
							{reorderEnabled}
							isCompactEmpty={true}
								{mobileCreation}
								{onOpenCard}
							/>
						{/if}
					</div>
				{/each}
			{/if}
			</section>
		{/each}
	{:else}
		{#each matrix.secondaryAxis as sBucket (sBucket.id)}
			<section class="mobile-outer-section mobile-group">
				<header class="mobile-outer-header mobile-group-header" use:setStickyOffset>
					<ListSectionHeader
						bucket={sBucket}
						count={getBoardTaskCount(tasksBySecondary[sBucket.id] ?? [])}
						headingLevel={2}
						className="mobile-outer-heading"
						collapsible={isCollapsibleGroup(sBucket)}
						isCollapsed={sBucket.collapsed}
						onToggleCollapse={() => onToggleGroupCollapse(sBucket.id)}
						{app}
						{taskActions}
						{excludedTags}
						{propertySchemaOption}
					/>
				</header>
				{#if !sBucket.collapsed}
					{#each matrix.primaryAxis as pBucket (pBucket.id)}
					<div class="mobile-cell mobile-group-cell" class:compact-empty={getBoardCell(matrix, pBucket.id, sBucket.id).isEmpty}
						class:cell-folded={isCellFolded(pBucket, sBucket)} style:--column-color={pBucket.meta?.color}>
						<header class="mobile-inner-header mobile-cell-column-header">
							<ColumnHeader
								column={pBucket.id}
								tasks={tasksByPrimary[pBucket.id] ?? []}
								{taskActions}
								{columnTagTableStore}
								{columnColourTableStore}
								{columnMatchTagTableStore}
								{columnSubtitleTableStore}
								isCollapsed={isCellFolded(pBucket, sBucket)}
								onToggleCollapse={() => onToggleCellCollapse(pBucket.id, sBucket.id)}
								collapseLabel={cellToggleLabel(isCellFolded(pBucket, sBucket), pBucket.label, sBucket.label)}
								{uncategorizedColumnName}
								{doneColumnName}
								{cardActionMode}
								{propertySchemaOption}
								{quickAction}
								taskCountOverride={getListCellTaskCount(matrix, pBucket.id, sBucket.id)}
								compactMobileHeader={true}
								headingId={`mobile-cell-${sBucket.id}-${pBucket.id}`}
								headingLevel={3}
							/>
						</header>
						{#if !isCellFolded(pBucket, sBucket)}
							<BoardCell
								{taskColors}
								{quickAction}
								{app}
								cell={getBoardCell(matrix, pBucket.id, sBucket.id)}
								primaryTasks={tasksByPrimary[pBucket.id] ?? []}
								secondaryAxisBucket={sBucket}
								primaryAxisLabel={pBucket.label}
								{taskActions}
								{columnTagTableStore}
								{showFilepath}
								{propertyDisplay}
								{propertySchemaOption}
								{consolidateTags}
								{excludedTags}
								{treatNestedTasksAsSubtasks}
								isVerticalFlow={false}
								{targetTaskFile}
								{targetFileIsDefault}
								{doneColumnName}
								{cardActionMode}
								{workflowColumns}
								accentColor={pBucket.meta?.color}
								{isManualOrder}
								manualOrderEntries={manualOrder[sBucket.id]?.[pBucket.id]}
								{reorderEnabled}
								isCompactEmpty={true}
								{mobileCreation}
								{onOpenCard}
							/>
						{/if}
					</div>
					{/each}
				{/if}
			</section>
		{/each}
	{/if}
</div>

<style lang="scss">
	.mobile-board-list {
		display: flex;
		flex-direction: column;
		gap: var(--size-4-4);
		width: 100%;
		padding-bottom: var(--size-4-4);
	}

	.mobile-outer-section {
		min-width: 0;
		border: var(--border-width) solid var(--background-modifier-border);
		border-radius: var(--radius-m);
		background: var(--background-primary);
		box-shadow: var(--shadow-s);
	}

	.mobile-task-summary {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 var(--size-4-2);
	}

	.mobile-task-count {
		color: var(--text-muted);
		font-size: var(--font-ui-small);
	}

	.mobile-outer-header {
		// ColumnHeader's accent strip intentionally bleeds into its wrapper.
		// Keep that bleed equal to the mobile wrapper padding so the visible
		// strip reaches the scroll edge exactly when sticky positioning starts.
		--column-header-x-padding-override: var(--size-4-3);
		--column-header-y-padding-override: var(--size-4-2);
		position: sticky;
		top: 0;
		z-index: 4;
		padding: var(--size-4-2) var(--size-4-3);
		background: color-mix(in srgb, var(--background-secondary) 72%, var(--background-primary));
		border-bottom: var(--border-width) solid var(--background-modifier-border);
	}

	.mobile-group-header {
		display: flex;
		flex-direction: column;
		gap: var(--size-2-2);

		// Match the outer column header's visual rhythm. Columns get their
		// own colored strip from ColumnHeader; groups deliberately stay neutral.
		&::before {
			content: "";
			display: block;
			width: calc(100% + calc(2 * var(--size-4-3)));
			height: 6px;
			margin: calc(-1 * var(--size-4-2)) calc(-1 * var(--size-4-3)) 0;
			border-radius: 2px;
			background: var(--background-modifier-border-hover);
			box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-normal) 10%, transparent);
		}

		:global(.mobile-outer-heading) {
			margin: 0;
			font-size: var(--font-ui-medium);
			font-weight: var(--font-bold);
			line-height: 1.2;
		}
	}

	.mobile-cell {
		min-width: 0;
		padding: var(--size-4-3);
		background: color-mix(in srgb, var(--background-primary) 88%, var(--background-secondary));

		& + & {
			border-top: var(--border-width) solid var(--background-modifier-border);
		}
	}

	// Global because the column-dominant group label is rendered by
	// ListSectionHeader, which this component's scoped styles cannot reach.
	.mobile-board-list :global(.mobile-inner-header) {
		position: sticky;
		top: var(--mobile-outer-header-height, 0px);
		z-index: 3;
	}

	.mobile-inner-header {
		background: var(--background-primary);
	}

	:global(.mobile-group-label) {
		padding: var(--size-2-2) var(--size-4-2);
		border-left: 3px solid var(--background-modifier-border-hover);
		border-radius: var(--radius-s);
		background: color-mix(in srgb, var(--background-secondary) 60%, var(--background-primary));
		font-weight: var(--font-medium);
	}

	:global(.mobile-section-count) {
		color: var(--text-muted);
		font-size: var(--font-ui-small);
		font-weight: normal;
	}

	.mobile-cell-column-header {
		--column-header-x-padding-override: var(--size-4-3);
		--column-header-y-padding-override: var(--size-4-2);
		// Bleed to the cell edges, but not below: a negative bottom margin
		// pulls the cell's add control up under this sticky header.
		margin: calc(-1 * var(--size-4-3)) calc(-1 * var(--size-4-3)) var(--size-4-2);
		padding: var(--size-4-2) var(--size-4-3);
		border-bottom: var(--border-width) solid var(--background-modifier-border);

		:global(.column-header) {
			gap: var(--size-2-2);
		}

		:global(.column-header::before) {
			height: 6px;
		}

		:global(.column-title-group h3) {
			font-size: var(--font-ui-small);
			font-weight: var(--font-medium);
		}

		:global(.task-count) {
			font-size: var(--font-ui-smaller);
		}
	}

	.mobile-cell > :global(.mobile-group-label) {
		margin: calc(-1 * var(--size-4-3));
		margin-bottom: var(--size-4-2);
		border-bottom: var(--border-width) solid var(--background-modifier-border);
		color: var(--text-muted);
		font-size: var(--font-ui-small);
		z-index: 3;
	}

	// A folded cell is just its header: no band of cell padding beneath it.
	.mobile-cell.cell-folded {
		padding-bottom: 0;

		> :global(.mobile-inner-header) {
			margin-bottom: 0;
		}
	}

	.mobile-cell.compact-empty {
		padding-bottom: var(--size-4-2);

		:global(.tasks-wrapper.compact-empty) {
			gap: 0;
		}

		:global(.file-indicator) {
			display: none;
		}
	}
</style>
