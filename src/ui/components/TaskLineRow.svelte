<script lang="ts">
	import Icon from "./icon.svelte";

	export let depth = 0;
	export let hasActions = false;
	export let variant: "source" | "card" = "source";
	/**
	 * Render the drag grip left of the marker (SPEC 0060, SPEC 0062). The card
	 * reserves its space with `.has-drag-handle` (see task.svelte).
	 */
	export let dragHandle = false;
	/**
	 * With a mouse, the grip is the row's only drag source (SPEC 0062). While
	 * the row can't be dragged (it is being edited) the grip is hidden but keeps
	 * its space, so the row doesn't shift.
	 */
	export let dragEnabled = false;
	export let onDragStart: (e: DragEvent) => void = () => {};
	export let onDragEnd: (e: DragEvent) => void = () => {};

	// On a touchscreen, touch drags through the touch-drag controller even on
	// the grip, so a native drag that follows a touch press is cancelled.
	let lastPointerType = "mouse";
	function handleGripDragStart(e: DragEvent) {
		if (dragEnabled && lastPointerType === "mouse") onDragStart(e);
		else e.preventDefault();
	}
</script>

<div
	class="task-line-row"
	class:has-actions={hasActions}
	class:card-variant={variant === "card"}
	style:--task-line-depth={depth}
>
	<div class="task-line-marker">
		{#if dragHandle}
			<!-- Mouse-only drag source; keyboard and screen reader users move cards with ⋯ → Move to. -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<span
				class="task-line-drag-handle"
				class:is-disabled={!dragEnabled}
				title="Drag to move"
				aria-hidden="true"
				draggable={dragEnabled}
				on:pointerdown={(e) => (lastPointerType = e.pointerType)}
				on:dragstart={handleGripDragStart}
				on:dragend={onDragEnd}
			>
				<Icon name="lucide-grip-vertical" size={16} />
			</span>
		{/if}
		<slot name="marker" />
	</div>
	<div class="task-line-content">
		<slot />
	</div>
	{#if hasActions}
		<div class="task-line-actions">
			<slot name="actions" />
		</div>
	{/if}
</div>

<style lang="scss">
	.task-line-row {
		// The card sets --task-line-base-padding-left (task.svelte), so the grip
		// clearance and the subtask drop indicators agree. The fallback is the
		// grip-less layout.
		--task-line-indent-step: 1.65rem;
		--task-line-marker-size: 20px;
		--task-line-row-height: 1.3em;
		--task-line-column-gap: var(--size-2-2);
		--task-line-padding-left: calc(
			var(--task-line-base-padding-left, calc(var(--size-4-2) + 8px)) +
				(var(--task-line-depth) * var(--task-line-indent-step))
		);
		--task-line-block-padding: 0 var(--size-4-2) var(--size-2-1)
			var(--task-line-padding-left);

		display: grid;
		grid-template-columns: var(--task-line-marker-size) minmax(0, 1fr);
		column-gap: var(--task-line-column-gap);
		align-items: start;
		padding: var(--task-line-block-padding);

		&.has-actions {
			grid-template-columns: var(--task-line-marker-size) minmax(0, 1fr) auto;
		}

		&.card-variant {
			--task-line-column-gap: var(--size-2-3);
			--task-line-row-height: var(--task-content-line-height, 1.5rem);
			--task-line-block-padding: var(--size-4-2) var(--size-4-2)
				var(--size-4-2) var(--task-line-padding-left);
		}
	}

	.task-line-marker,
	.task-line-actions {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
		height: var(--task-line-row-height);
	}

	.task-line-marker {
		position: relative;
	}

	// SPEC 0062: the grip fills the row's left padding between the color strip
	// and the marker. The card's padding is strip + grip hit width, so at depth
	// 0 the hit area starts at the strip's inner edge and never covers it; deeper
	// rows carry it along with their indentation.
	.task-line-drag-handle {
		position: absolute;
		top: 0;
		right: 100%;
		display: var(--task-grip-display, flex);
		align-items: center;
		justify-content: flex-start;
		box-sizing: border-box;
		width: var(--task-grip-hit-width, 26px);
		height: 100%;
		padding-left: var(--task-grip-gap-before, 6px);
		color: var(--text-faint);
		cursor: grab;
		opacity: 0.4;
		transition: opacity 0.12s ease;

		&.is-disabled {
			visibility: hidden;
		}

		:global(svg) {
			width: var(--task-grip-icon-size, 16px);
			height: var(--task-grip-icon-size, 16px);
		}
	}

	.task-line-row:hover > .task-line-marker > .task-line-drag-handle {
		opacity: 1;
	}

	.task-line-content {
		display: block;
		min-width: 0;
		min-height: var(--task-line-row-height);
	}

	.task-line-actions {
		justify-content: flex-end;
	}
</style>
