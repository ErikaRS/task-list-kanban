<script lang="ts">
	import { onDestroy, onMount, tick } from "svelte";
	import type { StatusChoice, StatusChoiceSection } from "../tasks/status_choices";
	import TaskStatusMarker from "./TaskStatusMarker.svelte";
	import Icon from "./icon.svelte";
	import { placeStatusPicker } from "./status_picker";

	export let anchor: HTMLElement;
	export let sections: StatusChoiceSection[];
	export let currentMarker: string | undefined = undefined;
	export let label: string;
	export let getVisibleBottom: (() => number) | undefined = undefined;
	export let onPick: (marker: string) => void;
	export let onClose: (restoreFocus: boolean) => void;

	/** Cells per grid row; the arrow keys move by it. */
	const COLUMNS = 5;
	const BACKDROP_CLICK_WAIT_MS = 400;
	/** Each row's heading, and what picking from it does to the card. */
	const SECTION_LABELS: Record<StatusChoiceSection["kind"], { label: string; description: string }> = {
		open: { label: "Open", description: "The task stays open, and the card stays on the board." },
		closed: { label: "Done or cancelled", description: "The task is finished. Done statuses move the card to Done." },
		hidden: { label: "Hides card", description: "Archived or ignored. The card leaves the board." },
	};

	let dialogEl: HTMLDivElement;
	let style = "visibility: hidden";
	// A press on the backdrop hides the picker at once and keeps the backdrop
	// until the click it produces, so the click doesn't land under it.
	let dismissing = false;
	let dismissTimer: number | undefined;
	const win = anchor.ownerDocument.defaultView ?? window;

	$: choices = sections.flatMap((section) => section.choices);
	$: focusIndex = Math.max(0, choices.findIndex((choice) => choice.marker === currentMarker));

	function choiceLabel(choice: StatusChoice): string {
		return choice.name ? `${choice.name} [${choice.marker}]` : `[${choice.marker}]`;
	}

	function reposition() {
		if (!dialogEl) return;
		const viewport = win.visualViewport;
		const top = viewport?.offsetTop ?? 0;
		const bottom = getVisibleBottom?.() ?? top + (viewport?.height ?? win.innerHeight);
		const anchorRect = anchor.getBoundingClientRect();
		dialogEl.style.maxHeight = "";
		const placed = placeStatusPicker(
			anchorRect,
			{ width: dialogEl.offsetWidth, height: dialogEl.scrollHeight },
			{ width: viewport?.width ?? win.innerWidth, top, bottom },
		);
		style = `left: ${Math.round(placed.left)}px; top: ${Math.round(placed.top)}px; max-height: ${Math.round(placed.maxHeight)}px`;
	}

	function cells(): HTMLButtonElement[] {
		return Array.from(dialogEl?.querySelectorAll<HTMLButtonElement>(".tlk-status-picker-cell") ?? []);
	}

	function focusCell(index: number) {
		focusIndex = index;
		cells()[index]?.focus({ preventScroll: false });
	}

	/** The index one grid row up or down, crossing into the next section at the same column. */
	function verticalIndex(index: number, direction: 1 | -1): number {
		let offset = 0;
		const bounds = sections.map((section) => {
			const start = offset;
			offset += section.choices.length;
			return { start, length: section.choices.length };
		});
		const sectionIndex = bounds.findIndex((b) => index >= b.start && index < b.start + b.length);
		const { start, length } = bounds[sectionIndex]!;
		const local = index - start;
		const sameSection = local + direction * COLUMNS;
		if (sameSection >= 0 && sameSection < length) return start + sameSection;
		const next = bounds[sectionIndex + direction];
		if (!next) return index;
		const column = local % COLUMNS;
		const rows = Math.ceil(next.length / COLUMNS);
		const row = direction === 1 ? 0 : rows - 1;
		return next.start + Math.min(row * COLUMNS + column, next.length - 1);
	}

	function handleKeydown(e: KeyboardEvent) {
		const index = cells().indexOf(e.target as HTMLButtonElement);
		let next: number | undefined;
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			onClose(true);
			return;
		}
		if (index < 0) return;
		if (e.key === "ArrowRight") next = Math.min(choices.length - 1, index + 1);
		else if (e.key === "ArrowLeft") next = Math.max(0, index - 1);
		else if (e.key === "ArrowDown") next = verticalIndex(index, 1);
		else if (e.key === "ArrowUp") next = verticalIndex(index, -1);
		else if (e.key === "Home") next = 0;
		else if (e.key === "End") next = choices.length - 1;
		if (next === undefined) return;
		e.preventDefault();
		e.stopPropagation();
		focusCell(next);
	}

	function handleFocusOut(e: FocusEvent) {
		const next = e.relatedTarget;
		if (next instanceof Node && !dialogEl.contains(next)) onClose(false);
	}

	function finishDismiss() {
		if (dismissTimer !== undefined) win.clearTimeout(dismissTimer);
		dismissTimer = undefined;
		onClose(true);
	}

	function handleBackdropPointerDown(e: PointerEvent) {
		e.preventDefault();
		dismissing = true;
	}

	function handleBackdropPointerUp() {
		if (!dismissing) return;
		dismissTimer = win.setTimeout(finishDismiss, BACKDROP_CLICK_WAIT_MS);
	}

	function handleBackdropClick(e: MouseEvent) {
		e.preventDefault();
		e.stopPropagation();
		// A click with no press on the backdrop is the tail of the gesture that opened the picker.
		if (dismissing) finishDismiss();
	}

	function handleScroll(e: Event) {
		if (e.target instanceof Node && dialogEl?.contains(e.target)) return;
		onClose(false);
	}

	onMount(() => {
		void tick().then(() => {
			reposition();
			cells()[focusIndex]?.focus({ preventScroll: true });
		});
		anchor.ownerDocument.addEventListener("scroll", handleScroll, true);
		win.addEventListener("resize", reposition);
		win.visualViewport?.addEventListener("resize", reposition);
		win.visualViewport?.addEventListener("scroll", reposition);
	});

	onDestroy(() => {
		if (dismissTimer !== undefined) win.clearTimeout(dismissTimer);
		anchor.ownerDocument.removeEventListener("scroll", handleScroll, true);
		win.removeEventListener("resize", reposition);
		win.visualViewport?.removeEventListener("resize", reposition);
		win.visualViewport?.removeEventListener("scroll", reposition);
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="tlk-status-picker-backdrop"
	on:pointerdown={handleBackdropPointerDown}
	on:pointerup={handleBackdropPointerUp}
	on:click={handleBackdropClick}
	on:contextmenu={(e) => { e.preventDefault(); if (dismissing) finishDismiss(); }}
></div>
{#if !dismissing}
	<div
		class="tlk-status-picker"
		role="dialog"
		tabindex="-1"
		aria-label={label}
		bind:this={dialogEl}
		{style}
		on:keydown={handleKeydown}
		on:focusout={handleFocusOut}
	>
		<div class="tlk-status-picker-header">
			<span class="tlk-status-picker-title">Choose status</span>
			<button
				type="button"
				class="tlk-status-picker-close clickable-icon"
				aria-label="Close"
				on:click={() => onClose(true)}
			>
				<Icon name="lucide-x" size={14} />
			</button>
		</div>
		<div role="radiogroup" aria-label="Statuses" class="tlk-status-picker-body">
			{#each sections as section (section.kind)}
				<div class="tlk-status-picker-section-label" title={SECTION_LABELS[section.kind].description}>
					{SECTION_LABELS[section.kind].label}
				</div>
				<div
					class="tlk-status-picker-grid"
					role="group"
					aria-label={`${SECTION_LABELS[section.kind].label}: ${SECTION_LABELS[section.kind].description}`}
				>
					{#each section.choices as choice (choice.marker)}
						{@const index = choices.indexOf(choice)}
						<button
							type="button"
							class="tlk-status-picker-cell"
							class:is-current={choice.marker === currentMarker}
							role="radio"
							aria-checked={choice.marker === currentMarker}
							aria-label={choiceLabel(choice)}
							title={choiceLabel(choice)}
							tabindex={index === focusIndex ? 0 : -1}
							data-marker={choice.marker}
							on:click={() => onPick(choice.marker)}
						>
							<TaskStatusMarker status={choice.marker} isDone={choice.role === "done"} size={20} />
							<span class="tlk-status-picker-raw">[{choice.marker}]</span>
						</button>
					{/each}
				</div>
			{/each}
		</div>
	</div>
{/if}
