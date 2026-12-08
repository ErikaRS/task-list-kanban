<script lang="ts">
	import { saveMobileCreation, type MobileCreationStore } from "./mobile_creation";
	import MobileEditorSheet from "../components/MobileEditorSheet.svelte";
	import { getPropertyWriteAdapter, PropertySchemaOption } from "../../parsing/properties";
	import { emptyPropertyFieldValues, type PropertyFieldValues } from "../components/PropertyInputFields.svelte";
	export let session: MobileCreationStore;
	let content = "";
	let dates: PropertyFieldValues = { ...emptyPropertyFieldValues };
	let previousId: symbol | undefined;
	$: if ($session?.id !== previousId) {
		previousId = $session?.id;
		content = "";
		dates = { ...emptyPropertyFieldValues };
	}
	async function save() {
		const current = $session;
		if (!current) return;
		await saveMobileCreation(current, content, dates);
	}
	function chooseFile(e: MouseEvent) {
		const current = $session;
		if (!current || current.fixedFile) return;
		current.taskActions.pickFileForNewTask(current.column, e, file => {
			session.update(active => active?.id === current.id ? { ...active, file } : active);
		}, true);
	}
</script>
{#if $session}
	{#key $session.id}
		<MobileEditorSheet
			title="New task"
			submitLabel="Create"
			context={$session.context}
			bind:content
			bind:dates
			showDates={getPropertyWriteAdapter($session.propertySchemaOption) !== null}
			showPriorityIcons={$session.propertySchemaOption === PropertySchemaOption.TasksPlugin}
			canSubmit={!!$session.file && !!content.trim()}
			onSave={save}
			onClose={() => session.set(null)}
		>
			{#if $session.fixedFile}
				<div class="tlk-editor-context">{$session.file?.path}</div>
			{:else}
				<button type="button" class="tlk-editor-file" on:click={chooseFile}>
					{$session.file?.path ?? "Choose destination file…"}
				</button>
			{/if}
		</MobileEditorSheet>
	{/key}
{/if}
