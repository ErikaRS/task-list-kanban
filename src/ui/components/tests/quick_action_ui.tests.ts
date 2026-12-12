// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { writable } from "svelte/store";
import type { App } from "obsidian";
import { PropertySchemaOption } from "../../../parsing/properties";
import { parseDateOnly } from "../../../parsing/properties/value_parsers";
import type { ColumnTag } from "../../columns/columns";
import { clearTaskSelections, taskSelectionStore, toggleTaskSelection } from "../../selection/task_selection_store";
import type { TaskActions } from "../../tasks/actions";
import type { QuickActionSettings } from "../../tasks/quick_action";
import { parseTask } from "../../tasks/tests/task_test_helpers";
import ColumnHeader from "../ColumnHeader.svelte";
import { closeQuickActionPopover, isQuickActionPopoverOpen, openQuickActionPopover } from "../quick_action_popover";
import TaskComponent from "../task.svelte";
import { get } from "svelte/store";

const menus: Array<{ title: string; click: () => void }[]> = [];

vi.mock("obsidian", () => {
	class Component { load() {} unload() {} }
	class Modal {}
	class MenuItem {
		title = "";
		click = () => {};
		setTitle(title: string) { this.title = title; return this; }
		setDisabled() { return this; }
		setChecked() { return this; }
		onClick(click: () => void) { this.click = click; return this; }
	}
	class Menu {
		items: MenuItem[] = [];
		addItem(cb: (item: MenuItem) => void) {
			const item = new MenuItem();
			cb(item);
			this.items.push(item);
			return this;
		}
		addSeparator() { return this; }
		showAtPosition() { menus.push(this.items); }
		showAtMouseEvent() { menus.push(this.items); }
	}
	return {
		Component,
		Menu,
		Modal,
		Notice: vi.fn(),
		setIcon: vi.fn(),
		Platform: { isMobile: false },
		Keymap: { isModEvent: () => false },
		MarkdownRenderer: { render: async () => {} },
	};
});

beforeAll(() => {
	(HTMLElement.prototype as unknown as { empty(): void }).empty = function (this: HTMLElement) {
		this.replaceChildren();
	};
	(HTMLElement.prototype as unknown as { createDiv(o?: { cls?: string }): HTMLDivElement }).createDiv = function (
		this: HTMLElement,
		o,
	) {
		const div = this.ownerDocument.createElement("div");
		if (o?.cls) div.className = o.cls;
		return this.appendChild(div);
	};
});

let mounted: { $destroy(): void } | undefined;

afterEach(() => {
	closeQuickActionPopover(false);
	mounted?.$destroy();
	mounted = undefined;
	clearTaskSelections();
	menus.length = 0;
	document.body.innerHTML = "";
	vi.useRealTimers();
});

function mountCard(options: {
	line?: string;
	dense?: boolean;
	readonly?: boolean;
	schema?: PropertySchemaOption;
	quickAction?: QuickActionSettings;
	treatNestedTasksAsSubtasks?: boolean;
} = {}) {
	const host = document.createElement("div");
	document.body.append(host);
	const applyQuickAction = vi.fn(async () => {});
	const task = parseTask(options.line ?? "- [ ] Follow up");
	mounted = new TaskComponent({
		target: host,
		props: {
			app: {} as App,
			task,
			taskActions: options.readonly ? undefined : ({ applyQuickAction } as unknown as TaskActions),
			columnTagTableStore: writable({}),
			showFilepath: false,
			consolidateTags: false,
			propertySchemaOption: options.schema ?? PropertySchemaOption.TasksPlugin,
			quickAction: options.quickAction,
			displayColumn: "uncategorised",
			displaySecondaryId: "__default__",
			treatNestedTasksAsSubtasks: options.treatNestedTasksAsSubtasks ?? false,
			dense: options.dense ?? false,
		},
	});
	return { host, task, applyQuickAction };
}

describe("Quick action card UI", () => {
	it("shows the zap button in Table action row and List toolbar for open cards, and hides when unconfigured, done, or read-only", () => {
		const config: QuickActionSettings = { name: "Snooze", dates: { start: true } };

		// Table card with subtasks off still renders .card-action-row for quick action
		const table = mountCard({ quickAction: config, dense: false, treatNestedTasksAsSubtasks: false });
		expect(table.host.querySelector('.card-action-row button[aria-label="Snooze"]')).not.toBeNull();
		mounted?.$destroy();

		// List card places button in .dense-toolbar on the task line
		const list = mountCard({ quickAction: config, dense: true, treatNestedTasksAsSubtasks: true });
		expect(list.host.querySelector('.dense-toolbar button[aria-label="Snooze"]')).not.toBeNull();
		expect(list.host.querySelector(".card-action-row")).toBeNull();
		mounted?.$destroy();

		// Hidden on Done cards
		const done = mountCard({ line: "- [x] Done task", quickAction: config });
		expect(done.host.querySelector(".quick-action-button")).toBeNull();
		mounted?.$destroy();

		// Hidden on read-only embedded cards
		const embed = mountCard({ quickAction: config, readonly: true });
		expect(embed.host.querySelector(".quick-action-button")).toBeNull();
		mounted?.$destroy();

		// Hidden when name-only or when only date fields are set under None schema
		const nameOnly = mountCard({ quickAction: { name: "Snooze" } });
		expect(nameOnly.host.querySelector(".quick-action-button")).toBeNull();
		mounted?.$destroy();

		const noneSchema = mountCard({ quickAction: config, schema: PropertySchemaOption.None });
		expect(noneSchema.host.querySelector(".quick-action-button")).toBeNull();
	});

	it("opens popover from card button, applies dates, and closes cleanly on unmount", async () => {
		const { host, task, applyQuickAction } = mountCard({
			quickAction: { name: "Snooze", dates: { start: true }, status: "s" },
		});
		const button = host.querySelector<HTMLButtonElement>(".quick-action-button")!;
		button.click();
		await tick();

		expect(isQuickActionPopoverOpen()).toBe(true);
		const dialog = document.body.querySelector<HTMLElement>(".tlk-quick-action-popover")!;
		expect(dialog.getAttribute("aria-label")).toBe("Snooze");

		// Apply submits to taskActions.applyQuickAction
		dialog.querySelector<HTMLButtonElement>(".tlk-quick-action-apply")!.click();
		await tick();
		expect(applyQuickAction).toHaveBeenCalledTimes(1);
		expect(applyQuickAction).toHaveBeenCalledWith([task.id], { start: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
		expect(isQuickActionPopoverOpen()).toBe(false);

		// Re-open and unmount card: popover cleans up
		button.click();
		await tick();
		expect(isQuickActionPopoverOpen()).toBe(true);
		mounted?.$destroy();
		mounted = undefined;
		expect(isQuickActionPopoverOpen()).toBe(false);
	});
});

describe("QuickActionPopover", () => {
	it("syncs In N days with separate date pickers, handles divergence, and validates dates", async () => {
		const anchor = document.createElement("button");
		document.body.append(anchor);
		const onApply = vi.fn();
		const today = parseDateOnly("2026-12-12")!;

		openQuickActionPopover({
			anchor,
			quickAction: { name: "Snooze", dates: { scheduled: true, start: true }, tags: ["snoozed"] },
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			today,
			onApply,
		});
		await tick();
		await tick();

		const daysInput = document.body.querySelector<HTMLInputElement>("#tlk-qa-days")!;
		const scheduledInput = document.body.querySelector<HTMLInputElement>('[aria-label="Scheduled date"]')!;
		const startInput = document.body.querySelector<HTMLInputElement>('[aria-label="Start date"]')!;
		const applyBtn = document.body.querySelector<HTMLButtonElement>(".tlk-quick-action-apply")!;

		expect(document.activeElement).toBe(daysInput);
		expect(daysInput.value).toBe("1");
		expect(scheduledInput.value).toBe("2026-12-13");
		expect(startInput.value).toBe("2026-12-13");

		// Stepper + moves both pickers to +2 days
		document.body.querySelector<HTMLButtonElement>('[aria-label="Increase days"]')!.click();
		await tick();
		expect(daysInput.value).toBe("2");
		expect(scheduledInput.value).toBe("2026-12-14");
		expect(startInput.value).toBe("2026-12-14");

		// Typing 0 sets both to today
		daysInput.value = "0";
		daysInput.dispatchEvent(new Event("input"));
		await tick();
		expect(scheduledInput.value).toBe("2026-12-12");
		expect(startInput.value).toBe("2026-12-12");

		// Diverging one picker clears N while keeping individual values
		scheduledInput.value = "2026-12-20";
		scheduledInput.dispatchEvent(new Event("input"));
		await tick();
		expect(daysInput.value).toBe("");
		expect(scheduledInput.value).toBe("2026-12-20");
		expect(startInput.value).toBe("2026-12-12");

		// Bringing second picker to same date restores N
		startInput.value = "2026-12-20";
		startInput.dispatchEvent(new Event("input"));
		await tick();
		expect(daysInput.value).toBe("8");

		// Clearing a date picker disables Apply
		startInput.value = "";
		startInput.dispatchEvent(new Event("input"));
		await tick();
		expect(applyBtn.disabled).toBe(true);

		// Restore distinct valid dates and submit
		startInput.value = "2026-12-15";
		startInput.dispatchEvent(new Event("input"));
		await tick();
		expect(applyBtn.disabled).toBe(false);
		applyBtn.click();

		expect(onApply).toHaveBeenCalledWith({ scheduled: "2026-12-20", start: "2026-12-15" });
	});

	it("opens a preview popover with Apply focused when no date fields are configured, and closes on Escape", async () => {
		const anchor = document.createElement("button");
		document.body.append(anchor);
		const onApply = vi.fn();

		openQuickActionPopover({
			anchor,
			quickAction: { name: "Waiting", status: "w", tags: ["waiting"], textLiterals: ["@followup"] },
			propertySchemaOption: PropertySchemaOption.None,
			onApply,
		});
		await tick();
		await tick();

		expect(document.body.querySelector("#tlk-qa-days")).toBeNull();
		const summaryText = document.body.querySelector(".tlk-quick-action-summary")?.textContent ?? "";
		expect(summaryText).toContain("Status: [w]");
		expect(summaryText).toContain("#waiting");
		expect(summaryText).toContain("@followup");

		const applyBtn = document.body.querySelector<HTMLButtonElement>(".tlk-quick-action-apply")!;
		expect(document.activeElement).toBe(applyBtn);

		// Escape closes without applying and restores focus to anchor
		const dialog = document.body.querySelector<HTMLElement>(".tlk-quick-action-popover")!;
		dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		await tick();
		expect(isQuickActionPopoverOpen()).toBe(false);
		expect(onApply).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(anchor);
	});
});

describe("ColumnHeader bulk Quick action", () => {
	function mountHeader(column: ColumnTag | "done" | "uncategorised", quickAction?: QuickActionSettings) {
		const host = document.createElement("div");
		document.body.append(host);
		const t1 = parseTask("- [ ] First");
		const t2 = parseTask("- [ ] Second");
		toggleTaskSelection(t1.id);
		toggleTaskSelection(t2.id);
		const applyQuickAction = vi.fn(async () => {});
		mounted = new ColumnHeader({
			target: host,
			props: {
				column,
				tasks: [t1, t2],
				taskActions: {
					applyQuickAction,
					moveTasksToColumn: vi.fn(async () => {}),
					cancelTasks: vi.fn(async () => {}),
					restoreTasks: vi.fn(async () => {}),
					archiveTasks: vi.fn(async () => {}),
				} as unknown as TaskActions,
				columnTagTableStore: writable({ todo: "Todo" } as Record<ColumnTag, string>),
				columnColourTableStore: writable({} as Record<ColumnTag, string>),
				columnMatchTagTableStore: writable({} as Record<ColumnTag, string[]>),
				columnSubtitleTableStore: writable({}),
				cardActionMode: "select",
				propertySchemaOption: PropertySchemaOption.TasksPlugin,
				quickAction,
			},
		});
		return { host, t1, t2, applyQuickAction };
	}

	it("adds bulk Quick action on non-Done columns, opens popover, applies, and clears selection", async () => {
		vi.useFakeTimers();
		const { host, t1, t2, applyQuickAction } = mountHeader("todo" as ColumnTag, {
			name: "Snooze",
			status: "s",
		});

		host.querySelector<HTMLElement>(".header-menu [role='button'], .header-menu .icon-button")!.click();
		const items = menus[menus.length - 1]!;
		const bulkItem = items.find((i) => i.title === "Snooze (2 selected)…");
		expect(bulkItem).toBeDefined();

		bulkItem!.click();
		vi.runAllTimers();
		await tick();

		expect(isQuickActionPopoverOpen()).toBe(true);
		expect(document.body.querySelector(".tlk-quick-action-title")?.textContent).toContain("Snooze · 2 tasks");

		document.body.querySelector<HTMLButtonElement>(".tlk-quick-action-apply")!.click();
		await tick();
		await Promise.resolve();

		expect(applyQuickAction).toHaveBeenCalledWith([t1.id, t2.id], undefined);
		expect(get(taskSelectionStore).size).toBe(0);
	});

	it("omits bulk Quick action on the Done column and when unconfigured", () => {
		const done = mountHeader("done", { name: "Snooze", status: "s" });
		done.host.querySelector<HTMLElement>(".header-menu [role='button'], .header-menu .icon-button")!.click();
		expect(menus[menus.length - 1]!.some((i) => i.title.includes("Snooze"))).toBe(false);
		mounted?.$destroy();
		clearTaskSelections();

		const unconfigured = mountHeader("todo" as ColumnTag, undefined);
		unconfigured.host.querySelector<HTMLElement>(".header-menu [role='button'], .header-menu .icon-button")!.click();
		expect(menus[menus.length - 1]!.some((i) => i.title.includes("Quick action"))).toBe(false);
	});
});
