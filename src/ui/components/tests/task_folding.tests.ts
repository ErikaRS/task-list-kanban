// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import moment from "moment";
import { tick } from "svelte";
import { get, writable } from "svelte/store";
import TaskComponent from "../task.svelte";
import { updateMapsFromFile, type Metadata } from "../../tasks/tasks";
import type { Task } from "../../tasks/task";
import type { TaskActions } from "../../tasks/actions";
import { TasksPluginSchema } from "../../../parsing/properties";
import { isDraggingStore, subtaskDraggingStore } from "../../dnd/store";
import { createColumnData, type ColumnDefinition } from "../../columns/columns";

vi.mock("obsidian", () => ({
	moment, Platform: { isMobile: false }, Keymap: { isModEvent: () => false }, setIcon: vi.fn(),
	Component: class { load() {} unload() {} }, Modal: class {}, Menu: class {}, Notice: class {},
	MarkdownRenderer: { render: async () => {} },
}));

beforeAll(() => {
	(HTMLElement.prototype as unknown as { empty(): void }).empty = function (this: HTMLElement) {
		this.replaceChildren();
	};
});

let component: TaskComponent | undefined;
afterEach(() => { component?.$destroy(); component = undefined; document.body.innerHTML = ""; });

async function parseRoot(contents: string, nested: boolean, columns: ColumnDefinition[] = []): Promise<Task> {
	return (await parseAll(contents, nested, columns))[0]!;
}

async function parseAll(contents: string, nested: boolean, columns: ColumnDefinition[] = []): Promise<Task[]> {
	const tasks = new Map<string, Task>();
	await updateMapsFromFile({ fileHandle: { path: "tasks.md" } as never, vault: { read: async () => contents } as never,
		tasksByTaskId: tasks, metadataByTaskId: new Map<string, Metadata>(), taskIdsByFileHandle: new Map(),
		columnDefinitionsStore: writable(columns),
		columnPlacementTagTableStore: writable(createColumnData(columns).columnPlacementTagTable), consolidateTags: false,
		doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "", excludedTaskTags: new Set(),
		propertySchema: new TasksPluginSchema(), treatNestedTasksAsSubtasks: nested });
	return [...tasks.values()];
}

async function mount(contents: string, { nested = true, readonly = false, props = {} as Record<string, unknown> } = {}) {
	const host = document.createElement("div");
	document.body.append(host);
	component = new TaskComponent({ target: host, props: {
		app: {} as never,
		task: await parseRoot(contents, nested),
		taskActions: readonly ? undefined : { addSourceBlockRow: vi.fn(async () => {}) } as unknown as TaskActions,
		columnTagTableStore: writable({}),
		showFilepath: false,
		consolidateTags: false,
		displayColumn: "uncategorised",
		displaySecondaryId: "",
		treatNestedTasksAsSubtasks: nested,
		...props,
	} });
	await tick();
	return host;
}

const chevron = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(".fold-chevron");
const nestedRows = (host: HTMLElement) => host.querySelectorAll(".source-row").length;

// SPEC 0059 #215: sub-bullet-only cards had no chevron because it lived in the subtask progress row.
it.each([true, false])("folds a card with only sub-bullets (nested mode %s)", async (nested) => {
	const host = await mount("- [ ] Call dentist\n  - ask about Thursday\n  - insurance card", { nested });
	expect(host.querySelector(".task-progress-bar")).toBeNull();
	expect(chevron(host)?.getAttribute("aria-expanded")).toBe("true");
	expect(nestedRows(host)).toBe(2);
	// No count: the only number on a card is subtask progress.
	expect(host.querySelector(".task-fold-summary")?.textContent?.replace(/[▼\s]/g, "")).toBe("");

	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(0);
	expect(chevron(host)?.getAttribute("aria-expanded")).toBe("false");
	expect(chevron(host)?.getAttribute("aria-label")).toBe("Unfold nested items");

	// The folded marker unfolds too, as in Obsidian's editor.
	host.querySelector<HTMLElement>(".task-fold-ellipsis")!.click();
	await tick();
	expect(nestedRows(host)).toBe(2);
	expect(host.querySelector(".task-fold-ellipsis")).toBeNull();
});

it("folds sub-bullets and subtasks together from the progress row", async () => {
	const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - venue shortlist\n  - [ ] Book venue");
	expect(host.querySelector(".task-progress-wrapper .fold-chevron")).not.toBeNull();

	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(0);
	expect(host.querySelector(".task-progress-bar")).not.toBeNull();
	expect(host.querySelector(".task-fold-summary")).toBeNull();

	// #225: Add subtask lives in the card's action row, so it stays on a folded
	// card and unfolds it to show the new row.
	host.querySelector<HTMLButtonElement>('[aria-label="Add subtask"]')!.click();
	await tick();
	expect(nestedRows(host)).toBe(3);
});

// SPEC 0062: with a mouse, cards and subtask rows drag only from their grips.
it("drags the card and each subtask row only from its grip, except on read-only cards", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue\n    - [ ] Call hall");
	const draggable = Array.from(host.querySelectorAll("[draggable='true']"));
	expect(draggable).toHaveLength(3);
	expect(draggable.every((el) => el.classList.contains("task-line-drag-handle"))).toBe(true);
	expect(host.querySelector(".task")?.hasAttribute("draggable")).toBe(false);
	component?.$destroy();
	const readonlyHost = await mount("- [ ] Plan launch\n  - [ ] Book venue", { readonly: true });
	expect(readonlyHost.querySelector(".task-line-drag-handle, [draggable='true']")).toBeNull();
});

it("drags every selected card from a selected card's grip, and one subtask from its grip", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue", { props: {
		isSelectionMode: true, isSelected: true, selectedTaskIds: ["a", "b"], displayColumn: "todo",
	} });
	const [cardGrip, rowGrip] = Array.from(host.querySelectorAll(".task-line-drag-handle"));
	cardGrip!.dispatchEvent(new DragEvent("dragstart", { bubbles: true }));
	expect(get(isDraggingStore)).toMatchObject({ fromColumn: "todo", draggedTaskIds: ["a", "b"] });
	cardGrip!.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
	expect(get(isDraggingStore)).toBeNull();

	rowGrip!.dispatchEvent(new DragEvent("dragstart", { bubbles: true }));
	expect(get(subtaskDraggingStore)).toMatchObject({ draggedRowIndex: 1 });
	expect(get(isDraggingStore)).toBeNull();
	rowGrip!.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
});

it("opens the editor on a click but not when the mouseup ends a text selection", async () => {
	const host = await mount("- [ ] Plan launch");
	const preview = host.querySelector<HTMLElement>(".content-preview")!;
	preview.append("Plan launch");
	const range = document.createRange();
	range.setStart(preview.firstChild!, 0);
	range.setEnd(preview.firstChild!, 4);
	document.getSelection()!.removeAllRanges();
	document.getSelection()!.addRange(range);
	// Past the 28px marker zone that counts as a control.
	preview.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 100 }));
	await tick();
	expect(host.querySelector("textarea")).toBeNull();

	document.getSelection()!.removeAllRanges();
	preview.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 100 }));
	await tick();
	expect(host.querySelector("textarea")).not.toBeNull();
	// An editing card keeps its grip's space but can't be dragged.
	expect(host.querySelector(".task-line-drag-handle")?.getAttribute("draggable")).toBe("false");
});

// SPEC 0061 #222: with nested tasks as their own cards, the parent doesn't repeat them.
it("leaves nested tasks out of the card when they are their own cards", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue\n  - venue shortlist", { nested: false });
	expect(nestedRows(host)).toBe(1);
	component?.$destroy();
	expect(chevron(await mount("- [ ] Plan launch\n  - [ ] Book venue", { nested: false }))).toBeNull();
});

it("shows no chevron without nested content or on a read-only card", async () => {
	expect(chevron(await mount("- [ ] Alone"))).toBeNull();
	component?.$destroy();
	expect(chevron(await mount("- [ ] Call dentist\n  - ask about Thursday", { readonly: true }))).toBeNull();
});

const hideToggle = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(".hide-completed-toggle");
const rowStates = (host: HTMLElement) =>
	Array.from(host.querySelectorAll<HTMLElement>(".source-row"), (row) => row.classList.contains("is-fading-out") ? "fading" : "row");

// SPEC 0059 #216: Hide completed drops closed subtasks only; the chevron still folds everything.
it("hides completed subtasks but keeps notes, and folding still hides everything", async () => {
	const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - [-] Dropped idea\n  - venue shortlist\n  - [ ] Book venue");
	expect(host.querySelector(".task-progress-text")?.textContent).toBe("2/3 (67%)");
	expect(nestedRows(host)).toBe(4);

	hideToggle(host)!.click();
	await tick();
	expect(hideToggle(host)?.getAttribute("aria-label")).toBe("Show completed subtasks");
	expect(nestedRows(host)).toBe(2);

	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(0);
	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(2);
});

// SPEC 0069: a subtask whose card lives in another column stays in its
// parent as a read-only pointer, and Hide moved drops it like Hide completed.
it("shows a moved subtask as a read-only pointer that Hide moved drops", async () => {
	const columns = [
		{ id: "todo", label: "Todo", matchMode: "tags", matchTags: ["todo"] },
		{ id: "later", label: "Later", matchMode: "tags", matchTags: ["later"] },
	] as ColumnDefinition[];
	const host = await mount("", { props: {
		task: await parseRoot("- [ ] Plan launch #todo\n  - [ ] Book venue #later\n  - [ ] Make schedule", true, columns),
		taskActions: { viewFile: vi.fn() } as unknown as TaskActions,
		columnTagTableStore: writable({ todo: "Todo", later: "Later" }),
	} });
	const moved = host.querySelector<HTMLElement>(".source-row.is-moved-pointer")!;
	expect(moved.querySelector(".moved-hint")?.textContent).toBe("→ Later");
	expect(moved.querySelector(".source-row-status")).toBeNull();
	expect(moved.querySelector(".delete-subtask-btn")).toBeNull();
	expect(host.querySelectorAll(".source-row-status")).toHaveLength(1);

	const hideMoved = host.querySelector<HTMLButtonElement>(".hide-moved-toggle")!;
	hideMoved.click();
	await tick();
	expect(hideMoved.getAttribute("aria-label")).toBe("Show moved subtasks");
	expect(nestedRows(host)).toBe(1);
	expect(host.querySelector(".task-progress-text")?.textContent).toBe("0/2 (0%)");
});

it("ignores clicks on a moved subtask's pointer row, even on a read-only card", async () => {
	const columns = [
		{ id: "todo", label: "Todo", matchMode: "tags", matchTags: ["todo"] },
		{ id: "later", label: "Later", matchMode: "tags", matchTags: ["later"] },
	] as ColumnDefinition[];
	const onOpenCard = vi.fn();
	const host = await mount("", { readonly: true, props: {
		task: await parseRoot("- [ ] Plan launch #todo\n  - [ ] Book venue #later\n  - [ ] Make schedule", true, columns),
		columnTagTableStore: writable({ todo: "Todo", later: "Later" }),
		onOpenCard,
	} });
	const [moved, plain] = Array.from(host.querySelectorAll<HTMLElement>(".source-row"));
	expect(moved!.classList.contains("is-moved-pointer")).toBe(true);
	moved!.querySelector<HTMLElement>(".moved-hint")!.click();
	moved!.click();
	expect(onOpenCard).not.toHaveBeenCalled();
	plain!.click();
	expect(onOpenCard).toHaveBeenCalledTimes(1);
});

// SPEC 0069: the Hide toggles are card settings, shown with the progress bar
// even when there is nothing to hide yet.
it("labels a moved subtask's card with its parent, and a click goes nowhere", async () => {
	const columns = [
		{ id: "todo", label: "Todo", matchMode: "tags", matchTags: ["todo"] },
		{ id: "later", label: "Later", matchMode: "tags", matchTags: ["later"] },
	] as ColumnDefinition[];
	const moved = (await parseAll("- [ ] Plan launch #todo\n  - [ ] Book venue #later", true, columns))[1]!;
	const viewFile = vi.fn();
	const host = await mount("", { props: { task: moved, taskActions: { viewFile } as unknown as TaskActions } });
	const hint = host.querySelector<HTMLElement>(".parent-hint")!;
	expect(hint.tagName).toBe("DIV");
	expect(hint.textContent).toContain("Plan launch");
	hint.click();
	expect(viewFile).not.toHaveBeenCalled();

	const onOpenCard = vi.fn();
	const readonlyHost = await mount("", { readonly: true, props: { task: moved, onOpenCard } });
	readonlyHost.querySelector<HTMLElement>(".parent-hint")!.click();
	expect(onOpenCard).not.toHaveBeenCalled();
});

it("offers both Hide toggles on any editable card with a progress bar", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue\n  - note");
	expect(hideToggle(host)).not.toBeNull();
	expect(host.querySelector(".hide-moved-toggle")).not.toBeNull();

	const notesOnly = await mount("- [ ] Call dentist\n  - ask about Thursday");
	expect(notesOnly.querySelector(".progress-filter-toggle")).toBeNull();
	const readonlyHost = await mount("- [ ] Plan launch\n  - [ ] Book venue", { readonly: true });
	expect(readonlyHost.querySelector(".progress-filter-toggle")).toBeNull();
});

it("holds then fades a subtask closed while hiding before it leaves", async () => {
	vi.useFakeTimers();
	try {
		const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - [ ] Book venue");
		hideToggle(host)!.click();
		await tick();
		expect(rowStates(host)).toEqual(["row"]);

		component!.$set({ task: await parseRoot("- [ ] Plan launch\n  - [x] Draft post\n  - [x] Book venue", true) });
		await tick();
		expect(rowStates(host)).toEqual(["fading"]);

		vi.advanceTimersByTime(1049); // 700ms hold + 350ms fade
		await tick();
		expect(rowStates(host)).toEqual(["fading"]);
		vi.advanceTimersByTime(1);
		await tick();
		expect(rowStates(host)).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
});
