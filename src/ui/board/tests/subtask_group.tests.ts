import { describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { updateMapsFromFile } from "../../tasks/tasks";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
} from "../../tasks/task";
import { deriveBoardCellItems, subtaskRowDropFor } from "../subtask_group";
import { createColumnData, type ColumnDefinition } from "../../columns/columns";
import { NoneSchema } from "../../../parsing/properties/none_schema";
import type { Task } from "../../tasks/task";

const columns: ColumnDefinition[] = [
	{ id: "todo", label: "Todo", matchMode: "tags", matchTags: ["todo"] },
	{ id: "later", label: "Later", matchMode: "tags", matchTags: ["later"] },
] as never[];

async function parseTasks(contents: string): Promise<Task[]> {
	const tasksByTaskId = new Map<string, Task>();
	await updateMapsFromFile({
		fileHandle: { path: "tasks.md" } as never,
		tasksByTaskId,
		metadataByTaskId: new Map(),
		taskIdsByFileHandle: new Map(),
		vault: {
			read: vi.fn(async () => contents),
		} as never,
		columnDefinitionsStore: writable(columns),
		columnPlacementTagTableStore: writable(createColumnData(columns).columnPlacementTagTable),
		consolidateTags: false,
		doneStatusMarkers: DEFAULT_DONE_STATUS_MARKERS,
		cancelledStatusMarkers: DEFAULT_CANCELLED_STATUS_MARKERS,
		ignoredStatusMarkers: DEFAULT_IGNORED_STATUS_MARKERS,
		excludedTaskTags: new Set(),
		propertySchema: new NoneSchema(),
		treatNestedTasksAsSubtasks: true,
		movableSubtaskCards: true,
	});
	return [...tasksByTaskId.values()].sort((a, b) => a.rowIndex - b.rowIndex);
}

const source = [
	"- [ ] Plan launch #todo",
	"  - [ ] Book venue #later",
	"    - ask about parking",
	"  - [ ] Pick date #later",
	"  - [ ] Make schedule",
	"- [ ] Release notes",
].join("\n");

describe("deriveBoardCellItems (SPEC 0069)", () => {
	it("collapses two detached subtasks of the same parent into one group card", async () => {
		const tasks = await parseTasks(source);
		const parent = tasks.find(task => task.content === "Plan launch")!;
		const book = tasks.find(task => task.content === "Book venue")!;
		const pick = tasks.find(task => task.content === "Pick date")!;

		const items = deriveBoardCellItems([book, pick]);
		expect(items).toHaveLength(1);
		const item = items[0]!;
		expect(item.kind).toBe("subtaskGroup");
		if (item.kind !== "subtaskGroup") return;
		expect(item.key).toBe(`subtask-group:${parent.id}`);
		expect(item.parentTask).toBe(parent);
		expect(item.rows.map(node => node.rawLine.trim()))
			.toEqual(["- [ ] Book venue #later", "- [ ] Pick date #later"]);
		// A detached row's deeper content belongs to the row's own card:
		expect(item.rows[0]!.sourceChildren).toEqual([]);
	});

	it("keeps order: normal cards around the group card, singletons untouched", async () => {
		const tasks = await parseTasks(source);
		const book = tasks.find(task => task.content === "Book venue")!;
		const pick = tasks.find(task => task.content === "Pick date")!;
		const release = tasks.find(task => task.content === "Release notes")!;

		const items = deriveBoardCellItems([book, release, pick]);
		expect(items.map(item => (item.kind === "card" ? item.task.content : "group")))
			.toEqual(["group", "Release notes"]);
	});

	it("does not group a single detached subtask", async () => {
		const tasks = await parseTasks(source);
		const book = tasks.find(task => task.content === "Book venue")!;

		const items = deriveBoardCellItems([book]);
		expect(items.map(item => item.kind)).toEqual(["card"]);
	});

	it("never merges subtasks of different parents", async () => {
		const tasks = await parseTasks([
			"- [ ] Plan launch #todo",
			"  - [ ] Book venue #later",
			"- [ ] Other epic #todo",
			"  - [ ] Pick date #later",
		].join("\n"));
		const book = tasks.find(task => task.content === "Book venue")!;
		const pick = tasks.find(task => task.content === "Pick date")!;

		const items = deriveBoardCellItems([book, pick]);
		expect(items.map(item => item.kind)).toEqual(["card", "card"]);
	});
});

describe("subtaskRowDropFor (SPEC 0069)", () => {
	const drag = { taskId: "parent", draggedRowIndex: 1, draggedIndentation: "  ", fromColumn: "todo" };

	it("refuses the column the row was dragged from, so a missed reorder writes nothing", () => {
		expect(subtaskRowDropFor(drag, "todo")).toBeNull();
	});

	it("takes the row in any other column", () => {
		expect(subtaskRowDropFor(drag, "later")).toBe(drag);
	});

	it("refuses rows dragged from outside the board", () => {
		expect(subtaskRowDropFor({ ...drag, fromColumn: undefined }, "later")).toBeNull();
	});
});
