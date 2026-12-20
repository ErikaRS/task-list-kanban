<script lang="ts">
	import type { HeadingDestination } from "../../parsing/headings";
	import { type TFile } from "obsidian";
	import { getContext, tick } from "svelte";
	import { isColumnTag } from "../columns/columns";
	import type { PrimaryBucketId } from "./board_matrix";
	import { getBoardContext } from "./board_context";
	import { isDailyNoteDestination, type NewTaskTarget, type TaskActions } from "../tasks/actions";
	import type { GroupProperty } from "../tasks/task_line_builder";
	import PropertyInputFields, { emptyPropertyFieldValues, type PropertyFieldValues } from "../components/PropertyInputFields.svelte";
	import IconButton from "../components/icon_button.svelte";
	import { MOBILE_CREATION, captureMobileCreation, type MobileCreationStore } from "./mobile_creation";
	import { mobileFloatingAction } from "./mobile_floating_action";
	import Icon from "../components/icon.svelte";
	import {
		getPropertyWriteAdapter,
		PropertySchemaOption,
		type EditablePropertyKey,
	} from "../../parsing/properties";

	export let taskActions: TaskActions;
	export let column: PrimaryBucketId;
	export let columnTitle: string;
	export let additionalTags: string[] = [];
	export let additionalText: string[] = [];
	/** The property a property lane writes so new tasks stay in that lane. */
	export let groupProperty: GroupProperty | null = null;
	export let headingDestination: HeadingDestination | undefined = undefined;
	export let destinationConflict = false;
	/** The file a file-group lane or file column creates tasks in; skips the picker menu. */
	export let fileGroupTargetFile: TFile | null = null;
	/** True when the column itself fixes the destination file (SPEC 0073). */
	export let columnTargetFileFixed: boolean = false;
	export let columnFileUnavailableReason: "missing" | "outsideScope" | undefined = undefined;
	export let columnFileMissingPath: string | undefined = undefined;
	/** True when a date column cannot create tasks because Property schema is None (SPEC 0074). */
	export let columnRequiresPropertySchema: boolean = false;
	/** The target shown in the "→ file" indicator. */
	export let targetTaskFile: NewTaskTarget | null = null;
	export let targetFileIsDefault: boolean = false;
	export let isVerticalFlow: boolean = false;
	/** Mobile creation is hosted by the board, with a section-bound floating trigger. */
	export let mobileLayout: boolean = false;
	export let groupTitle = "";

	const boardContext = getBoardContext();
	const mobileCreation = getContext<MobileCreationStore>(MOBILE_CREATION);
	$: columnTagTable = $boardContext.columnData.columnTagTable;
	$: propertySchemaOption = $boardContext.propertySchemaOption;
	function openMobileCreation() {
		mobileCreation.set(captureMobileCreation({ column, context: [columnTitle, groupTitle].filter(Boolean).join(" / "), file: fileGroupTargetFile ?? targetTaskFile ?? taskActions.getTargetDestination()?.target ?? null, fixedFile: !!fileGroupTargetFile, additionalTags, additionalText, groupProperty, headingDestination, propertySchemaOption, taskActions }));
	}

	let pendingNewTask: NewTaskTarget | null = null;
	let pendingCancelled = false;
	let savingNewTask = false;
	let newTaskError = "";
	let newTaskTextAreaEl: HTMLTextAreaElement | undefined;
	let newTaskInputEl: HTMLDivElement | undefined;
	const emptyDateValues: PropertyFieldValues = { ...emptyPropertyFieldValues };
	let newTaskDateValues: PropertyFieldValues = { ...emptyDateValues };
	$: canEditNewTaskDates = getPropertyWriteAdapter(propertySchemaOption) !== null;
	$: isColTag = isColumnTag(column, columnTagTable);
	$: columnFileUnavailable = columnTargetFileFixed && !fileGroupTargetFile;
	$: columnCreationUnavailable = columnFileUnavailable || columnRequiresPropertySchema || destinationConflict;
	$: addDisabled = !!pendingNewTask || columnCreationUnavailable;
	$: targetFileName = targetTaskFile ? targetTaskFile.path.split("/").pop() : "";

	async function handleNewTaskSave(event?: FocusEvent) {
		if (savingNewTask) return;
		const nextTarget = event?.relatedTarget;
		if (nextTarget instanceof Node && newTaskInputEl?.contains(nextTarget)) {
			return;
		}

		if (pendingCancelled) {
			pendingCancelled = false;
			pendingNewTask = null;
			newTaskDateValues = { ...emptyDateValues };
			return;
		}

		const content = newTaskTextAreaEl?.value;
		const file = pendingNewTask;
		const targetColumn = column;

		if (!content?.trim() || !file || !isColumnTag(targetColumn, columnTagTable)) {
			pendingNewTask = null;
			newTaskDateValues = { ...emptyDateValues };
			return;
		}

		savingNewTask = true;
		newTaskError = "";
		try {
			if (headingDestination) await taskActions.createTask(file, content, targetColumn, additionalTags, newTaskDateValues, groupProperty, additionalText, headingDestination);
			else await taskActions.createTask(file, content, targetColumn, additionalTags, newTaskDateValues, groupProperty, additionalText);
			pendingNewTask = null;
			newTaskDateValues = { ...emptyDateValues };
		} catch (error) {
			newTaskError = error instanceof Error ? error.message : "Could not create task. Please try again.";
			await tick();
			newTaskTextAreaEl?.focus();
		} finally {
			savingNewTask = false;
		}
	}

	function handleNewTaskKeydown(e: KeyboardEvent) {
		if (savingNewTask) {
			if (e.key === "Escape" || e.key === "Enter") e.preventDefault();
			return;
		}
		if (e.key === "Escape") {
			e.preventDefault();
			pendingCancelled = true;
			newTaskTextAreaEl?.blur();
		} else if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			newTaskTextAreaEl?.blur();
		}
	}

	$: if (pendingNewTask && newTaskTextAreaEl) {
		void tick().then(() => {
			newTaskTextAreaEl?.focus();
		});
	}

	function handleAddNewClick(e: MouseEvent | KeyboardEvent) {
		const targetColumn = column;
		if (!isColumnTag(targetColumn, columnTagTable) || columnFileUnavailable) {
			return;
		}

		newTaskError = "";
		newTaskDateValues = { ...emptyDateValues };
		if (fileGroupTargetFile) {
			pendingNewTask = fileGroupTargetFile;
			return;
		}

		taskActions.pickFileForNewTask(targetColumn, e, (target) => {
			newTaskDateValues = { ...emptyDateValues };
			pendingNewTask = target;
		});
	}

	function handleChooseTaskFileClick(e: MouseEvent | KeyboardEvent) {
		newTaskError = "";
		const targetColumn = column;
		if (!isColumnTag(targetColumn, columnTagTable)) {
			return;
		}

		taskActions.pickFileForNewTask(
			targetColumn,
			e,
			(target) => {
				newTaskDateValues = { ...emptyDateValues };
				pendingNewTask = target;
			},
			true,
		);
	}

	function handleNewTaskDateChange(
		key: EditablePropertyKey,
		value: string,
	) {
		newTaskDateValues = {
			...newTaskDateValues,
			[key]: value,
		};
	}

</script>

{#if mobileLayout}
	{#if !columnCreationUnavailable}
		<button type="button" class="mobile-create-task" aria-label={`Add task to ${[columnTitle, groupTitle].filter(Boolean).join(" / ")}`} use:mobileFloatingAction on:click={openMobileCreation}><Icon name="plus" size={24} /></button>
	{/if}
{:else if isColTag}
	<div class="add-new-controls" class:vertical-flow={isVerticalFlow}>
		<div
			class="add-new-btn"
			class:disabled={addDisabled}
			role="button"
			tabindex={addDisabled ? -1 : 0}
			aria-label="Add new task to {columnTitle}"
			aria-disabled={addDisabled}
			on:click={!addDisabled ? handleAddNewClick : undefined}
			on:keydown={(e) => {
				if (!addDisabled && (e.key === 'Enter' || e.key === ' ')) {
					e.preventDefault();
					handleAddNewClick(e);
				}
			}}
		>
			<span aria-hidden="true">+</span>
			Task
		</div>
		{#if !columnTargetFileFixed && !headingDestination && !destinationConflict && !columnRequiresPropertySchema}
			<IconButton
				class="add-new-picker-btn {pendingNewTask ? 'disabled' : ''}"
				icon="lucide-chevron-down"
				aria-label="Choose file for new task in {columnTitle}"
				disabled={!!pendingNewTask}
				on:click={(e) => {
					if (!pendingNewTask) handleChooseTaskFileClick(e);
				}}
			/>
		{/if}
	</div>
	{#if destinationConflict}
		<div class="file-indicator" class:vertical-flow={isVerticalFlow}><span class="file-indicator-label">Column and group destinations conflict or are unavailable</span></div>
	{:else if columnRequiresPropertySchema}
		<div class="file-indicator" class:vertical-flow={isVerticalFlow}>
			<span class="file-indicator-label">Requires property schema</span>
		</div>
	{:else if targetTaskFile}
		<div class="file-indicator" class:vertical-flow={isVerticalFlow}>
			<span class="file-indicator-arrow">→</span>
			<span class="file-indicator-name" title={targetTaskFile.path}>{targetFileName}</span>
			{#if isDailyNoteDestination(targetTaskFile)}
				<span class="file-indicator-label">(daily note)</span>
			{/if}
			{#if targetFileIsDefault}
				<span class="file-indicator-label">(default)</span>
			{/if}
		</div>
	{:else if columnFileUnavailable}
		<div class="file-indicator" class:vertical-flow={isVerticalFlow}>
			<span class="file-indicator-arrow">→</span>
			<span class="file-indicator-name" title={columnFileMissingPath}>
				{columnFileMissingPath?.split("/").pop() || "File"}
			</span>
			<span class="file-indicator-label">
				({columnFileUnavailableReason === "outsideScope" ? "outside scope" : "not found"})
			</span>
		</div>
	{/if}
{/if}
{#if pendingNewTask}
	<div
		class="new-task-input"
		aria-busy={savingNewTask}
		class:vertical-flow={isVerticalFlow}
		bind:this={newTaskInputEl}
		on:focusout={handleNewTaskSave}
	>
		<textarea
			bind:this={newTaskTextAreaEl}
			readonly={savingNewTask}
			on:keydown={handleNewTaskKeydown}
			placeholder="Task name..."
		></textarea>
		{#if newTaskError}<div role="alert" class="new-task-error">{newTaskError}</div>{/if}
		{#if canEditNewTaskDates}
			<div class="new-task-date-fields">
				<PropertyInputFields
					values={newTaskDateValues}
					onChange={handleNewTaskDateChange}
					showPriorityIcons={propertySchemaOption === PropertySchemaOption.TasksPlugin}
				/>
			</div>
		{/if}
	</div>
{/if}

<style lang="scss">
	.new-task-error { color: var(--text-error); }
	/*
	 * These elements are direct flex children of BoardCell's .tasks-wrapper
	 * (Svelte components do not add a wrapper element). In vertical flow the
	 * wrapper reorders its children; the order values here must stay in sync
	 * with .tasks (order 1) in BoardCell.
	 */
	.add-new-controls.vertical-flow {
		order: 2;
	}

	.file-indicator.vertical-flow {
		order: 3;
	}

	.new-task-input.vertical-flow {
		order: 4;
		width: var(--column-width, 300px);
		box-sizing: border-box;
	}

	.new-task-input {
		margin-top: var(--size-4-3);
		background-color: var(--background-primary);
		border-radius: var(--radius-s);
		border: var(--border-width) solid var(--background-modifier-border);
		padding: var(--size-4-2);

		textarea {
			cursor: text;
			background-color: var(--color-base-25);
			width: 100%;
		}
	}

	.new-task-date-fields {
		margin-top: var(--size-2-3);
	}

	.add-new-btn {
		display: inline-flex;
		align-items: center;
		gap: var(--size-2-1);
		align-self: flex-start;
		cursor: pointer;
		border: 0;
		border-radius: var(--radius-s);
		box-shadow: none;
		margin: 0;
		min-height: 26px;
		padding: 0;
		background: transparent;
		background-color: transparent;
		color: var(--text-accent);
		font-size: var(--font-ui-small);
		font-weight: var(--font-medium);
		line-height: 1.2;

		span {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			font-size: var(--font-ui-medium);
			line-height: 1;
		}

		&.disabled {
			cursor: not-allowed;
			opacity: 0.5;
			color: var(--text-muted);
			pointer-events: none;
		}
	}

	.add-new-controls {
		display: inline-flex;
		align-items: center;
		gap: var(--size-2-1);
		align-self: flex-start;
		border: 0;
		background: transparent;
		box-shadow: none;
	}


	.add-new-controls :global(.add-new-picker-btn) {
		flex-shrink: 0;
		width: 22px;
		height: 26px;
		border: 0;
		border-radius: var(--radius-s);
		box-shadow: none;
		margin: 0;
		background-color: transparent;
		color: var(--text-accent);

		&.disabled {
			cursor: not-allowed;
			opacity: 0.5;
			color: var(--text-muted);
			pointer-events: none;
		}
	}


	.add-new-btn,
	.add-new-controls :global(.add-new-picker-btn) {
		background-color: transparent;
	}

	.add-new-btn:hover:not(.disabled),
	.add-new-controls :global(.add-new-picker-btn:hover:not(.disabled)) {
		background-color: transparent;
		color: var(--text-accent-hover);
	}

	.add-new-btn:active:not(.disabled),
	.add-new-controls :global(.add-new-picker-btn:active:not(.disabled)) {
		background-color: transparent;
		color: var(--text-accent-hover);
	}


	.add-new-btn:focus-visible,
	.add-new-controls :global(.add-new-picker-btn:focus-visible) {
		outline: 2px solid var(--interactive-accent);
		outline-offset: 2px;
	}

	.file-indicator {
		display: flex;
		align-items: center;
		gap: var(--size-2-1);
		font-size: var(--font-ui-small);
		color: var(--text-muted);
		margin-top: var(--size-2-1);

		.file-indicator-arrow {
			flex-shrink: 0;
		}

		.file-indicator-name {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.file-indicator-label {
			white-space: nowrap;
		}
	}
</style>
