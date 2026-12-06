// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PropertySchemaOption as Schema } from "../../../parsing/properties";
import { parseTaskColors, resolveTaskAccent, taskColorValidationError } from "../../board/task_colors";
import type { SettingValues } from "../settings_store";
import { TaskColorsEditor } from "../task_colors_editor";
import { TFolder, type App } from "obsidian";

const suggestions = vi.hoisted(() => ({ paths: [] as HTMLInputElement[] }));
vi.mock("obsidian", () => ({
	TFolder: class {},
	setIcon: vi.fn(),
	Setting: class {
		settingEl: HTMLElement;
		nameEl: HTMLElement;
		descEl: HTMLElement;
		controlEl: HTMLElement;
		constructor(container: HTMLElement) {
			this.settingEl = container.createDiv({ cls: "setting-item" });
			const info = this.settingEl.createDiv({ cls: "setting-item-info" });
			this.nameEl = info.createDiv({ cls: "setting-item-name" });
			this.descEl = info.createDiv({ cls: "setting-item-description" });
			this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
		}
		setName(name: string) { this.nameEl.textContent = name; return this; }
		setDesc(desc: string) { this.descEl.textContent = desc; return this; }
	},
}));
vi.mock("../suggest", () => ({
	TagSuggest: class { close() {} },
	TaskSourcePathSuggest: class {
		constructor(_app: unknown, input: HTMLInputElement) { suggestions.paths.push(input); }
		close() {}
	},
}));

beforeAll(() => {
	const style = document.createElement("style");
	style.textContent = readFileSync("styles.css", "utf8");
	document.head.append(style);
	// Obsidian's DOM helpers, with real input/change/focus behavior.
	Object.assign(HTMLElement.prototype, {
		empty(this: HTMLElement) { this.replaceChildren(); },
		addClass(this: HTMLElement, value: string) { this.classList.add(value); },
		toggleClass(this: HTMLElement, value: string, enabled: boolean) { this.classList.toggle(value, enabled); },
		setText(this: HTMLElement, value: string) { this.textContent = value; },
		createDiv(this: HTMLElement, options: Record<string, unknown> = {}) { return this.createEl("div", options); },
		createSpan(this: HTMLElement, options: Record<string, unknown> = {}) { return this.createEl("span", options); },
		createEl(this: HTMLElement, tag: string, options: { cls?: string; text?: string; attr?: Record<string, string>; type?: string; value?: string; placeholder?: string } = {}) {
			const el = document.createElement(tag);
			if (options.cls) el.className = options.cls;
			if (options.text) el.textContent = options.text;
			for (const [key, value] of Object.entries({ ...options.attr, ...(options.type ? { type: options.type } : {}), ...(options.value !== undefined ? { value: options.value } : {}) })) el.setAttribute(key, value);
			this.append(el);
			return el;
		},
	});
});

let editor: TaskColorsEditor;
afterEach(() => { editor?.destroy(); suggestions.paths = []; document.body.replaceChildren(); document.body.removeAttribute("style"); });
function mount(schema = Schema.None, taskColors = parseTaskColors({})) {
	const host = document.body.appendChild(document.createElement("div"));
	const settings = { columns: [], scope: "folder", propertySchema: schema, taskColors } as SettingValues;
	const onChange = vi.fn();
	const app = { vault: { getAbstractFileByPath: (path: string) => ["Projects", "Notes.md"].includes(path) ? new TFolder() : null } } as unknown as App;
	editor = new TaskColorsEditor(app, host, settings, onChange);
	return { host, settings, onChange };
}
function control(label: string): HTMLInputElement | HTMLSelectElement | HTMLButtonElement {
	return document.querySelector(`[aria-label="${label}"]`)!;
}
function set(label: string, value: string) {
	const input = control(label) as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
}

it("retains invalid drafts and preserves lists when switching sources", () => {
	const { settings } = mount(Schema.None, parseTaskColors({ source: "tag", tags: [{ tag: "first", color: "#123456" }, { tag: "second", color: "#654321" }] }));
	set("Tag color 1", "bad");
	expect(taskColorValidationError(settings.taskColors)).toBeTruthy();
	expect((control("Tag color 1") as HTMLInputElement).value).toBe("bad");
	set("Tag color 1", "#112233");
	expect(taskColorValidationError(settings.taskColors)).toBeNull();
	set("Color cards by", "file");
	set("Color cards by", "tag");
	expect((control("Tag 1") as HTMLInputElement).value).toBe("first");
	expect(settings.taskColors?.tags[0]?.color).toBe("#112233");
});

function drag(type: string, target: Element, clientY = 110) {
	const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
	Object.defineProperty(event, "dataTransfer", { value: { setData: vi.fn(), effectAllowed: "none", dropEffect: "none" } });
	target.dispatchEvent(event);
	return event;
}

const tagRules = [
	{ tag: "first", color: "#112233" },
	{ tag: "second", color: "#223344" },
	{ tag: "third", color: "#334455" },
];

it.each([
	{ from: 1, target: 3, y: 139, order: [1, 2, 0] },
	{ from: 3, target: 1, y: 101, order: [2, 0, 1] },
])("reorders whole tag rules by dragging $from onto $target and updates first-match coloring", ({ from, target, y, order }) => {
	const { settings } = mount(Schema.None, parseTaskColors({ source: "tag", tags: tagRules }));
	const handle = control(`Reorder tag color ${from}`);
	const row = control(`Tag ${target}`).closest(".task-color-rule")!;
	vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 500, 40));
	drag("dragstart", handle);
	expect(drag("dragover", row, y).defaultPrevented).toBe(true);
	drag("drop", row, y);
	drag("dragend", handle);
	expect(settings.taskColors?.tags).toEqual(order.map(index => tagRules[index]));
	expect(resolveTaskAccent({ path: "Tasks.md", originalLine: "- [ ] Task #first #second #third" }, settings.taskColors, Schema.None)).toBe(tagRules[order[0]!]!.color);
	set("Color cards by", "file");
	set("Color cards by", "tag");
	expect((control("Tag 1") as HTMLInputElement).value).toBe(tagRules[order[0]!]!.tag);
});

it("ignores unrelated drops, self drops, and cancelled drags without changing the saved order", () => {
	const { settings, onChange } = mount(Schema.None, parseTaskColors({ source: "tag", tags: tagRules }));
	const first = control("Tag 1").closest(".task-color-rule")!;
	const last = control("Tag 3").closest(".task-color-rule")!;
	const handle = control("Reorder tag color 1");
	expect(drag("dragover", last).defaultPrevented).toBe(false);
	drag("drop", last);
	drag("dragstart", handle);
	drag("drop", first);
	drag("dragstart", handle);
	drag("dragover", last);
	drag("dragend", handle);
	drag("drop", last);
	expect(settings.taskColors?.tags).toEqual(tagRules);
	expect(onChange).not.toHaveBeenCalled();
});

it("keeps schema-specific mappings while a source is unavailable or another schema is edited", () => {
	const { settings } = mount(Schema.TasksPlugin, parseTaskColors({ source: "priority", priority: { tasks: [{ value: 4, color: "#123456" }], dataview: [{ value: "high", color: "#654321" }] } }));
	settings.propertySchema = Schema.None;
	editor.refresh();
	const values = Array.from((control("Color cards by") as HTMLSelectElement).options, option => option.value);
	expect(values).not.toContain("status");
	expect(values).not.toContain("priority");
	expect(settings.taskColors?.source).toBe("priority");
	expect(document.querySelector('[aria-label="Priority 1"]')).toBeNull();
	settings.propertySchema = Schema.Dataview;
	editor.refresh();
	set("Priority value 1", "critical");
	expect(settings.taskColors?.priority.dataview?.[0]?.value).toBe("critical");
	settings.propertySchema = Schema.TasksPlugin;
	editor.refresh();
	expect((control("Priority 1") as HTMLSelectElement).value).toBe("4");
	expect(settings.taskColors?.priority.tasks?.[0]?.color).toBe("#123456");
});

it("infers folder and file rules from path entry and keeps blank paths invalid", () => {
	const { settings } = mount(Schema.None, parseTaskColors({ source: "file", files: [{ kind: "file", path: "Tasks.md", color: "#654321" }] }));
	const suggestion = suggestions.paths.at(-1)!;
	suggestion.value = "Projects";
	suggestion.dispatchEvent(new Event("input"));
	expect(settings.taskColors?.files[0]).toEqual({ kind: "folder", path: "Projects", color: "#654321" });
	set("Path 1", "Notes.md");
	expect(settings.taskColors?.files[0]?.kind).toBe("folder");
	set("Path 1", "Projects\\Launch/");
	expect(resolveTaskAccent({ path: "Projects/Launch/Tasks.md", originalLine: "- [ ] Task" }, settings.taskColors, Schema.None)).toBe("#654321");
	set("Path 1", "Projects/Launch/Tasks.md");
	expect(settings.taskColors?.files[0]?.kind).toBe("file");
	set("Path 1", "");
	expect(taskColorValidationError(settings.taskColors)).toBeTruthy();
});

it("starts the default picker at the theme color without saving it until edited", () => {
	document.body.style.setProperty("--background-modifier-border-hover", "rgb(57, 58, 59)");
	const { settings, host, onChange } = mount(Schema.None, parseTaskColors({ source: "tag" }));
	const text = control("Default task color") as HTMLInputElement;
	const picker = host.querySelector<HTMLInputElement>('.task-color-default input[type="color"]')!;
	expect(text.value.toUpperCase()).toBe("#393A3B");
	expect(picker.value.toUpperCase()).toBe("#393A3B");
	expect(settings.taskColors?.defaultColor).toBeUndefined();
	expect(onChange).not.toHaveBeenCalled();
	set("Default task color", "invalid");
	expect(text.getAttribute("aria-invalid")).toBe("true");
	set("Default task color", "#123456");
	expect(settings.taskColors?.defaultColor).toBe("#123456");
	expect(picker.value.toUpperCase()).toBe("#123456");
});

it("adds a focused mapping and removes it through the accessible icon action without losing other schema rules", () => {
	const { settings } = mount(Schema.TasksPlugin, parseTaskColors({ source: "priority", priority: {
		tasks: [{ value: 4, color: "#123456" }], dataview: [{ value: "high", color: "#654321" }],
	} }));
	control("Add priority color").click();
	expect(document.activeElement).toBe(control("Priority 2"));
	set("Priority color 2", "#112233");
	control("Remove priority color 1").click();
	expect(settings.taskColors?.priority.tasks).toEqual([{ value: 3, color: "#112233" }]);
	expect(settings.taskColors?.priority.dataview).toEqual([{ value: "high", color: "#654321" }]);
	expect(taskColorValidationError(settings.taskColors)).toBeNull();
});
