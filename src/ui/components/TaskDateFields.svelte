<script lang="ts">
	import {
		EDITABLE_DATE_PROPERTY_KEYS,
		formatLocalDate,
		getPropertyByKey,
		getPropertyWriteAdapter,
		PropertySchemaOption,
		type EditableDatePropertyKey,
	} from "../../parsing/properties";
	import type { TaskActions } from "../tasks/actions";
	import type { Task } from "../tasks/task";
	import DateInputFields from "./DateInputFields.svelte";

	type EditableDateKey = EditableDatePropertyKey;

	export let task: Task;
	export let taskActions: TaskActions;
	export let propertySchemaOption: PropertySchemaOption = PropertySchemaOption.None;
	export let isTaskEditing = false;
	// Output-only: reports whether the date editor is open. A bindable prop
	// here once let a freshly mounted instance write `false` back into the
	// parent and close the editor it was meant to show.
	export let onEditingDatesChange: (editing: boolean) => void = () => {};

	let isDateEditing = false;
	let draftDateValues: Record<EditableDateKey, string> = { due: "", scheduled: "", start: "" };
	let wasShowingDateInputs = false;

	$: dateEditingEnabled = getPropertyWriteAdapter(propertySchemaOption) !== null;
	$: dateValues = Object.fromEntries(
		EDITABLE_DATE_PROPERTY_KEYS.map((key) => [key, getDateValue(key)]),
	) as Record<EditableDateKey, string>;
	$: showDateInputs = dateEditingEnabled && (isTaskEditing || isDateEditing);
	$: onEditingDatesChange(showDateInputs);
	$: {
		if (showDateInputs && !wasShowingDateInputs) {
			draftDateValues = { ...dateValues };
		}
		wasShowingDateInputs = showDateInputs;
	}

	function getDateValue(key: EditableDateKey): string {
		const property = getPropertyByKey(task.properties, key);
		return property?.value instanceof Date ? formatLocalDate(property.value) : "";
	}

	// Draft initialization happens in the showDateInputs transition block
	// above, which covers this path and task-edit-mode entry alike.
	function openDateEditor() {
		isDateEditing = true;
	}

	export function openEditor() {
		openDateEditor();
	}

	// When the inputs are only visible because the task text is being edited,
	// clicking one blurs the textarea, which ends task editing and would
	// unmount the inputs mid-click. Pinning isDateEditing on first interaction
	// keeps the editor open until Done. Capture-phase, because the inputs stop
	// mousedown propagation; mousedown also fires before the textarea's blur.
	function pinDateEditing() {
		isDateEditing = true;
	}

	function handleDraftDateChange(key: EditableDateKey, value: string) {
		draftDateValues = {
			...draftDateValues,
			[key]: value,
		};
	}

	async function saveDraftDates() {
		const edits = EDITABLE_DATE_PROPERTY_KEYS
			.map((key) => ({ key, value: draftDateValues[key] ?? "" }))
			.filter(({ key, value }) => value !== dateValues[key]);
		isDateEditing = false;
		if (edits.length > 0) {
			await taskActions.applyDateEdits(task.id, edits);
		}
	}
</script>

{#if showDateInputs}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="task-date-fields edit-mode"
		role="group"
		aria-label="Edit task dates"
		on:mousedown|capture={pinDateEditing}
		on:focusin={pinDateEditing}
	>
		<DateInputFields
			values={draftDateValues}
			onDateChange={handleDraftDateChange}
			showDoneButton={true}
			onDone={saveDraftDates}
		/>
	</div>
{/if}

<style lang="scss">
	.task-date-fields {
		display: contents;
		font-size: var(--font-ui-smaller);
	}

	.edit-mode {
		display: flex;
		width: 100%;
		padding-top: var(--size-2-1);
		border-top: var(--border-width) solid var(--background-modifier-border);
	}
</style>
