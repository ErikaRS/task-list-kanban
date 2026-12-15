// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { writable, type Writable } from "svelte/store";
import moment from "moment";
import type { TaskActions } from "../../tasks/actions";
import { EMPTY_COLUMN_DATA, type ColumnTag, type ColumnTagTable } from "../../columns/columns";
import type { BoardMatrix } from "../board_matrix";
import { BOARD_CONTEXT, createBoardContext, type BoardContext } from "../board_context";
import { presentBoard, resolveBoardFilter, toggleBoardSectionCollapse } from "../board_presentation";
import { defaultSettings } from "../../settings/settings_store";
import { createNameModeColumns, parseTask as parseFixtureTask } from "../../tasks/tests/task_test_helpers";
import { listCellKey } from "../list_layout";
import { MOBILE_CREATION } from "../mobile_creation";
import BoardList from "../board_list.svelte";
import { updateMapsFromFile, type Metadata } from "../../tasks/tasks";
import type { Task } from "../../tasks/task";
import { TasksPluginSchema } from "../../../parsing/properties";
import { cancelTouchDrag, LONG_PRESS_MS } from "../../dnd/touch_drag";
import { isDraggingStore } from "../../dnd/store";
import { parseTaskColors } from "../task_colors";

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

let component: BoardList | undefined;
let contextStore: Writable<BoardContext> | undefined;
afterEach(() => { component?.$destroy(); component = undefined; contextStore = undefined; document.body.innerHTML = ""; });

const doing = "doing" as ColumnTag;
const matrix: BoardMatrix = {
	primaryAxis: [{ id: doing, label: "Doing", kind: "column", collapsed: false }],
	secondaryAxis: [{ id: "__default__", label: "", kind: "group", collapsed: false, meta: { isDefault: true } }],
	cells: { doing: { __default__: { primaryId: doing, secondaryId: "__default__", tasks: [], isEmpty: true } } },
} as BoardMatrix;

function mount(
	mobileCreation: boolean,
	props: Record<string, unknown> = {},
	contextOverrides: Partial<BoardContext> = {},
) {
	const host = document.createElement("div");
	document.body.append(host);
	contextStore = writable(createBoardContext({
		taskActions: { getTargetDestination: () => null } as unknown as TaskActions,
		columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { doing: "Doing" } as ColumnTagTable },
		onToggleCollapse: vi.fn(),
		onToggleGroupCollapse: vi.fn(),
		...contextOverrides,
	}));
	component = new BoardList({
		target: host,
		context: new Map<symbol, unknown>([
			[MOBILE_CREATION, writable(null)],
			[BOARD_CONTEXT, contextStore],
		]),
		props: {
			matrix,
			mobileCreation,
			...props,
		},
	});
	return host;
}

// Desktop List (SPEC 0055) reuses the mobile list renderer but must keep the
// desktop inline composer rather than the floating action and sheet.
it("uses the inline add control on desktop and the floating action on mobile", () => {
	const desktop = mount(false);
	expect(desktop.querySelector('[aria-label="Add new task to Doing"]')).not.toBeNull();
	expect(desktop.querySelector(".mobile-create-task")).toBeNull();
	expect(desktop.querySelector(".has-mobile-create-task")).toBeNull();
	component?.$destroy();
	document.body.innerHTML = "";

	const mobile = mount(true);
	expect(mobile.querySelector(".mobile-create-task")).not.toBeNull();
	expect(mobile.querySelector('[aria-label="Add new task to Doing"]')).toBeNull();
});

// SPEC 0055: an inner header folds one cell; the same group stays open in
// other columns, and the board-wide group fold (Table's) is ignored in List.
it("folds a single cell from its inner header", async () => {
	const todo = "todo" as ColumnTag;
	const cell = (primaryId: ColumnTag, secondaryId: string) =>
		({ primaryId, secondaryId, tasks: [], isEmpty: true });
	const grouped = {
		primaryAxis: [
			{ id: doing, label: "Doing", kind: "column", collapsed: false },
			{ id: todo, label: "Todo", kind: "column", collapsed: false },
		],
		secondaryAxis: [{ id: "home", label: "Home", kind: "group", collapsed: true, meta: { source: { kind: "text", literals: [] } } }],
		cells: { doing: { home: cell(doing, "home") }, todo: { home: cell(todo, "home") } },
	} as unknown as BoardMatrix;
	const host = mount(false);
	const onToggleCellCollapse = vi.fn();
	contextStore!.update((c) => ({ ...c, columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { doing: "Doing", todo: "Todo" } as ColumnTagTable } }));
	component!.$set({ matrix: grouped, collapsedCells: [JSON.stringify(["home", todo])], onToggleCellCollapse });
	await tick();

	expect(host.querySelector('[aria-label="Add new task to Doing"]')).not.toBeNull();
	expect(host.querySelector('[aria-label="Add new task to Todo"]')).toBeNull();

	host.querySelector<HTMLButtonElement>('[aria-label="Expand Home in Todo"]')!.click();
	expect(onToggleCellCollapse).toHaveBeenCalledWith(todo, "home");
	host.querySelector<HTMLButtonElement>('[aria-label="Collapse Home in Doing"]')!.click();
	expect(onToggleCellCollapse).toHaveBeenLastCalledWith(doing, "home");
});

async function parseTask(contents: string): Promise<Task> {
	const tasks = new Map<string, Task>();
	await updateMapsFromFile({ fileHandle: { path: "tasks.md" } as never, vault: { read: async () => contents } as never,
		tasksByTaskId: tasks, metadataByTaskId: new Map<string, Metadata>(), taskIdsByFileHandle: new Map(),
		columnDefinitionsStore: writable([]), consolidateTags: false,
		doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "", excludedTaskTags: new Set(),
		propertySchema: new TasksPluginSchema(), treatNestedTasksAsSubtasks: true });
	return [...tasks.values()][0]!;
}

it.each([false, true])("updates card accents in List hierarchy (group dominant: %s) without changing column colors", async groupDominant => {
	const task = await parseTask("- [ ] Write #urgent");
	const colored = {
		...matrix,
		secondaryAxis: [{ ...matrix.secondaryAxis[0]!, label: "Tasks", meta: { source: { kind: "file" as const } } }],
		primaryAxis: [{ ...matrix.primaryAxis[0]!, meta: { color: "#AA0000" } }],
		cells: { doing: { __default__: { ...matrix.cells.doing!.__default__!, tasks: [task], isEmpty: false } } },
	};
	const host = mount(false, { matrix: colored, isVerticalFlow: groupDominant }, {
		taskActions: undefined,
		taskColors: parseTaskColors({ source: "tag", tags: [{ tag: "urgent", color: "#123456" }] }),
	});
	await tick();
	const card = () => host.querySelector<HTMLElement>(".task")!;
	// The context value must cross BoardList -> BoardCell -> Task in both hierarchy branches.
	expect(card().style.getPropertyValue("--task-accent-color")).toBe("#123456");
	contextStore!.update((c) => ({ ...c, taskColors: parseTaskColors({ source: "tag", tags: [{ tag: "urgent", color: "#654321" }] }) }));
	await tick();
	expect(card().style.getPropertyValue("--task-accent-color")).toBe("#654321");
	expect(host.querySelector<HTMLElement>("[style*='--column-color']")!.style.getPropertyValue("--column-color")).toBe("#AA0000");
});

// SPEC 0062: a touch long-press on the card body lifts it, and lifting the
// finger over another column's cell runs that cell's drop.
it("moves a card to another column with a touch long-press and drag", async () => {
	vi.useFakeTimers();
	try {
		const todo = "todo" as ColumnTag;
		const task = await parseTask("- [ ] Write spec #doing");
		const two = {
			primaryAxis: [
				{ id: doing, label: "Doing", kind: "column", collapsed: false },
				{ id: todo, label: "Todo", kind: "column", collapsed: false },
			],
			secondaryAxis: matrix.secondaryAxis,
			cells: {
				doing: { __default__: { primaryId: doing, secondaryId: "__default__", tasks: [task], isEmpty: false } },
				todo: { __default__: { primaryId: todo, secondaryId: "__default__", tasks: [], isEmpty: true } },
			},
		} as unknown as BoardMatrix;
		const moveTasksToColumn = vi.fn(async () => {});
		const host = mount(false, { matrix: two }, {
			columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { doing: "Doing", todo: "Todo" } as ColumnTagTable },
			taskActions: { getTargetDestination: () => null, moveTasksToColumn } as unknown as TaskActions,
		});
		await tick();
		const todoCell = host.querySelector('[aria-label="Add new task to Todo"]')!.closest(".tasks-wrapper")!;
		const body = host.querySelector(".task .content-preview")!;
		const touch = (type: string, target: Element, y: number) => target.dispatchEvent(new PointerEvent(type,
			{ bubbles: true, pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 20, clientY: y }));
		document.elementFromPoint = () => todoCell;

		touch("pointerdown", body, 10);
		vi.advanceTimersByTime(LONG_PRESS_MS);
		await tick();
		expect(host.querySelector(".task.is-dragging")).not.toBeNull();
		touch("pointermove", body, 300);
		await tick();
		expect(todoCell.classList.contains("drop-hover")).toBe(true);
		touch("pointerup", body, 300);
		expect(moveTasksToColumn).toHaveBeenCalledWith([task.id], todo);
		await tick();
		expect(host.querySelector(".task.is-dragging")).toBeNull();
	} finally {
		cancelTouchDrag();
		vi.runOnlyPendingTimers();
		vi.useRealTimers();
	}
});

// Both List hierarchies must fold a single empty intersection while another
// section in the same column still contains a task, and allow expansion.
it.each([false, true])("expands an automatically folded inner section (group dominant: %s)", async groupDominant => {
	const columns = createNameModeColumns(["Doing"]);
	const task = parseFixtureTask("- [ ] Write #doing #project/work", { columns });
	let settings = { ...defaultSettings, columns, collapseEmptySections: true,
		groupSource: { kind: "tag-prefix" as const, prefix: "project/", includeTags: ["project/work", "project/home"] } };
	const today = new Date(2026, 11, 5);
	const filter = resolveBoardFilter("", []);
	const render = () => presentBoard({ tasks: [task], settings, filter, today }).matrix;
	const home = "tag-prefix:project/:project/home";
	const onToggleCellCollapse = vi.fn((primaryId: ColumnTag, secondaryId: string) => {
		const next = toggleBoardSectionCollapse(settings, "cell", listCellKey(secondaryId, primaryId), true, true);
		settings = { ...settings, ...next };
		component!.$set({ matrix: render() });
	});
	// Group-dominant outer Home is itself empty, so expand it first to
	// exercise the independently folded inner column section.
	settings = { ...settings, expandedSections: [JSON.stringify(["group", home])] };
	const initial = render();
	const host = mount(false, { matrix: initial, isVerticalFlow: groupDominant, onToggleCellCollapse }, { taskActions: undefined });
	expect(host.querySelector(".task")).not.toBeNull();
	const label = groupDominant ? "Expand Doing in home" : "Expand home in Doing";
	// Read-only embeds show the folds but cannot toggle them.
	expect(host.querySelector(`[aria-label="${label}"]`)).toBeNull();
	contextStore!.update((c) => ({ ...c, taskActions: { getTargetDestination: () => null } as unknown as TaskActions }));
	await tick();
	const expand = host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
	expect(expand).not.toBeNull();
	expand!.click();
	await tick();
	expect(onToggleCellCollapse).toHaveBeenCalledWith(doing, home);
	expect(host.querySelectorAll('[aria-label="Add new task to Doing"]')).toHaveLength(2);
});

it("drops onto a collapsed inner cell header in another column and targets that column", async () => {
	const todo = "todo" as ColumnTag;
	const columns = createNameModeColumns(["Doing", "Todo"]);
	const doingTask = parseFixtureTask("- [ ] Write [[Project A]] #doing", { columns });
	// A task in Todo / Project B keeps the Todo column open while Project A and Unassigned auto-collapse inside Todo.
	const todoTask = parseFixtureTask("- [ ] Plan [[Project B]] #todo", { columns });
	const settings = {
		...defaultSettings,
		columns,
		collapseEmptySections: true,
		groupSource: { kind: "text" as const, literals: ["[[Project A]]", "[[Project B]]"] },
	};
	const rendered = presentBoard({ tasks: [doingTask, todoTask], settings, filter: resolveBoardFilter("", []), today: new Date(2026, 11, 5) }).matrix;
	const moveTasksToColumn = vi.fn(async () => {});
	const updateSwimlaneText = vi.fn(async () => {});
	const host = mount(false, { matrix: rendered }, {
		columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { doing: "Doing", todo: "Todo" } as ColumnTagTable },
		taskActions: { getTargetDestination: () => null, moveTasksToColumn, updateSwimlaneText } as unknown as TaskActions,
	});
	await tick();

	const projectABucket = rendered.secondaryAxis.find((b) => b.meta?.value === "[[Project A]]")!;
	try {
		isDraggingStore.set({
			draggedTaskIds: [doingTask.id],
			fromColumn: doing,
			fromSecondaryId: projectABucket.id,
			taskSecondaryIds: { [doingTask.id]: projectABucket.id },
		});
		await tick();

		// Same-lane collapsed header in Todo moves the task to Todo.
		const todoProjectAHeader = host.querySelector(`[aria-label="Expand ${projectABucket.label} in Todo"]`)!.closest("h3")!;
		expect(todoProjectAHeader.classList.contains("drop-target")).toBe(true);
		todoProjectAHeader.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
		await tick();
		expect(moveTasksToColumn).toHaveBeenCalledWith([doingTask.id], todo);

		// Unassigned collapsed header in Todo clears the lane and moves to Todo in one call.
		const todoUnassignedHeader = host.querySelector('[aria-label="Expand Unassigned in Todo"]')!.closest("h3")!;
		expect(todoUnassignedHeader.classList.contains("drop-target")).toBe(true);
		todoUnassignedHeader.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
		await tick();
		expect(updateSwimlaneText).toHaveBeenCalledWith([doingTask.id], null, ["[[Project A]]", "[[Project B]]"], todo);
	} finally {
		isDraggingStore.set(null);
	}
});
