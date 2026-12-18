// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import moment from "moment";
import { tick } from "svelte";
import { get, writable } from "svelte/store";
import TaskComponent from "../task.svelte";
import TaskFoldControls from "../TaskFoldControls.svelte";
import { updateMapsFromFile, type Metadata } from "../../tasks/tasks";
import type { Task } from "../../tasks/task";
import type { TaskActions } from "../../tasks/actions";
import { EMPTY_COLUMN_DATA, type ColumnDefinition, type ColumnTag, type ColumnTagTable } from "../../columns/columns";
import { BOARD_CONTEXT, createBoardContext, type BoardContext } from "../../board/board_context";
import { TasksPluginSchema } from "../../../parsing/properties";
import { isDraggingStore, subtaskDraggingStore } from "../../dnd/store";
import { TASK_FOLD_ACTIONS, createTaskFoldActions, type TaskFoldActions } from "../../board/task_folding";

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
let controls: TaskFoldControls | undefined;
afterEach(() => { component?.$destroy(); component = undefined; controls?.$destroy(); controls = undefined; document.body.innerHTML = ""; });

async function parseRoot(contents: string, nested: boolean, columns: ColumnDefinition[] = []): Promise<Task> {
	const tasks = new Map<string, Task>();
	await updateMapsFromFile({ fileHandle: { path: "tasks.md" } as never, vault: { read: async () => contents } as never,
		tasksByTaskId: tasks, metadataByTaskId: new Map<string, Metadata>(), taskIdsByFileHandle: new Map(),
		columnDefinitionsStore: writable(columns), consolidateTags: false,
		doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "", excludedTaskTags: new Set(),
		propertySchema: new TasksPluginSchema(), treatNestedTasksAsSubtasks: nested });
	return [...tasks.values()][0]!;
}

async function mount(contents: string,
	{ nested = true, readonly = false, columns = [] as ColumnDefinition[], props = {} as Record<string, unknown>, context = {} as Partial<BoardContext>, folding = undefined as TaskFoldActions | undefined } = {}) {
	const host = document.createElement("div");
	document.body.append(host);
	component = new TaskComponent({
		target: host,
		context: new Map<symbol, unknown>([[TASK_FOLD_ACTIONS, folding], [BOARD_CONTEXT, writable(createBoardContext({
			taskActions: readonly ? undefined : { addSourceBlockRow: vi.fn(async () => {}) } as unknown as TaskActions,
			treatNestedTasksAsSubtasks: nested,
			...context,
		}))]]),
		props: {
			task: await parseRoot(contents, nested, columns),
			displayColumn: "uncategorised",
			displaySecondaryId: "",
			...props,
		},
	});
	await tick();
	return host;
}

const chevron = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(".fold-chevron");
const nestedRows = (host: HTMLElement) => host.querySelectorAll(".source-row").length;

// #248: board commands reach every mounted card, including dense List cards,
// can repeat after local overrides, and are never replayed onto a new card.
it("folds all mounted cards once while keeping local overrides and new cards independent", async () => {
	const folding = createTaskFoldActions();
	const otherBoard = createTaskFoldActions();
	const first = await mount("- [ ] Plan launch\n  - [ ] Book venue\n    - note", { folding });
	const firstComponent = component!;
	try {
		const second = await mount("- [ ] Call dentist\n  - insurance card", { folding, props: { dense: true } });
		const controlsHost = document.createElement("div");
		document.body.append(controlsHost);
		controls = new TaskFoldControls({ target: controlsHost, props: {
			onFoldAll: () => folding.setFolded(true), onUnfoldAll: () => folding.setFolded(false),
		} });
		const fold = controlsHost.querySelector<HTMLButtonElement>('[aria-label="Fold all nested items"]')!;
		const unfold = controlsHost.querySelector<HTMLButtonElement>('[aria-label="Unfold all nested items"]')!;
		fold.click();
		await tick();
		expect(nestedRows(first)).toBe(0);
		expect(nestedRows(second)).toBe(0);

		chevron(first)!.click();
		await tick();
		expect(nestedRows(first)).toBe(2);
		expect(nestedRows(second)).toBe(0);
		// Changes elsewhere on the board must not reapply the previous command.
		firstComponent.$set({ isSelected: true });
		otherBoard.setFolded(true);
		await tick();
		expect(nestedRows(first)).toBe(2);
		fold.click();
		await tick();
		expect(nestedRows(first)).toBe(0);
		unfold.click();
		await tick();
		expect(nestedRows(first)).toBe(2);
		expect(nestedRows(second)).toBe(1);
		chevron(first)!.click();
		await tick();
		unfold.click();
		await tick();
		expect(nestedRows(first)).toBe(2);
		fold.click();
		await tick();

		component!.$destroy();
		const newlyMounted = await mount("- [ ] New card\n  - new note", { folding });
		expect(nestedRows(newlyMounted)).toBe(1);
		unfold.click();
		await tick();
		expect(nestedRows(first)).toBe(2);
		expect(nestedRows(newlyMounted)).toBe(1);
	} finally {
		firstComponent.$destroy();
	}
});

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
	const folding = createTaskFoldActions();
	const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - venue shortlist\n  - [ ] Book venue", { folding });
	expect(host.querySelector(".task-progress-wrapper .fold-chevron")).not.toBeNull();

	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(0);
	expect(host.querySelector(".task-progress-bar")).not.toBeNull();
	expect(host.querySelector(".task-fold-summary")).toBeNull();

	// #225: Add subtask lives in the card's action row, so it stays on a folded
	// card and unfolds it to show the new row.
	folding.setFolded(true);
	await tick();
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
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue", {
		props: { isSelected: true, selectedTaskIds: ["a", "b"], displayColumn: "todo" },
		context: { cardActionMode: "select" },
	});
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
	const folding = createTaskFoldActions();
	const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - [-] Dropped idea\n  - venue shortlist\n  - [ ] Book venue", { folding });
	expect(host.querySelector(".task-progress-text")?.textContent).toBe("2/3 (67%)");
	expect(nestedRows(host)).toBe(4);

	hideToggle(host)!.click();
	await tick();
	expect(hideToggle(host)?.getAttribute("aria-label")).toBe("Show completed subtasks");
	expect(nestedRows(host)).toBe(2);

	folding.setFolded(true);
	await tick();
	expect(nestedRows(host)).toBe(0);
	folding.setFolded(false);
	await tick();
	expect(nestedRows(host)).toBe(2);
});

const hideMovedToggle = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(".hide-moved-toggle");
const laterColumn = { id: "later" as ColumnTag, label: "Later", matchMode: "name", matchTags: [] } as ColumnDefinition;

// SPEC 0070 requirement 8: both toggles show wherever the progress bar does, even with nothing to hide.
it("offers both Hide toggles on every editable card with a progress bar", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue\n  - note");
	expect(hideToggle(host)).not.toBeNull();
	expect(hideMovedToggle(host)).not.toBeNull();
	component?.$destroy();
	const readonly = await mount("- [ ] Plan launch\n  - [ ] Book venue", { readonly: true });
	expect(readonly.querySelector(".task-progress-text")).not.toBeNull();
	expect(hideToggle(readonly)).toBeNull();
	expect(hideMovedToggle(readonly)).toBeNull();
	component?.$destroy();
	expect(hideMovedToggle(await mount("- [ ] Plan launch\n  - venue shortlist"))).toBeNull();
});

it("hides moved subtasks' pointer rows without changing progress", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue #later\n    - [ ] Call venue\n  - [x] Draft post\n  - note",
		{ columns: [laterColumn], context: { columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { later: "Later" } as ColumnTagTable } } });
	const pointers = () => host.querySelectorAll(".source-row.is-pointer").length;
	expect(nestedRows(host)).toBe(3);
	expect(pointers()).toBe(1);
	expect(host.querySelector(".source-row-pointer-chip")?.textContent).toBe("→ Later");
	expect(host.querySelector(".task-progress-text")?.textContent).toBe("1/2 (50%)");

	hideMovedToggle(host)!.click();
	await tick();
	expect(hideMovedToggle(host)?.getAttribute("aria-label")).toBe("Show moved subtasks");
	expect(nestedRows(host)).toBe(2);
	expect(pointers()).toBe(0);
	expect(host.querySelector(".task-progress-text")?.textContent).toBe("1/2 (50%)");

	// The two toggles combine: with completed hidden too, only the note is left.
	hideToggle(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(1);

	hideMovedToggle(host)!.click();
	await tick();
	expect(pointers()).toBe(1);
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
