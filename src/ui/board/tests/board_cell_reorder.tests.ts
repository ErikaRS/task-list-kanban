// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { writable } from "svelte/store";
import moment from "moment";
import type { TaskActions } from "../../tasks/actions";
import { EMPTY_COLUMN_DATA, type ColumnTagTable } from "../../columns/columns";
import type { AxisBucket, BoardCell as BoardCellData, SecondaryBucketId } from "../board_matrix";
import { BOARD_CONTEXT, createBoardContext } from "../board_context";
import { MOBILE_CREATION } from "../mobile_creation";
import { isDraggingStore } from "../../dnd/store";
import { createNameModeColumns, parseTask } from "../../tasks/tests/task_test_helpers";
import BoardCell from "../BoardCell.svelte";

vi.mock("obsidian", () => {
	class Stub {}
	return {
		moment, setIcon: vi.fn(), Platform: { isMobile: false }, Modal: Stub, Menu: Stub, Notice: Stub, TFile: Stub, setTooltip: vi.fn(),
		Keymap: { isModEvent: () => false }, Component: class { load() {} unload() {} }, MarkdownRenderer: { render: async () => {} },
	};
});

beforeAll(() => {
	(HTMLElement.prototype as unknown as { empty(): void }).empty = function (this: HTMLElement) {
		this.replaceChildren();
	};
});

let component: BoardCell | undefined;
afterEach(() => {
	component?.$destroy();
	component = undefined;
	isDraggingStore.set(null);
	document.body.innerHTML = "";
});

const columns = createNameModeColumns(["Doing"]);
const tasks = ["- [ ] One #doing", "- [ ] Two #doing", "- [ ] Three #doing"].map((line) => parseTask(line, { columns }));
const group = { id: "__default__", label: "", kind: "group", collapsed: false, meta: { isDefault: true } } as AxisBucket<SecondaryBucketId>;

function mount(
	props: Record<string, unknown>,
	options: { cell?: Partial<BoardCellData>; readonly?: boolean } = {},
) {
	const host = document.createElement("div");
	document.body.append(host);
	const reorderTask = vi.fn(async () => {});
	const cell = {
		primaryId: "doing",
		secondaryId: "__default__",
		tasks,
		isEmpty: false,
		...options.cell,
	} as unknown as BoardCellData;
	component = new BoardCell({
		target: host,
		context: new Map<symbol, unknown>([
			[MOBILE_CREATION, writable(null)],
			[BOARD_CONTEXT, writable(createBoardContext({
				taskActions: options.readonly
					? undefined
					: ({ getTargetDestination: () => null, reorderTask } as unknown as TaskActions),
				columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { doing: "Doing" } as ColumnTagTable },
				isManualOrder: !options.readonly,
				reorderEnabled: !options.readonly,
			}))],
		]),
		props: {
			cell,
			primaryTasks: tasks,
			secondaryAxisBucket: group,
			primaryAxisLabel: "Doing",
			...props,
		},
	});
	return { host, reorderTask };
}

// happy-dom's DragEvent ignores clientX/clientY, so set them on the event.
function dragEvent(type: string, x: number, y: number) {
	const event = new DragEvent(type, { bubbles: true, cancelable: true });
	Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y } });
	return event;
}

// The first card's slot spans x 0–200 and y 0–100. The pointer sits in its
// top-right quarter: "after" by x (side by side), "before" by y (stacked).
async function hoverFirstCard(host: HTMLElement) {
	isDraggingStore.set({ fromColumn: "doing", fromSecondaryId: "__default__", draggedTaskIds: [tasks[2]!.id], taskSecondaryIds: {} });
	await tick();
	const slot = host.querySelector<HTMLElement>(".task-slot")!;
	slot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON() {} });
	slot.dispatchEvent(dragEvent("dragover", 150, 10));
	await tick();
	return slot;
}

// SPEC 0066: in a Fill cell with cards side by side, the drop side follows x.
it("places a reorder drop by horizontal position when cards sit side by side", async () => {
	const { host, reorderTask } = mount({ fill: true, cardsPerRow: 2 });
	const slot = await hoverFirstCard(host);
	expect(slot.classList.contains("drop-after")).toBe(true);
	expect(slot.classList.contains("horizontal-drop")).toBe(true);

	slot.dispatchEvent(dragEvent("drop", 150, 10));
	await tick();
	// "Three" moves after "One": index 1 in the list without the dragged card.
	expect(reorderTask).toHaveBeenCalledWith("__default__", "doing", tasks.map((t) => t.id), tasks[2]!.id, 1);
});

it("keeps the vertical decision when a Fill cell shows one card per row", async () => {
	const { host } = mount({ fill: true, cardsPerRow: 1 });
	const slot = await hoverFirstCard(host);
	expect(slot.classList.contains("drop-before")).toBe(true);
	expect(slot.classList.contains("horizontal-drop")).toBe(false);
});

// SPEC 0076: bounded manual dragging highlights the active bound, dims cards
// outside it, refuses out-of-bound drops, and scopes reorderTask to the bound.
it("restricts manual reorder drops and dims out-of-bound slots when bounded", async () => {
	const bound0 = [tasks[0]!.id, tasks[1]!.id];
	const bound1 = [tasks[2]!.id];
	const { host, reorderTask } = mount(
		{},
		{ cell: { manualBounds: [bound0, bound1], isBoundedManualSort: true } },
	);

	// At rest, no bound affordance classes are applied.
	const slots = Array.from(host.querySelectorAll<HTMLElement>(".task-slot"));
	expect(slots).toHaveLength(3);
	expect(slots.every((s) => !s.classList.contains("in-reorder-bound") && !s.classList.contains("out-of-reorder-bound"))).toBe(true);

	// Start dragging tasks[1] (in bound0).
	isDraggingStore.set({
		fromColumn: "doing",
		fromSecondaryId: "__default__",
		draggedTaskIds: [tasks[1]!.id],
		taskSecondaryIds: {},
	});
	await tick();

	expect(slots[0]!.classList.contains("in-reorder-bound")).toBe(true);
	expect(slots[1]!.classList.contains("in-reorder-bound")).toBe(true);
	expect(slots[2]!.classList.contains("out-of-reorder-bound")).toBe(true);

	// Hovering/dropping over tasks[2] (bound1) is refused and never calls reorderTask.
	slots[2]!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON() {} });
	slots[2]!.dispatchEvent(dragEvent("dragover", 10, 10));
	await tick();
	expect(slots[2]!.classList.contains("drop-before")).toBe(false);
	expect(slots[2]!.classList.contains("drop-after")).toBe(false);
	slots[2]!.dispatchEvent(dragEvent("drop", 10, 10));
	await tick();
	expect(reorderTask).not.toHaveBeenCalled();

	// Hovering/dropping over tasks[0] (same bound0) succeeds with bound0 scope only.
	slots[0]!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON() {} });
	slots[0]!.dispatchEvent(dragEvent("dragover", 10, 10));
	await tick();
	expect(slots[0]!.classList.contains("drop-before")).toBe(true);
	slots[0]!.dispatchEvent(dragEvent("drop", 10, 10));
	await tick();
	expect(reorderTask).toHaveBeenCalledWith("__default__", "doing", bound0, tasks[1]!.id, 0);
});

it("keeps read-only embedded cells free of bounded drag affordances", async () => {
	const { host } = mount(
		{},
		{
			readonly: true,
			cell: { manualBounds: [[tasks[0]!.id, tasks[1]!.id], [tasks[2]!.id]], isBoundedManualSort: true },
		},
	);
	isDraggingStore.set({
		fromColumn: "doing",
		fromSecondaryId: "__default__",
		draggedTaskIds: [tasks[1]!.id],
		taskSecondaryIds: {},
	});
	await tick();
	const slots = Array.from(host.querySelectorAll<HTMLElement>(".task-slot"));
	expect(slots.every((s) => !s.classList.contains("in-reorder-bound") && !s.classList.contains("out-of-reorder-bound"))).toBe(true);
});
