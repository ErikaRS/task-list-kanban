<script lang="ts">
	import { tick } from "svelte";
	import Icon from "../components/icon.svelte";
	import FilterEditor from "../filters/filter_editor.svelte";
	import FilterSuggestionList from "../filters/filter_suggestion_list.svelte";
	import type { FilterQuery } from "../filters/filter_query";
	import type { SavedFilterEntry } from "../filters/filter_state";
	import {
		applyFilterSuggestion,
		getFilterSuggestions,
		stepSuggestionIndex,
		type FilterSuggestion,
	} from "../filters/filter_suggestions";

	export let filterQueryText: string;
	export let appliedQueryText: string;
	export let filterSyntaxError: string;
	export let filterEditorExpanded = false;
	export let filterInputEl: HTMLInputElement | undefined = undefined;
	export let draftQuery: FilterQuery;
	export let dateFilterKeys: { key: string; label: string }[];
	export let availableTags: string[];
	export let taskFilePaths: string[];
	export let propertyKeys: readonly { key: string; label: string }[];
	export let propertyValues: ReadonlyMap<string, readonly string[]>;
	export let savedFilterEntries: SavedFilterEntry[];
	export let savedFilterListExpanded = false;
	export let onApplyFilter: () => boolean;
	export let onClearFilter: () => void;
	export let onApplySavedFilter: (entry: SavedFilterEntry) => void;
	export let onDeleteSavedFilter: (entry: SavedFilterEntry) => void;
	export let onSaveFilter: (name: string | undefined) => void;

	let barSuggestions: FilterSuggestion[] = [];
	// -1 = list open but nothing highlighted, so Enter still applies the
	// query; ArrowDown opts into the list.
	let barSuggestionIndex = -1;
	let barSuggestionsVisible = false;

	$: suggestionContext = {
		tags: availableTags,
		filePaths: taskFilePaths,
		dateKeys: dateFilterKeys,
		propertyKeys,
		propertyValues,
		// Only named saves are suggestible — an unnamed entry has no text
		// to complete (its query still applies from the editor's list).
		savedFilterNames: savedFilterEntries
			.map((entry) => entry.name)
			.filter((name): name is string => !!name),
	};

	export function hideSuggestions() {
		barSuggestionsVisible = false;
		barSuggestionIndex = -1;
	}

	function refreshBarSuggestions() {
		const caret = filterInputEl?.selectionStart ?? filterQueryText.length;
		barSuggestions = getFilterSuggestions(
			filterQueryText,
			caret,
			suggestionContext,
		);
		barSuggestionIndex = -1;
		barSuggestionsVisible = barSuggestions.length > 0;
	}

	function handleFilterInput() {
		filterSyntaxError = "";
		refreshBarSuggestions();
	}

	async function acceptBarSuggestion(suggestion: FilterSuggestion) {
		// A saved-filter suggestion applies that filter: the whole query is
		// replaced (never merged) and committed, matching the editor's list.
		if (suggestion.kind === "saved") {
			const entry = savedFilterEntries.find(
				(candidate) => candidate.name === suggestion.label,
			);
			if (entry) {
				onApplySavedFilter(entry);
				await tick();
				filterInputEl?.focus();
				filterInputEl?.setSelectionRange(
					filterQueryText.length,
					filterQueryText.length,
				);
				return;
			}
		}
		const applied = applyFilterSuggestion(filterQueryText, suggestion);
		filterQueryText = applied.text;
		filterSyntaxError = "";
		await tick();
		filterInputEl?.focus();
		filterInputEl?.setSelectionRange(applied.caret, applied.caret);
		// Accepting a prefix (`tag:` …) flows straight into value
		// suggestions; accepting a value completes the token.
		if (suggestion.kind === "prefix") {
			refreshBarSuggestions();
		} else {
			hideSuggestions();
		}
	}

	function handleFilterInputKeydown(e: KeyboardEvent) {
		if (barSuggestionsVisible && barSuggestions.length > 0) {
			if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				barSuggestionIndex = stepSuggestionIndex(
					barSuggestions.length,
					barSuggestionIndex,
					e.key === "ArrowDown" ? 1 : -1,
				);
				return;
			}
			if (e.key === "Tab") {
				e.preventDefault();
				void acceptBarSuggestion(barSuggestions[Math.max(barSuggestionIndex, 0)]!);
				return;
			}
			if (e.key === "Enter" && barSuggestionIndex >= 0) {
				e.preventDefault();
				void acceptBarSuggestion(barSuggestions[barSuggestionIndex]!);
				return;
			}
			if (e.key === "Escape") {
				// Dismiss only the suggestions; a second Esc (reaching the
				// window handler) collapses the expanded editor.
				e.stopPropagation();
				hideSuggestions();
				return;
			}
		}
		if (e.key === "Enter") {
			hideSuggestions();
			onApplyFilter();
		}
	}

	function handleFilterInputClick() {
		// A click moves the caret; retarget an already-open list rather than
		// popping it open on mere focus.
		if (barSuggestionsVisible) {
			refreshBarSuggestions();
		}
	}

	function applyEditorQuery(next: string) {
		filterQueryText = next;
		filterSyntaxError = "";
	}

	function searchFromEditor() {
		if (onApplyFilter()) filterEditorExpanded = false;
	}
</script>

<div class="filter-bar">
	<Icon name="search" size={16} opacity={0.7} />
	<input
		type="text"
		class="filter-bar-input"
		bind:this={filterInputEl}
		bind:value={filterQueryText}
		on:input={handleFilterInput}
		on:keydown={handleFilterInputKeydown}
		on:click={handleFilterInputClick}
		on:blur={hideSuggestions}
		placeholder={'Filter tasks — e.g. "big rocks" tag:home file:projects due:<$TODAY'}
		aria-label="Filter tasks (press Enter to apply)"
		spellcheck="false"
	/>
	{#if filterQueryText !== "" || appliedQueryText !== ""}
		<button
			class="filter-bar-clear"
			aria-label="Clear filter"
			on:click={() => { hideSuggestions(); onClearFilter(); }}
		>
			×
		</button>
	{/if}
	<button
		class="filter-bar-expand"
		aria-label={filterEditorExpanded
			? "Hide search options"
			: "Show search options"}
		aria-expanded={filterEditorExpanded}
		on:click={() => (filterEditorExpanded = !filterEditorExpanded)}
	>
		<Icon name="sliders-horizontal" size={18} />
	</button>
</div>
{#if filterSyntaxError}
	<div class="filter-syntax-error" role="alert">{filterSyntaxError}</div>
{/if}
{#if barSuggestionsVisible}
	<FilterSuggestionList
		suggestions={barSuggestions}
		selectedIndex={barSuggestionIndex}
		onAccept={acceptBarSuggestion}
	/>
{/if}
{#if filterEditorExpanded}
	<FilterEditor
		query={draftQuery}
		draftText={filterQueryText}
		dateKeys={dateFilterKeys}
		tagSuggestionItems={availableTags}
		fileSuggestionItems={taskFilePaths}
		{propertyKeys}
		{propertyValues}
		savedFilters={savedFilterEntries}
		savedListExpanded={savedFilterListExpanded}
		onChange={applyEditorQuery}
		onSearch={searchFromEditor}
		onInvalidSearch={(message) => (filterSyntaxError = message)}
		onClear={() => { hideSuggestions(); onClearFilter(); }}
		{onApplySavedFilter}
		{onDeleteSavedFilter}
		{onSaveFilter}
		onToggleSavedList={(expanded) => (savedFilterListExpanded = expanded)}
	/>
{/if}

<style lang="scss">
	.filter-bar {
		display: flex;
		align-items: center;
		gap: var(--size-2-3);
		height: var(--view-toolbar-control-height);
		min-height: 0;
		box-sizing: border-box;
		padding: 0 var(--size-2-3) 0 var(--size-4-3);
		background: var(--background-primary);
		border: var(--input-border-width, 1px) solid var(--background-modifier-border);
		border-radius: 999px;
		box-shadow: var(--shadow-s);

		&:focus-within {
			box-shadow: 0 0 0 2px var(--background-modifier-border-focus);
		}

		input.filter-bar-input {
			flex: 1 1 auto;
			min-width: 0;
			height: 100%;
			background: transparent;
			border: none;
			box-shadow: none;
			margin: 0;
			padding: 0;
			font-size: var(--font-ui-medium);
			line-height: 1;

			&:focus,
			&:focus-visible {
				border: none;
				box-shadow: none;
				outline: none;
			}
		}

		.filter-bar-clear,
		.filter-bar-expand {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			flex: 0 0 auto;
			width: 30px;
			height: 30px;
			margin: 0;
			padding: 0;
			background: transparent;
			border: none;
			box-shadow: none;
			cursor: pointer;
			color: var(--text-muted);
			font-size: 18px;
			line-height: 1;

			&:hover {
				color: var(--text-normal);
			}
		}

		.filter-bar-expand {
			border-radius: 999px;

			&:hover {
				background: var(--background-modifier-hover);
			}
		}
	}
</style>
