<script lang="ts">
	import { onDestroy, onMount, tick } from "svelte";
	import {
		PropertySchemaOption,
		type EditableDatePropertyKey,
	} from "../../parsing/properties";
	import { parseDateOnly } from "../../parsing/properties/value_parsers";
	import {
		addCalendarDays,
		calendarDayDiff,
		getEnabledQuickActionDateKeys,
		getQuickActionDatePresets,
		getQuickActionLabel,
		getQuickActionMetadataSummary,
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
	const presets = getQuickActionDatePresets(today);
	const metadataSummary = getQuickActionMetadataSummary(quickAction, propertySchemaOption).join(" · ");
	const todayIso = addCalendarDays(today, 0);
	const initialDate = addCalendarDays(today, 1);

	let mode: "presets" | "custom" = "presets";
	let daysInput = "1";
	let dateValues: Record<EditableDatePropertyKey, string> = {
		due: initialDate,
		scheduled: initialDate,
		start: initialDate,
	};

	let dialogEl: HTMLDivElement | undefined;
	let daysInputEl: HTMLInputElement | undefined;
	let style = "visibility: hidden";
	const win = anchor.ownerDocument.defaultView ?? window;

	$: parsedDays = /^\d+$/.test(daysInput.trim()) ? Number.parseInt(daysInput.trim(), 10) : null;
	$: canDecrement = parsedDays === null || parsedDays > 0;
	$: canApplyCustom = enabledDateKeys.every((key) => parseDateOnly(dateValues[key] ?? "") !== null);

	function buildUniformDates(isoDate: string): QuickActionDates {
		const dates: QuickActionDates = {};
		for (const key of enabledDateKeys) {
			dates[key] = isoDate;
		}
		return dates;
	}

	function applyPreset(isoDate: string) {
		onApply(buildUniformDates(isoDate));
	}

	async function openCustomMode() {
		mode = "custom";
		await tick();
		reposition();
		if (daysInputEl) {
			daysInputEl.focus({ preventScroll: true });
			daysInputEl.select();
		}
	}

	async function backToPresets() {
		mode = "presets";
		await tick();
		reposition();
		menuButtons()[0]?.focus({ preventScroll: true });
	}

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

	function submitCustom() {
		if (!canApplyCustom) return;
		const dates: QuickActionDates = {};
		for (const key of enabledDateKeys) {
			dates[key] = dateValues[key];
		}
		onApply(dates);
	}

	function menuButtons(): HTMLButtonElement[] {
		return Array.from(
			dialogEl?.querySelectorAll<HTMLButtonElement>(".tlk-quick-action-menu-item") ?? [],
		);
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
			return;
		}
		if (mode !== "presets") return;
		const items = menuButtons();
		if (items.length === 0) return;
		const active = anchor.ownerDocument.activeElement;
		const index = items.indexOf(
			(active instanceof HTMLButtonElement ? active : e.target) as HTMLButtonElement,
		);
		if (e.key === "ArrowDown") {
			e.preventDefault();
			e.stopPropagation();
			items[(index + 1 + items.length) % items.length]?.focus();
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			e.stopPropagation();
			items[(index - 1 + items.length) % items.length]?.focus();
		} else if (e.key === "Home") {
			e.preventDefault();
			e.stopPropagation();
			items[0]?.focus();
		} else if (e.key === "End") {
			e.preventDefault();
			e.stopPropagation();
			items[items.length - 1]?.focus();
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
			menuButtons()[0]?.focus({ preventScroll: true });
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
	role={mode === "presets" ? "menu" : "dialog"}
	tabindex="-1"
	aria-label={targetCount > 1 ? `${label} (${targetCount} tasks)` : label}
	bind:this={dialogEl}
	{style}
	on:keydown={handleKeydown}
>
	{#if mode === "presets"}
		<div class="tlk-quick-action-menu-header">
			<div class="tlk-quick-action-title">
				{targetCount > 1 ? `${label} · ${targetCount} tasks` : label}
			</div>
			{#if metadataSummary}
				<div class="tlk-quick-action-subtitle">{metadataSummary}</div>
			{/if}
		</div>
		<div class="tlk-quick-action-menu-list">
			{#each presets as preset (preset.id)}
				<button
					type="button"
					role="menuitem"
					class="tlk-quick-action-menu-item"
					on:click={() => applyPreset(preset.isoDate)}
				>
					<span class="tlk-quick-action-menu-label">{preset.label}</span>
					<span class="tlk-quick-action-menu-hint">{preset.dateHint}</span>
				</button>
			{/each}
		</div>
		<div class="tlk-quick-action-menu-footer">
			<button
				type="button"
				role="menuitem"
				class="tlk-quick-action-menu-item tlk-quick-action-pick-date"
				on:click={() => void openCustomMode()}
			>
				<span class="tlk-quick-action-pick-icon" aria-hidden="true">
					<Icon name="lucide-calendar" size={15} />
				</span>
				<span class="tlk-quick-action-menu-label">Pick date…</span>
			</button>
		</div>
	{:else}
		<div class="tlk-quick-action-header">
			<button
				type="button"
				class="tlk-quick-action-back clickable-icon"
				aria-label="Back to quick picks"
				on:click={() => void backToPresets()}
			>
				<Icon name="lucide-arrow-left" size={14} />
			</button>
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
		<form class="tlk-quick-action-body" on:submit|preventDefault={submitCustom}>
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

			{#if metadataSummary}
				<div class="tlk-quick-action-summary">{metadataSummary}</div>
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
					disabled={!canApplyCustom}
				>Apply</button>
			</div>
		</form>
	{/if}
</div>
