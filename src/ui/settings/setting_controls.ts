import { Setting, type App } from "obsidian";
import type { SettingValues } from "./settings_store";
import { hasDateTemplate, resolveDateTemplate } from "../tasks/path_scope";
import { taskColorHex } from "../board/task_colors";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
} from "../tasks/status_markers";
import type { DropPosition } from "./column_reorder";

export type OverrideChipDecorator = (
	containerEl: HTMLElement,
	keys: readonly (keyof SettingValues)[],
) => void;

export function normalizePathInput(raw: string): string {
	return raw.trim().replace(/^\//, "").replace(/\/$/, "");
}

export function normalizeTagInput(raw: string): string {
	return raw.trim().replace(/^#/, "");
}

/**
 * A text setting that only commits valid values: invalid input gets an
 * error border and tooltip while the last valid value stays in effect.
 */
export function addValidatedTextSetting(
	container: HTMLElement,
	options: {
		name: string;
		desc: string;
		value: string;
		validTitle: string;
		overrideKey?: keyof SettingValues;
		validate: (value: string) => string[];
		onValid: (value: string) => void;
		onCommit: () => void;
		decorateOverrideChip?: OverrideChipDecorator;
	},
): void {
	new Setting(container)
		.setName(options.name)
		.setDesc(options.desc)
		.addText((text) => {
			text.setValue(options.value);
			text.onChange((value) => {
				const errors = options.validate(value);
				if (errors.length > 0) {
					text.inputEl.setCssStyles({ borderColor: "var(--text-error)" });
					text.inputEl.title = `Invalid: ${errors.join(", ")}`;
				} else {
					text.inputEl.setCssStyles({ borderColor: "" });
					text.inputEl.title = options.validTitle;
					options.onValid(value);
					options.onCommit();
				}
			});
		})
		.then((setting) => {
			if (options.overrideKey && options.decorateOverrideChip) {
				options.decorateOverrideChip(setting.nameEl, [options.overrideKey]);
			}
		});
}

/**
 * A string-list editor: an input row (suggester + Enter/Add commit)
 * above removable rows. Empty, duplicate, and rejected values are
 * silently ignored.
 */
export function createStringListEditor(
	app: App,
	container: HTMLDivElement,
	options: {
		placeholder: string;
		normalize: (raw: string) => string;
		/** Values silently refused on add (e.g. the board's own folder). */
		reject?: (value: string) => boolean;
		/** Explanation shown when a value cannot be added. */
		rejectionMessage?: string;
		getItems: () => string[];
		setItems: (items: string[]) => void;
		/** Items to display; defaults to getItems. */
		renderItems?: () => string[];
		createSuggest: (inputEl: HTMLInputElement, commit: () => void) => void;
		/** Runs after every add/remove. */
		onChanged?: () => void;
		removeStyle: "icon" | "text";
		monospaceLabels?: boolean;
		warnWhenMissingFromVault?: boolean;
		/** Non-removable first row (the board's own folder). */
		pinnedRow?: { label: string; badge: string } | (() => { label: string; badge: string } | undefined);
	},
): { addRowEl: HTMLDivElement; refresh: () => void } {
	const addRowEl = container.createDiv({ cls: "settings-list-add-row" });
	const inputEl = addRowEl.createEl("input", {
		type: "text",
		placeholder: options.placeholder,
	});
	inputEl.addClass("setting-input");
	const listEl = container.createDiv();

	const refresh = () => {
		listEl.empty();
		const pinnedRow = typeof options.pinnedRow === "function"
			? options.pinnedRow()
			: options.pinnedRow;
		if (pinnedRow) {
			const row = listEl.createDiv({ cls: "settings-list-row" });
			row.createSpan({ cls: "settings-list-label", text: pinnedRow.label });
			row.createSpan({ cls: "settings-list-note", text: pinnedRow.badge });
		}
		for (const item of (options.renderItems ?? options.getItems)()) {
			const row = listEl.createDiv({ cls: "settings-list-row" });
			row.createSpan({
				cls: options.monospaceLabels ? "settings-list-label-mono" : "settings-list-label",
				text: item,
			});
			const resolvedItem = hasDateTemplate(item) ? resolveDateTemplate(item) : item;
			if (resolvedItem && resolvedItem !== item) {
				row.createSpan({
					cls: "settings-list-note",
					text: ` (today: ${resolvedItem})`,
				});
			}
			if (options.warnWhenMissingFromVault &&
				(!resolvedItem || !app.vault.getAbstractFileByPath(resolvedItem))) {
				row.createSpan({ cls: "settings-list-note is-warning", text: " (not found)" });
			}
			const removeButton = row.createEl("button", {
				text: options.removeStyle === "icon" ? "✕" : "Remove",
				cls:
					options.removeStyle === "icon"
						? "settings-list-remove-icon"
						: "settings-list-remove-text",
			});
			removeButton.addEventListener("click", () => {
				options.setItems(options.getItems().filter((candidate) => candidate !== item));
				refresh();
				options.onChanged?.();
			});
		}
	};

	const add = () => {
		const value = options.normalize(inputEl.value);
		if (!value) return;
		if (options.reject?.(value)) {
			inputEl.setCssStyles({ borderColor: "var(--text-error)" });
			inputEl.title = options.rejectionMessage ?? "This value cannot be added";
			return;
		}
		const items = options.getItems();
		if (items.includes(value)) return;
		options.setItems([...items, value]);
		inputEl.setCssStyles({ borderColor: "" });
		inputEl.title = "";
		inputEl.value = "";
		refresh();
		options.onChanged?.();
	};
	options.createSuggest(inputEl, add);

	const addButton = addRowEl.createEl("button", { text: "Add" });
	addButton.addEventListener("click", add);
	inputEl.addEventListener("keydown", (event: KeyboardEvent) => {
		if (event.key === "Enter") {
			event.preventDefault();
			add();
		}
	});

	refresh();
	return { addRowEl, refresh };
}

/**
 * Distinct status markers known to the board: unchecked `" "`, configured
 * picker order, optional done markers, and cancelled markers.
 */
export function getKnownStatusMarkers(
	settings: Pick<SettingValues, "statusMarkerOrder" | "doneStatusMarkers" | "cancelledStatusMarkers">,
	options: { includeDone?: boolean } = {},
): Set<string> {
	const done = options.includeDone ? (settings.doneStatusMarkers ?? DEFAULT_DONE_STATUS_MARKERS) : "";
	const cancelled = settings.cancelledStatusMarkers ?? DEFAULT_CANCELLED_STATUS_MARKERS;
	return new Set(Array.from(` ${settings.statusMarkerOrder ?? ""}${done}${cancelled}`));
}

/**
 * Swatch button + hidden native `<input type="color">` + hex text input,
 * shared by the column color popover and the task color rules editor.
 */
export function createHexColorField(
	parent: HTMLElement,
	options: {
		value: string | undefined;
		pickLabel: string;
		inputLabel: string;
		placeholder: string;
		fallbackSwatch?: string;
		fallbackPicker?: string;
		fallbackDisplay?: string;
		inputClasses?: string[];
		markInvalid?: boolean;
		onChange: (value: string) => void;
		onRefresh?: () => void;
	},
): { swatch: HTMLButtonElement; picker: HTMLInputElement; text: HTMLInputElement } {
	const swatch = parent.createEl("button", {
		cls: "column-editor-color-swatch",
		attr: { type: "button", "aria-label": options.pickLabel },
	});
	const picker = parent.createEl("input", {
		type: "color",
		cls: "column-editor-color-picker",
		attr: { tabindex: "-1", "aria-hidden": "true" },
	});
	const text = parent.createEl("input", {
		type: "text",
		value: options.value ?? options.fallbackDisplay ?? "",
		placeholder: options.placeholder,
		attr: { "aria-label": options.inputLabel },
	});
	text.addClass("setting-input");
	for (const cls of options.inputClasses ?? []) {
		text.addClass(cls);
	}

	const refresh = (raw: string | undefined) => {
		const specified = taskColorHex(raw);
		const displayColor = specified ?? options.fallbackDisplay;
		swatch.toggleClass("has-color", !!displayColor);
		swatch.style.setProperty(
			"--column-editor-swatch-color",
			displayColor ?? options.fallbackSwatch ?? "transparent",
		);
		picker.value = displayColor ?? options.fallbackPicker ?? "#000000";
		if (options.markInvalid) {
			text.setAttribute("aria-invalid", String(!!raw && !specified));
		}
		options.onRefresh?.();
	};

	swatch.addEventListener("click", () => picker.click());
	text.addEventListener("input", () => {
		options.onChange(text.value);
		refresh(text.value);
	});
	picker.addEventListener("input", () => {
		text.value = picker.value;
		options.onChange(picker.value);
		refresh(picker.value);
	});

	refresh(options.value);
	return { swatch, picker, text };
}

/**
 * HTML5 drag-and-drop list reorder controller shared by settings row lists.
 */
export function createListDragReorderController<T>(options: {
	getContainer: () => HTMLElement | null;
	rowSelector: string;
	getPayload: (item: T) => string;
	dropTargetClass?: string;
	onDrop: (dragged: T, target: T, position: DropPosition) => void;
}): {
	wire: (row: HTMLElement, handle: HTMLElement, item: T) => void;
	clear: () => void;
} {
	let dragged: T | null = null;
	let preview: { target: T; position: DropPosition } | null = null;

	const clearDropIndicators = () => {
		const container = options.getContainer();
		if (!container) return;
		container.querySelectorAll(options.rowSelector).forEach((candidate) => {
			candidate.classList.remove("is-drop-before", "is-drop-after");
			if (options.dropTargetClass) candidate.classList.remove(options.dropTargetClass);
		});
	};

	const clear = () => {
		dragged = null;
		preview = null;
		clearDropIndicators();
		const container = options.getContainer();
		container?.querySelectorAll(options.rowSelector).forEach((candidate) => {
			candidate.classList.remove("is-dragging");
		});
	};

	const positionFor = (row: HTMLElement, event: DragEvent): DropPosition => {
		const bounds = row.getBoundingClientRect();
		return event.clientY > bounds.top + bounds.height / 2 ? "after" : "before";
	};

	const wire = (row: HTMLElement, handle: HTMLElement, item: T) => {
		handle.draggable = true;
		handle.addEventListener("dragstart", (event) => {
			event.stopPropagation();
			dragged = item;
			preview = null;
			row.classList.add("is-dragging");
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData("text/plain", options.getPayload(item));
			}
		});
		handle.addEventListener("dragend", () => clear());
		row.addEventListener("dragover", (event) => {
			if (dragged === null) return;
			clearDropIndicators();
			if (dragged === item) return;
			event.preventDefault();
			event.stopPropagation();
			const position = positionFor(row, event);
			preview = { target: item, position };
			if (options.dropTargetClass) row.classList.add(options.dropTargetClass);
			row.classList.add(position === "after" ? "is-drop-after" : "is-drop-before");
			if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
		});
		row.addEventListener("dragleave", (event) => {
			if (event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
			if (preview?.target === item) preview = null;
			row.classList.remove("is-drop-before", "is-drop-after");
			if (options.dropTargetClass) row.classList.remove(options.dropTargetClass);
		});
		row.addEventListener("drop", (event) => {
			const currentDragged = dragged;
			if (currentDragged === null) return;
			event.preventDefault();
			event.stopPropagation();
			const position = preview?.target === item ? preview.position : positionFor(row, event);
			clear();
			if (currentDragged === item) return;
			options.onDrop(currentDragged, item, position);
		});
	};

	return { wire, clear };
}
