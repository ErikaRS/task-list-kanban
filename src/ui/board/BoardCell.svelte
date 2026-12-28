<script lang="ts">
	import { sameHeading, headingDestinationKey } from "../../parsing/headings";
	import { Notice, TFile } from "obsidian";
	import type { AxisBucket, BoardCell, SecondaryBucketId } from "./board_matrix";
	import { getBoardContext } from "./board_context";
	import { deriveCellCreationMetadata } from "./cell_creation";
	import { deriveDropPlan, executeDropPlan, resolveColumnTargetFile } from "./drop_plan";
	import type { Task } from "../tasks/task";
	import TaskComponent from "../components/task.svelte";
	import { resolveTaskAccent } from "./task_colors";
	import NewTaskControls from "./NewTaskControls.svelte";
	import { isDraggingStore, subtaskDraggingStore } from "../dnd/store";
	import { dropZone, type DropZoneAdapter } from "../dnd/drop_zone";
	import {
		taskSelectionStore,
		toggleTaskSelection,
		isTaskSelected,
		clearColumnSelections,
	} from "../selection/task_selection_store";
	import { getPropertyWriteAdapter } from "../../parsing/properties";
	import { usesDateMatching } from "../columns/definitions";
	import { computePinnedIds } from "../tasks/manual_order";

	export let cell: BoardCell;
	export let primaryTasks: Task[] = [];
	export let secondaryAxisBucket: AxisBucket<SecondaryBucketId>;
	export let primaryAxisLabel: string;
	export let isVerticalFlow: boolean = false;
	export let accentColor: string | undefined = undefined;
	// Fill (SPEC 0066): the cell lays cards out in a grid, `cardsPerRow` wide.
	// Computed by the grid from widths, not read back from CSS, so tests and
	// the screen agree.
	export let fill: boolean = false;
	export let cardsPerRow: number = 1;
	$: horizontalReorder = fill && cardsPerRow > 1;

	// The parent row or column handles collapse state for layout,
	// but cell might hide its contents if collapsed.
	export let isCollapsed: boolean = false;
	// A vertically serialized board keeps empty cells as compact create/drop
	// affordances instead of reserving the desktop cell's empty-list space.
	export let isCompactEmpty: boolean = false;
	/** Platform mobile: add tasks through the floating action and composer sheet. */
	export let mobileCreation: boolean = false;

	const boardContext = getBoardContext();
	$: ({
		app,
		taskActions,
		columnDefinitions,
		propertySchemaOption,
		excludedTags,
		targetTaskFile,
		targetFileIsDefault,
		taskColors,
		isManualOrder,
		manualOrder,
		reorderEnabled,
	} = $boardContext);
	$: manualOrderEntries = manualOrder[secondaryAxisBucket.id]?.[cell.primaryId];

	$: column = cell.primaryId;
	$: tasks = cell.tasks;
	$: columnTitle = primaryAxisLabel;
	$: creationMetadata = deriveCellCreationMetadata(secondaryAxisBucket);
	$: fileGroupTargetFile = (() => {
		if (!creationMetadata.targetFilePath || (taskActions?.isPathInScope && !taskActions.isPathInScope(creationMetadata.targetFilePath))) return null;
		const file = app.vault.getAbstractFileByPath(creationMetadata.targetFilePath);
		return file instanceof TFile ? file : null;
	})();
	$: resolvedColumnFile = resolveColumnTargetFile(
		column,
		columnDefinitions,
		app.vault,
		taskActions?.isPathInScope,
	);
	$: columnDef = column === "done" || column === "uncategorised"
		? undefined
		: columnDefinitions.find((candidate) => candidate.id === column);
	$: columnRequiresPropertySchema = !!columnDef
		&& usesDateMatching(columnDef)
		&& getPropertyWriteAdapter(propertySchemaOption) === null;
	$: groupDestination = creationMetadata.headingDestination;
	$: destinationConflict = !!groupDestination && !!resolvedColumnFile && (groupDestination.filePath !== resolvedColumnFile.matchFile
		|| (columnDef?.matchHeading !== undefined && !sameHeading(columnDef.matchHeading, groupDestination.heading)))
		|| (!!creationMetadata.targetFilePath && !fileGroupTargetFile)
		|| (!!creationMetadata.targetFilePath && !!taskActions?.isPathInScope && !taskActions.isPathInScope(creationMetadata.targetFilePath))
		|| (!!resolvedColumnFile && !!creationMetadata.targetFilePath && resolvedColumnFile.matchFile !== creationMetadata.targetFilePath);
	$: effectiveTargetTaskFile = resolvedColumnFile
		? resolvedColumnFile.file
		: (fileGroupTargetFile ?? targetTaskFile);
	$: effectiveTargetFileIsDefault = resolvedColumnFile || fileGroupTargetFile
		? false
		: targetFileIsDefault;

	// Selection state
	$: columnTaskIds = primaryTasks.map((t) => t.id);
	$: selectedIds = columnTaskIds.filter((id) =>
		isTaskSelected(id, $taskSelectionStore),
	);
	$: taskHeadingDestinations = Object.fromEntries(primaryTasks.map(t => [t.id, headingDestinationKey(t.path, t.heading ?? null)]));
	$: nestedTaskIds = primaryTasks.filter(t => t.parentColumn !== undefined).map(t => t.id);
	$: taskSecondaryIds = Object.fromEntries(
		primaryTasks.map((task) => [task.id, task.path]),
	);

	let isDraggedOver = false;

	$: pinnedIds = isManualOrder
		? computePinnedIds(tasks, manualOrderEntries)
		: new Set<string>();
	$: displayIds = tasks.map((t) => t.id);

	$: boundIndexByTaskId = (() => {
		const map = new Map<string, number>();
		if (cell.manualBounds) {
			for (let i = 0; i < cell.manualBounds.length; i++) {
				for (const id of cell.manualBounds[i]!) {
					map.set(id, i);
				}
			}
		}
		return map;
	})();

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

	$: draggedManualTaskId = isManualReorderDrag ? draggingData?.draggedTaskIds[0] : undefined;
	$: draggedBoundIndex = draggedManualTaskId !== undefined ? boundIndexByTaskId.get(draggedManualTaskId) : undefined;
	$: draggedBoundIds = draggedBoundIndex !== undefined ? cell.manualBounds?.[draggedBoundIndex] : undefined;
	$: isBoundedManualDrag =
		isManualReorderDrag &&
		!!cell.isBoundedManualSort &&
		draggedBoundIndex !== undefined;

	function isTaskInDraggedBound(taskId: string): boolean {
		if (!isBoundedManualDrag) return true;
		return boundIndexByTaskId.get(taskId) === draggedBoundIndex;
	}

	function computeTargetIndex(
		ids: readonly string[],
		draggedId: string,
		overId: string,
		placeBefore: boolean,
	): number {
		const without = ids.filter((id) => id !== draggedId);
		const overPos = without.indexOf(overId);
		if (overPos === -1) return without.length;
		return placeBefore ? overPos : overPos + 1;
	}

	// A card's slot is a drop zone for manual reordering. It sits inside the
	// cell's zone and wins over it, as native events bubble (SPEC 0062).
	// When criteria precede Manual (SPEC 0076), only slots inside the dragged
	// card's sort bound accept reorder drops.
	function reorderZone(overTaskId: string): DropZoneAdapter {
		return {
			accepts: () => isManualReorderDrag && isTaskInDraggedBound(overTaskId),
			over: (point, zone) => {
				const rect = zone.getBoundingClientRect();
				// Side by side cards: before or after by x, read left to right.
				reorderPlaceBefore = horizontalReorder
					? point.x < rect.left + rect.width / 2
					: point.y < rect.top + rect.height / 2;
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
		// Dropping a task onto itself or outside its bound is a no-op.
		if (!draggedId || draggedId === overTaskId || !isTaskInDraggedBound(overTaskId)) return;
		const scopeIds = draggedBoundIds ? [...draggedBoundIds] : displayIds;
		const targetIndex = computeTargetIndex(scopeIds, draggedId, overTaskId, placeBefore);
		await actions.reorderTask(cell.secondaryId, column, scopeIds, draggedId, targetIndex);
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
		columnDefinitions,
		columnTargetFilePath: resolvedColumnFile ? (resolvedColumnFile.file?.path ?? null) : undefined,
	});
	$: canDrop = dropPlan !== null;
	// SPEC 0070: a subtask row dragged onto a column takes its signal.
	$: subtaskDragging = readonly ? null : $subtaskDraggingStore;
	$: canDropSubtask = !!subtaskDragging?.canDropOnColumn?.(column)
		&& (!groupDestination || subtaskDragging?.headingDestinationKey === headingDestinationKey(groupDestination.filePath, groupDestination.heading));

	const cellZone: DropZoneAdapter = {
		accepts: () => canDrop || canDropSubtask,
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
		if (canDropSubtask && subtaskDragging && actions) {
			const { taskId, draggedRowIndex } = subtaskDragging;
			subtaskDraggingStore.set(null);
			await actions.moveSourceRowToColumn(taskId, draggedRowIndex, column).catch((error: unknown) => {
				new Notice(`Could not move subtask: ${error instanceof Error ? error.message : String(error)}`);
			});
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
	class:fill
	class:collapsed={isCollapsed && !isVerticalFlow}
	class:vertical-collapsed={isCollapsed && isVerticalFlow}
	class:compact-empty={isCompactEmpty && cell.isEmpty}
	class:drop-active={(!!draggingData && !isManualReorderDrag) || canDropSubtask}
	class:drop-hover={isDraggedOver}
	use:dropZone={readonly ? undefined : cellZone}
>
	{#if taskActions}
	<NewTaskControls
		{taskActions}
		{column}
		{columnTitle}
		additionalTags={creationMetadata.additionalTags}
		groupProperty={creationMetadata.groupProperty}
		headingDestination={groupDestination}
		{destinationConflict}
		additionalText={creationMetadata.additionalText ?? []}
		fileGroupTargetFile={resolvedColumnFile ? resolvedColumnFile.file : fileGroupTargetFile}
		columnTargetFileFixed={!!resolvedColumnFile}
		columnFileUnavailableReason={resolvedColumnFile && !resolvedColumnFile.file ? resolvedColumnFile.reason : undefined}
		columnFileMissingPath={resolvedColumnFile && !resolvedColumnFile.file ? resolvedColumnFile.matchFile : undefined}
		columnRequiresPropertySchema={columnRequiresPropertySchema}
		targetTaskFile={effectiveTargetTaskFile}
		targetFileIsDefault={effectiveTargetFileIsDefault}
		{isVerticalFlow}
		mobileLayout={mobileCreation}
		groupTitle={secondaryAxisBucket.meta?.source?.kind === "none" ? "" : secondaryAxisBucket.label}
	/>
	{/if}
	<div class="tasks">
		{#each tasks as task (task.id)}
			{@const inDraggedBound = !isBoundedManualDrag || boundIndexByTaskId.get(task.id) === draggedBoundIndex}
			<div
				class="task-slot"
				class:horizontal-drop={horizontalReorder}
				class:in-reorder-bound={isBoundedManualDrag && inDraggedBound}
				class:out-of-reorder-bound={isBoundedManualDrag && !inDraggedBound}
				class:drop-before={isManualReorderDrag && inDraggedBound && reorderOverId === task.id && reorderPlaceBefore}
				class:drop-after={isManualReorderDrag && inDraggedBound && reorderOverId === task.id && !reorderPlaceBefore}
				role="presentation"
				use:dropZone={readonly ? undefined : reorderZone(task.id)}
			>
				<TaskComponent
					{task}
					displayColumn={column}
					displaySecondaryId={cell.secondaryId}
					isSelected={isTaskSelected(task.id, $taskSelectionStore)}
					onToggleSelection={() => toggleTaskSelection(task.id)}
					selectedTaskIds={selectedIds}
					{taskSecondaryIds}
					{taskHeadingDestinations}
					{nestedTaskIds}
					accentColor={resolveTaskAccent(task, taskColors, propertySchemaOption, accentColor)}
					isPinned={pinnedIds.has(task.id)}
					onUnpin={() => taskActions?.unpinTask(cell.secondaryId, column, task.id)}
					dense={isCompactEmpty}
				/>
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

		// Fill: cards wrap into as many tracks as fit at card width
		// (--cell-card-width), and stretch to fill the row. Slots, cards and
		// the add-task input take the cell's width instead of a card's.
		&.fill {
			--column-width: 100%;

			.tasks {
				display: grid;
				grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--cell-card-width)), 1fr));
				align-items: start;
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
			background-color: color-mix(in srgb, var(--column-color, var(--interactive-accent)) 10%, transparent);
		}

		.tasks {
			display: flex;
			flex-direction: column;
			gap: var(--size-4-2);
			padding-top: var(--size-4-2);
		}

		.task-slot {
			position: relative;
			transition: opacity 120ms ease;

			&.out-of-reorder-bound {
				opacity: 0.35;
			}

			&.in-reorder-bound {
				border-radius: var(--radius-s);
				box-shadow: 0 0 0 1px color-mix(in srgb, var(--column-color, var(--interactive-accent)) 35%, transparent);
				background-color: color-mix(in srgb, var(--column-color, var(--interactive-accent)) 6%, transparent);
			}

			&.drop-before::before,
			&.drop-after::before {
				content: "";
				position: absolute;
				left: 8px;
				right: 8px;
				height: 2px;
				background-color: var(--column-color, var(--interactive-accent));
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
				background-color: var(--column-color, var(--interactive-accent));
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

			// Side by side cards: a vertical bar in the gap left or right.
			&.horizontal-drop {
				&.drop-before::before,
				&.drop-after::before {
					top: 8px;
					bottom: 8px;
					width: 2px;
					height: auto;
				}

				&.drop-before::after,
				&.drop-after::after {
					top: 4px;
					bottom: auto;
				}

				&.drop-before::before {
					left: calc(-1 * var(--size-4-1) - 1px);
					right: auto;
				}

				&.drop-before::after {
					left: calc(-1 * var(--size-4-1) - 5px);
				}

				&.drop-after::before {
					left: auto;
					right: calc(-1 * var(--size-4-1) - 1px);
				}

				&.drop-after::after {
					left: auto;
					right: calc(-1 * var(--size-4-1) - 5px);
				}
			}
		}

	}
</style>
