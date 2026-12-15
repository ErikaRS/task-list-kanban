import { Setting, type App } from "obsidian";
import type { SettingValues } from "./settings_store";
import { hasDateTemplate, resolveDateTemplate } from "../tasks/path_scope";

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
