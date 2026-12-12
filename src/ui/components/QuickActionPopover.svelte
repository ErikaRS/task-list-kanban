<script lang="ts">
	import { onDestroy, onMount, tick } from "svelte";
	import {
		getTasksPriorityOption,
		PropertySchemaOption,
		type EditableDatePropertyKey,
	} from "../../parsing/properties";
	import { parseDateOnly } from "../../parsing/properties/value_parsers";
	import {
		addCalendarDays,
		calendarDayDiff,
		getEnabledQuickActionDateKeys,
		getQuickActionLabel,
		getQuickActionPriority,
		type QuickActionDates,
		type QuickActionSettings,
	} from "../tasks/quick_action";
	import Icon from "./icon.svelte";
	import { placeStatusPicker } from "./status_picker";

	export let anchor: HTMLElement;
	export let quickAction: QuickActionSettings;
	export let propertySchemaOption: PropertySchemaOption;
	export let targetCount = 1;
	export let today: Date;
	export let getVisibleBottom: (() => number) | undefined = undefined;
	export let onApply: (dates?: QuickActionDates) => void;
	export let onClose: (restoreFocus: boolean) => void;

	const DATE_LABELS: Record<EditableDatePropertyKey, string> = {
		due: "Due",
		scheduled: "Scheduled",
		start: "Start",
	};

	const label = getQuickActionLabel(quickAction);
	const enabledDateKeys = getEnabledQuickActionDateKeys(quickAction, propertySchemaOption);
	const hasDates = enabledDateKeys.length > 0;
	const todayIso = addCalendarDays(today, 0);
	const initialDate = addCalendarDays(today, 1);

	let daysInput = "1";
	let dateValues: Record<EditableDatePropertyKey, string> = {
		due: initialDate,
		scheduled: initialDate,
		start: initialDate,
	};

	let dialogEl: HTMLDivElement | undefined;
	let daysInputEl: HTMLInputElement | undefined;
	let applyButtonEl: HTMLButtonElement | undefined;
	let style = "visibility: hidden";
	const win = anchor.ownerDocument.defaultView ?? window;

	$: parsedDays = /^\d+$/.test(daysInput.trim()) ? Number.parseInt(daysInput.trim(), 10) : null;
	$: canDecrement = parsedDays === null || parsedDays > 0;
	$: canApply = !hasDates || enabledDateKeys.every((key) => parseDateOnly(dateValues[key] ?? "") !== null);

	$: summaryItems = (() => {
		const items: string[] = [];
		if (quickAction.status !== undefined) {
			items.push(
				quickAction.status === " " ? "Status: Unchecked [ ]" : `Status: [${quickAction.status}]`,
			);
		}
		const priority = getQuickActionPriority(quickAction, propertySchemaOption);
		if (priority) {
			if (propertySchemaOption === PropertySchemaOption.TasksPlugin) {
				const opt = getTasksPriorityOption(priority);
				items.push(`Priority: ${opt ? `${opt.emoji} ${opt.label}` : priority}`);
			} else {
				items.push(`Priority: ${priority}`);
			}
		}
		if (quickAction.tags && quickAction.tags.length > 0) {
			items.push(`Add tags: ${quickAction.tags.map((tag) => `#${tag}`).join(", ")}`);
		}
		if (quickAction.textLiterals && quickAction.textLiterals.length > 0) {
			items.push(`Add text: ${quickAction.textLiterals.join(", ")}`);
		}
		return items;
	})();

	function setAllDatesFromDays(days: number) {
		const clamped = Math.max(0, Math.floor(days));
		daysInput = String(clamped);
		const iso = addCalendarDays(today, clamped);
		const next = { ...dateValues };
		for (const key of enabledDateKeys) {
			next[key] = iso;
		}
		dateValues = next;
	}

	function handleDaysInput(e: Event) {
		const value = (e.currentTarget as HTMLInputElement).value;
		daysInput = value;
		if (/^\d+$/.test(value.trim())) {
			const n = Number.parseInt(value.trim(), 10);
			const iso = addCalendarDays(today, n);
			const next = { ...dateValues };
			for (const key of enabledDateKeys) {
				next[key] = iso;
			}
			dateValues = next;
		}
	}

	function stepDays(delta: 1 | -1) {
		const base = parsedDays ?? 0;
		setAllDatesFromDays(Math.max(0, base + delta));
	}

	function handleDateInput(key: EditableDatePropertyKey, e: Event) {
		const value = (e.currentTarget as HTMLInputElement).value;
		dateValues = { ...dateValues, [key]: value };
		const selected = enabledDateKeys.map((k) => dateValues[k]);
		const first = selected[0];
		if (first && selected.every((v) => v === first)) {
			const diff = calendarDayDiff(todayIso, first);
			daysInput = diff !== null && diff >= 0 ? String(diff) : "";
		} else {
			daysInput = "";
		}
	}

	function submit() {
		if (!canApply) return;
		if (!hasDates) {
			onApply(undefined);
			return;
		}
		const dates: QuickActionDates = {};
		for (const key of enabledDateKeys) {
			dates[key] = dateValues[key];
		}
		onApply(dates);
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

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			onClose(true);
		}
	}

	function handleScroll(e: Event) {
		if (e.target instanceof Node && dialogEl?.contains(e.target)) return;
		onClose(false);
	}

	onMount(() => {
		reposition();
		void tick().then(() => {
			reposition();
			if (hasDates && daysInputEl) {
				daysInputEl.focus({ preventScroll: true });
				daysInputEl.select();
			} else {
				applyButtonEl?.focus({ preventScroll: true });
			}
		});
		anchor.ownerDocument.addEventListener("scroll", handleScroll, true);
		win.addEventListener("resize", reposition);
		win.visualViewport?.addEventListener("resize", reposition);
		win.visualViewport?.addEventListener("scroll", reposition);
	});

	onDestroy(() => {
		anchor.ownerDocument.removeEventListener("scroll", handleScroll, true);
		win.removeEventListener("resize", reposition);
		win.visualViewport?.removeEventListener("resize", reposition);
		win.visualViewport?.removeEventListener("scroll", reposition);
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="tlk-quick-action-backdrop"
	on:click|preventDefault|stopPropagation={() => onClose(true)}
></div>
<div
	class="tlk-quick-action-popover"
	role="dialog"
	tabindex="-1"
	aria-label={targetCount > 1 ? `${label} (${targetCount} tasks)` : label}
	bind:this={dialogEl}
	{style}
	on:keydown={handleKeydown}
>
	<div class="tlk-quick-action-header">
		<span class="tlk-quick-action-title">
			{targetCount > 1 ? `${label} · ${targetCount} tasks` : label}
		</span>
		<button
			type="button"
			class="tlk-quick-action-close clickable-icon"
			aria-label="Close"
			on:click={() => onClose(true)}
		>
			<Icon name="lucide-x" size={14} />
		</button>
	</div>
	<form class="tlk-quick-action-body" on:submit|preventDefault={submit}>
		{#if hasDates}
			<div class="tlk-quick-action-days-row">
				<label class="tlk-quick-action-days-label" for="tlk-qa-days">In</label>
				<div class="tlk-quick-action-stepper">
					<button
						type="button"
						class="tlk-quick-action-step-btn"
						aria-label="Decrease days"
						disabled={!canDecrement}
						on:click={() => stepDays(-1)}
					>−</button>
					<input
						id="tlk-qa-days"
						bind:this={daysInputEl}
						type="number"
						min="0"
						step="1"
						inputmode="numeric"
						class="tlk-quick-action-days-input"
						aria-label="Days from today"
						value={daysInput}
						on:input={handleDaysInput}
					/>
					<button
						type="button"
						class="tlk-quick-action-step-btn"
						aria-label="Increase days"
						on:click={() => stepDays(1)}
					>+</button>
				</div>
				<span class="tlk-quick-action-days-unit">{parsedDays === 1 ? "day" : "days"}</span>
			</div>
			<div class="tlk-quick-action-date-list">
				{#each enabledDateKeys as key (key)}
					<label class="tlk-quick-action-date-row">
						<span class="tlk-quick-action-date-label">{DATE_LABELS[key]}</span>
						<input
							type="date"
							class="tlk-quick-action-date-input"
							aria-label={`${DATE_LABELS[key]} date`}
							value={dateValues[key]}
							on:input={(e) => handleDateInput(key, e)}
						/>
					</label>
				{/each}
			</div>
		{/if}

		{#if summaryItems.length > 0}
			<div class="tlk-quick-action-summary">
				<div class="tlk-quick-action-summary-heading">
					{hasDates ? "Also applies:" : "Will apply:"}
				</div>
				<ul class="tlk-quick-action-summary-list">
					{#each summaryItems as item}
						<li>{item}</li>
					{/each}
				</ul>
			</div>
		{/if}

		<div class="tlk-quick-action-footer">
			<button
				type="button"
				class="tlk-quick-action-cancel"
				on:click={() => onClose(true)}
			>Cancel</button>
			<button
				type="submit"
				class="tlk-quick-action-apply mod-cta"
				bind:this={applyButtonEl}
				disabled={!canApply}
			>Apply</button>
		</div>
	</form>
</div>
