import { describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { NoneSchema } from "../../../parsing/properties/none_schema";
import { updateMapsFromFile } from "../tasks";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	type Task,
} from "../task";
import { descendantsOf, enclosingTask, flattenTreeItems, parseTaskForest, type TaskNode } from "../task_tree";
import { parseFilterQuery, taskMatchesFilterQuery } from "../../filters/filter_query";
import type { ColumnDefinition, ColumnTag } from "../../columns/columns";

const columns: ColumnDefinition[] = [
	{ id: "todo" as ColumnTag, label: "Todo", matchMode: "name", matchTags: [] },
	{ id: "later" as ColumnTag, label: "Later", matchMode: "tags", matchTags: ["later"] },
	{ id: "started" as ColumnTag, label: "Started", matchMode: "status", matchTags: [], matchStatus: "/" },
];

// Tags, statuses, notes, done and cancelled rows, a task under a note, an
// ignored row, a block link, and four levels of nesting.
const fixture = [
	"- [ ] Plan launch #todo",
	"  - [ ] Book venue #later",
	"    - [ ] Call venue",
	"      - [x] Ask about parking",
	"  - [/] Draft agenda",
	"  - [-] Dropped idea",
	"  - [x] Sent invites",
	"  - a note with #notetag",
	"    - [ ] Task under a note",
	"- [/] Ship release ^ship",
	"  - [~] Ignored row",
	"- [ ] Loose task",
].join("\n");

async function parseBoard(contents: string, options: { nested: boolean; ignoredStatusMarkers?: string; columns?: ColumnDefinition[] }) {
	const tasksByTaskId = new Map<string, Task>();
	await updateMapsFromFile({
		fileHandle: { path: "plan.md" } as never,
		tasksByTaskId,
		metadataByTaskId: new Map(),
		taskIdsByFileHandle: new Map(),
		vault: { read: vi.fn(async () => contents) } as never,
		columnDefinitionsStore: writable(options.columns ?? columns),
		consolidateTags: false,
		doneStatusMarkers: DEFAULT_DONE_STATUS_MARKERS,
		cancelledStatusMarkers: DEFAULT_CANCELLED_STATUS_MARKERS,
		ignoredStatusMarkers: options.ignoredStatusMarkers ?? "~",
		excludedTaskTags: new Set(),
		propertySchema: new NoneSchema(),
		treatNestedTasksAsSubtasks: options.nested,
	});
	return Array.from(tasksByTaskId.values()).sort((a, b) => a.rowIndex - b.rowIndex);
}

function forestOf(contents: string) {
	return parseTaskForest(contents, "plan.md");
}

describe("buildTaskForest (SPEC 0069)", () => {
	it("makes every task line a task node and every other line a note, in file order", () => {
		const forest = forestOf(fixture);
		expect(forest.tasks.map((task) => [task.rowIndex, task.status, task.content])).toEqual([
			[0, " ", "Plan launch #todo"],
			[1, " ", "Book venue #later"],
			[2, " ", "Call venue"],
			[3, "x", "Ask about parking"],
			[4, "/", "Draft agenda"],
			[5, "-", "Dropped idea"],
			[6, "x", "Sent invites"],
			[8, " ", "Task under a note"],
			[9, "/", "Ship release"],
			[10, "~", "Ignored row"],
			[11, " ", "Loose task"],
		]);
		expect(forest.byRowIndex.get(7)?.kind).toBe("note");
		expect(forest.roots.map((root) => root.rowIndex)).toEqual([0, 9, 11]);
	});

	it("links each item to the item it is nested under", () => {
		const forest = forestOf(fixture);
		const at = (row: number) => forest.byRowIndex.get(row)!;
		expect(at(3).parent).toBe(at(2));
		expect(at(2).parent).toBe(at(1));
		expect(at(1).parent).toBe(at(0));
		expect(at(0).parent).toBeUndefined();
		expect(at(0).items.map((item) => item.rowIndex)).toEqual([1, 4, 5, 6, 7]);
		expect(descendantsOf(at(1)).map((item) => item.rowIndex)).toEqual([2, 3]);
	});

	it("finds the task an item sits under through notes", () => {
		const forest = forestOf(fixture);
		const underNote = forest.byRowIndex.get(8)!;
		expect(underNote.parent?.kind).toBe("note");
		expect(enclosingTask(underNote)?.rowIndex).toBe(0);
		expect(enclosingTask(forest.byRowIndex.get(0)!)).toBeUndefined();
	});

	it("keeps line facts: tags of the line itself, and the block link apart from the text", () => {
		const forest = forestOf(fixture);
		const ship = forest.byRowIndex.get(9) as TaskNode;
		expect(ship.content).toBe("Ship release");
		expect(ship.blockLink).toBe("ship");
		expect([...(forest.byRowIndex.get(0) as TaskNode).tags]).toEqual(["todo"]);
		expect([...(forest.byRowIndex.get(8) as TaskNode).tags]).toEqual([]);
	});

	it("omits non-task prose blocks and keeps only task-bearing trees", () => {
		const withProse = `${fixture}\n\n# Heading\n\nSome prose paragraph.\n\n- plain bullet`;
		const forest = forestOf(withProse);
		expect(forest.roots.map((root) => root.rowIndex)).toEqual([0, 9, 11]);
		expect(forest.tasks.map(({ id, status, content }) => ({ id, status, content })))
			.toEqual(forestOf(fixture).tasks.map(({ id, status, content }) => ({ id, status, content })));
		expect(forestOf("# Heading\n\nNo tasks here.\n- plain bullet").tasks).toEqual([]);
	});

	it("gives each card the node with its own id", async () => {
		for (const nested of [false, true]) {
			const cards = await parseBoard(fixture, { nested });
			for (const card of cards) {
				expect(card.node?.id).toBe(card.id);
				expect(card.node?.rowIndex).toBe(card.rowIndex);
			}
		}
	});
});

// Today's board, pinned before the tree takes over (SPEC 0069 Phase 1).
// Later phases change these on purpose and say so. SPEC 0070 Phase 1: with
// nested mode on, Book venue (#later) and Draft agenda ([/]) become cards of
// their own, and Plan launch shows them as pointer rows.
describe("board behavior pinned for SPEC 0069", () => {
	const filters = ["parking", "tag:notetag", "agenda"];

	// Cards show progress only with nested mode on, so the nested-off
	// progress (which counts tasks that are their own cards) is recorded but
	// never displayed.
	async function describeBoard(nested: boolean) {
		const cards = await parseBoard(fixture, { nested });
		const today = new Date(2026, 11, 12);
		return cards.map((card) => ({
			card: card.content,
			column: card.done ? "done" : card.column ?? "uncategorised",
			preview: flattenTreeItems(card.previewSourceChildren).map((node) => node.rowIndex),
			progress: `${card.subtaskProgress.closed}/${card.subtaskProgress.total}`,
			matches: filters.filter((filter) => taskMatchesFilterQuery(card, parseFilterQuery(filter, []), today)),
		}));
	}

	it("nested mode off", async () => {
		expect(await describeBoard(false)).toMatchInlineSnapshot(`
			[
			  {
			    "card": "Plan launch",
			    "column": "todo",
			    "matches": [],
			    "preview": [
			      7,
			    ],
			    "progress": "3/7",
			  },
			  {
			    "card": "Book venue",
			    "column": "later",
			    "matches": [],
			    "preview": [],
			    "progress": "1/2",
			  },
			  {
			    "card": "Call venue",
			    "column": "uncategorised",
			    "matches": [],
			    "preview": [],
			    "progress": "1/1",
			  },
			  {
			    "card": "Ask about parking",
			    "column": "done",
			    "matches": [
			      "parking",
			    ],
			    "preview": [],
			    "progress": "0/0",
			  },
			  {
			    "card": "Draft agenda",
			    "column": "started",
			    "matches": [
			      "agenda",
			    ],
			    "preview": [],
			    "progress": "0/0",
			  },
			  {
			    "card": "Dropped idea",
			    "column": "uncategorised",
			    "matches": [],
			    "preview": [],
			    "progress": "0/0",
			  },
			  {
			    "card": "Sent invites",
			    "column": "done",
			    "matches": [],
			    "preview": [],
			    "progress": "0/0",
			  },
			  {
			    "card": "Task under a note",
			    "column": "uncategorised",
			    "matches": [],
			    "preview": [],
			    "progress": "0/0",
			  },
			  {
			    "card": "Ship release",
			    "column": "started",
			    "matches": [],
			    "preview": [
			      10,
			    ],
			    "progress": "0/0",
			  },
			  {
			    "card": "Loose task",
			    "column": "uncategorised",
			    "matches": [],
			    "preview": [],
			    "progress": "0/0",
			  },
			]
		`);
	});

	it("nested mode on", async () => {
		expect(await describeBoard(true)).toMatchInlineSnapshot(`
			[
			  {
			    "card": "Plan launch",
			    "column": "todo",
			    "matches": [
			      "parking",
			      "tag:notetag",
			      "agenda",
			    ],
			    "preview": [
			      1,
			      4,
			      5,
			      6,
			      7,
			      8,
			    ],
			    "progress": "2/5",
			  },
			  {
			    "card": "Book venue",
			    "column": "later",
			    "matches": [
			      "parking",
			    ],
			    "preview": [
			      2,
			      3,
			    ],
			    "progress": "1/2",
			  },
			  {
			    "card": "Draft agenda",
			    "column": "started",
			    "matches": [
			      "agenda",
			    ],
			    "preview": [],
			    "progress": "0/0",
			  },
			  {
			    "card": "Ship release",
			    "column": "started",
			    "matches": [],
			    "preview": [
			      10,
			    ],
			    "progress": "0/0",
			  },
			  {
			    "card": "Loose task",
			    "column": "uncategorised",
			    "matches": [],
			    "preview": [],
			    "progress": "0/0",
			  },
			]
		`);
	});
});


it("passes exact section context through live/shared board placement without splitting nested cards", async () => {
	const section: ColumnDefinition = { id: "section" as ColumnTag, label: "Section", matchMode: "file", matchFile: "plan.md", matchHeading: { level: 2, text: "Foo" }, matchTags: [] };
	const whole: ColumnDefinition = { ...section, id: "whole" as ColumnTag, label: "Whole", matchHeading: undefined };
	const cards = await parseBoard("## Foo\n- [ ] Parent\n  - [ ] Child\n### Subheader\n- [ ] Other", { nested: true, columns: [section, whole] });
	expect(cards.map(card => [card.node?.content, card.boardColumn])).toEqual([["Parent", "section"], ["Other", "whole"]]);
	expect(cards[0]?.heading).toEqual(section.matchHeading);
});
