<script lang="ts">
	import { validateMarkdownBody } from "../tasks/markdown_source";
	import MobileEditorSheet from "./MobileEditorSheet.svelte";
	import { getChangedPropertyEdits, getEditablePropertyValues, getPropertyWriteAdapter, PropertySchemaOption } from "../../parsing/properties";
	import type { TaskActions } from "../tasks/actions";
	import type { Task } from "../tasks/task";
	import { type PropertyFieldValues } from "./PropertyInputFields.svelte";

	export let task: Task;
	export let taskActions: TaskActions;
	export let propertySchemaOption: PropertySchemaOption = PropertySchemaOption.None;
	export let onClose: () => void = () => {};

	let draftContent = task.editableContent;
	const currentValues = getEditablePropertyValues(propertySchemaOption, task.properties);
	let draftValues: PropertyFieldValues = { ...currentValues };
	const taskId = task.id;
	const sourceSnapshot = task.editableSource;
	let saving = false;
	$: canEditProperties = getPropertyWriteAdapter(propertySchemaOption) !== null;

	async function save() {
		if (saving) return;
		saving = true;
		try {
			validateMarkdownBody(draftContent);
			const edits = canEditProperties ? getChangedPropertyEdits(currentValues, draftValues) : [];
			await taskActions.updateContent(taskId, draftContent, edits, sourceSnapshot);
		} finally {
			saving = false;
		}
	}

</script>
<MobileEditorSheet title="Edit task"
 context={task.path} bind:content={draftContent} bind:dates={draftValues} showDates={canEditProperties}
 showPriorityIcons={propertySchemaOption === PropertySchemaOption.TasksPlugin}
 onSave={save} {onClose} />
