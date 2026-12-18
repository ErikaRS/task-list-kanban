<script lang="ts">
	import { onMount } from "svelte";
	import type { AxisBucket } from "./board_matrix";
	import type { ColumnSizing } from "../settings/settings_store";
	import { AXIS_FOLDED_WIDTH, CELL_INSET, resolveColumnTrackWidth } from "./column_sizing";
	export let visualColumns: AxisBucket[];
	export let visualRows: AxisBucket[];
	export let showColumnHeaders = true;
	export let showRowHeaders = true;
	/** Card width in px, after the narrow-window clamp. Sets the cell's card size. */
	export let cardWidth = 300;
	export let columnSizing: ColumnSizing | undefined = undefined;
	export let viewportWidth = 0;
	export let fillViewport = true;
	export let taskCountLabel = "";
	/** Out: Fill only, whether every expanded column fits at card width. */
	export let fits = false;

	// Themes can change --border-width; read the grid's real border once.
	let gridEl: HTMLElement;
	let borderWidth = 1;
	onMount(() => {
		const measured = parseFloat(getComputedStyle(gridEl).borderLeftWidth);
		if (Number.isFinite(measured)) borderWidth = measured;
	});

	$: expandedCount = visualColumns.filter(bucket => !bucket.collapsed).length;
	// Track width is separate from card width (SPEC 0066): the cell's card
	// size follows Card width, so wider Fill columns wrap more cards per row.
	$: resolved = resolveColumnTrackWidth({
		sizing: columnSizing,
		cardWidth,
		viewportWidth,
		expandedCount,
		foldedCount: visualColumns.length - expandedCount,
		borderWidth,
	});
	$: fits = resolved.fits;
	$: fill = columnSizing === "fill";
	$: tracks = visualColumns
		.map(bucket => bucket.collapsed ? "var(--axis-folded-width)" : `${resolved.trackWidth}px`).join(" ");
	let headerHeight = 0;
	export let summaryHeight = 0;

	// Sticky offsets include borders and fractional pixels, just like normal layout.
	function measureHeight(node: HTMLElement, update: (height: number) => void) {
		const measure = () => update(node.getBoundingClientRect().height);
		const observer = new ResizeObserver(measure);
		measure();
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
	}
</script>

<!-- Geometry depends only on visual roles. Each row owns its sticky band so
	 the entire opaque surface leaves with the row, including folded gutters. -->
<div class="matrix-desktop" class:fill-viewport={fillViewport} style:grid-template-columns={tracks}
	bind:this={gridEl}
	style:--axis-folded-width="{AXIS_FOLDED_WIDTH}px"
	style:--axis-header-height="{showColumnHeaders ? headerHeight : 0}px"
	style:--summary-height="{taskCountLabel ? summaryHeight : 0}px"
	style:--viewport-width={viewportWidth > 0 ? `${viewportWidth}px` : "100%"}
	style:--cell-card-width="{cardWidth - CELL_INSET}px">
	{#if taskCountLabel}
		<div class="matrix-summary" use:measureHeight={(height) => summaryHeight = height}>
			<div class="matrix-summary-content">
				<slot name="summary-action" />
				<span aria-live="polite">{taskCountLabel}</span>
				<slot name="summary-tools" />
			</div>
		</div>
	{/if}
	{#if showColumnHeaders}
		<div class="axis-column-band" use:measureHeight={(height) => headerHeight = height}>
			{#each visualColumns as bucket (bucket.id)}
				<div class="axis-column-header">
					<div class="axis-column-decoration" aria-hidden="true">
						<slot name="column-decoration" {bucket} />
					</div>
					<div class="axis-column-content">
						<slot name="header" {bucket} role={"column" as const} />
					</div>
				</div>
			{/each}
		</div>
	{/if}
	{#each visualRows as bucket (bucket.id)}
		<section class="axis-row" class:collapsed={bucket.collapsed}>
			{#if showRowHeaders}
				<div class="axis-row-band">
					<div class="axis-row-content">
						<slot name="header" {bucket} role={"row" as const} />
					</div>
				</div>
			{/if}
			{#if !bucket.collapsed}
				{#each visualColumns as visualColumn (visualColumn.id)}
					<div class="cell-wrapper" class:collapsed={visualColumn.collapsed}>
						{#if !visualColumn.collapsed}
							<slot name="cell" {visualColumn} visualRow={bucket} {fill} cardsPerRow={resolved.cardsPerRow} />
						{/if}
					</div>
				{/each}
			{/if}
		</section>
	{/each}
</div>

<style>
	.matrix-desktop {
		display: grid;
		width: max-content;
		position: relative;
		isolation: isolate;
		border: var(--border-width) solid var(--background-modifier-border);
		border-radius: var(--radius-m);
		background: var(--background-primary);
	}
	.matrix-desktop.fill-viewport { min-width: 100%; }
	.matrix-summary, .axis-column-band, .axis-row, .axis-row-band { grid-column: 1 / -1; }
	/* Bands stick one border-width below the scrollport so they line up with
	   the archive pane. The grid's own top border scrolls away, so each band
	   paints it above itself: otherwise cards show through that strip (#240).
	   At rest the shadow lies on a border of the same color. */
	.matrix-summary, .axis-column-band, .axis-row-band {
		box-shadow: 0 calc(-1 * var(--border-width)) 0 var(--background-modifier-border);
	}
	.matrix-summary {
		position: sticky;
		top: var(--border-width);
		z-index: 4;
		background: var(--background-primary);
		padding: 3px 12px;
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		border-bottom: var(--border-width) solid var(--background-modifier-border);
	}
	.matrix-summary-content {
		position: sticky;
		left: 12px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		width: fit-content;
		max-width: calc(var(--viewport-width) - 24px);
	}
	.axis-column-band, .axis-row { display: grid; grid-template-columns: subgrid; }
	.axis-column-band {
		position: sticky;
		top: calc(var(--border-width) + var(--summary-height));
		z-index: 3;
		background: var(--background-secondary);
	}
	.axis-column-header {
		position: relative;
		min-width: 0;
		padding: 0;
		border-right: var(--border-width) solid var(--background-modifier-border);
		border-bottom: var(--border-width) solid var(--background-modifier-border);
	}
	.axis-column-decoration {
		position: absolute;
		inset: 0 0 auto;
		pointer-events: none;
	}
	.axis-column-content {
		--axis-label-size: var(--font-ui-small);
		--axis-label-weight: 650;
		--axis-label-spacing: normal;
		--axis-label-transform: none;
		--axis-label-padding: 8px 12px;
		position: sticky;
		left: 0;
		width: fit-content;
		max-width: min(100%, var(--viewport-width));
		min-height: 32px;
	}
	.axis-row { position: relative; grid-template-rows: auto 1fr; }
	.axis-row.collapsed { grid-template-rows: auto; }
	.axis-row-band {
		position: sticky;
		top: calc(var(--border-width) + var(--summary-height) + var(--axis-header-height));
		align-self: start;
		z-index: 2;
		background: var(--background-secondary);
		border-bottom: var(--border-width) solid var(--background-modifier-border);
	}
	.axis-row-content {
		--axis-label-size: max(11px, calc(var(--font-ui-small) - 3px));
		--axis-label-weight: 600;
		--axis-label-spacing: 0.065em;
		--axis-label-transform: uppercase;
		--axis-label-padding: 4px 12px;
		position: sticky;
		left: 0;
		width: min(100%, var(--viewport-width));
		min-height: 30px;
		background: var(--background-secondary);
	}
	.cell-wrapper {
		position: relative;
		z-index: 0;
		--column-width: var(--cell-card-width);
		min-width: 0;
		min-height: 188px;
		padding: 8px 16px;
		border-right: var(--border-width) solid var(--background-modifier-border);
		border-bottom: var(--border-width) solid var(--background-modifier-border);
		background: var(--background-primary);
	}
	.cell-wrapper.collapsed { padding: 0; }
</style>
