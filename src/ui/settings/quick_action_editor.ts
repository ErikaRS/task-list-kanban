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
import { getKnownStatusMarkers } from "./setting_controls";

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
	private customModes = new Set<"status" | "priority">();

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
		this.customModes.clear();
		if (this.draft.status !== undefined && !this.knownStatusMarkers().has(this.draft.status)) {
			this.customModes.add("status");
		}
		const dvPriority = this.draft.priority?.dataview;
		if (dvPriority !== undefined && !STANDARD_PRIORITY_VALUES.has(dvPriority)) {
			this.customModes.add("priority");
		}
	}

	private knownStatusMarkers(): Set<string> {
		return getKnownStatusMarkers(this.settings, { includeDone: true });
	}

	private changed() {
		const error = quickActionValidationError(this.draft);
		// Keep invalid drafts intact so the modal blocks saving without losing user input.
		this.settings.quickAction = error ? structuredClone(this.draft) : parseQuickAction(this.draft);
		this.errorEl?.setText(error ?? "");
		this.onChange();
	}

	private isEditing(target: EditingTarget): boolean {
		return !!this.editing && this.editing.kind === target.kind
			&& (!("index" in target) || ("index" in this.editing && this.editing.index === target.index));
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
				this.customModes.delete("priority");
				this.draft.priority = { ...this.draft.priority, [schema]: "medium" };
				this.editing = { kind: "priority" };
				focusSelector = ".quick-action-priority-select";
				break;
			}
			case "status": {
				this.customModes.add("status");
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

				this.renderTextListChips(chips, schema, {
					kind: "tag",
					items: this.draft.tags ?? [],
					itemLabel: "tag",
					placeholder: "Tag",
					renderText: (trigger, tag) => {
						trigger.createSpan({ cls: "quick-action-chip-text", text: `#${normalizeQuickActionTag(tag)}` });
					},
					onClearEmpty: () => { this.draft.tags = undefined; },
					attachSuggest: (input) => new TagSuggest(this.app, input, () => this.finishEditingIfValid(schema)),
				});
				this.renderTextListChips(chips, schema, {
					kind: "text",
					items: this.draft.textLiterals ?? [],
					itemLabel: "text",
					placeholder: "@later",
					renderText: (trigger, literal) => {
						trigger.createSpan({ cls: "quick-action-chip-prefix", text: "Text" });
						trigger.createSpan({ cls: "quick-action-chip-text", text: literal });
					},
					onClearEmpty: () => { this.draft.textLiterals = undefined; },
				});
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

	private wireCommitKeydown(el: HTMLElement, schema: QuickActionSchema | undefined) {
		el.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === "Escape") {
				e.preventDefault();
				this.finishEditingIfValid(schema);
			}
		});
	}

	private renderEditableChip(
		parent: HTMLElement,
		options: {
			target: EditingTarget;
			schema: QuickActionSchema | undefined;
			triggerLabel: string;
			triggerTitle: string;
			renderTriggerContent: (trigger: HTMLButtonElement) => void;
			onOpenEditor: () => void;
			renderEditor: (chip: HTMLElement) => void;
			removeLabel: string;
			onRemove: () => void;
		},
	) {
		const editing = this.isEditing(options.target);
		const chip = parent.createDiv({
			cls: editing ? "quick-action-chip is-editing" : "quick-action-chip is-editable",
		});

		if (!editing) {
			const trigger = chip.createEl("button", {
				cls: "quick-action-chip-trigger",
				attr: { type: "button", "aria-label": options.triggerLabel },
			});
			trigger.title = options.triggerTitle;
			options.renderTriggerContent(trigger);
			trigger.addEventListener("click", () => {
				this.editing = options.target;
				this.render();
				options.onOpenEditor();
			});
		} else {
			this.attachChipFocusOut(chip, options.schema);
			options.renderEditor(chip);
		}

		this.removeChipButton(chip, options.removeLabel, options.onRemove);
	}

	private renderSelectWithCustomEditor(
		chip: HTMLElement,
		options: {
			modeKey: "status" | "priority";
			schema: QuickActionSchema | undefined;
			entries: Array<[string, string]>;
			known: Set<string>;
			value: string;
			setValue: (value: string) => void;
			selectLabel: string;
			selectClass: string;
			customOptionLabel: string;
			customInputLabel: string;
			customPlaceholder: string;
			customInputClass: string;
		},
	) {
		const isCustom = this.customModes.has(options.modeKey) || !options.known.has(options.value);
		const select = chip.createEl("select", {
			cls: `dropdown quick-action-chip-select ${options.selectClass}`,
			attr: { "aria-label": options.selectLabel },
		});
		for (const [value, text] of options.entries) select.createEl("option", { value, text });
		select.createEl("option", { value: "custom", text: options.customOptionLabel });
		select.value = isCustom ? "custom" : options.value;
		select.addEventListener("change", () => {
			if (select.value === "custom") {
				this.customModes.add(options.modeKey);
				if (options.known.has(options.value)) options.setValue("");
				this.changed();
				this.render();
				this.container.querySelector<HTMLInputElement>(`.${options.customInputClass}`)?.focus();
				return;
			}
			this.customModes.delete(options.modeKey);
			options.setValue(select.value);
			this.editing = null;
			this.changed();
			this.render();
		});

		if (isCustom) {
			const input = chip.createEl("input", {
				type: "text",
				value: options.value,
				cls: `setting-input quick-action-chip-input ${options.customInputClass}`,
				attr: { "aria-label": options.customInputLabel, placeholder: options.customPlaceholder },
			});
			input.addEventListener("input", () => {
				options.setValue(input.value);
				this.changed();
			});
			this.wireCommitKeydown(input, options.schema);
		}
	}

	private renderPriorityChip(parent: HTMLElement, schema: QuickActionSchema) {
		this.renderEditableChip(parent, {
			target: { kind: "priority" },
			schema,
			triggerLabel: "Edit quick action priority",
			triggerTitle: "Click to change priority",
			renderTriggerContent: (trigger) => {
				setIcon(trigger.createSpan({ cls: "quick-action-chip-icon" }), "flag");
				trigger.createSpan({ cls: "quick-action-chip-text", text: this.priorityDisplayLabel(schema) });
			},
			onOpenEditor: () => this.container.querySelector<HTMLElement>(".quick-action-priority-select")?.focus(),
			renderEditor: (chip) => {
				if (schema === "tasks") {
					const select = chip.createEl("select", {
						cls: "dropdown quick-action-chip-select quick-action-priority-select",
						attr: { "aria-label": "Quick action priority" },
					});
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
					this.wireCommitKeydown(select, schema);
					return;
				}
				this.renderSelectWithCustomEditor(chip, {
					modeKey: "priority",
					schema,
					entries: TASKS_PRIORITY_OPTIONS.map((option) => [option.value, option.label]),
					known: STANDARD_PRIORITY_VALUES,
					value: this.draft.priority?.dataview ?? "",
					setValue: (value) => { this.draft.priority = { ...this.draft.priority, dataview: value }; },
					selectLabel: "Quick action priority",
					selectClass: "quick-action-priority-select",
					customOptionLabel: "Custom value",
					customInputLabel: "Custom dataview priority",
					customPlaceholder: "Priority",
					customInputClass: "quick-action-custom-priority",
				});
			},
			removeLabel: "Remove priority",
			onRemove: () => {
				if (!this.draft.priority) return;
				const next = { ...this.draft.priority };
				delete next[schema];
				this.draft.priority = Object.keys(next).length > 0 ? next : undefined;
				if (schema === "dataview") this.customModes.delete("priority");
			},
		});
	}

	private renderStatusChip(parent: HTMLElement, schema: QuickActionSchema | undefined) {
		this.renderEditableChip(parent, {
			target: { kind: "status" },
			schema,
			triggerLabel: "Edit quick action status marker",
			triggerTitle: "Click to change status marker",
			renderTriggerContent: (trigger) => {
				trigger.createSpan({ cls: "quick-action-chip-prefix", text: "Status" });
				trigger.createSpan({ cls: "quick-action-chip-code", text: `[${this.draft.status ?? ""}]` });
			},
			onOpenEditor: () => this.container.querySelector<HTMLElement>(
				this.customModes.has("status") ? ".quick-action-custom-status" : ".quick-action-status-select",
			)?.focus(),
			renderEditor: (chip) => {
				const markers = this.knownStatusMarkers();
				this.renderSelectWithCustomEditor(chip, {
					modeKey: "status",
					schema,
					entries: [...markers].map((marker) => [marker, marker === " " ? "Unchecked [ ]" : `[${marker}]`]),
					known: markers,
					value: this.draft.status ?? "",
					setValue: (value) => { this.draft.status = value; },
					selectLabel: "Quick action status marker",
					selectClass: "quick-action-status-select",
					customOptionLabel: "Custom",
					customInputLabel: "Custom status marker",
					customPlaceholder: "Char",
					customInputClass: "quick-action-custom-status",
				});
			},
			removeLabel: "Remove status marker",
			onRemove: () => {
				this.customModes.delete("status");
				this.draft.status = undefined;
			},
		});
	}

	private renderTextListChips(
		parent: HTMLElement,
		schema: QuickActionSchema | undefined,
		options: {
			kind: "tag" | "text";
			items: string[];
			itemLabel: string;
			placeholder: string;
			renderText: (trigger: HTMLButtonElement, value: string) => void;
			onClearEmpty: () => void;
			attachSuggest?: (input: HTMLInputElement) => { close(): void };
		},
	) {
		options.items.forEach((value, index) => {
			const inputLabel = `Quick action ${options.itemLabel} ${index + 1}`;
			this.renderEditableChip(parent, {
				target: { kind: options.kind, index },
				schema,
				triggerLabel: `Edit quick action ${options.itemLabel} ${index + 1}`,
				triggerTitle: `Click to edit ${options.itemLabel}`,
				renderTriggerContent: (trigger) => options.renderText(trigger, value),
				onOpenEditor: () => {
					const input = this.container.querySelector<HTMLInputElement>(`[aria-label="${inputLabel}"]`);
					input?.focus();
					input?.select();
				},
				renderEditor: (chip) => {
					const input = chip.createEl("input", {
						type: "text",
						value,
						cls: "setting-input quick-action-chip-input",
						attr: { "aria-label": inputLabel, placeholder: options.placeholder },
					});
					input.addEventListener("input", () => {
						options.items[index] = input.value;
						this.changed();
					});
					this.wireCommitKeydown(input, schema);
					if (options.attachSuggest) {
						this.suggestions.push(options.attachSuggest(input));
					}
				},
				removeLabel: `Remove quick action ${options.itemLabel} ${index + 1}`,
				onRemove: () => {
					options.items.splice(index, 1);
					if (options.items.length === 0) options.onClearEmpty();
				},
			});
		});
	}
}
