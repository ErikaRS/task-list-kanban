import { type App, Setting, setIcon, TFolder } from "obsidian";
import { PropertySchemaOption, TASKS_PRIORITY_OPTIONS } from "../../parsing/properties";
import {
	emptyTaskColors, parseTaskColors, taskColorHex, taskColorPath, taskColorPriority, taskColorSchema,
	taskColorValidationError, type TagColorRule, type TaskColorSettings, type TaskColorSource,
} from "../board/task_colors";
import type { SettingValues } from "./settings_store";
import { TagSuggest, TaskSourcePathSuggest } from "./suggest";

/** A draft editor shared by board settings and plugin-wide board defaults. */
export class TaskColorsEditor {
	private draft: TaskColorSettings;
	private suggestions: Array<{ close(): void }> = [];
	private errorEl: HTMLElement | undefined;
	private draggedTag: TagColorRule | undefined;

	constructor(
		private app: App,
		private container: HTMLElement,
		private settings: SettingValues,
		private onChange: () => void,
		private decorateSourceName?: (nameEl: HTMLElement) => void,
	) {
		this.draft = structuredClone(settings.taskColors ?? emptyTaskColors());
		this.container.addClass("task-colors-editor");
		this.render();
	}

	destroy() {
		this.clearTagDrag();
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

	private iconButton(parent: HTMLElement, icon: string, label: string, action: () => void): HTMLButtonElement {
		const button = this.button(parent, "", action, label);
		button.addClass("clickable-icon");
		button.addClass("task-color-icon-button");
		button.title = label;
		setIcon(button, icon);
		return button;
	}

	private input(parent: HTMLElement, label: string, value: string, change: (value: string) => void): HTMLInputElement {
		const input = parent.createEl("input", { type: "text", value, attr: { "aria-label": label } });
		input.addClass("setting-input");
		input.addClass("task-color-value");
		input.addEventListener("input", () => { change(input.value); this.changed(); });
		return input;
	}

	private select(parent: HTMLElement, label: string, options: Array<[string, string]>, value: string, change: (value: string) => void): HTMLSelectElement {
		const select = parent.createEl("select", { attr: { "aria-label": label } });
		select.addClass("dropdown");
		select.addClass("task-color-choice");
		for (const [value, text] of options) select.createEl("option", { value, text });
		select.value = value;
		select.addEventListener("change", () => { change(select.value); this.changed(); });
		return select;
	}

	private themeDefaultColor(): string {
		const probe = this.container.createDiv({ cls: "task-color-fallback-probe" });
		// Resolve the theme token to RGB for the native hex-only color picker.
		const color = probe.ownerDocument.defaultView!.getComputedStyle(probe).backgroundColor;
		probe.remove();
		const hex = taskColorHex(color);
		if (hex) return hex;
		const rgb = color.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
		return rgb ? `#${rgb.slice(1, 4).map(channel => Math.round(Number(channel)).toString(16).padStart(2, "0")).join("")}`.toUpperCase() : "#808080";
	}

	private color(parent: HTMLElement, label: string, value: string | undefined, change: (value: string) => void, fallback?: string) {
		const field = parent.createDiv({ cls: "task-color-input" });
		const swatch = this.button(field, "", () => picker.click(), `Pick ${label.toLowerCase()}`);
		swatch.addClass("column-editor-color-swatch");
		const picker = field.createEl("input", { type: "color", attr: { tabindex: "-1", "aria-hidden": "true" } });
		picker.addClass("column-editor-color-picker");
		const text = this.input(field, label, value ?? fallback ?? "", value => { change(value); refresh(value); });
		text.addClass("task-color-hex");
		text.placeholder = "Hex color";
		const refresh = (value: string | undefined) => {
			const specified = taskColorHex(value);
			const color = specified ?? fallback;
			swatch.toggleClass("has-color", !!color);
			swatch.style.setProperty("--column-editor-swatch-color", color ?? "var(--background-modifier-border-hover)");
			picker.value = color ?? "#808080";
			text.setAttribute("aria-invalid", String(!!value && !specified));
		};
		picker.addEventListener("input", () => { text.value = picker.value; change(picker.value); refresh(picker.value); this.changed(); });
		refresh(value);
	}

	private render() {
		this.destroy();
		this.container.empty();
		const schema = taskColorSchema(this.settings.propertySchema ?? PropertySchemaOption.None);
		const sourceField = new Setting(this.container)
			.setName("Color cards by")
			.setDesc("Column headings keep their colors; archived cards stay uncolored.");
		sourceField.settingEl.addClass("task-color-setting");
		this.decorateSourceName?.(sourceField.nameEl);
		const options: Array<[string, string]> = [["column", "Column"], ["file", "Path"], ["tag", "Tag"]];
		if (schema) options.push(["status", "Status"], ["priority", "Priority"]);
		const unavailable = !schema && (this.draft.source === "status" || this.draft.source === "priority");
		if (unavailable) options.unshift(["", "Choose a color source"]);
		this.select(sourceField.controlEl, "Color cards by", options, unavailable ? "" : this.draft.source, value => {
			if (value) { this.draft.source = value as TaskColorSource; this.render(); }
		});
		if (this.draft.source !== "column") {
			const details = sourceField.settingEl.createDiv({ cls: "task-color-details" });
			const fallback = details.createDiv({ cls: "task-color-default" });
			fallback.createSpan({ text: "Default color", cls: "task-color-label" });
			this.color(fallback, "Default task color", this.draft.defaultColor, value => {
				this.draft.defaultColor = value.trim() || undefined;
			}, this.themeDefaultColor());
			this.renderRules(details, schema);
		}
		this.errorEl = this.container.createEl("p", { cls: "task-color-error", attr: { role: "alert" } });
		this.errorEl.setText(taskColorValidationError(this.draft) ?? "");
	}

	private renderRules(parent: HTMLElement, schema: "tasks" | "dataview" | undefined) {
		const source = this.draft.source;
		if (source === "column" || ((source === "status" || source === "priority") && !schema)) return;
		const names = { file: "Path", tag: "Tag", status: "Status", priority: "Priority" };
		const descriptions = {
			file: "Exact file wins, then the deepest matching folder. Folders include subfolders.",
			tag: "First matching tag wins. Drag to reorder; tags match exactly, including case.",
			status: "",
			priority: "",
		};
		if (descriptions[source]) parent.createEl("p", { text: descriptions[source], cls: "task-color-hint" });
		const rules = parent.createDiv({ cls: "task-color-rules" });
		if (source === "file") this.renderPaths(rules);
		else if (source === "tag") this.renderTags(rules);
		else if (source === "status" && schema) this.renderStatuses(rules, schema);
		else if (source === "priority" && schema) this.renderPriorities(rules, schema);
		const controls = parent.createDiv({ cls: "task-color-list-controls" });
		this.button(controls, "Add", () => {
			if (source === "file") this.draft.files.push({ kind: "file", path: "", color: "" });
			else if (source === "tag") this.draft.tags.push({ tag: "", color: "" });
			else if (source === "status" && schema) (this.draft.status[schema] ??= []).push({ marker: " ", color: "" });
			else if (source === "priority" && schema) (this.draft.priority[schema] ??= []).push({ value: schema === "tasks" ? 3 : "", color: "" });
			this.changed();
			this.render();
			const targets = this.container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(".task-color-rule:last-child .task-color-target input, .task-color-rule:last-child .task-color-target select");
			targets[0]?.focus();
		}, `Add ${names[source].toLowerCase()} color`);
	}

	private ruleRow(parent: HTMLElement) {
		const row = parent.createDiv({ cls: "task-color-rule" });
		const target = row.createDiv({ cls: "task-color-target" });
		return { row, target };
	}

	private removeButton(actions: HTMLElement, label: string, remove: () => void) {
		this.iconButton(actions, "x", label, () => {
			remove();
			this.changed();
			this.render();
		});
	}

	private renderPaths(rules: HTMLElement) {
		this.draft.files.forEach((rule, index) => {
			const { row, target } = this.ruleRow(rules);
			const path = this.input(target, `Path ${index + 1}`, rule.path, value => {
				rule.path = value;
				const file = this.app.vault.getAbstractFileByPath(taskColorPath(value) ?? value);
				rule.kind = file instanceof TFolder || (!file && !/\.md$/i.test(value.trim())) ? "folder" : "file";
			});
			path.placeholder = "Vault-relative path";
			this.suggestions.push(new TaskSourcePathSuggest(this.app, path));
			this.color(row, `Path color ${index + 1}`, rule.color, value => rule.color = value);
			const actions = row.createDiv({ cls: "task-color-actions" });
			this.removeButton(actions, `Remove path color ${index + 1}`, () => this.draft.files.splice(index, 1));
		});
	}

	private renderTags(rules: HTMLElement) {
		this.draft.tags.forEach((rule, index) => {
			const { row, target } = this.ruleRow(rules);
			row.addClass("task-color-reorderable");
			const handle = this.iconButton(row, "grip-vertical", `Reorder tag color ${index + 1}`, () => {});
			handle.addClass("task-color-drag-handle");
			row.insertBefore(handle, target);
			this.wireTagDrag(row, handle, rule);
			const input = this.input(target, `Tag ${index + 1}`, rule.tag, value => rule.tag = value);
			input.placeholder = "Tag";
			this.suggestions.push(new TagSuggest(this.app, input));
			this.color(row, `Tag color ${index + 1}`, rule.color, value => rule.color = value);
			const actions = row.createDiv({ cls: "task-color-actions" });
			this.removeButton(actions, `Remove tag color ${index + 1}`, () => this.draft.tags.splice(index, 1));
		});
	}

	private clearTagDropIndicators() {
		this.container.querySelectorAll(".task-color-reorderable").forEach(row => {
			row.classList.remove("is-drop-before", "is-drop-after");
		});
	}

	private clearTagDrag() {
		this.draggedTag = undefined;
		this.clearTagDropIndicators();
		this.container.querySelectorAll(".task-color-reorderable").forEach(row => row.classList.remove("is-dragging"));
	}

	private wireTagDrag(row: HTMLElement, handle: HTMLButtonElement, rule: TagColorRule) {
		handle.draggable = true;
		handle.addEventListener("dragstart", event => {
			event.stopPropagation();
			this.draggedTag = rule;
			row.addClass("is-dragging");
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData("text/plain", rule.tag);
			}
		});
		handle.addEventListener("dragend", () => this.clearTagDrag());
		const after = (event: DragEvent) => {
			const bounds = row.getBoundingClientRect();
			return event.clientY > bounds.top + bounds.height / 2;
		};
		row.addEventListener("dragover", event => {
			if (!this.draggedTag) return;
			this.clearTagDropIndicators();
			if (this.draggedTag === rule) return;
			event.preventDefault();
			event.stopPropagation();
			const below = after(event);
			row.classList.add(below ? "is-drop-after" : "is-drop-before");
			if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
		});
		row.addEventListener("dragleave", event => {
			if (event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
			row.classList.remove("is-drop-before", "is-drop-after");
		});
		row.addEventListener("drop", event => {
			const dragged = this.draggedTag;
			if (!dragged) return;
			event.preventDefault();
			event.stopPropagation();
			const below = after(event);
			this.clearTagDrag();
			if (dragged === rule) return;
			const tags = this.draft.tags;
			const from = tags.indexOf(dragged);
			if (from < 0 || !tags.includes(rule)) return;
			tags.splice(from, 1);
			const to = tags.indexOf(rule) + (below ? 1 : 0);
			tags.splice(to, 0, dragged);
			this.changed();
			this.render();
			this.container.querySelector<HTMLButtonElement>(`[aria-label="Reorder tag color ${to + 1}"]`)?.focus();
		});
	}

	private renderStatuses(rules: HTMLElement, schema: "tasks" | "dataview") {
		const entries = this.draft.status[schema] ?? [];
		const markers = new Set(Array.from(` ${this.settings.statusMarkerOrder ?? ""}${this.settings.doneStatusMarkers ?? "xX"}${this.settings.cancelledStatusMarkers ?? "-"}`));
		entries.forEach((rule, index) => {
			const { row, target } = this.ruleRow(rules);
			const options: Array<[string, string]> = [...markers].map(marker => [marker, marker === " " ? "Unchecked [ ]" : `[${marker}]`]);
			options.push(["custom", "Custom marker"]);
			this.select(target, `Status ${index + 1}`, options, markers.has(rule.marker) ? rule.marker : "custom", value => {
				rule.marker = value === "custom" ? "" : value;
				this.render();
			});
			if (!markers.has(rule.marker)) this.input(target, `Custom status ${index + 1}`, rule.marker, value => rule.marker = value);
			this.color(row, `Status color ${index + 1}`, rule.color, value => rule.color = value);
			const actions = row.createDiv({ cls: "task-color-actions" });
			this.removeButton(actions, `Remove status color ${index + 1}`, () => entries.splice(index, 1));
		});
	}

	private renderPriorities(rules: HTMLElement, schema: "tasks" | "dataview") {
		const entries = this.draft.priority[schema] ?? [];
		entries.forEach((rule, index) => {
			const { row, target } = this.ruleRow(rules);
			if (schema === "tasks") {
				const options: Array<[string, string]> = [["none", "No priority"], ...TASKS_PRIORITY_OPTIONS.map(option => [String(option.weight), `${option.emoji} ${option.label}`] as [string, string])];
				this.select(target, `Priority ${index + 1}`, options, rule.value === null ? "none" : String(rule.value), value => rule.value = value === "none" ? null : Number(value));
			} else {
				this.select(target, `Priority kind ${index + 1}`, [["value", "Value"], ["none", "No priority"]], rule.value === null ? "none" : "value", value => {
					rule.value = value === "none" ? null : "";
					this.render();
				});
				if (rule.value !== null) this.input(target, `Priority value ${index + 1}`, String(rule.value), value => rule.value = taskColorPriority(value, schema) ?? value);
			}
			this.color(row, `Priority color ${index + 1}`, rule.color, value => rule.color = value);
			const actions = row.createDiv({ cls: "task-color-actions" });
			this.removeButton(actions, `Remove priority color ${index + 1}`, () => entries.splice(index, 1));
		});
	}
}
