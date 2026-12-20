<script lang="ts">
	import { parseHeadingDestination } from "../../parsing/headings";
	import { formatListTaskCount } from "./list_layout";
	import type { AxisBucket, PrimaryBucketId } from "./board_matrix";
	import { getBoardContext } from "./board_context";
	import GroupLabel from "./GroupLabel.svelte";
	import { TFile } from "obsidian";
	import { isDraggingStore } from "../dnd/store";
	import { dropZone, type DropZoneAdapter } from "../dnd/drop_zone";
	import { deriveCollapsedGroupDropPlan, executeDropPlan, resolveColumnTargetFile } from "./drop_plan";
	import { getPropertyWriteAdapter } from "../../parsing/properties";
	import { clearColumnSelections } from "../selection/task_selection_store";

	export let bucket: AxisBucket;
	export let count: number;
	export let headingLevel: 2 | 3 = 2;
	export let className = "";
	export let collapsible = false;
	export let isCollapsed = false;
	export let onToggleCollapse: (() => void) | undefined = undefined;
	/** Overrides the toggle's accessible name, e.g. for a single List cell. */
	export let toggleLabel: string | undefined = undefined;
	/** Set when this header belongs to a specific column's cell in column-dominant List layout. */
	export let column: PrimaryBucketId | undefined = undefined;

	const boardContext = getBoardContext();
	$: ({ app, taskActions, columnDefinitions, excludedTags, propertySchemaOption } = $boardContext);

	$: fileGroupTargetFile = (() => {
		if (!app) return null;
		const value = bucket.meta?.value;
		const path = bucket.meta?.source?.kind === "heading" ? parseHeadingDestination(value)?.filePath
			: bucket.meta?.source?.kind === "file" && typeof value === "string" ? value : undefined;
		if (!path || (taskActions?.isPathInScope && !taskActions.isPathInScope(path))) return null;
		const file = app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? file : null;
	})();
	$: readonly = taskActions === undefined;
	$: draggingData = readonly ? null : $isDraggingStore;
	$: effectiveDropColumn = column ?? ((draggingData?.fromColumn ?? "uncategorised") as PrimaryBucketId);
	$: resolvedColumnFile = draggingData && app
		? resolveColumnTargetFile(
			effectiveDropColumn,
			columnDefinitions,
			app.vault,
			taskActions?.isPathInScope,
		)
		: null;
	$: groupDropPlan = collapsible && isCollapsed && draggingData
		? deriveCollapsedGroupDropPlan({
			dragging: draggingData,
			column,
			secondaryId: bucket.id,
			bucketMeta: bucket.meta,
			fileGroupTargetFilePath: fileGroupTargetFile?.path ?? null,
			canWriteProperties: getPropertyWriteAdapter(propertySchemaOption) !== null,
			columnDefinitions,
			columnTargetFilePath: resolvedColumnFile ? (resolvedColumnFile.file?.path ?? null) : undefined,
		})
		: null;

	// A collapsed section's header takes drops for the hidden section. It is
	// outlined whenever it can take the current drag, so hovering adds nothing.
	const headerZone: DropZoneAdapter = {
		accepts: () => isCollapsed && groupDropPlan !== null,
		over: () => {},
		leave: () => {},
		drop: () => handleDrop(),
	};

	async function handleDrop() {
		if (!isCollapsed || !groupDropPlan || !draggingData || !taskActions) return;
		const taskIds = draggingData.draggedTaskIds;
		if (taskIds.length === 0) return;
		await executeDropPlan({
			plan: groupDropPlan,
			taskActions,
			taskIds,
			taskSecondaryIds: draggingData.taskSecondaryIds,
			targetFile: fileGroupTargetFile,
			column: column ?? ((draggingData.fromColumn ?? "uncategorised") as PrimaryBucketId),
			excludedTags,
		});
		clearColumnSelections(taskIds);
	}
</script>

<svelte:element
	this={`h${headingLevel}`}
	class={`mobile-section-heading ${className}`}
	class:drop-target={groupDropPlan !== null}
	use:dropZone={readonly ? undefined : headerZone}
>
	{#if collapsible && readonly}
		<span class="mobile-group-toggle is-static" aria-hidden="true">{isCollapsed ? "▶" : "▼"}</span>
	{:else if collapsible}
		<button type="button" class="mobile-group-toggle" on:click={onToggleCollapse}
			aria-expanded={!isCollapsed}
			aria-label={toggleLabel ?? `${isCollapsed ? "Expand" : "Collapse"} ${bucket.label} swimlane`}>
			{isCollapsed ? "▶" : "▼"}
		</button>
	{/if}
	<GroupLabel {bucket} /> <span class="mobile-section-count">{isCollapsed ? count : formatListTaskCount(count)}</span>
</svelte:element>

<style>
	.mobile-group-toggle {
		border: 0;
		padding: 0;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}
	.mobile-group-toggle.is-static { cursor: inherit; }
	.mobile-group-toggle:focus-visible { outline: 2px solid var(--interactive-accent); }
	.drop-target { outline: 2px dashed var(--interactive-accent); outline-offset: -2px; }
</style>
