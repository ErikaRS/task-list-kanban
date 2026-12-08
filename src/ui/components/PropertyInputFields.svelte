<script context="module" lang="ts">
	// Type exports must live in the module script; instance scripts may only
	// export props.
	import {
		EDITABLE_DATE_PROPERTY_KEYS,
		TASKS_PRIORITY_OPTIONS,
		type EditableDatePropertyKey,
		type EditablePropertyKey,
		type EditablePropertyValues,
	} from "../../parsing/properties";
	import { getPriorityChoices } from "./priority_menu";

	export type PropertyFieldValues = EditablePropertyValues;
	export const emptyPropertyFieldValues: Readonly<PropertyFieldValues> = { due: "", scheduled: "", start: "", priority: "" };

	// Record keys force a label for every editable date key.
	const dateFieldLabels: Record<EditableDatePropertyKey, string> = {
		due: "Due",
		scheduled: "Scheduled",
		start: "Start",
	};

	function isListedPriority(value: string): boolean {
		return value === "" || TASKS_PRIORITY_OPTIONS.some((option) => option.value === value);
	}
</script>

<script lang="ts">
	export let values: PropertyFieldValues;
	export let onChange: (key: EditablePropertyKey, value: string) => void | Promise<void>;
	export let showDoneButton = false;
	export let onDone: () => void = () => {};
	/** The card's date editor leaves priority to its flag button (#244). */
	export let showPriority = true;
	/** Tasks-plugin boards prefix each level with the emoji it writes (⏫ High). */
	export let showPriorityIcons = false;

	// A Dataview priority outside the named levels (e.g. `[priority:: 2]`)
	// stays selectable after the user picks another option, so they can go back.
	let customPriority = "";
	$: if (!isListedPriority(values.priority)) customPriority = values.priority;
	$: priorityChoices = getPriorityChoices({ icons: showPriorityIcons, current: customPriority });
</script>

<div class="property-input-fields" role="group" aria-label={showPriority ? "Edit task dates and priority" : "Edit task dates"} draggable="false">
	{#each EDITABLE_DATE_PROPERTY_KEYS as key (key)}
		<label class="property-input-field">
			<span>{dateFieldLabels[key]}</span>
			<input
				type="date"
				value={values[key]}
				on:mousedown|stopPropagation
				on:mouseup|stopPropagation
				on:click|stopPropagation
				on:change={(event) => onChange(key, event.currentTarget.value)}
				on:keydown|stopPropagation
			/>
		</label>
	{/each}
	{#if showPriority}
	<label class="property-input-field">
		<span>Priority</span>
		<select
			class="dropdown"
			value={values.priority}
			on:mousedown|stopPropagation
			on:mouseup|stopPropagation
			on:click|stopPropagation
			on:change={(event) => onChange("priority", event.currentTarget.value)}
			on:keydown|stopPropagation
		>
			{#each priorityChoices as choice (choice.value)}
				<option value={choice.value}>{choice.label}</option>
			{/each}
		</select>
	</label>
	{/if}
	{#if showDoneButton}
		<button
			class="done-date-editing"
			type="button"
			on:mousedown|stopPropagation
			on:mouseup|stopPropagation
			on:click={onDone}
			on:keydown|stopPropagation
		>
			Done
		</button>
	{/if}
</div>

<style lang="scss">
	.property-input-fields {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--size-2-2);
		width: 100%;
	}

	.property-input-field {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 116px;
		flex: 1 1 116px;
		color: var(--text-muted);
		font-size: var(--font-smallest);
		text-transform: uppercase;
	}

	.property-input-field input,
	.property-input-field select {
		width: 100%;
		min-height: 28px;
		font-size: var(--font-ui-smaller);
		text-transform: none;
	}

	.done-date-editing {
		display: inline-flex;
		align-items: center;
		gap: var(--size-2-1);
		min-height: 28px;
		padding: 1px var(--size-2-2);
		border: var(--border-width) solid var(--background-modifier-border);
		border-radius: var(--radius-s);
		background: var(--background-secondary-alt);
		color: var(--text-muted);
		box-shadow: none;
		line-height: var(--line-height-tight);
	}

	.done-date-editing:hover {
		border-color: var(--text-muted);
		color: var(--text-normal);
		background: var(--background-secondary);
		box-shadow: none;
	}
</style>
