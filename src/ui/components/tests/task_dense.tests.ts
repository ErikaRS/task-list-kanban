// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { writable } from "svelte/store";
import type { TaskActions } from "../../tasks/actions";
import { BOARD_CONTEXT, createBoardContext } from "../../board/board_context";
import TaskComponent from "../task.svelte";
import { parseTask } from "../../tasks/tests/task_test_helpers";
import { TasksPluginSchema } from "../../../parsing/properties/tasks_schema";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import { PropertyDisplayMode } from "../../settings/settings_store";

const menus: { title: string; checked: boolean; click: () => void }[][] = [];

vi.mock("obsidian", () => {
	class Component { load() {} unload() {} }
	class Modal {}
	class MenuItem {
		title = ""; checked = false; click = () => {};
		setTitle(title: string) { this.title = title; return this; }
		setChecked(checked: boolean) { this.checked = checked; return this; }
		onClick(click: () => void) { this.click = click; return this; }
	}
	class Menu {
		items: MenuItem[] = [];
		addItem(cb: (item: MenuItem) => void) { const item = new MenuItem(); cb(item); this.items.push(item); return this; }
		showAtPosition() { menus.push(this.items); }
	}
	return {
		Component, Menu, Modal, setIcon: vi.fn(), Platform: { isMobile: false },
		Keymap: { isModEvent: () => false },
		MarkdownRenderer: { render: async () => {} },
	};
});

beforeAll(() => {
	// Obsidian's DOM helper, used when re-rendering the card's markdown.
	(HTMLElement.prototype as unknown as { empty(): void }).empty = function (this: HTMLElement) {
		this.replaceChildren();
	};
});

let component: TaskComponent | undefined;
afterEach(() => { component?.$destroy(); component = undefined; document.body.innerHTML = ""; menus.length = 0; });

function mount(dense: boolean, line = "- [ ] Call the bank") {
	const host = document.createElement("div");
	document.body.append(host);
	const viewFile = vi.fn();
	const addSourceBlockRow = vi.fn(async () => {});
	const applyPropertyEdits = vi.fn(async () => {});
	component = new TaskComponent({
		target: host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext({
			taskActions: { viewFile, addSourceBlockRow, applyPropertyEdits } as unknown as TaskActions,
			showFilepath: true,
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			propertyDisplay: PropertyDisplayMode.Pretty,
			treatNestedTasksAsSubtasks: true,
		}))]]),
		props: {
			task: parseTask(line, { propertySchema: new TasksPluginSchema(), path: "notes/money.md" }),
			displayColumn: "uncategorised",
			displaySecondaryId: "__default__",
			dense,
		},
	});
	return { host, viewFile, addSourceBlockRow, applyPropertyEdits };
}

// SPEC 0055: dense list cards move the date, subtask, and file actions onto the task line.
it("puts date, subtask, and file actions on the task line and opens the date editor from there", async () => {
	const { host, viewFile, addSourceBlockRow } = mount(true);
	const line = host.querySelector(".task-line-row")!;
	const goToFile = line.querySelector<HTMLButtonElement>('[aria-label="Go to file notes/money.md"]');
	expect(goToFile).not.toBeNull();
	expect(host.querySelector(".task-footer")).toBeNull();
	expect(host.querySelector(".task-date-properties")?.classList.contains("is-empty")).toBe(true);

	goToFile!.click();
	expect(viewFile).toHaveBeenCalledWith(expect.any(String), expect.any(MouseEvent));

	expect(host.querySelector(".card-action-row")).toBeNull();
	line.querySelector<HTMLButtonElement>('[aria-label="Add subtask"]')!.click();
	expect(addSourceBlockRow).toHaveBeenCalledWith(expect.any(String), expect.any(Number), "child", "task");

	line.querySelector<HTMLButtonElement>('[aria-label="Edit task dates"]')!.click();
	await tick();
	expect(host.querySelector(".task-date-fields")).not.toBeNull();
	expect(host.querySelector(".task-date-properties")?.classList.contains("is-empty")).toBe(false);
});

// #225: Table cards put the subtask action on its own row.
// #244: the date and priority buttons moved to the start of their own rows,
// which stay visible when empty so the buttons have somewhere to live.
it("puts Table cards' date and priority buttons in their rows", async () => {
	const { host } = mount(false, "- [ ] Call the bank 🔼");
	expect(host.querySelector(".task-footer .go-to-file-button")).not.toBeNull();
	expect(host.querySelector(".task-line-row .card-action")).toBeNull();
	const actionRow = host.querySelector(".card-action-row")!;
	expect(actionRow.querySelector('[aria-label="Add subtask"]')).not.toBeNull();
	expect(actionRow.querySelector('[aria-label="Edit task dates"]')).toBeNull();

	const priorityRow = host.querySelector(".task-priority-row")!;
	expect(priorityRow.querySelector('[aria-label="Set priority"]')).not.toBeNull();
	expect(priorityRow.querySelector(".task-property")).not.toBeNull();
	expect(host.querySelectorAll(".task-property-icon[aria-label='Priority']")).toHaveLength(1);

	const dateRow = host.querySelector(".task-date-properties")!;
	expect(dateRow.classList.contains("is-empty")).toBe(false);
	dateRow.querySelector<HTMLButtonElement>('[aria-label="Edit task dates"]')!.click();
	await tick();
	expect(host.querySelector(".task-date-fields")).not.toBeNull();
});

// #244: the flag button's menu checks the current priority and writes the
// picked one; the date editor leaves priority out.
it("sets the priority from the flag button's menu", async () => {
	const { host, applyPropertyEdits } = mount(false, "- [ ] Call the bank 🔼 📅 2026-12-10");
	host.querySelector<HTMLButtonElement>('[aria-label="Edit task dates"]')!.click();
	await tick();
	expect(host.querySelector(".task-date-fields select")).toBeNull();

	host.querySelector<HTMLButtonElement>('[aria-label="Set priority"]')!.click();
	const items = menus.at(-1)!;
	expect(items.find((item) => item.checked)?.title).toBe("🔼 Medium");
	items.find((item) => item.title === "⏫ High")!.click();
	expect(applyPropertyEdits).toHaveBeenCalledWith(expect.any(String), [{ key: "priority", value: "high" }]);
});

it("shows the date row on a Table card that has dates", () => {
	const { host } = mount(false, "- [ ] Call the bank 📅 2026-12-10");
	expect(host.querySelector(".task-date-properties")?.classList.contains("is-empty")).toBe(false);
});
