<!--
	Read-only embedded board (SPEC 0057). It renders through the board's own
	Table adapter (board_matrix_desktop.svelte → DesktopMatrixGrid,
	DesktopAxisHeader, ColumnHeader, BoardCell) with no task actions, which
	puts every one of those components in read-only mode. Don't restyle the
	board here: a visual difference from the board belongs in those shared
	components (read-only branch) or nowhere. Which cards go where comes from
	board_presentation.ts. See the embed parity matrix in
	README.architecture.md.
-->
<script lang="ts">
	import type { App } from "obsidian";
	import { readable, type Readable } from "svelte/store";
	import BoardMatrixDesktop from "../board/board_matrix_desktop.svelte";
	import { createColumnData } from "../columns/columns";
	import { PropertyDisplayMode } from "../settings/settings_store";
	import { PropertySchemaOption } from "../../parsing/properties/property_schema";
	import type { EmbedState } from "./embedded_board_controller";

	export let app: App;
	export let stateStore: Readable<EmbedState | { kind: "idle" }>;
	export let onOpenBoard: (e: MouseEvent | KeyboardEvent) => void = () => {};

	$: state = $stateStore;
	$: ready = state.kind === "ready" ? state : undefined;
	$: settings = ready?.settings;
	$: height = ready?.height ?? 420;
	$: columnData = createColumnData(settings?.columns ?? []);
	$: columnTagTableStore = readable(columnData.columnTagTable);
	$: columnColourTableStore = readable(columnData.columnColourTable);
	$: columnMatchTagTableStore = readable(columnData.columnMatchTagTable);
	$: columnSubtitleTableStore = readable(columnData.columnSubtitleTable);
	let viewportWidth = 0;

	// Live Preview: keep the editor from moving its cursor into the block.
	function stopEditorFocus(e: Event) {
		e.stopPropagation();
	}
</script>

<div
	class="tlk-embed"
	class:is-ready={!!ready}
	contenteditable="false"
	role="presentation"
	on:mousedown={stopEditorFocus}
	on:click={stopEditorFocus}
>
	{#if state.kind === "error"}
		<div class="tlk-embed-message is-error" role="alert">
			<div class="tlk-embed-message-title">{state.title}</div>
			{#each state.messages as message}
				<div class="tlk-embed-message-detail">{message}</div>
			{/each}
		</div>
	{:else if ready && settings}
		{#each ready.warnings as warning}
			<div class="tlk-embed-warning">{warning}</div>
		{/each}
		<div class="tlk-embed-scroll" style:max-height="{height}px" bind:clientWidth={viewportWidth}>
			<BoardMatrixDesktop
				{app}
				matrix={ready.presentation.renderedMatrix}
				isVerticalFlow={ready.presentation.isVerticalFlow}
				taskCountLabel={ready.presentation.countLabel}
				{columnTagTableStore}
				{columnColourTableStore}
				{columnMatchTagTableStore}
				{columnSubtitleTableStore}
				showFilepath={settings.showFilepath ?? true}
				propertyDisplay={settings.propertyDisplay ?? PropertyDisplayMode.None}
				propertySchemaOption={settings.propertySchema ?? PropertySchemaOption.None}
				consolidateTags={settings.consolidateTags ?? false}
				excludedTags={settings.excludedTags ?? []}
				treatNestedTasksAsSubtasks={settings.treatNestedTasksAsSubtasks ?? false}
				uncategorizedColumnName={settings.uncategorizedColumnName}
				doneColumnName={settings.doneColumnName}
				columnWidth={`${settings.columnWidth ?? 300}px`}
				{viewportWidth}
				onOpenCard={onOpenBoard}
			>
				<svelte:fragment slot="summary-action">
					<button type="button" class="tlk-embed-board-name" title="Open board" on:click={(e) => onOpenBoard(e)}>
						{ready.boardName}
					</button>
					{#if ready.overrideLabel}
						<span class="tlk-embed-chip" title="Applies to this embed only">{ready.overrideLabel}</span>
					{/if}
				</svelte:fragment>
			</BoardMatrixDesktop>
		</div>
	{:else}
		<div class="tlk-embed-message">Loading board…</div>
	{/if}
</div>

<style>
	.tlk-embed {
		border: var(--border-width) solid var(--background-modifier-border);
		border-radius: var(--radius-m);
		background: var(--background-primary);
		font-size: var(--font-text-size);
	}
	/* The board's grid draws its own frame. */
	.tlk-embed.is-ready {
		border: none;
		background: transparent;
	}
	/* Inside a note, `.markdown-rendered` heading styles would reach the
	   board's header headings. Reset what the board components don't set, so
	   headers look as they do in the board view. */
	.tlk-embed :global(h2),
	.tlk-embed :global(h3) {
		color: var(--text-normal);
		font-family: inherit;
		font-variant: normal;
		border: none;
		padding: 0;
	}
	.tlk-embed-scroll {
		overflow: auto;
		border-radius: var(--radius-m);
	}
	.tlk-embed-board-name {
		all: unset;
		cursor: pointer;
		font-weight: var(--font-semibold);
		color: var(--text-normal);
	}
	.tlk-embed-board-name:hover {
		color: var(--text-accent);
	}
	.tlk-embed-board-name:focus-visible {
		outline: 2px solid var(--background-modifier-border-focus);
		outline-offset: 2px;
		border-radius: var(--radius-s);
	}
	.tlk-embed-chip {
		padding: 0 var(--size-4-2);
		border: var(--border-width) solid var(--background-modifier-border);
		border-radius: var(--radius-l);
	}
	.tlk-embed-warning {
		padding: var(--size-2-2) var(--size-4-3);
		color: var(--text-warning);
		font-size: var(--font-ui-smaller);
	}
	.tlk-embed-message {
		padding: var(--size-4-3);
		color: var(--text-muted);
	}
	.tlk-embed-message.is-error {
		color: var(--text-normal);
		border-left: 3px solid var(--text-error);
	}
	.tlk-embed-message-title {
		font-weight: var(--font-semibold);
	}
	.tlk-embed-message-detail {
		color: var(--text-muted);
		font-size: var(--font-ui-small);
	}
</style>
