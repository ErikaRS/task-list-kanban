<script lang="ts">
	import { Notice, type App, TFile } from "obsidian";
	import type { NewTaskTarget } from "../tasks/actions";
	import type { AxisBucket, BoardCell, SecondaryBucketId } from "./board_matrix";
	import type { ColumnTag, ColumnTagTable } from "../columns/columns";
	import { deriveCellCreationMetadata } from "./cell_creation";
	import type { TaskActions } from "../tasks/actions";
	import { deriveDropPlan, executeDropPlan } from "./drop_plan";
	import { deriveBoardCellItems, subtaskRowDropFor } from "./subtask_group";
	import type { Task } from "../tasks/task";
	import TaskComponent from "../components/task.svelte";
	import SubtaskGroupCard from "./SubtaskGroupCard.svelte";
	import { resolveTaskAccent, type TaskColorSettings } from "./task_colors";
	import NewTaskControls from "./NewTaskControls.svelte";
	import { isDraggingStore, subtaskDraggingStore } from "../dnd/store";
	import { dropZone, type DropZoneAdapter } from "../dnd/drop_zone";
	import type { CardActionMode } from "../selection/card_action_mode";
	import {
		taskSelectionStore,
		toggleTaskSelection,
		isTaskSelected,
		clearColumnSelections,
	} from "../selection/task_selection_store";
	import type { Readable } from "svelte/store";
	import { PropertyDisplayMode } from "../settings/settings_store";
	import { getPropertyWriteAdapter, PropertySchemaOption } from "../../parsing/properties";
	import {
		computePinnedIds,
		type ManualOrderKey,
	} from "../tasks/manual_order";

	export let app: App;
	export let cell: BoardCell;
	export let primaryTasks: Task[] = [];
	export let secondaryAxisBucket: AxisBucket<SecondaryBucketId>;
	export let primaryAxisLabel: string;
	/**
	 * Omitted, the cell is read-only (embedded boards, SPEC 0057): no
	 * creation controls, drag, or drop, and a card click calls `onOpenCard`.
	 */
	export let taskActions: TaskActions | undefined = undefined;
	export let onOpenCard: (e: MouseEvent | KeyboardEvent) => void = () => {};
	export let columnTagTableStore: Readable<ColumnTagTable>;
	export let showFilepath: boolean;
	export let propertyDisplay: PropertyDisplayMode = PropertyDisplayMode.None;
	export let propertySchemaOption: PropertySchemaOption = PropertySchemaOption.None;
	export let consolidateTags: boolean;
	export let excludedTags: string[] = [];
	export let isVerticalFlow: boolean = false;
	export let targetTaskFile: NewTaskTarget | null = null;
	export let targetFileIsDefault: boolean = false;
	export let doneColumnName: string | undefined = undefined;
	export let cardActionMode: CardActionMode = "done";
	export let workflowColumns: ColumnTag[] = [];
	export let accentColor: string | undefined = undefined;
	export let taskColors: TaskColorSettings | undefined = undefined;
	export let treatNestedTasksAsSubtasks: boolean = false;
	/** SPEC 0068: keep moved subtask rows (with their column hint) in the parent card. */
	export let showMovedSubtaskRows: boolean = true;
	/** SPEC 0068: subtask rows can be dragged onto a column as their own card. */
	export let movableSubtaskCards: boolean = false;
	// Manual ordering. `isManualOrder` controls marker display; `reorderEnabled`
	// controls whether the drag handle can mutate this cell's order.
	export let isManualOrder: boolean = false;
	export let manualOrderEntries: ManualOrderKey[] | undefined = undefined;
	export let reorderEnabled: boolean = false;

	// The parent row or column handles collapse state for layout,
	// but cell might hide its contents if collapsed.
	export let isCollapsed: boolean = false;
	// A vertically serialized board keeps empty cells as compact create/drop
	// affordances instead of reserving the desktop cell's empty-list space.
	export let isCompactEmpty: boolean = false;
	/** Platform mobile: add tasks through the floating action and composer sheet. */
	export let mobileCreation: boolean = false;

	$: column = cell.primaryId;
	$: tasks = cell.tasks;
	$: columnTitle = primaryAxisLabel;
	$: creationMetadata = deriveCellCreationMetadata(secondaryAxisBucket);
	$: fileGroupTargetFile = (() => {
		if (!creationMetadata.targetFilePath) return null;
		const file = app.vault.getAbstractFileByPath(creationMetadata.targetFilePath);
		return file instanceof TFile ? file : null;
	})();
	$: effectiveTargetTaskFile = fileGroupTargetFile ?? targetTaskFile;
	$: effectiveTargetFileIsDefault = fileGroupTargetFile
		? false
		: targetFileIsDefault;

	// Selection state
	$: isSelectMode = cardActionMode === "select";
	$: columnTaskIds = primaryTasks.map((t) => t.id);
	$: selectedIds = columnTaskIds.filter((id) =>
		isTaskSelected(id, $taskSelectionStore),
	);
	$: taskSecondaryIds = Object.fromEntries(
		primaryTasks.map((task) => [task.id, task.path]),
	);

	let isDraggedOver = false;

	$: pinnedIds = isManualOrder
		? computePinnedIds(tasks, manualOrderEntries)
		: new Set<string>();
	$: displayIds = tasks.map((t) => t.id);

	// SPEC 0068: detached subtask cards of one parent collapse into a single
	// group card inside this cell.
	$: cellItems = deriveBoardCellItems(tasks);

	// Intra-cell manual reorder. A single-task, same-cell drag
	// is treated as a reorder; everything else (cross-column, multi-select) keeps
	// the existing column-change behavior handled at the wrapper level.
	let reorderOverId: string | null = null;
	let reorderPlaceBefore = false;

	$: isManualReorderDrag =
		reorderEnabled &&
		!!draggingData &&
		draggingData.fromColumn === column &&
		draggingData.fromSecondaryId === cell.secondaryId &&
		draggingData.draggedTaskIds.length === 1;

	function computeTargetIndex(
		draggedId: string,
		overId: string,
		placeBefore: boolean,
	): number {
		const without = displayIds.filter((id) => id !== draggedId);
		const overPos = without.indexOf(overId);
		if (overPos === -1) return without.length;
		return placeBefore ? overPos : overPos + 1;
	}

	// A card's slot is a drop zone for manual reordering. It sits inside the
	// cell's zone and wins over it, as native events bubble (SPEC 0062).
	function reorderZone(overTaskId: string): DropZoneAdapter {
		return {
			accepts: () => isManualReorderDrag,
			over: (point, zone) => {
				const rect = zone.getBoundingClientRect();
				reorderPlaceBefore = point.y < rect.top + rect.height / 2;
				reorderOverId = overTaskId;
			},
			leave: () => {
				reorderOverId = null;
			},
			drop: () => handleReorderDrop(overTaskId),
		};
	}

	async function handleReorderDrop(overTaskId: string) {
		const actions = taskActions;
		if (!isManualReorderDrag || !draggingData || !actions) return;
		const draggedId = draggingData.draggedTaskIds[0];
		const placeBefore = reorderPlaceBefore;
		reorderOverId = null;
		// Dropping a task onto itself is a no-op.
		if (!draggedId || draggedId === overTaskId) return;
		const targetIndex = computeTargetIndex(draggedId, overTaskId, placeBefore);
		await actions.reorderTask(cell.secondaryId, column, displayIds, draggedId, targetIndex);
	}

	$: readonly = taskActions === undefined;
	// A read-only cell ignores drags from boards elsewhere in the workspace.
	$: draggingData = readonly ? null : $isDraggingStore;
	$: dropPlan = deriveDropPlan({
		dragging: draggingData,
		column,
		secondaryId: cell.secondaryId,
		bucketMeta: secondaryAxisBucket.meta,
		fileGroupTargetFilePath: fileGroupTargetFile?.path ?? null,
		canWriteProperties: getPropertyWriteAdapter(propertySchemaOption) !== null,
	});
	$: canDrop = dropPlan !== null;

	// SPEC 0069: a subtask row being dragged can land in any other column.
	// Dropping it on the parent's own column reattaches the row; another
	// column makes the row a detached card there. The column the row was
	// dragged from refuses it, so a reorder that misses its target row
	// silently changes nothing.
	$: subtaskDrag = movableSubtaskCards && !readonly ? subtaskRowDropFor($subtaskDraggingStore, column) : null;

	const cellZone: DropZoneAdapter = {
		accepts: () => subtaskDrag !== null || canDrop,
		over: () => {
			isDraggedOver = true;
		},
		leave: () => {
			isDraggedOver = false;
		},
		drop: () => handleDrop(),
	};

	async function handleDrop() {
		const actions = taskActions;
		isDraggedOver = false;
		const draggedSubtask = subtaskDrag;
		if (draggedSubtask) {
			taskActions?.moveSourceTaskRowToColumn(draggedSubtask.taskId, draggedSubtask.draggedRowIndex, column)
				.catch((error: unknown) => new Notice(error instanceof Error ? error.message : String(error)));
			return;
		}
		const plan = dropPlan;
		if (!actions || !plan || !draggingData) return;
		const droppedIds = draggingData.draggedTaskIds;
		if (droppedIds.length === 0) return;

		await executeDropPlan({
			plan,
			taskActions: actions,
			taskIds: droppedIds,
			taskSecondaryIds: draggingData.taskSecondaryIds,
			targetFile: fileGroupTargetFile,
			column,
			excludedTags,
		});

		clearColumnSelections(droppedIds);
	}

</script>

<!-- The cell is hidden if the column/row is collapsed (unless vertical flow, though horizontal flow is default) -->
<div
	class="tasks-wrapper"
	class:mobile-list-cell={isCompactEmpty}
	class:has-mobile-create-task={isCompactEmpty && mobileCreation}
	class:vertical-flow={isVerticalFlow}
	class:collapsed={isCollapsed && !isVerticalFlow}
	class:vertical-collapsed={isCollapsed && isVerticalFlow}
	class:compact-empty={isCompactEmpty && cell.isEmpty}
	class:drop-active={(!!draggingData && !isManualReorderDrag) || !!subtaskDrag}
	class:drop-hover={isDraggedOver}
	use:dropZone={readonly ? undefined : cellZone}
>
	{#if taskActions}
	<NewTaskControls
		{taskActions}
		{column}
		{columnTagTableStore}
		{columnTitle}
		additionalTags={creationMetadata.additionalTags}
		groupProperty={creationMetadata.groupProperty}
		additionalText={creationMetadata.additionalText ?? []}
		{fileGroupTargetFile}
		targetTaskFile={effectiveTargetTaskFile}
		targetFileIsDefault={effectiveTargetFileIsDefault}
		{propertySchemaOption}
		{isVerticalFlow}
		mobileLayout={mobileCreation}
		groupTitle={secondaryAxisBucket.meta?.source?.kind === "none" ? "" : secondaryAxisBucket.label}
	/>
	{/if}
	<div class="tasks">
		{#each cellItems as item (item.key)}
			<div
				class="task-slot"
				class:drop-before={item.kind === "card" && isManualReorderDrag && reorderOverId === item.task.id && reorderPlaceBefore}
				class:drop-after={item.kind === "card" && isManualReorderDrag && reorderOverId === item.task.id && !reorderPlaceBefore}
				role="presentation"
				use:dropZone={readonly || item.kind !== "card" ? undefined : reorderZone(item.task.id)}
			>
				{#if item.kind === "card"}
				<TaskComponent
					{app}
					task={item.task}
					{taskActions}
						{onOpenCard}
						{columnTagTableStore}
						{showFilepath}
						{propertyDisplay}
						{propertySchemaOption}
						{consolidateTags}
						{excludedTags}
						{treatNestedTasksAsSubtasks}
						{showMovedSubtaskRows}
						displayColumn={column}
						displaySecondaryId={cell.secondaryId}
						isSelectionMode={isSelectMode}
						{cardActionMode}
						{workflowColumns}
					isSelected={isTaskSelected(item.task.id, $taskSelectionStore)}
					onToggleSelection={() => toggleTaskSelection(item.task.id)}
					selectedTaskIds={selectedIds}
					{taskSecondaryIds}
					{doneColumnName}
					accentColor={resolveTaskAccent(item.task, taskColors, propertySchemaOption, accentColor)}
					{isManualOrder}
					isPinned={pinnedIds.has(item.task.id)}
					onUnpin={() => taskActions?.unpinTask(cell.secondaryId, column, item.task.id)}
					dense={isCompactEmpty}
				/>
				{:else}
					<SubtaskGroupCard {app} parentTask={item.parentTask} rows={item.rows} {column} {taskActions} />
				{/if}
			</div>
		{/each}
	</div>
</div>

<style lang="scss">
	.tasks-wrapper {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 100%;
		border: var(--border-width) solid transparent;
		border-radius: var(--radius-s);

		/* The wrapper should be invisible if collapsed in horizontal mode */
		&.collapsed {
			display: none;
		}

		&.vertical-collapsed {
			display: none;
		}

		&.vertical-flow {
			width: 100%;
			display: flex;
			flex-direction: column;
			gap: var(--size-4-2);

			.tasks {
				order: 1;
				flex-direction: column;
				min-width: 0;

				:global(.task) {
					width: var(--column-width, 300px);
					flex-shrink: 0;
				}
			}

			.task-slot {
				flex: 0 0 auto;
				width: var(--column-width, 300px);
			}
		}

		&.compact-empty {
			min-height: 0;

			.tasks {
				display: none;
			}
		}

		&.drop-active {
			.tasks {
				opacity: 0.4;
			}
		}

		&.drop-hover {
			border-color: color-mix(in srgb, var(--column-color, var(--interactive-accent)) 75%, transparent);
			background: color-mix(in srgb, var(--column-color, var(--interactive-accent)) 10%, transparent);
		}

		.tasks {
			display: flex;
			flex-direction: column;
			gap: var(--size-4-2);
			padding-top: var(--size-4-2);
		}

		.task-slot {
			position: relative;

			&.drop-before::before,
			&.drop-after::before {
				content: "";
				position: absolute;
				left: 8px;
				right: 8px;
				height: 2px;
				background: var(--column-color, var(--interactive-accent));
				pointer-events: none;
			}

			&.drop-before::after,
			&.drop-after::after {
				content: "";
				position: absolute;
				left: 4px;
				width: 10px;
				height: 10px;
				border-radius: 999px;
				background: var(--column-color, var(--interactive-accent));
				pointer-events: none;
			}

			&.drop-before::before {
				top: calc(-1 * var(--size-4-1) - 1px);
			}

			&.drop-before::after {
				top: calc(-1 * var(--size-4-1) - 5px);
			}

			&.drop-after::before {
				bottom: calc(-1 * var(--size-4-1) - 1px);
			}

			&.drop-after::after {
				bottom: calc(-1 * var(--size-4-1) - 5px);
			}
		}

	}
</style>
