<script lang="ts">
	import {
		getChangedPropertyEdits,
		getEditablePropertyValues,
		getPropertyWriteAdapter,
		PropertySchemaOption,
		type EditablePropertyKey,
	} from "../../parsing/properties";
	import type { TaskActions } from "../tasks/actions";
	import type { Task } from "../tasks/task";
	import PropertyInputFields, { emptyPropertyFieldValues, type PropertyFieldValues } from "./PropertyInputFields.svelte";

	export let task: Task;
	export let taskActions: TaskActions;
	export let propertySchemaOption: PropertySchemaOption = PropertySchemaOption.None;
	export let isTaskEditing = false;
	// Output-only: reports whether the date editor is open. A bindable prop
	// here once let a freshly mounted instance write `false` back into the
	// parent and close the editor it was meant to show.
	export let onEditingDatesChange: (editing: boolean) => void = () => {};

	let isDateEditing = false;
	let draftValues: PropertyFieldValues = { ...emptyPropertyFieldValues };
	let wasShowingDateInputs = false;

	$: dateEditingEnabled = getPropertyWriteAdapter(propertySchemaOption) !== null;
	$: currentValues = getEditablePropertyValues(propertySchemaOption, task.properties);
	$: showDateInputs = dateEditingEnabled && (isTaskEditing || isDateEditing);
	$: onEditingDatesChange(showDateInputs);
	$: {
		if (showDateInputs && !wasShowingDateInputs) {
			draftValues = { ...currentValues };
		}
		wasShowingDateInputs = showDateInputs;
	}

	// The card's Edit task dates button calls this. Draft initialization
	// happens in the showDateInputs transition block above, which covers this
	// path and task-edit-mode entry alike.
	export function openEditor() {
		isDateEditing = true;
	}

	// When the inputs are only visible because the task text is being edited,
	// clicking one blurs the textarea, which ends task editing and would
	// unmount the inputs mid-click. Pinning isDateEditing on first interaction
	// keeps the editor open until Done. Capture-phase, because the inputs stop
	// mousedown propagation; mousedown also fires before the textarea's blur.
	function pinDateEditing() {
		isDateEditing = true;
	}

	function handleDraftChange(key: EditablePropertyKey, value: string) {
		draftValues = {
			...draftValues,
			[key]: value,
		};
	}

	async function saveDraftValues() {
		const edits = getChangedPropertyEdits(currentValues, draftValues);
		isDateEditing = false;
		if (edits.length > 0) {
			await taskActions.applyPropertyEdits(task.id, edits);
		}
	}
</script>

{#if showDateInputs}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="task-date-fields"
		role="group"
		aria-label="Edit task dates"
		on:mousedown|capture={pinDateEditing}
		on:focusin={pinDateEditing}
	>
		<PropertyInputFields
			values={draftValues}
			onChange={handleDraftChange}
			showDoneButton={true}
			onDone={saveDraftValues}
			showPriority={false}
		/>
	</div>
{/if}

<style lang="scss">
	.task-date-fields {
		display: flex;
		width: 100%;
		padding-top: var(--size-2-1);
		border-top: var(--border-width) solid var(--background-modifier-border);
		font-size: var(--font-ui-smaller);
	}
</style>
