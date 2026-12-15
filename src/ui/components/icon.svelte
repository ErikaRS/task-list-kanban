<script lang="ts">
	import { setIcon } from "obsidian";

	export let name: string;
	export let size: number = 16; // Default icon size in pixels
	export let opacity: number = 1;
	export let ariaLabel: string | undefined = undefined;

	let element: HTMLSpanElement | undefined;
	let renderedElement: HTMLSpanElement | undefined;
	let renderedName: string | undefined;

	$: if (element && name && (element !== renderedElement || name !== renderedName)) {
		renderedElement = element;
		renderedName = name;
		setIcon(element, name);
	}
</script>

<span
	bind:this={element}
	class="icon"
	style:width="{size}px"
	style:height="{size}px"
	style:opacity={opacity}
	aria-label={ariaLabel}
	role={ariaLabel ? "img" : undefined}
></span>

<style lang="scss">
	.icon {
		display: inline-flex;
		justify-content: center;
		align-items: center;
		flex-shrink: 0;

		:global(svg) {
			width: 100%;
			height: 100%;
		}
	}
</style>
