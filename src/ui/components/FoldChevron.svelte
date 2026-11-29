<script lang="ts">
	import { Platform } from "obsidian";

	/**
	 * Folds or unfolds everything nested under a card (SPEC 0059). Sits at
	 * the start of the card's summary row, shifted left under the checkbox.
	 */
	export let folded: boolean;
	export let onToggle: () => void;
</script>

<button
	type="button"
	class="fold-chevron"
	class:mobile={Platform.isMobile}
	aria-expanded={!folded}
	aria-label="Fold nested items"
	title={folded ? "Unfold nested items" : "Fold nested items"}
	on:click|stopPropagation={onToggle}
	on:keydown|stopPropagation
><span class="fold-chevron-glyph" aria-hidden="true">{folded ? "▶" : "▼"}</span></button>

<style lang="scss">
	.fold-chevron {
		position: relative;
		background: transparent;
		border: none;
		box-shadow: none;
		padding: 0;
		color: var(--text-muted);
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--task-line-marker-size, 20px);
		height: 14px;
		flex-shrink: 0;
		transition: color 0.15s ease;

		/* Shift to the left under the card's checkbox. */
		margin-left: calc(-1 * (var(--task-line-marker-size, 20px) + var(--task-line-column-gap, var(--size-2-3))));
		margin-right: var(--task-line-column-gap, var(--size-2-3));

		&:hover {
			color: var(--text-normal);
			background: transparent;
		}

		/* Mobile: grow the hit area to 32x32 without moving the layout. */
		&.mobile::before {
			content: "";
			position: absolute;
			inset: -9px -6px;
		}
	}

	.fold-chevron-glyph {
		font-size: 10px;
		line-height: 1;
	}
</style>
