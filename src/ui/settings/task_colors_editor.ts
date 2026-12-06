import { type App, TFolder } from "obsidian";
import { PropertySchemaOption, TASKS_PRIORITY_OPTIONS } from "../../parsing/properties";
import {
	emptyTaskColors, parseTaskColors, taskColorHex, taskColorPriority, taskColorSchema,
	taskColorValidationError, type TaskColorSettings, type TaskColorSource,
} from "../board/task_colors";
import type { SettingValues } from "./settings_store";
import { TagSuggest, TaskSourcePathSuggest } from "./suggest";

/** A draft editor shared by board settings and plugin-wide board defaults. */
export class TaskColorsEditor {
	private draft: TaskColorSettings;
	private suggestions: Array<{ close(): void }> = [];
	private errorEl: HTMLElement | undefined;

	constructor(private app: App, private container: HTMLElement, private settings: SettingValues, private onChange: () => void) {
		this.draft = structuredClone(settings.taskColors ?? emptyTaskColors());
		this.container.addClass("task-colors-editor");
		this.render();
	}

	destroy() {
		this.suggestions.forEach(suggest => suggest.close());
		this.suggestions = [];
	}

	refresh() {
		this.draft = structuredClone(this.settings.taskColors ?? emptyTaskColors());
		this.render();
	}

	private changed() {
		const error = taskColorValidationError(this.draft);
		// Preserve incomplete input in the editor, but publish canonical values
		// as soon as they are valid so colors work before a board is reloaded.
		this.settings.taskColors = error ? structuredClone(this.draft) : parseTaskColors(this.draft);
		this.errorEl?.setText(error ?? "");
		this.onChange();
	}

	private button(parent: HTMLElement, text: string, action: () => void, label = text): HTMLButtonElement {
		const button = parent.createEl("button", { text, attr: { type: "button", "aria-label": label } });
		button.addEventListener("click", action);
		return button;
	}

	private input(parent: HTMLElement, label: string, value: string, change: (value: string) => void): HTMLInputElement {
		const input = parent.createEl("input", { type: "text", value, attr: { "aria-label": label } });
		input.addEventListener("input", () => { change(input.value); this.changed(); });
		return input;
	}

	private select(parent: HTMLElement, label: string, options: Array<[string, string]>, value: string, change: (value: string) => void): HTMLSelectElement {
		const select = parent.createEl("select", { attr: { "aria-label": label } });
		for (const [value, text] of options) select.createEl("option", { value, text });
		select.value = value;
		select.addEventListener("change", () => { change(select.value); this.changed(); });
		return select;
	}

	private color(parent: HTMLElement, label: string, value: string | undefined, change: (value: string) => void) {
		const field = parent.createDiv({ cls: "task-color-input" });
		const swatch = this.button(field, "", () => picker.click(), `Pick ${label.toLowerCase()}`);
		swatch.addClass("column-editor-color-swatch");
		const picker = field.createEl("input", { type: "color", attr: { tabindex: "-1", "aria-hidden": "true" } });
		picker.addClass("column-editor-color-picker");
		const text = this.input(field, label, value ?? "", value => { change(value); refresh(value); });
		text.placeholder = "Hex color";
		const refresh = (value: string | undefined) => {
			const color = taskColorHex(value);
			swatch.toggleClass("has-color", !!color);
			swatch.style.setProperty("--column-editor-swatch-color", color ?? "var(--background-modifier-border-hover)");
			picker.value = color ?? "#808080";
			text.setAttribute("aria-invalid", String(!!value && !color));
		};
		picker.addEventListener("input", () => { text.value = picker.value; change(picker.value); refresh(picker.value); this.changed(); });
		refresh(value);
	}

	private render() {
		this.destroy();
		this.container.empty();
		const schema = taskColorSchema(this.settings.propertySchema ?? PropertySchemaOption.None);
		const sourceField = this.container.createDiv({ cls: "task-color-source" });
		sourceField.createSpan({ text: "Color cards by" });
		const source = this.select(sourceField, "Color cards by", [
			["column", "Column"], ["file", "File or folder"], ["tag", "Tag"],
			["status", "Status"], ["priority", "Priority"],
		], this.draft.source, value => { this.draft.source = value as TaskColorSource; this.render(); });
		for (const option of Array.from(source.options)) {
			if (!schema && (option.value === "status" || option.value === "priority")) {
				option.disabled = true;
				option.text += " (requires property schema)";
			}
		}
		this.container.createEl("p", { cls: "setting-item-description", text: "Column headers keep their column colors. Archived cards remain uncolored." });
		if (this.draft.source !== "column") {
			const fallback = this.container.createDiv({ cls: "task-color-default" });
			fallback.createSpan({ text: "Default color" });
			this.color(fallback, "Default task color", this.draft.defaultColor, value => {
				this.draft.defaultColor = value.trim() || undefined;
			});
			this.button(fallback, "Use default column grey", () => { delete this.draft.defaultColor; this.changed(); this.render(); });
			this.container.createEl("p", { cls: "setting-item-description", text: "Unmatched cards use this color. Leave blank for the theme's default column grey." });
			this.renderRules(schema);
		}
		this.errorEl = this.container.createEl("p", { cls: "task-color-error", attr: { role: "alert" } });
		this.errorEl.setText(taskColorValidationError(this.draft) ?? "");
	}

	private renderRules(schema: "tasks" | "dataview" | undefined) {
		const source = this.draft.source;
		if ((source === "status" || source === "priority") && !schema) {
			this.container.createEl("p", { text: "Choose a property schema under task properties to use this color source. Your mappings are kept; cards use the default color until a schema is selected.", cls: "setting-item-description" });
			return;
		}
		const rules = this.container.createDiv({ cls: "task-color-rules" });
		if (source === "file") {
			this.container.createEl("p", { cls: "setting-item-description", text: "Exact file wins, then the deepest matching folder. Folders include all subfolders." });
			this.draft.files.forEach((rule, index) => {
				const row = rules.createDiv({ cls: "task-color-rule" });
				const kind = this.select(row, `Path type ${index + 1}`, [["file", "File"], ["folder", "Folder"], ["root", "Vault root"]], rule.kind === "folder" && !rule.path ? "root" : rule.kind, value => {
					rule.kind = value === "file" ? "file" : "folder";
					if (value === "root") rule.path = "";
					else if (value === "folder" && !rule.path) rule.path = "Folder";
					this.render();
				});
				const path = this.input(row, `File or folder path ${index + 1}`, rule.path, value => rule.path = value);
				path.placeholder = "Vault-relative path";
				path.disabled = kind.value === "root";
				this.suggestions.push(new TaskSourcePathSuggest(this.app, path, () => {
					const file = this.app.vault.getAbstractFileByPath(path.value);
					rule.kind = file instanceof TFolder ? "folder" : "file";
					rule.path = path.value;
					this.changed(); this.render();
				}));
				this.color(row, `Path color ${index + 1}`, rule.color, value => rule.color = value);
				this.button(row, "Remove", () => { this.draft.files.splice(index, 1); this.changed(); this.render(); }, `Remove path color ${index + 1}`);
			});
			this.button(this.container, "Add path color", () => { this.draft.files.push({ kind: "file", path: "", color: "" }); this.changed(); this.render(); });
		} else if (source === "tag") {
			this.container.createEl("p", { cls: "setting-item-description", text: "First matching tag wins. Tags match exactly, including case; a parent tag does not match its nested tags." });
			this.draft.tags.forEach((rule, index) => {
				const row = rules.createDiv({ cls: "task-color-rule" });
				const input = this.input(row, `Tag ${index + 1}`, rule.tag, value => rule.tag = value);
				input.placeholder = "Tag";
				this.suggestions.push(new TagSuggest(this.app, input));
				this.color(row, `Tag color ${index + 1}`, rule.color, value => rule.color = value);
				const move = (offset: number) => {
					const next = index + offset;
					[this.draft.tags[index], this.draft.tags[next]] = [this.draft.tags[next]!, this.draft.tags[index]!];
					this.changed(); this.render();
					this.container.querySelector<HTMLInputElement>(`[aria-label="Tag ${next + 1}"]`)?.focus();
				};
				this.button(row, "↑", () => move(-1), `Move tag ${index + 1} up`).disabled = index === 0;
				this.button(row, "↓", () => move(1), `Move tag ${index + 1} down`).disabled = index === this.draft.tags.length - 1;
				this.button(row, "Remove", () => { this.draft.tags.splice(index, 1); this.changed(); this.render(); }, `Remove tag color ${index + 1}`);
			});
			this.button(this.container, "Add tag color", () => { this.draft.tags.push({ tag: "", color: "" }); this.changed(); this.render(); });
		} else if (source === "status" && schema) {
			const entries = this.draft.status[schema] ?? [];
			entries.forEach((rule, index) => {
				const row = rules.createDiv({ cls: "task-color-rule" });
				const markers = new Set(Array.from(` ${this.settings.statusMarkerOrder ?? ""}${this.settings.doneStatusMarkers ?? "xX"}${this.settings.cancelledStatusMarkers ?? "-"}`));
				const options: Array<[string, string]> = [...markers].map(marker => [marker, marker === " " ? "Unchecked [ ]" : `[${marker}]`]);
				options.push(["custom", "Custom marker"]);
				this.select(row, `Status ${index + 1}`, options, markers.has(rule.marker) ? rule.marker : "custom", value => { rule.marker = value === "custom" ? "" : value; this.render(); });
				if (!markers.has(rule.marker)) this.input(row, `Custom status ${index + 1}`, rule.marker, value => rule.marker = value);
				this.color(row, `Status color ${index + 1}`, rule.color, value => rule.color = value);
				this.button(row, "Remove", () => { entries.splice(index, 1); this.changed(); this.render(); }, `Remove status color ${index + 1}`);
			});
			this.button(this.container, "Add status color", () => { this.draft.status[schema] = [...entries, { marker: " ", color: "" }]; this.changed(); this.render(); });
		} else if (source === "priority" && schema) {
			const entries = this.draft.priority[schema] ?? [];
			entries.forEach((rule, index) => {
				const row = rules.createDiv({ cls: "task-color-rule" });
				if (schema === "tasks") {
					this.select(row, `Priority ${index + 1}`, [["none", "No priority"], ...TASKS_PRIORITY_OPTIONS.map(option => [String(option.weight), `${option.emoji} ${option.label}`] as [string, string])], rule.value === null ? "none" : String(rule.value), value => rule.value = value === "none" ? null : Number(value));
				} else {
					this.select(row, `Priority kind ${index + 1}`, [["value", "Value"], ["none", "No priority"]], rule.value === null ? "none" : "value", value => { rule.value = value === "none" ? null : ""; this.render(); });
					if (rule.value !== null) this.input(row, `Priority value ${index + 1}`, String(rule.value), value => rule.value = taskColorPriority(value, schema) ?? value);
				}
				this.color(row, `Priority color ${index + 1}`, rule.color, value => rule.color = value);
				this.button(row, "Remove", () => { entries.splice(index, 1); this.changed(); this.render(); }, `Remove priority color ${index + 1}`);
			});
			this.button(this.container, "Add priority color", () => { this.draft.priority[schema] = [...entries, { value: schema === "tasks" ? 3 : "", color: "" }]; this.changed(); this.render(); });
		}
	}
}
