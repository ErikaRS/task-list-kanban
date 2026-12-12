// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PropertySchemaOption as Schema } from "../../../parsing/properties";
import { quickActionValidationError, type QuickActionSettings } from "../../tasks/quick_action";
import { QuickActionEditor } from "../quick_action_editor";
import type { SettingValues } from "../settings_store";
import type { App } from "obsidian";

const tagSuggestInputs = vi.hoisted(() => [] as HTMLInputElement[]);

vi.mock("obsidian", () => ({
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
		addText(cb: (component: {
			inputEl: HTMLInputElement;
			setPlaceholder(v: string): unknown;
			setValue(v: string): unknown;
			onChange(fn: (v: string) => void): unknown;
		}) => void) {
			const inputEl = document.createElement("input");
			inputEl.type = "text";
			this.controlEl.append(inputEl);
			const component = {
				inputEl,
				setPlaceholder(v: string) { inputEl.placeholder = v; return component; },
				setValue(v: string) { inputEl.value = v; return component; },
				onChange(fn: (v: string) => void) {
					inputEl.addEventListener("input", () => fn(inputEl.value));
					return component;
				},
			};
			cb(component);
			return this;
		}
		addToggle(cb: (component: {
			setValue(v: boolean): unknown;
			onChange(fn: (v: boolean) => void): unknown;
		}) => void) {
			const inputEl = document.createElement("input");
			inputEl.type = "checkbox";
			this.controlEl.append(inputEl);
			const component = {
				setValue(v: boolean) { inputEl.checked = v; return component; },
				onChange(fn: (v: boolean) => void) {
					inputEl.addEventListener("change", () => fn(inputEl.checked));
					return component;
				},
			};
			cb(component);
			return this;
		}
		addDropdown(cb: (component: {
			selectEl: HTMLSelectElement;
			addOption(value: string, display: string): unknown;
			setValue(value: string): unknown;
			onChange(fn: (value: string) => void): unknown;
		}) => void) {
			const selectEl = document.createElement("select");
			this.controlEl.append(selectEl);
			const component = {
				selectEl,
				addOption(value: string, display: string) {
					const opt = document.createElement("option");
					opt.value = value;
					opt.textContent = display;
					selectEl.append(opt);
					return component;
				},
				setValue(value: string) { selectEl.value = value; return component; },
				onChange(fn: (value: string) => void) {
					selectEl.addEventListener("change", () => fn(selectEl.value));
					return component;
				},
			};
			cb(component);
			return this;
		}
	},
}));

vi.mock("../suggest", () => ({
	TagSuggest: class {
		constructor(_app: unknown, input: HTMLInputElement) { tagSuggestInputs.push(input); }
		close() {}
	},
}));

beforeAll(() => {
	Object.assign(HTMLElement.prototype, {
		empty(this: HTMLElement) { this.replaceChildren(); },
		addClass(this: HTMLElement, value: string) { this.classList.add(value); },
		setText(this: HTMLElement, value: string) { this.textContent = value; },
		createDiv(this: HTMLElement, options: Record<string, unknown> = {}) { return this.createEl("div", options); },
		createEl(this: HTMLElement, tag: string, options: {
			cls?: string;
			text?: string;
			attr?: Record<string, string>;
			type?: string;
			value?: string;
		} = {}) {
			const el = document.createElement(tag);
			if (options.cls) el.className = options.cls;
			if (options.text) el.textContent = options.text;
			const attrs = {
				...options.attr,
				...(options.type ? { type: options.type } : {}),
				...(options.value !== undefined ? { value: options.value } : {}),
			};
			for (const [key, value] of Object.entries(attrs)) {
				el.setAttribute(key, value);
			}
			this.append(el);
			return el;
		},
	});
});

let editor: QuickActionEditor | undefined;

afterEach(() => {
	editor?.destroy();
	editor = undefined;
	tagSuggestInputs.length = 0;
	document.body.replaceChildren();
});

function mountEditor(schema: Schema, quickAction?: QuickActionSettings) {
	const host = document.body.appendChild(document.createElement("div"));
	const settings = {
		columns: [],
		scope: "folder",
		propertySchema: schema,
		statusMarkerOrder: "/",
		quickAction,
	} as unknown as SettingValues;
	const onChange = vi.fn();
	const decorate = vi.fn();
	editor = new QuickActionEditor({} as App, host, settings, onChange, decorate);
	return { host, settings, onChange, decorate };
}

function settingControl<T extends HTMLElement>(host: HTMLElement, name: string, selector: string): T | null {
	const items = Array.from(host.querySelectorAll<HTMLElement>(".setting-item"));
	const item = items.find((el) => el.querySelector(".setting-item-name")?.textContent === name);
	return item ? item.querySelector<T>(selector) : null;
}

describe("QuickActionEditor", () => {
	it("hides date toggles and priority when schema is None and preserves saved values on refresh", () => {
		const { host, settings } = mountEditor(Schema.TasksPlugin, {
			name: "Snooze",
			dates: { scheduled: true, start: true },
			priority: { tasks: "low", dataview: "p2" },
			status: "s",
		});

		expect(settingControl<HTMLInputElement>(host, "Due date", "input")?.checked).toBe(false);
		expect(settingControl<HTMLInputElement>(host, "Scheduled date", "input")?.checked).toBe(true);
		expect(settingControl<HTMLInputElement>(host, "Start date", "input")?.checked).toBe(true);
		expect(settingControl<HTMLSelectElement>(host, "Priority", "select")?.value).toBe("low");

		settings.propertySchema = Schema.None;
		editor!.refresh();
		expect(settingControl(host, "Due date", "input")).toBeNull();
		expect(settingControl(host, "Priority", "select")).toBeNull();

		settings.propertySchema = Schema.Dataview;
		editor!.refresh();
		expect(settingControl<HTMLInputElement>(host, "Scheduled date", "input")?.checked).toBe(true);
		expect(settingControl<HTMLSelectElement>(host, "Priority", "select")?.value).toBe("custom");
		expect(host.querySelector<HTMLInputElement>(".quick-action-custom-priority")?.value).toBe("p2");
	});

	it("edits tags with TagSuggest, text literals, custom status, and blocks invalid drafts", () => {
		const { host, settings, decorate } = mountEditor(Schema.TasksPlugin);
		expect(decorate).toHaveBeenCalledTimes(1);

		const nameInput = settingControl<HTMLInputElement>(host, "Action name", "input")!;
		nameInput.value = "Snooze";
		nameInput.dispatchEvent(new Event("input"));

		const statusSelect = settingControl<HTMLSelectElement>(host, "Status marker", "select")!;
		statusSelect.value = "custom";
		statusSelect.dispatchEvent(new Event("change"));
		const statusInput = host.querySelector<HTMLInputElement>(".quick-action-custom-status")!;
		statusInput.value = "ab";
		statusInput.dispatchEvent(new Event("input"));
		expect(quickActionValidationError(settings.quickAction)).toMatch(/Status marker/i);
		expect(host.querySelector(".quick-action-error")?.textContent).toMatch(/Status marker/i);

		statusInput.value = "s";
		statusInput.dispatchEvent(new Event("input"));
		expect(quickActionValidationError(settings.quickAction)).toBeNull();

		const addTagBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Add tag")!;
		addTagBtn.click();
		expect(tagSuggestInputs).toHaveLength(1);
		tagSuggestInputs[0]!.value = "#snoozed";
		tagSuggestInputs[0]!.dispatchEvent(new Event("input"));

		const addTextBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Add text")!;
		addTextBtn.click();
		const textInput = host.querySelector<HTMLInputElement>('[aria-label="Quick action text 1"]')!;
		textInput.value = "@later";
		textInput.dispatchEvent(new Event("input"));

		expect(settings.quickAction).toEqual({
			name: "Snooze",
			status: "s",
			tags: ["snoozed"],
			textLiterals: ["@later"],
		});

		// Removing fields and clearing name sheds quickAction back to undefined.
		host.querySelector<HTMLButtonElement>('[aria-label="Remove quick action tag 1"]')!.click();
		host.querySelector<HTMLButtonElement>('[aria-label="Remove quick action text 1"]')!.click();
		const resetStatus = settingControl<HTMLSelectElement>(host, "Status marker", "select")!;
		resetStatus.value = "";
		resetStatus.dispatchEvent(new Event("change"));
		const clearName = settingControl<HTMLInputElement>(host, "Action name", "input")!;
		clearName.value = "";
		clearName.dispatchEvent(new Event("input"));
		expect(settings.quickAction).toBeUndefined();
	});
});
