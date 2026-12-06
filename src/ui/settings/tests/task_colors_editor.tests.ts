// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { PropertySchemaOption as Schema } from "../../../parsing/properties";
import { parseTaskColors, resolveTaskAccent, taskColorValidationError } from "../../board/task_colors";
import type { SettingValues } from "../settings_store";
import { TaskColorsEditor } from "../task_colors_editor";
import { TFolder, type App } from "obsidian";

const suggestions = vi.hoisted(() => ({ paths: [] as Array<{ input: HTMLInputElement; select: () => void }> }));
vi.mock("obsidian", () => ({ TFolder: class {} }));
vi.mock("../suggest", () => ({
	TagSuggest: class { close() {} },
	TaskSourcePathSuggest: class {
		constructor(_app: unknown, input: HTMLInputElement, select: () => void) { suggestions.paths.push({ input, select }); }
		close() {}
	},
}));

beforeAll(() => {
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
afterEach(() => { editor?.destroy(); suggestions.paths = []; document.body.replaceChildren(); });
function mount(schema = Schema.None, taskColors = parseTaskColors({})) {
	const host = document.body.appendChild(document.createElement("div"));
	const settings = { columns: [], scope: "folder", propertySchema: schema, taskColors } as SettingValues;
	const onChange = vi.fn();
	const app = { vault: { getAbstractFileByPath: () => new TFolder() } } as unknown as App;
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

it("retains invalid drafts, reorders tag priorities with focus, and preserves lists when switching sources", () => {
	const { settings } = mount(Schema.None, parseTaskColors({ source: "tag", tags: [{ tag: "first", color: "#123456" }, { tag: "second", color: "#654321" }] }));
	set("Tag color 1", "bad");
	expect(taskColorValidationError(settings.taskColors)).toBeTruthy();
	expect((control("Tag color 1") as HTMLInputElement).value).toBe("bad");
	set("Tag color 1", "#112233");
	expect(taskColorValidationError(settings.taskColors)).toBeNull();
	control("Move tag 2 up").click();
	expect(settings.taskColors?.tags.map(row => row.tag)).toEqual(["second", "first"]);
	expect(document.activeElement).toBe(control("Tag 1"));
	set("Color cards by", "file");
	set("Color cards by", "tag");
	expect((control("Tag 1") as HTMLInputElement).value).toBe("second");
	expect(settings.taskColors?.tags[1]?.color).toBe("#112233");
});

it("keeps schema-specific mappings while a source is unavailable or another schema is edited", () => {
	const { settings } = mount(Schema.TasksPlugin, parseTaskColors({ source: "priority", priority: { tasks: [{ value: 4, color: "#123456" }], dataview: [{ value: "high", color: "#654321" }] } }));
	settings.propertySchema = Schema.None;
	editor.refresh();
	expect((control("Color cards by") as HTMLSelectElement).selectedOptions[0]?.disabled).toBe(true);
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

it("uses the existing path suggestion to select a folder and resets the fallback to theme grey", () => {
	const { settings, host } = mount(Schema.None, parseTaskColors({ source: "file", defaultColor: "#123456", files: [{ kind: "file", path: "Tasks.md", color: "#654321" }] }));
	const suggestion = suggestions.paths.at(-1)!;
	suggestion.input.value = "Projects";
	suggestion.input.dispatchEvent(new Event("input"));
	suggestion.select();
	expect(settings.taskColors?.files[0]).toEqual({ kind: "folder", path: "Projects", color: "#654321" });
	set("File or folder path 1", "Projects\\Launch/");
	expect(resolveTaskAccent({ path: "Projects/Launch/Tasks.md", originalLine: "- [ ] Task" }, settings.taskColors, Schema.None)).toBe("#654321");
	control("Use default column grey").click();
	expect(settings.taskColors?.defaultColor).toBeUndefined();
	expect(host.querySelector('[aria-invalid="true"]')).toBeNull();
});
