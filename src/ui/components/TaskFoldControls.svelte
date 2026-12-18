<script lang="ts">
	import Icon from "./icon.svelte";

	export let onFoldAll: () => void;
	export let onUnfoldAll: () => void;
	export let disabled = false;
</script>

<div class="task-fold-controls" role="group" aria-label="Nested items">
	<button type="button" class="task-fold-command" {disabled}
		aria-label="Fold all nested items" title="Fold all nested items" on:click={onFoldAll}>
		<Icon name="lucide-chevron-right" size={16} />
	</button>
	<button type="button" class="task-fold-command" {disabled}
		aria-label="Unfold all nested items" title="Unfold all nested items" on:click={onUnfoldAll}>
		<Icon name="lucide-chevron-down" size={16} />
	</button>
</div>

<style>
	.task-fold-controls { display: inline-flex; align-items: center; flex: 0 0 auto; gap: 2px; }
	.task-fold-command {
		display: inline-flex; align-items: center; justify-content: center;
		width: 26px; height: 26px; min-width: 26px; min-height: 26px;
		box-sizing: border-box; margin: 0; padding: 3px;
		border: 0; border-radius: var(--radius-s); background: transparent;
		color: var(--text-muted); box-shadow: none; cursor: pointer;
	}
	.task-fold-command:hover:enabled { background: var(--background-modifier-hover); color: var(--text-normal); box-shadow: none; }
	.task-fold-command:focus-visible { outline: 2px solid var(--background-modifier-border-focus); outline-offset: 2px; }
	.task-fold-command:disabled { opacity: 0.5; cursor: default; }
</style>
