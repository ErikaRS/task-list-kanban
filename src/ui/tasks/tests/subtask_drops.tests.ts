import { describe, expect, it, vi } from "vitest";
import moment from "moment";
import { writable } from "svelte/store";
import { NoneSchema } from "../../../parsing/properties/none_schema";
import { PropertySchemaOption } from "../../../parsing/properties";
import { createColumnData, type ColumnDefinition, type ColumnTag } from "../../columns/columns";
import { createTaskActions } from "../actions";
import { acceptsSubtaskRowDrop, movedCardDrop } from "../subtask_drops";
import { updateMapsFromFile, type Metadata } from "../tasks";
import type { Task } from "../task";

vi.mock("obsidian", () => ({
	moment,
	Keymap: { isModEvent: () => false },
	MarkdownView: class MarkdownView {},
	Notice: vi.fn(),
	Menu: class Menu {},
	TFile: class TFile {},
}));

const column = (definition: Omit<ColumnDefinition, "id" | "matchTags"> & { id: string; matchTags?: string[] }) =>
	({ matchTags: [], ...definition, id: definition.id as ColumnTag }) as ColumnDefinition;

// A status board with a tag column: Todo ([ ]), Started (/), Review (?), Later (#later).
const columns = [
	column({ id: "todo", label: "Todo", matchMode: "status", matchStatus: " " }),
	column({ id: "started", label: "Started", matchMode: "status", matchStatus: "/" }),
	column({ id: "review", label: "Review", matchMode: "status", matchStatus: "?" }),
	column({ id: "later", label: "Later", matchMode: "name" }),
];
const id = (value: string) => value as ColumnTag;

describe("subtask drop rules (SPEC 0070)", () => {
	it("reattaches a moved card on its parent's column or Uncategorized, and ticks it on Done", () => {
		expect(movedCardDrop(id("started"), id("started"), columns)).toBe("reattach");
		expect(movedCardDrop(id("started"), "uncategorised", columns)).toBe("reattach");
		expect(movedCardDrop(id("started"), "done", columns)).toBe("move");
		expect(movedCardDrop("done", "done", columns)).toBe("move");
		expect(movedCardDrop(id("started"), id("later"), columns)).toBe("move");
	});

	it("refuses a moved card on an open-status column, unless that is its parent's", () => {
		expect(movedCardDrop(id("started"), id("todo"), columns)).toBe("refuse");
		expect(movedCardDrop(id("todo"), id("todo"), columns)).toBe("reattach");
	});

	it("refuses subtask drops on file columns, while letting a moved card reattach to its parent's file column", () => {
		const inbox = column({ id: "inbox", label: "Inbox", matchMode: "file", matchFile: "Inbox.md" });
		const next = column({ id: "next", label: "Next", matchMode: "file", matchFile: "Next.md" });
		const withFiles = [...columns, inbox, next];
		expect(movedCardDrop(id("inbox"), id("next"), withFiles)).toBe("refuse");
		expect(movedCardDrop(id("inbox"), id("inbox"), withFiles)).toBe("reattach");
		expect(acceptsSubtaskRowDrop(id("inbox"), "next", withFiles, false)).toBe(false);
		expect(acceptsSubtaskRowDrop(id("started"), "inbox", withFiles, false)).toBe(false);
	});

	it("refuses row drops that can't move the row", () => {
		expect(acceptsSubtaskRowDrop(id("started"), "review", columns, false)).toBe(true);
		expect(acceptsSubtaskRowDrop(id("started"), "later", columns, false)).toBe(true);
		expect(acceptsSubtaskRowDrop(id("started"), "done", columns, false)).toBe(true);
		expect(acceptsSubtaskRowDrop(id("started"), "started", columns, false)).toBe(false);
		expect(acceptsSubtaskRowDrop(id("started"), "todo", columns, false)).toBe(false);
		expect(acceptsSubtaskRowDrop(id("started"), "uncategorised", columns, false)).toBe(false);
		expect(acceptsSubtaskRowDrop(id("started"), "done", columns, true)).toBe(false);
	});
});

async function nestedBoard(initial: string) {
	let contents = initial;
	const fileHandle = { path: "tasks.md" };
	const tasksByTaskId = new Map<string, Task>();
	const metadataByTaskId = new Map<string, Metadata>();
	const placementTags = createColumnData(columns).columnPlacementTagTable;
	const reload = async () => {
		tasksByTaskId.clear();
		metadataByTaskId.clear();
		await updateMapsFromFile({
			fileHandle: fileHandle as never, tasksByTaskId, metadataByTaskId, taskIdsByFileHandle: new Map(),
			vault: { read: async () => contents } as never,
			columnDefinitionsStore: writable(columns),
			consolidateTags: false, doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "",
			excludedTaskTags: new Set(), propertySchema: new NoneSchema(), treatNestedTasksAsSubtasks: true,
		});
	};
	await reload();
	const actions = createTaskActions({
		tasksByTaskId, metadataByTaskId: metadataByTaskId as never,
		vault: { read: async () => contents, modify: async (_file: unknown, next: string) => { contents = next; } } as never,
		workspace: {} as never,
		getFilenameFilter: () => null, getExcludeFilter: () => null, getBoardFolderPath: () => null,
		getPlacementTagsForColumn: (tag) => placementTags[tag] ?? [tag],
		getColumnDefinitions: () => columns,
		getDefaultTaskFile: () => null, getLastUsedTaskFile: () => null, setLastUsedTaskFile: () => undefined,
		getPropertySchemaOption: () => PropertySchemaOption.None,
		getStatusMarkerOrder: () => "",
		getCurrentDate: () => new Date(2026, 11, 12, 12),
		getManualOrder: () => ({}), setManualOrder: () => undefined,
	});
	const card = (row: number) => [...tasksByTaskId.values()].find((task) => task.rowIndex === row)!;
	const lines = () => contents.split("\n");
	return { actions, card, lines, reload };
}

const shipRelease = [
	"- [/] Ship release",
	"  - [ ] Write notes",
	"  - [?] Check build",
	"    - [ ] Fix flaky test",
	"  - [x] Tag commit",
	"  - [/] Bump version",
].join("\n");

describe("dragging moved subtask cards (SPEC 0070)", () => {
	it("reattaches on its parent's column by resetting the status it moved by", async () => {
		const board = await nestedBoard(shipRelease);
		await board.actions.moveTasksToColumn([board.card(2).id], id("started"));
		expect(board.lines()[2]).toBe("  - [ ] Check build");
		await board.reload();
		expect(board.card(2)).toBeUndefined();
	});

	it("reattaches on Uncategorized by removing the tag it moved by", async () => {
		const board = await nestedBoard("- [/] Ship release\n  - [ ] Write notes #later");
		await board.actions.moveTasksToColumn([board.card(1).id], "uncategorised");
		expect(board.lines()[1]).toBe("  - [ ] Write notes");
	});

	it("replaces its signal on another column", async () => {
		const board = await nestedBoard(shipRelease);
		await board.actions.moveTasksToColumn([board.card(2).id], id("later"));
		expect(board.lines()[2]).toBe("  - [ ] Check build #later");
	});

	it("leaves it alone on a column only an open status reaches", async () => {
		const board = await nestedBoard(shipRelease);
		await board.actions.moveTasksToColumn([board.card(2).id], id("todo"));
		expect(board.lines().join("\n")).toBe(shipRelease);
		expect(board.card(2).refusedDropColumns).toEqual(["todo"]);
		expect(board.card(0).refusedDropColumns).toEqual([]);
	});

	it("ticks it on Done, which returns it to its parent", async () => {
		const board = await nestedBoard(shipRelease);
		await board.actions.moveTasksToColumn([board.card(2).id], "done");
		expect(board.lines()[2]).toBe("  - [x] Check build");
		await board.reload();
		expect(board.card(2)).toBeUndefined();
	});
});

describe("dragging subtask rows onto columns (SPEC 0070)", () => {
	it("writes the column's signal on the row, making it a card there", async () => {
		const board = await nestedBoard(shipRelease);
		await board.actions.moveSourceRowToColumn(board.card(0).id, 1, id("review"));
		expect(board.lines()[1]).toBe("  - [?] Write notes");
		await board.reload();
		expect(board.card(1)?.column).toBe("review");
		expect(board.card(1)?.parentLine).toBe("Ship release");
	});

	it("replaces a same-column status with a tag column's tag", async () => {
		const board = await nestedBoard(shipRelease);
		await board.actions.moveSourceRowToColumn(board.card(0).id, 5, id("later"));
		expect(board.lines()[5]).toBe("  - [ ] Bump version #later");
	});

	it("ticks the row on Done, where it stays on its parent's card", async () => {
		const board = await nestedBoard(shipRelease);
		await board.actions.moveSourceRowToColumn(board.card(0).id, 5, "done");
		expect(board.lines()[5]).toBe("  - [x] Bump version");
		await board.reload();
		expect(board.card(5)).toBeUndefined();
	});

	it("reopens a done or cancelled row it moves, and ticks a cancelled one on Done", async () => {
		const board = await nestedBoard("- [/] Ship\n  - [x] Tagged\n  - [-] Dropped\n  - [-] Revived");
		await board.actions.moveSourceRowToColumn(board.card(0).id, 1, id("later"));
		await board.reload();
		await board.actions.moveSourceRowToColumn(board.card(0).id, 2, id("review"));
		await board.reload();
		await board.actions.moveSourceRowToColumn(board.card(0).id, 3, "done");
		expect(board.lines()).toEqual(["- [/] Ship", "  - [ ] Tagged #later", "  - [?] Dropped", "  - [x] Revived"]);
	});

	it("does nothing for drops that can't move the row", async () => {
		const board = await nestedBoard(shipRelease);
		const ship = board.card(0);
		for (const target of [id("started"), id("todo"), "uncategorised" as const]) {
			await board.actions.moveSourceRowToColumn(ship.id, 1, target);
		}
		await board.actions.moveSourceRowToColumn(ship.id, 4, "done");
		expect(board.lines().join("\n")).toBe(shipRelease);
		// A pointer row moves only from its own card.
		expect(ship.acceptsSubtaskRowDrop(2, "later")).toBe(false);
		expect(ship.acceptsSubtaskRowDrop(1, "later")).toBe(true);
	});

	it("moves only task rows", async () => {
		const board = await nestedBoard("- [ ] Plan\n  - a note");
		expect(board.card(0).acceptsSubtaskRowDrop(1, "later")).toBe(false);
	});
});
