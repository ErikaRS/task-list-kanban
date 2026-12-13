import { type App, Setting, setIcon } from "obsidian";
import {
	EDITABLE_DATE_PROPERTY_KEYS,
	getTasksPriorityOption,
	PropertySchemaOption,
	TASKS_PRIORITY_OPTIONS,
	type EditableDatePropertyKey,
} from "../../parsing/properties";
import {
	isValidDataviewPriority,
	isValidQuickActionStatus,
	isValidQuickActionTag,
	normalizeQuickActionTag,
	parseQuickAction,
	quickActionSchema,
	quickActionValidationError,
	type QuickActionSchema,
	type QuickActionSettings,
} from "../tasks/quick_action";
import { validateTextLiteral } from "../../parsing/text_literals/text_literals";
import type { SettingValues } from "./settings_store";
import { TagSuggest } from "./suggest";

const DATE_LABELS: Record<EditableDatePropertyKey, string> = {
	due: "Due date",
	scheduled: "Scheduled date",
	start: "Start date",
};

const DATE_CHIP_LABELS: Record<EditableDatePropertyKey, string> = {
	due: "Due",
	scheduled: "Scheduled",
	start: "Start",
};

const STANDARD_PRIORITY_VALUES = new Set<string>(
	TASKS_PRIORITY_OPTIONS.map((option) => option.value),
);

type AddableFieldKey =
	| "date:due"
	| "date:scheduled"
	| "date:start"
	| "priority"
	| "status"
	| "tag"
	| "text";

type EditingTarget =
	| { kind: "priority" }
	| { kind: "status" }
	| { kind: "tag"; index: number }
	| { kind: "text"; index: number };

/**
 * Shared compact chip-based draft editor for the board's Quick action setting
 * (SPEC 0071). Used in both Board settings and Global board defaults.
 */
export class QuickActionEditor {
	private draft: QuickActionSettings;
	private suggestions: Array<{ close(): void }> = [];
	private errorEl: HTMLElement | undefined;
	private editing: EditingTarget | null = null;
	private customStatusActive = false;
	private customDataviewPriorityActive = false;

	constructor(
		private app: App,
		private container: HTMLElement,
		private settings: SettingValues,
		private onChange: () => void,
		private decorateName?: (nameEl: HTMLElement) => void,
	) {
		this.draft = structuredClone(settings.quickAction ?? {});
		this.container.addClass("quick-action-editor");
		this.syncCustomModes();
		this.render();
	}

	destroy() {
		this.suggestions.forEach((suggest) => suggest.close());
		this.suggestions = [];
	}

	refresh() {
		this.draft = structuredClone(this.settings.quickAction ?? {});
		this.editing = null;
		this.syncCustomModes();
		this.render();
	}

	private syncCustomModes() {
		const markers = this.knownStatusMarkers();
		this.customStatusActive =
			this.draft.status !== undefined && !markers.has(this.draft.status);
		const dvPriority = this.draft.priority?.dataview;
		this.customDataviewPriorityActive =
			dvPriority !== undefined && !STANDARD_PRIORITY_VALUES.has(dvPriority);
	}

	private knownStatusMarkers(): Set<string> {
		return new Set(
			Array.from(
				` ${this.settings.statusMarkerOrder ?? ""}${this.settings.doneStatusMarkers ?? "xX"}${this.settings.cancelledStatusMarkers ?? "-"}`,
			),
		);
	}

	private changed() {
		const error = quickActionValidationError(this.draft);
		// Keep invalid drafts intact so the modal blocks saving without losing user input.
		this.settings.quickAction = error ? structuredClone(this.draft) : parseQuickAction(this.draft);
		this.errorEl?.setText(error ?? "");
		this.onChange();
	}

	private isEditing(target: EditingTarget): boolean {
		if (!this.editing || this.editing.kind !== target.kind) return false;
		if (target.kind === "tag" && this.editing.kind === "tag") {
			return this.editing.index === target.index;
		}
		if (target.kind === "text" && this.editing.kind === "text") {
			return this.editing.index === target.index;
		}
		return true;
	}

	private isEditingTargetValid(schema: QuickActionSchema | undefined): boolean {
		const target = this.editing;
		if (!target) return true;
		switch (target.kind) {
			case "priority": {
				if (!schema) return true;
				const value = this.draft.priority?.[schema];
				if (schema === "tasks") {
					return Boolean(value && getTasksPriorityOption(value.trim().toLowerCase()));
				}
				return isValidDataviewPriority(value);
			}
			case "status":
				return isValidQuickActionStatus(this.draft.status);
			case "tag": {
				const tags = this.draft.tags ?? [];
				const raw = tags[target.index] ?? "";
				const normalized = normalizeQuickActionTag(raw);
				if (!isValidQuickActionTag(normalized)) return false;
				return !tags.some(
					(other, idx) => idx !== target.index && normalizeQuickActionTag(other) === normalized,
				);
			}
			case "text": {
				const literals = this.draft.textLiterals ?? [];
				const raw = literals[target.index] ?? "";
				const others = literals.filter((_, idx) => idx !== target.index);
				return validateTextLiteral(raw, others) === null;
			}
		}
	}

	private finishEditingIfValid(schema: QuickActionSchema | undefined) {
		if (!this.editing) return;
		if (!this.isEditingTargetValid(schema)) return;
		if (this.editing.kind === "tag" && this.draft.tags) {
			const idx = this.editing.index;
			if (this.draft.tags[idx] !== undefined) {
				this.draft.tags[idx] = normalizeQuickActionTag(this.draft.tags[idx]);
			}
		}
		if (this.editing.kind === "text" && this.draft.textLiterals) {
			const idx = this.editing.index;
			if (this.draft.textLiterals[idx] !== undefined) {
				this.draft.textLiterals[idx] = this.draft.textLiterals[idx].trim();
			}
		}
		this.editing = null;
		this.changed();
		this.render();
	}

	private attachChipFocusOut(chip: HTMLElement, schema: QuickActionSchema | undefined) {
		chip.addEventListener("focusout", (event) => {
			const next = event.relatedTarget;
			if (
				next instanceof HTMLElement
				&& (chip.contains(next) || next.closest(".suggestion-container"))
			) {
				return;
			}
			this.finishEditingIfValid(schema);
		});
	}

	private removeChipButton(chip: HTMLElement, label: string, remove: () => void) {
		const button = chip.createEl("button", { attr: { type: "button", "aria-label": label } });
		button.addClass("quick-action-chip-remove");
		button.title = label;
		setIcon(button, "x");
		button.addEventListener("mousedown", (e) => {
			// Prevent triggering focusout commit before removal runs.
			e.preventDefault();
		});
		button.addEventListener("click", (e) => {
			e.stopPropagation();
			this.editing = null;
			remove();
			this.changed();
			this.render();
		});
	}

	private availableFields(schema: QuickActionSchema | undefined): Array<[AddableFieldKey, string]> {
		const options: Array<[AddableFieldKey, string]> = [];
		if (schema) {
			for (const key of EDITABLE_DATE_PROPERTY_KEYS) {
				if (this.draft.dates?.[key] !== true) {
					options.push([`date:${key}`, DATE_LABELS[key]]);
				}
			}
			if (this.draft.priority?.[schema] === undefined) {
				options.push(["priority", "Priority"]);
			}
		}
		if (this.draft.status === undefined) {
			options.push(["status", "Status marker"]);
		}
		options.push(["tag", "Tag"]);
		options.push(["text", "Text literal"]);
		return options;
	}

	private hasVisibleFields(schema: QuickActionSchema | undefined): boolean {
		if (schema) {
			if (EDITABLE_DATE_PROPERTY_KEYS.some((key) => this.draft.dates?.[key] === true)) return true;
			if (this.draft.priority?.[schema] !== undefined) return true;
		}
		if (this.draft.status !== undefined) return true;
		if ((this.draft.tags?.length ?? 0) > 0) return true;
		if ((this.draft.textLiterals?.length ?? 0) > 0) return true;
		return false;
	}

	private hasHiddenSchemaFields(schema: QuickActionSchema | undefined): boolean {
		if (schema) return false;
		const hasDates = EDITABLE_DATE_PROPERTY_KEYS.some((key) => this.draft.dates?.[key] === true);
		const hasPriority =
			this.draft.priority?.tasks !== undefined || this.draft.priority?.dataview !== undefined;
		return hasDates || hasPriority;
	}

	private addField(kind: AddableFieldKey, schema: QuickActionSchema | undefined) {
		let focusSelector: string | undefined;

		switch (kind) {
			case "date:due":
			case "date:scheduled":
			case "date:start": {
				const dateKey = kind.slice(5) as EditableDatePropertyKey;
				this.draft.dates = { ...this.draft.dates, [dateKey]: true };
				this.editing = null;
				break;
			}
			case "priority": {
				if (!schema) return;
				this.customDataviewPriorityActive = false;
				this.draft.priority = { ...this.draft.priority, [schema]: "medium" };
				this.editing = { kind: "priority" };
				focusSelector = ".quick-action-priority-select";
				break;
			}
			case "status": {
				this.customStatusActive = true;
				this.draft.status = "";
				this.editing = { kind: "status" };
				focusSelector = ".quick-action-custom-status";
				break;
			}
			case "tag": {
				const nextTags = [...(this.draft.tags ?? []), ""];
				this.draft.tags = nextTags;
				this.editing = { kind: "tag", index: nextTags.length - 1 };
				focusSelector = `[aria-label="Quick action tag ${nextTags.length}"]`;
				break;
			}
			case "text": {
				const nextLiterals = [...(this.draft.textLiterals ?? []), ""];
				this.draft.textLiterals = nextLiterals;
				this.editing = { kind: "text", index: nextLiterals.length - 1 };
				focusSelector = `[aria-label="Quick action text ${nextLiterals.length}"]`;
				break;
			}
		}

		this.changed();
		this.render();
		if (focusSelector) {
			this.container.querySelector<HTMLElement>(focusSelector)?.focus();
		}
	}

	private render() {
		this.destroy();
		this.container.empty();

		const schema = quickActionSchema(this.settings.propertySchema ?? PropertySchemaOption.None);
		const addable = this.availableFields(schema);

		const leadSetting = new Setting(this.container)
			.setName("Fields to apply")
			.setDesc("Add any combination of metadata; shows on cards once a field is configured.")
			.addDropdown((dropdown) => {
				dropdown.selectEl.setAttribute("aria-label", "Add quick action field");
				dropdown.addOption("", "Add field…");
				for (const [value, label] of addable) {
					dropdown.addOption(value, label);
				}
				dropdown.setValue("");
				dropdown.onChange((value) => {
					if (!value) return;
					this.addField(value as AddableFieldKey, schema);
				});
			});
		this.decorateName?.(leadSetting.nameEl);

		const hasFields = this.hasVisibleFields(schema);
		if (hasFields || Boolean(this.draft.name)) {
			const details = this.container.createDiv({ cls: "quick-action-details" });
			this.renderNameRow(details);

			if (hasFields) {
				const chips = details.createDiv({ cls: "quick-action-chips" });
				if (schema) {
					for (const key of EDITABLE_DATE_PROPERTY_KEYS) {
						if (this.draft.dates?.[key] === true) {
							this.renderDateChip(chips, key);
						}
					}
					if (this.draft.priority?.[schema] !== undefined) {
						this.renderPriorityChip(chips, schema);
					}
				}

				if (this.draft.status !== undefined) {
					this.renderStatusChip(chips, schema);
				}

				this.renderTagChips(chips, schema);
				this.renderTextLiteralChips(chips, schema);
			}
		}

		if (this.hasHiddenSchemaFields(schema)) {
			const hint = this.container.createDiv({ cls: "quick-action-hint" });
			hint.setText("Saved date or priority fields are hidden while property schema is none.");
		}

		this.errorEl = this.container.createDiv({ cls: "quick-action-error", attr: { role: "alert" } });
		this.errorEl.setText(quickActionValidationError(this.draft) ?? "");
	}

	private renderNameRow(parent: HTMLElement) {
		const row = parent.createDiv({ cls: "quick-action-name-row" });
		row.createSpan({ cls: "quick-action-name-label", text: "Name" });
		const input = row.createEl("input", {
			type: "text",
			value: this.draft.name ?? "",
			attr: { "aria-label": "Action name", placeholder: "Snooze" },
		});
		input.addClass("setting-input");
		input.addClass("quick-action-name-input");
		input.addEventListener("input", () => {
			this.draft.name = input.value || undefined;
			this.changed();
		});
	}

	private renderDateChip(parent: HTMLElement, key: EditableDatePropertyKey) {
		const chip = parent.createDiv({ cls: "quick-action-chip is-static" });
		chip.title = `${DATE_LABELS[key]} (picked when running the quick action)`;
		const iconEl = chip.createSpan({ cls: "quick-action-chip-icon" });
		setIcon(iconEl, "calendar");
		chip.createSpan({ cls: "quick-action-chip-text", text: DATE_CHIP_LABELS[key] });
		this.removeChipButton(chip, `Remove ${DATE_LABELS[key].toLowerCase()}`, () => {
			if (!this.draft.dates) return;
			const next = { ...this.draft.dates };
			delete next[key];
			this.draft.dates = Object.keys(next).length > 0 ? next : undefined;
		});
	}

	private priorityDisplayLabel(schema: QuickActionSchema): string {
		const value = this.draft.priority?.[schema] ?? "";
		if (schema === "tasks") {
			const option = getTasksPriorityOption(value.toLowerCase());
			return option ? `${option.emoji} ${option.label}` : value;
		}
		return value;
	}

	private renderPriorityChip(parent: HTMLElement, schema: QuickActionSchema) {
		const editing = this.isEditing({ kind: "priority" });
		const chip = parent.createDiv({
			cls: editing ? "quick-action-chip is-editing" : "quick-action-chip is-editable",
		});

		if (!editing) {
			const trigger = chip.createEl("button", {
				attr: { type: "button", "aria-label": "Edit quick action priority" },
			});
			trigger.addClass("quick-action-chip-trigger");
			trigger.title = "Click to change priority";
			const iconEl = trigger.createSpan({ cls: "quick-action-chip-icon" });
			setIcon(iconEl, "flag");
			trigger.createSpan({
				cls: "quick-action-chip-text",
				text: this.priorityDisplayLabel(schema),
			});
			trigger.addEventListener("click", () => {
				this.editing = { kind: "priority" };
				this.render();
				this.container.querySelector<HTMLElement>(".quick-action-priority-select")?.focus();
			});
		} else {
			this.attachChipFocusOut(chip, schema);
			const select = chip.createEl("select", {
				attr: { "aria-label": "Quick action priority" },
			});
			select.addClass("dropdown");
			select.addClass("quick-action-chip-select");
			select.addClass("quick-action-priority-select");

			if (schema === "tasks") {
				for (const option of TASKS_PRIORITY_OPTIONS) {
					select.createEl("option", { value: option.value, text: `${option.emoji} ${option.label}` });
				}
				select.value = this.draft.priority?.tasks ?? "medium";
				select.addEventListener("change", () => {
					this.draft.priority = { ...this.draft.priority, tasks: select.value };
					this.editing = null;
					this.changed();
					this.render();
				});
				select.addEventListener("keydown", (e) => {
					if (e.key === "Escape" || e.key === "Enter") {
						e.preventDefault();
						this.finishEditingIfValid(schema);
					}
				});
			} else {
				const current = this.draft.priority?.dataview ?? "";
				const dropdownValue = this.customDataviewPriorityActive
					? "custom"
					: STANDARD_PRIORITY_VALUES.has(current)
						? current
						: "custom";

				for (const option of TASKS_PRIORITY_OPTIONS) {
					select.createEl("option", { value: option.value, text: option.label });
				}
				select.createEl("option", { value: "custom", text: "Custom value" });
				select.value = dropdownValue;
				select.addEventListener("change", () => {
					if (select.value === "custom") {
						this.customDataviewPriorityActive = true;
						if (STANDARD_PRIORITY_VALUES.has(this.draft.priority?.dataview ?? "")) {
							this.draft.priority = { ...this.draft.priority, dataview: "" };
						}
						this.changed();
						this.render();
						this.container.querySelector<HTMLInputElement>(".quick-action-custom-priority")?.focus();
						return;
					}
					this.customDataviewPriorityActive = false;
					this.draft.priority = { ...this.draft.priority, dataview: select.value };
					this.editing = null;
					this.changed();
					this.render();
				});

				if (dropdownValue === "custom") {
					const input = chip.createEl("input", {
						type: "text",
						value: current,
						attr: { "aria-label": "Custom dataview priority", placeholder: "Priority" },
					});
					input.addClass("setting-input");
					input.addClass("quick-action-chip-input");
					input.addClass("quick-action-custom-priority");
					input.addEventListener("input", () => {
						this.draft.priority = { ...this.draft.priority, dataview: input.value };
						this.changed();
					});
					input.addEventListener("keydown", (e) => {
						if (e.key === "Enter" || e.key === "Escape") {
							e.preventDefault();
							this.finishEditingIfValid(schema);
						}
					});
				}
			}
		}

		this.removeChipButton(chip, "Remove priority", () => {
			if (!this.draft.priority) return;
			const next = { ...this.draft.priority };
			delete next[schema];
			this.draft.priority = Object.keys(next).length > 0 ? next : undefined;
			if (schema === "dataview") this.customDataviewPriorityActive = false;
		});
	}

	private renderStatusChip(parent: HTMLElement, schema: QuickActionSchema | undefined) {
		const editing = this.isEditing({ kind: "status" });
		const chip = parent.createDiv({
			cls: editing ? "quick-action-chip is-editing" : "quick-action-chip is-editable",
		});

		if (!editing) {
			const status = this.draft.status ?? "";
			const trigger = chip.createEl("button", {
				attr: { type: "button", "aria-label": "Edit quick action status marker" },
			});
			trigger.addClass("quick-action-chip-trigger");
			trigger.title = "Click to change status marker";
			trigger.createSpan({ cls: "quick-action-chip-prefix", text: "Status" });
			trigger.createSpan({
				cls: "quick-action-chip-code",
				text: `[${status}]`,
			});
			trigger.addEventListener("click", () => {
				this.editing = { kind: "status" };
				this.render();
				const target = this.container.querySelector<HTMLElement>(
					this.customStatusActive ? ".quick-action-custom-status" : ".quick-action-status-select",
				);
				target?.focus();
			});
		} else {
			this.attachChipFocusOut(chip, schema);
			const markers = this.knownStatusMarkers();
			const current = this.draft.status ?? "";
			const dropdownValue = this.customStatusActive
				? "custom"
				: markers.has(current)
					? current
					: "custom";

			const select = chip.createEl("select", {
				attr: { "aria-label": "Quick action status marker" },
			});
			select.addClass("dropdown");
			select.addClass("quick-action-chip-select");
			select.addClass("quick-action-status-select");
			for (const marker of markers) {
				select.createEl("option", {
					value: marker,
					text: marker === " " ? "Unchecked [ ]" : `[${marker}]`,
				});
			}
			select.createEl("option", { value: "custom", text: "Custom" });
			select.value = dropdownValue;
			select.addEventListener("change", () => {
				if (select.value === "custom") {
					this.customStatusActive = true;
					if (markers.has(this.draft.status ?? "")) {
						this.draft.status = "";
					}
					this.changed();
					this.render();
					this.container.querySelector<HTMLInputElement>(".quick-action-custom-status")?.focus();
					return;
				}
				this.customStatusActive = false;
				this.draft.status = select.value;
				this.editing = null;
				this.changed();
				this.render();
			});

			if (dropdownValue === "custom") {
				const input = chip.createEl("input", {
					type: "text",
					value: current,
					attr: { "aria-label": "Custom status marker", placeholder: "Char" },
				});
				input.addClass("setting-input");
				input.addClass("quick-action-chip-input");
				input.addClass("quick-action-custom-status");
				input.addEventListener("input", () => {
					this.draft.status = input.value;
					this.changed();
				});
				input.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === "Escape") {
						e.preventDefault();
						this.finishEditingIfValid(schema);
					}
				});
			}
		}

		this.removeChipButton(chip, "Remove status marker", () => {
			this.customStatusActive = false;
			this.draft.status = undefined;
		});
	}

	private renderTagChips(parent: HTMLElement, schema: QuickActionSchema | undefined) {
		const tags = this.draft.tags ?? [];
		tags.forEach((tag, index) => {
			const editing = this.isEditing({ kind: "tag", index });
			const chip = parent.createDiv({
				cls: editing ? "quick-action-chip is-editing" : "quick-action-chip is-editable",
			});

			if (!editing) {
				const trigger = chip.createEl("button", {
					attr: { type: "button", "aria-label": `Edit quick action tag ${index + 1}` },
				});
				trigger.addClass("quick-action-chip-trigger");
				trigger.title = "Click to edit tag";
				trigger.createSpan({
					cls: "quick-action-chip-text",
					text: `#${normalizeQuickActionTag(tag)}`,
				});
				trigger.addEventListener("click", () => {
					this.editing = { kind: "tag", index };
					this.render();
					const input = this.container.querySelector<HTMLInputElement>(
						`[aria-label="Quick action tag ${index + 1}"]`,
					);
					input?.focus();
					input?.select();
				});
			} else {
				this.attachChipFocusOut(chip, schema);
				const input = chip.createEl("input", {
					type: "text",
					value: tag,
					attr: { "aria-label": `Quick action tag ${index + 1}`, placeholder: "Tag" },
				});
				input.addClass("setting-input");
				input.addClass("quick-action-chip-input");
				input.addEventListener("input", () => {
					tags[index] = input.value;
					this.changed();
				});
				input.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === "Escape") {
						e.preventDefault();
						this.finishEditingIfValid(schema);
					}
				});
				this.suggestions.push(
					new TagSuggest(this.app, input, () => this.finishEditingIfValid(schema)),
				);
			}

			this.removeChipButton(chip, `Remove quick action tag ${index + 1}`, () => {
				tags.splice(index, 1);
				if (tags.length === 0) this.draft.tags = undefined;
			});
		});
	}

	private renderTextLiteralChips(parent: HTMLElement, schema: QuickActionSchema | undefined) {
		const literals = this.draft.textLiterals ?? [];
		literals.forEach((literal, index) => {
			const editing = this.isEditing({ kind: "text", index });
			const chip = parent.createDiv({
				cls: editing ? "quick-action-chip is-editing" : "quick-action-chip is-editable",
			});

			if (!editing) {
				const trigger = chip.createEl("button", {
					attr: { type: "button", "aria-label": `Edit quick action text ${index + 1}` },
				});
				trigger.addClass("quick-action-chip-trigger");
				trigger.title = "Click to edit text";
				trigger.createSpan({ cls: "quick-action-chip-prefix", text: "Text" });
				trigger.createSpan({ cls: "quick-action-chip-text", text: literal });
				trigger.addEventListener("click", () => {
					this.editing = { kind: "text", index };
					this.render();
					const input = this.container.querySelector<HTMLInputElement>(
						`[aria-label="Quick action text ${index + 1}"]`,
					);
					input?.focus();
					input?.select();
				});
			} else {
				this.attachChipFocusOut(chip, schema);
				const input = chip.createEl("input", {
					type: "text",
					value: literal,
					attr: { "aria-label": `Quick action text ${index + 1}`, placeholder: "@later" },
				});
				input.addClass("setting-input");
				input.addClass("quick-action-chip-input");
				input.addEventListener("input", () => {
					literals[index] = input.value;
					this.changed();
				});
				input.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === "Escape") {
						e.preventDefault();
						this.finishEditingIfValid(schema);
					}
				});
			}

			this.removeChipButton(chip, `Remove quick action text ${index + 1}`, () => {
				literals.splice(index, 1);
				if (literals.length === 0) this.draft.textLiterals = undefined;
			});
		});
	}
}
