import { describe, expect, it } from "vitest";
import { getSchemaImpl } from "../../../parsing/properties";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import type { ColumnDefinition, ColumnTag } from "../../columns/columns";
import { flattenSourceBlockNodes } from "../source_block";
import { Task } from "../task";
import {
	coveredSourceNodes,
	deriveCards,
	NESTED_TASKS_AS_CARDS,
	NESTED_TASKS_AS_SUBTASKS,
	type CardPolicy,
} from "../task_cards";
import { buildSourceTree, cardBoardFromSourceTree, sourceChildrenOf } from "../tasks";
import { buildTaskForest } from "../task_tree";

// Rows:                          0..7
const contents = [
	"- [ ] Plan",
	"  - [ ] Book",
	"    - [ ] Call",
	"  - a note",
	"    - [ ] Under a note",
	"- [~] Ignored",
	"  - [ ] Under ignored",
	"  - [x] Old #archived",
].join("\n");

function parse(text = contents, columnDefinitions: ColumnDefinition[] = []) {
	const context = {
		columnDefinitions,
		columnPlacementTagTable: {} as never,
		consolidateTags: false,
		doneStatusMarkers: "xX",
		cancelledStatusMarkers: "-",
		ignoredStatusMarkers: "~",
		propertySchema: getSchemaImpl(PropertySchemaOption.TasksPlugin),
	};
	const { roots, nodesByRowIndex } = buildSourceTree({
		rows: text.split("\n"),
		fileHandle: { path: "plan.md" } as never,
		parseContext: context,
		excludedTaskTags: new Set(),
	});
	const board = cardBoardFromSourceTree(nodesByRowIndex, context);
	return { forest: buildTaskForest(roots, "plan.md"), nodesByRowIndex, board, visibilityOf: board.visibilityOf, context };
}

function cards(policy: CardPolicy, shown: "visible" | "archived" = "visible") {
	const { forest, board } = parse();
	return deriveCards(forest, board, policy, shown)
		.map(({ node, scope }) => ({ row: node.rowIndex, separate: [...scope.separateCards.keys()] }));
}

describe("deriveCards (SPEC 0069)", () => {
	it("makes every visible task a card with nested mode off", () => {
		expect(cards(NESTED_TASKS_AS_CARDS)).toEqual([
			{ row: 0, separate: [1, 2, 4] },
			{ row: 1, separate: [2] },
			{ row: 2, separate: [] },
			{ row: 4, separate: [] },
			{ row: 6, separate: [] },
		]);
	});

	it("makes only tasks with no shown task above them cards with nested mode on", () => {
		// "Under ignored" sits under an ignored task only, so it stays a card.
		expect(cards(NESTED_TASKS_AS_SUBTASKS)).toEqual([
			{ row: 0, separate: [] },
			{ row: 6, separate: [] },
		]);
	});

	it("derives archive cards from archived nodes with the same policy", () => {
		expect(cards(NESTED_TASKS_AS_CARDS, "archived")).toEqual([{ row: 7, separate: [] }]);
		expect(cards(NESTED_TASKS_AS_SUBTASKS, "archived")).toEqual([{ row: 7, separate: [] }]);
	});

	it("counts an archived nested task as a card of its own with nested mode off", () => {
		const { forest, board, visibilityOf } = parse();
		// Read "Ignored" (row 5) as shown, so it becomes a card; its archived
		// child (row 7) keeps its own reading.
		const shownIgnored = (node: Parameters<typeof visibilityOf>[0]) => node.rowIndex === 5 ? "visible" : visibilityOf(node);
		const card = deriveCards(forest, { ...board, visibilityOf: shownIgnored }, NESTED_TASKS_AS_CARDS)
			.find(({ node }) => node.rowIndex === 5);
		expect(visibilityOf(forest.byRowIndex.get(7) as never)).toBe("archived");
		expect(card && [...card.scope.separateCards.keys()]).toEqual([6, 7]);
	});
});

describe("coveredSourceNodes (SPEC 0069)", () => {
	const rowsOf = (nodes: ReturnType<typeof coveredSourceNodes>) => flattenSourceBlockNodes(nodes).map((node) => node.rowIndex);

	it("covers the whole subtree, the line alone, or the rows that are not cards", () => {
		const { forest, nodesByRowIndex, board } = parse();
		const [plan] = deriveCards(forest, board, NESTED_TASKS_AS_CARDS);
		const children = sourceChildrenOf(nodesByRowIndex, plan!.node);
		expect(rowsOf(coveredSourceNodes(children, "subtree", plan!.scope))).toEqual([1, 2, 3, 4]);
		expect(rowsOf(coveredSourceNodes(children, "line", plan!.scope))).toEqual([]);
		// "Book" goes with its subtree; the note stays, "Under a note" does not.
		expect(rowsOf(coveredSourceNodes(children, "own", plan!.scope))).toEqual([3]);
	});

	it("leaves the source tree it covers untouched", () => {
		const { forest, nodesByRowIndex, board } = parse();
		const [plan] = deriveCards(forest, board, NESTED_TASKS_AS_CARDS);
		const children = sourceChildrenOf(nodesByRowIndex, plan!.node);
		coveredSourceNodes(children, "own", plan!.scope);
		expect(rowsOf(children)).toEqual([1, 2, 3, 4]);
	});
});

const column = (definition: Omit<ColumnDefinition, "id" | "matchTags"> & { id: string; matchTags?: string[] }) =>
	({ matchTags: [], ...definition, id: definition.id as ColumnTag }) as ColumnDefinition;

const statusBoard = [
	column({ id: "todo", label: "Todo", matchMode: "status", matchStatus: " " }),
	column({ id: "started", label: "Started", matchMode: "status", matchStatus: "/" }),
	column({ id: "review", label: "Review", matchMode: "status", matchStatus: "?" }),
];

const tagBoard = [
	column({ id: "todo", label: "Todo", matchMode: "name" }),
	column({ id: "planning", label: "Planning", matchMode: "name" }),
	column({ id: "later", label: "Later", matchMode: "name" }),
];

/** The board's cards with nested mode on, as `Task`s the way the parser builds them. */
function nestedCards(text: string, columns: ColumnDefinition[]) {
	const { forest, nodesByRowIndex, board, context } = parse(text, columns);
	return deriveCards(forest, board, NESTED_TASKS_AS_SUBTASKS).map(({ node, scope }) =>
		new Task(node.rawLine as never, { path: "plan.md" }, node.rowIndex, context,
			sourceChildrenOf(nodesByRowIndex, node), node.source, scope, node));
}

function summary(task: Task) {
	const { closed, total } = task.subtaskProgress;
	return {
		row: task.rowIndex,
		column: task.done ? "done" : task.column ?? "uncategorised",
		parent: task.parentLine,
		pointers: Object.fromEntries(task.scope.separateCards),
		preview: flattenSourceBlockNodes(task.previewSourceChildren).map((node) => node.rowIndex),
		progress: `${closed}/${total}`,
	};
}

const lines = (...rows: string[]) => rows.join("\n");

describe("nested subtask cards (SPEC 0070)", () => {
	const shipRelease = (statuses: { ship?: string; notes?: string; build?: string } = {}) => lines(
		`- [${statuses.ship ?? "/"}] Ship release`,
		`  - [${statuses.notes ?? " "}] Write notes`,
		`  - [${statuses.build ?? "?"}] Check build`,
		"    - [ ] Fix flaky test",
		"  - [x] Tag commit",
		"  - [/] Bump version",
	);

	it("moves a subtask placed by its status to its own card, with a pointer row", () => {
		expect(nestedCards(shipRelease(), statusBoard).map(summary)).toEqual([
			// Open never places, done never places, and the same column stays.
			{ row: 0, column: "started", parent: undefined, pointers: { 2: "review" }, preview: [1, 2, 4, 5], progress: "1/4" },
			// Fix flaky test inherits Review, and counts only here.
			{ row: 2, column: "review", parent: "Ship release", pointers: {}, preview: [3], progress: "0/1" },
		]);
	});

	it("makes siblings in one column separate cards", () => {
		expect(nestedCards(shipRelease({ notes: "?" }), statusBoard).map((task) => [task.rowIndex, task.column, task.parentLine]))
			.toEqual([[0, "started", undefined], [1, "review", "Ship release"], [2, "review", "Ship release"]]);
	});

	it("returns a ticked subtask to its parent's card with its subtree", () => {
		expect(nestedCards(shipRelease({ build: "x" }), statusBoard).map(summary)).toEqual([
			{ row: 0, column: "started", parent: undefined, pointers: {}, preview: [1, 2, 3, 4, 5], progress: "2/5" },
		]);
	});

	it("still places top-level tasks by an open status, and moves a subtask that now differs", () => {
		expect(nestedCards(shipRelease({ ship: " " }), statusBoard).map((task) => [task.rowIndex, task.column, task.parentLine]))
			.toEqual([[0, "todo", undefined], [2, "review", "Ship release"], [5, "started", "Ship release"]]);
	});

	it("compares each subtask with its immediate parent, at any depth", () => {
		const planLaunch = lines(
			"- [ ] Plan launch #todo",
			"  - [ ] Book venue #planning",
			"    - [ ] Call venue",
			"      - [ ] Ask about parking",
			"    - [ ] Sign contract #later",
			"    - [ ] Send invites #todo",
			"  - [ ] Make schedule",
			"    - [ ] Draft agenda #planning",
			"  - notes from kickoff",
		);
		expect(nestedCards(planLaunch, tagBoard).map(summary)).toEqual([
			{ row: 0, column: "todo", parent: undefined, pointers: { 1: "planning", 4: "later", 5: "todo", 7: "planning" },
				preview: [1, 6, 7, 8], progress: "0/3" },
			{ row: 1, column: "planning", parent: "Plan launch #todo", pointers: { 4: "later", 5: "todo" },
				preview: [2, 3, 4, 5], progress: "0/4" },
			{ row: 4, column: "later", parent: "Book venue #planning", pointers: {}, preview: [], progress: "0/0" },
			// Compared with Book venue (Planning), not the card at the top (Todo).
			{ row: 5, column: "todo", parent: "Book venue #planning", pointers: {}, preview: [], progress: "0/0" },
			{ row: 7, column: "planning", parent: "Make schedule", pointers: {}, preview: [], progress: "0/0" },
		]);
	});

	it("never lets an open-status column claim a subtask placed by a tag", () => {
		const board = [statusBoard[0]!, column({ id: "later", label: "Later", matchMode: "tags", matchTags: ["later"] }), statusBoard[1]!];
		expect(nestedCards(lines("- [/] Parent", "  - [ ] Child #later", "  - [ ] Rides along"), board)
			.map((task) => [task.rowIndex, task.column])).toEqual([[0, "started"], [1, "later"]]);
	});

	it("keeps done and cancelled subtasks with their parent, even when a column matches their status", () => {
		const board = [...statusBoard, column({ id: "dropped", label: "Dropped", matchMode: "status", matchStatus: "-" })];
		expect(nestedCards(lines("- [/] Parent", "  - [-] Cancelled #later", "  - [x] Done #later"), board)
			.map(summary)).toEqual([
			{ row: 0, column: "started", parent: undefined, pointers: {}, preview: [1, 2], progress: "2/2" },
		]);
	});

	it("keeps the subtasks of cancelled and archived tasks with them", () => {
		expect(nestedCards(lines("- [-] Dropped", "  - [/] Child"), statusBoard).map((task) => task.rowIndex)).toEqual([0]);
		expect(nestedCards(lines("- [ ] Old #archived", "  - [/] Child"), statusBoard)).toEqual([]);
		expect(nestedCards(lines("- [/] Parent", "  - [ ] Old #archived", "    - [?] Child"), statusBoard)
			.map((task) => task.rowIndex)).toEqual([0]);
	});

	it("moves an open placed subtask out of a done parent", () => {
		expect(nestedCards(lines("- [x] Shipped", "  - [/] Still going", "  - [ ] Rides along"), statusBoard)
			.map((task) => [task.rowIndex, task.done ? "done" : task.column, task.parentLine]))
			.toEqual([[0, "done", undefined], [1, "started", "Shipped"]]);
	});

	it("gives children of an ignored task cards of their own, with no parent line", () => {
		expect(nestedCards(lines("- [~] Heading", "  - [/] Child", "    - [?] Grandchild"), statusBoard)
			.map((task) => [task.rowIndex, task.column, task.parentLine]))
			.toEqual([[1, "started", undefined], [2, "review", "Child"]]);
	});

	it("searches the card's own tree: pointer lines, not what sits under them", () => {
		const [ship] = nestedCards(shipRelease(), statusBoard);
		expect(flattenSourceBlockNodes(ship!.searchedSourceChildren).map((node) => node.rowIndex)).toEqual([1, 2, 4, 5]);
		expect(ship!.pointerColumn(2)).toBe("review");
		expect(ship!.pointerColumn(1)).toBeUndefined();
	});
});
