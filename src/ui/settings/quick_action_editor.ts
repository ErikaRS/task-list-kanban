import { type App, Setting, setIcon } from "obsidian";
import {
	EDITABLE_DATE_PROPERTY_KEYS,
	PropertySchemaOption,
	TASKS_PRIORITY_OPTIONS,
	type EditableDatePropertyKey,
} from "../../parsing/properties";
import {
	parseQuickAction,
	quickActionSchema,
	quickActionValidationError,
	type QuickActionSettings,
} from "../tasks/quick_action";
import type { SettingValues } from "./settings_store";
import { TagSuggest } from "./suggest";

const DATE_LABELS: Record<EditableDatePropertyKey, string> = {
	due: "Due date",
	scheduled: "Scheduled date",
	start: "Start date",
};

const STANDARD_PRIORITY_VALUES = new Set<string>(
	TASKS_PRIORITY_OPTIONS.map((option) => option.value),
);

/**
 * Shared draft editor for the board's Quick action setting (SPEC 0071).
 * Used in both the board settings modal and plugin-wide board defaults.
 */
export class QuickActionEditor {
	private draft: QuickActionSettings;
	private suggestions: Array<{ close(): void }> = [];
	private errorEl: HTMLElement | undefined;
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
		this.syncCustomModes();
		this.render();
	}

	private syncCustomModes() {
		const markers = this.knownStatusMarkers();
		this.customStatusActive =
			this.draft.status !== undefined && this.draft.status !== "" && !markers.has(this.draft.status);
		const dvPriority = this.draft.priority?.dataview;
		this.customDataviewPriorityActive =
			dvPriority !== undefined && dvPriority !== "" && !STANDARD_PRIORITY_VALUES.has(dvPriority);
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

	private iconButton(parent: HTMLElement, icon: string, label: string, action: () => void): HTMLButtonElement {
		const button = parent.createEl("button", { attr: { type: "button", "aria-label": label } });
		button.addClass("clickable-icon");
		button.addClass("quick-action-icon-button");
		button.title = label;
		setIcon(button, icon);
		button.addEventListener("click", action);
		return button;
	}

	private render() {
		this.destroy();
		this.container.empty();

		const schema = quickActionSchema(this.settings.propertySchema ?? PropertySchemaOption.None);

		const nameSetting = new Setting(this.container)
			.setName("Action name")
			.setDesc("Optional label for the card button, popover, and bulk menu. Defaults to quick action.")
			.addText((text) => {
				text.setPlaceholder("Snooze");
				text.setValue(this.draft.name ?? "");
				text.onChange((value) => {
					this.draft.name = value || undefined;
					this.changed();
				});
			});
		this.decorateName?.(nameSetting.nameEl);

		if (schema) {
			for (const key of EDITABLE_DATE_PROPERTY_KEYS) {
				new Setting(this.container)
					.setName(DATE_LABELS[key])
					.setDesc(`Update the task's ${key} date when the quick action runs.`)
					.addToggle((toggle) => {
						toggle.setValue(this.draft.dates?.[key] === true);
						toggle.onChange((enabled) => {
							this.draft.dates = { ...this.draft.dates, [key]: enabled };
							this.changed();
						});
					});
			}

			this.renderPriority(schema);
		}

		this.renderStatus();
		this.renderTagList();
		this.renderTextLiteralList();

		this.errorEl = this.container.createDiv({ cls: "quick-action-error", attr: { role: "alert" } });
		this.errorEl.setText(quickActionValidationError(this.draft) ?? "");
	}

	private renderPriority(schema: "tasks" | "dataview") {
		const setting = new Setting(this.container)
			.setName("Priority")
			.setDesc("Leave unchanged or set a priority value.");

		if (schema === "tasks") {
			setting.addDropdown((dropdown) => {
				dropdown.addOption("", "Unchanged");
				for (const option of TASKS_PRIORITY_OPTIONS) {
					dropdown.addOption(option.value, `${option.emoji} ${option.label}`);
				}
				dropdown.setValue(this.draft.priority?.tasks ?? "");
				dropdown.onChange((value) => {
					this.draft.priority = { ...this.draft.priority, tasks: value || undefined };
					this.changed();
				});
			});
			return;
		}

		const current = this.draft.priority?.dataview ?? "";
		const dropdownValue = this.customDataviewPriorityActive
			? "custom"
			: STANDARD_PRIORITY_VALUES.has(current)
				? current
				: current
					? "custom"
					: "";

		setting.addDropdown((dropdown) => {
			dropdown.addOption("", "Unchanged");
			for (const option of TASKS_PRIORITY_OPTIONS) {
				dropdown.addOption(option.value, option.label);
			}
			dropdown.addOption("custom", "Custom value");
			dropdown.setValue(dropdownValue);
			dropdown.onChange((value) => {
				if (value === "custom") {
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
				this.draft.priority = { ...this.draft.priority, dataview: value || undefined };
				this.changed();
				this.render();
			});
		});

		if (dropdownValue === "custom") {
			setting.addText((text) => {
				text.inputEl.addClass("quick-action-custom-priority");
				text.inputEl.setAttribute("aria-label", "Custom dataview priority");
				text.setPlaceholder("Custom priority");
				text.setValue(this.draft.priority?.dataview ?? "");
				text.onChange((value) => {
					this.draft.priority = { ...this.draft.priority, dataview: value };
					this.changed();
				});
			});
		}
	}

	private renderStatus() {
		const markers = this.knownStatusMarkers();
		const current = this.draft.status ?? "";
		const dropdownValue = this.customStatusActive
			? "custom"
			: current === ""
				? ""
				: markers.has(current)
					? current
					: "custom";

		const setting = new Setting(this.container)
			.setName("Status marker")
			.setDesc("Leave unchanged or replace the checkbox status marker.");

		setting.addDropdown((dropdown) => {
			dropdown.addOption("", "Unchanged");
			for (const marker of markers) {
				dropdown.addOption(marker, marker === " " ? "Unchecked [ ]" : `[${marker}]`);
			}
			dropdown.addOption("custom", "Custom marker");
			dropdown.setValue(dropdownValue);
			dropdown.onChange((value) => {
				if (value === "custom") {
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
				this.draft.status = value === "" ? undefined : value;
				this.changed();
				this.render();
			});
		});

		if (dropdownValue === "custom") {
			setting.addText((text) => {
				text.inputEl.addClass("quick-action-custom-status");
				text.inputEl.setAttribute("aria-label", "Custom status marker");
				text.setPlaceholder("Single character");
				text.setValue(this.draft.status ?? "");
				text.onChange((value) => {
					this.draft.status = value;
					this.changed();
				});
			});
		}
	}

	private renderTagList() {
		const group = this.container.createDiv({ cls: "quick-action-list-group" });
		new Setting(group)
			.setName("Add tags")
			.setDesc("Tags added to the task if not already present.");

		const tags = this.draft.tags ?? [];
		const listEl = group.createDiv({ cls: "quick-action-list" });
		tags.forEach((tag, index) => {
			const row = listEl.createDiv({ cls: "quick-action-list-row" });
			const input = row.createEl("input", {
				type: "text",
				value: tag,
				attr: { "aria-label": `Quick action tag ${index + 1}`, placeholder: "Tag, e.g., snoozed" },
			});
			input.addClass("setting-input");
			input.addClass("quick-action-list-input");
			input.addEventListener("input", () => {
				tags[index] = input.value;
				this.changed();
			});
			this.suggestions.push(new TagSuggest(this.app, input));
			this.iconButton(row, "x", `Remove quick action tag ${index + 1}`, () => {
				tags.splice(index, 1);
				if (tags.length === 0) this.draft.tags = undefined;
				this.changed();
				this.render();
			});
		});

		const controls = group.createDiv({ cls: "quick-action-list-controls" });
		const addButton = controls.createEl("button", { text: "Add tag", attr: { type: "button" } });
		addButton.addEventListener("click", () => {
			this.draft.tags = [...(this.draft.tags ?? []), ""];
			this.changed();
			this.render();
			const inputs = this.container.querySelectorAll<HTMLInputElement>('[aria-label^="Quick action tag "]');
			inputs[inputs.length - 1]?.focus();
		});
	}

	private renderTextLiteralList() {
		const group = this.container.createDiv({ cls: "quick-action-list-group" });
		new Setting(group)
			.setName("Add text")
			.setDesc("Literal text tokens added to the task if not already present.");

		const literals = this.draft.textLiterals ?? [];
		const listEl = group.createDiv({ cls: "quick-action-list" });
		literals.forEach((literal, index) => {
			const row = listEl.createDiv({ cls: "quick-action-list-row" });
			const input = row.createEl("input", {
				type: "text",
				value: literal,
				attr: { "aria-label": `Quick action text ${index + 1}`, placeholder: "Text literal, e.g., @later" },
			});
			input.addClass("setting-input");
			input.addClass("quick-action-list-input");
			input.addEventListener("input", () => {
				literals[index] = input.value;
				this.changed();
			});
			this.iconButton(row, "x", `Remove quick action text ${index + 1}`, () => {
				literals.splice(index, 1);
				if (literals.length === 0) this.draft.textLiterals = undefined;
				this.changed();
				this.render();
			});
		});

		const controls = group.createDiv({ cls: "quick-action-list-controls" });
		const addButton = controls.createEl("button", { text: "Add text", attr: { type: "button" } });
		addButton.addEventListener("click", () => {
			this.draft.textLiterals = [...(this.draft.textLiterals ?? []), ""];
			this.changed();
			this.render();
			const inputs = this.container.querySelectorAll<HTMLInputElement>('[aria-label^="Quick action text "]');
			inputs[inputs.length - 1]?.focus();
		});
	}
}
