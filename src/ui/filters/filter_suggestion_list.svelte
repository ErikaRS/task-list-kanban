<script lang="ts">
	import type { FilterSuggestion } from "./filter_suggestions";

	export let suggestions: FilterSuggestion[];
	export let selectedIndex: number;
	export let onAccept: (suggestion: FilterSuggestion) => void;

	let listEl: HTMLUListElement | undefined;

	$: if (listEl && selectedIndex >= 0) {
		listEl.children[selectedIndex]?.scrollIntoView({ block: "nearest" });
	}
</script>

<!--
	Plain-text suggestion list anchored under its input (the host wraps the
	input in a position:relative container). mousedown is prevented so the
	input keeps focus and blur doesn't dismiss the list before click fires.
-->
<ul class="filter-suggestions" role="listbox" bind:this={listEl}>
	{#each suggestions as suggestion, index}
		<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
		<li
			role="option"
			aria-selected={index === selectedIndex}
			class:selected={index === selectedIndex}
			on:mousedown|preventDefault
			on:click={() => onAccept(suggestion)}
		>
			<span class="suggestion-label">{suggestion.label}</span>
			{#if suggestion.detail}
				<span class="suggestion-detail">{suggestion.detail}</span>
			{/if}
		</li>
	{/each}
</ul>
