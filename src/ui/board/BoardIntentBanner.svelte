<script lang="ts">
	/**
	 * Board intent banner (SPEC 0068). Renders only while the board has an
	 * intent or the field has focus, so clearing the text to retype it doesn't
	 * unmount the field under the cursor; leaving it empty hides the banner.
	 */
	export let intent: string | undefined;
	export let onChange: (intent: string) => void;

	let input: HTMLInputElement | undefined;
	let focused = false;
	let valueOnFocus = "";

	$: visible = intent !== undefined || focused;

	function handleFocus() {
		focused = true;
		valueOnFocus = intent ?? "";
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === "Enter") {
			event.preventDefault();
			input?.blur();
		} else if (event.key === "Escape") {
			event.preventDefault();
			// Keep Obsidian from treating Escape as a workspace shortcut.
			event.stopPropagation();
			if (input) input.value = valueOnFocus;
			onChange(valueOnFocus);
			input?.blur();
		}
	}
</script>

{#if visible}
	<div class="board-intent">
		<!-- Target with a dart: Tabler Icons "target-arrow" (MIT, tabler.io/icons).
		     Obsidian's bundled Lucide set has no dart variant. -->
		<svg class="board-intent-icon" xmlns="http://www.w3.org/2000/svg" width="20" height="20"
			viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
			stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
			<path d="M12 7a5 5 0 1 0 5 5" />
			<path d="M13 3.055a9 9 0 1 0 7.941 7.945" />
			<path d="M15 6v3h3l3 -3h-3v-3l-3 3" />
			<path d="M15 9l-3 3" />
		</svg>
		<input
			bind:this={input}
			type="text"
			class="board-intent-input"
			value={intent ?? ""}
			aria-label="Board intent"
			spellcheck="false"
			on:focus={handleFocus}
			on:blur={() => (focused = false)}
			on:keydown={handleKeydown}
			on:input={(e) => onChange(e.currentTarget.value)}
		/>
	</div>
{/if}

<style lang="scss">
	// Same width and centering as .board-toolbar, so the two line up. The
	// accent edge and tint follow the theme's accent color.
	.board-intent {
		display: flex;
		align-items: center;
		gap: var(--size-4-3);
		box-sizing: border-box;
		width: 100%;
		max-width: min(1120px, calc(100% - var(--size-4-8)));
		margin: 0 auto var(--size-4-2) auto;
		padding: var(--size-4-2) var(--size-4-4);
		background: color-mix(in srgb, var(--interactive-accent) 12%, transparent);
		border-left: 4px solid var(--interactive-accent);
		border-radius: 0 var(--radius-m) var(--radius-m) 0;
		color: var(--text-accent);
	}

	.board-intent-icon {
		flex: 0 0 auto;
	}

	// The input itself is styled in styles.css: Obsidian's input rules
	// outrank Svelte's :where() component selectors.
</style>
