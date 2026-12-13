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
		createSpan(this: HTMLElement, options: Record<string, unknown> = {}) { return this.createEl("span", options); },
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

function addFieldSelect(host: HTMLElement): HTMLSelectElement {
	return host.querySelector<HTMLSelectElement>('[aria-label="Add quick action field"]')!;
}

function addableOptionValues(host: HTMLElement): string[] {
	return Array.from(addFieldSelect(host).options)
		.map((opt) => opt.value)
		.filter(Boolean);
}

function pickAddField(host: HTMLElement, value: string) {
	const select = addFieldSelect(host);
	select.value = value;
	select.dispatchEvent(new Event("change"));
}

describe("QuickActionEditor", () => {
	it("renders compactly when empty, adds chips, prevents duplicate singletons, and edits chips on click", () => {
		const { host, settings, decorate } = mountEditor(Schema.TasksPlugin);
		expect(decorate).toHaveBeenCalledTimes(1);
		expect(host.querySelector(".quick-action-details")).toBeNull();
		expect(addableOptionValues(host)).toEqual([
			"date:due",
			"date:scheduled",
			"date:start",
			"priority",
			"status",
			"tag",
			"text",
		]);

		// Adding a date creates a static chip (no "Chosen in popover" copy)
		pickAddField(host, "date:start");
		expect(host.textContent).not.toContain("Chosen in popover");
		expect(host.querySelector(".quick-action-chip.is-static")?.textContent).toContain("Start");

		// Adding priority opens inline editor, changing commits back to clickable chip
		pickAddField(host, "priority");
		const prioSelect = host.querySelector<HTMLSelectElement>('[aria-label="Quick action priority"]')!;
		prioSelect.value = "low";
		prioSelect.dispatchEvent(new Event("change"));
		expect(host.querySelector('[aria-label="Quick action priority"]')).toBeNull();
		const prioChip = host.querySelector<HTMLButtonElement>('[aria-label="Edit quick action priority"]')!;
		expect(prioChip.textContent).toContain("Low");

		// Clicking priority chip re-opens inline editor
		prioChip.click();
		expect(host.querySelector<HTMLSelectElement>('[aria-label="Quick action priority"]')?.value).toBe("low");

		// Adding status opens inline editor; Enter commits to chip
		pickAddField(host, "status");
		expect(addableOptionValues(host)).toEqual(["date:due", "date:scheduled", "tag", "text"]);
		const statusInput = host.querySelector<HTMLInputElement>(".quick-action-custom-status")!;
		statusInput.value = "s";
		statusInput.dispatchEvent(new Event("input"));
		statusInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		expect(host.querySelector('[aria-label="Edit quick action status marker"]')?.textContent).toContain("[s]");

		expect(settings.quickAction).toEqual({
			dates: { start: true },
			priority: { tasks: "low" },
			status: "s",
		});

		// Removing a singleton restores it to Add field…
		host.querySelector<HTMLButtonElement>('[aria-label="Remove start date"]')!.click();
		expect(addableOptionValues(host)).toContain("date:start");
		expect(settings.quickAction).toEqual({
			priority: { tasks: "low" },
			status: "s",
		});
	});

	it("hides date and priority chips/options when schema is None and preserves saved values on refresh", () => {
		const { host, settings } = mountEditor(Schema.TasksPlugin, {
			name: "Snooze",
			dates: { scheduled: true, start: true },
			priority: { tasks: "low", dataview: "p2" },
			status: "s",
		});

		expect(host.querySelector('[aria-label="Remove scheduled date"]')).not.toBeNull();
		expect(host.querySelector('[aria-label="Edit quick action priority"]')?.textContent).toContain("Low");

		settings.propertySchema = Schema.None;
		editor!.refresh();
		expect(addableOptionValues(host)).toEqual(["tag", "text"]);
		expect(host.querySelector('[aria-label="Remove scheduled date"]')).toBeNull();
		expect(host.querySelector('[aria-label="Edit quick action priority"]')).toBeNull();
		expect(host.querySelector(".quick-action-hint")?.textContent).toMatch(/none/i);

		settings.propertySchema = Schema.Dataview;
		editor!.refresh();
		expect(host.querySelector('[aria-label="Remove scheduled date"]')).not.toBeNull();
		const dvChip = host.querySelector<HTMLButtonElement>('[aria-label="Edit quick action priority"]')!;
		expect(dvChip.textContent).toContain("p2");
		dvChip.click();
		expect(host.querySelector<HTMLInputElement>(".quick-action-custom-priority")?.value).toBe("p2");
	});

	it("supports clickable tag and text chips with TagSuggest and save-blocking validation", () => {
		const { host, settings } = mountEditor(Schema.TasksPlugin);

		pickAddField(host, "tag");
		expect(tagSuggestInputs).toHaveLength(1);
		expect(quickActionValidationError(settings.quickAction)).toMatch(/Tags/i);
		tagSuggestInputs[0]!.value = "#snoozed";
		tagSuggestInputs[0]!.dispatchEvent(new Event("input"));
		tagSuggestInputs[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		expect(quickActionValidationError(settings.quickAction)).toBeNull();
		expect(host.querySelector('[aria-label="Edit quick action tag 1"]')?.textContent).toBe("#snoozed");

		pickAddField(host, "text");
		const textInput = host.querySelector<HTMLInputElement>('[aria-label="Quick action text 1"]')!;
		textInput.value = "@later";
		textInput.dispatchEvent(new Event("input"));
		textInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		expect(host.querySelector('[aria-label="Edit quick action text 1"]')?.textContent).toContain("@later");

		const nameInput = host.querySelector<HTMLInputElement>('[aria-label="Action name"]')!;
		nameInput.value = "Snooze";
		nameInput.dispatchEvent(new Event("input"));

		expect(settings.quickAction).toEqual({
			name: "Snooze",
			tags: ["snoozed"],
			textLiterals: ["@later"],
		});

		// Removing all chips and clearing name sheds quickAction back to undefined.
		host.querySelector<HTMLButtonElement>('[aria-label="Remove quick action tag 1"]')!.click();
		host.querySelector<HTMLButtonElement>('[aria-label="Remove quick action text 1"]')!.click();
		const nameAfter = host.querySelector<HTMLInputElement>('[aria-label="Action name"]')!;
		nameAfter.value = "";
		nameAfter.dispatchEvent(new Event("input"));
		expect(settings.quickAction).toBeUndefined();
	});
});
