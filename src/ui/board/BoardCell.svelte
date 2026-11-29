<script lang="ts">
	import { type App, TFile } from "obsidian";
	import type { NewTaskTarget } from "../tasks/actions";
	import type { AxisBucket, BoardCell, SecondaryBucketId } from "./board_matrix";
	import type { ColumnTag, ColumnTagTable } from "../columns/columns";
	import { deriveCellCreationMetadata } from "./cell_creation";
	import type { TaskActions } from "../tasks/actions";
	import { deriveDropPlan, executeDropPlan } from "./drop_plan";
	import type { Task } from "../tasks/task";
	import TaskComponent from "../components/task.svelte";
	import TaskCardBody from "../components/TaskCardBody.svelte";
	import NewTaskControls from "./NewTaskControls.svelte";
	import { isDraggingStore } from "../dnd/store";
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
	 * creation controls, drag, or drop, and cards render through
	 * TaskCardBody with `onOpenCard` as their only action.
	 */
	export let taskActions: TaskActions | undefined = undefined;
	export let onOpenCard: ((e: MouseEvent | KeyboardEvent) => void) | undefined = undefined;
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
	export let treatNestedTasksAsSubtasks: boolean = false;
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

	function handleReorderDragOver(e: DragEvent, overTaskId: string) {
		if (!isManualReorderDrag) return;
		e.preventDefault();
		e.stopPropagation();
		const target = e.currentTarget as HTMLElement;
		const rect = target.getBoundingClientRect();
		reorderPlaceBefore = e.clientY < rect.top + rect.height / 2;
		reorderOverId = overTaskId;
		if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
	}

	function handleReorderDragLeave() {
		reorderOverId = null;
	}

	async function handleReorderDrop(e: DragEvent, overTaskId: string) {
		const actions = taskActions;
		if (!isManualReorderDrag || !draggingData || !actions) return;
		e.preventDefault();
		e.stopPropagation();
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

	function handleDragOver(e: DragEvent) {
		if (readonly) return;
		e.preventDefault();
		if (!canDrop) {
			if (e.dataTransfer) {
				e.dataTransfer.dropEffect = "none";
			}
			return;
		}

		isDraggedOver = true;
		if (e.dataTransfer) {
			e.dataTransfer.dropEffect = "move";
		}
	}

	function handleDragLeave(e: DragEvent) {
		isDraggedOver = false;
	}

	async function handleDrop(e: DragEvent) {
		const actions = taskActions;
		if (!actions) return;
		e.preventDefault();
		isDraggedOver = false;
		const plan = dropPlan;
		if (!plan || !draggingData) {
			return;
		}

		const droppedIds =
			draggingData.draggedTaskIds.length > 0
				? draggingData.draggedTaskIds
				: (() => {
						const id = e.dataTransfer?.getData("text/plain");
						return id ? [id] : [];
					})();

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
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="tasks-wrapper"
	class:mobile-list-cell={isCompactEmpty}
	class:has-mobile-create-task={isCompactEmpty && mobileCreation}
	class:vertical-flow={isVerticalFlow}
	class:collapsed={isCollapsed && !isVerticalFlow}
	class:vertical-collapsed={isCollapsed && isVerticalFlow}
	class:compact-empty={isCompactEmpty && cell.isEmpty}
	class:drop-active={!!draggingData && !isManualReorderDrag}
	class:drop-hover={isDraggedOver}
	on:dragover={handleDragOver}
	on:dragleave={handleDragLeave}
	on:drop={handleDrop}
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
		{#each tasks as task (task.id)}
			<div
				class="task-slot"
				class:drop-before={isManualReorderDrag && reorderOverId === task.id && reorderPlaceBefore}
				class:drop-after={isManualReorderDrag && reorderOverId === task.id && !reorderPlaceBefore}
				role="presentation"
				on:dragover={(e) => handleReorderDragOver(e, task.id)}
				on:drop={(e) => handleReorderDrop(e, task.id)}
				on:dragleave={handleReorderDragLeave}
			>
				{#if taskActions}
				<TaskComponent
					{app}
						{task}
						{taskActions}
						{columnTagTableStore}
						{showFilepath}
						{propertyDisplay}
						{propertySchemaOption}
						{consolidateTags}
						{excludedTags}
						{treatNestedTasksAsSubtasks}
						displayColumn={column}
						displaySecondaryId={cell.secondaryId}
						isSelectionMode={isSelectMode}
						{cardActionMode}
						{workflowColumns}
					isSelected={isTaskSelected(task.id, $taskSelectionStore)}
					onToggleSelection={() => toggleTaskSelection(task.id)}
					selectedTaskIds={selectedIds}
					{taskSecondaryIds}
					{doneColumnName}
					{accentColor}
					{isManualOrder}
					isPinned={pinnedIds.has(task.id)}
					showDragHandle={reorderEnabled}
					onUnpin={() => taskActions.unpinTask(cell.secondaryId, column, task.id)}
					dense={isCompactEmpty}
				/>				{:else}
					<!-- Read-only card: display only; a click opens the board. -->
					<div
						class="readonly-card"
						role="link"
						tabindex="0"
						on:click={(e) => {
							if (e.target instanceof Element && e.target.closest("a")) return;
							onOpenCard?.(e);
						}}
						on:keydown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								onOpenCard?.(e);
							}
						}}
					>
						<TaskCardBody
							{app}
							{task}
							interactive={false}
							{showFilepath}
							{propertyDisplay}
							{propertySchemaOption}
							{consolidateTags}
							{excludedTags}
							{treatNestedTasksAsSubtasks}
							{accentColor}
						/>
					</div>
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

		.readonly-card {
			border-radius: var(--radius-s);

			&:focus-visible {
				outline: 2px solid var(--background-modifier-border-focus);
				outline-offset: 2px;
			}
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
