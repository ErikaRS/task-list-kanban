import { describe, expect, it } from "vitest";
import { getSchemaImpl } from "../../../parsing/properties";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import { flattenSourceBlockNodes } from "../source_block";
import {
	coveredSourceNodes,
	deriveCards,
	NESTED_TASKS_AS_CARDS,
	NESTED_TASKS_AS_SUBTASKS,
	type CardPolicy,
} from "../task_cards";
import { buildSourceTree, sourceChildrenOf, visibilityFromSourceTree } from "../tasks";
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

function parse() {
	const context = {
		columnDefinitions: [],
		columnPlacementTagTable: {} as never,
		consolidateTags: false,
		doneStatusMarkers: "xX",
		cancelledStatusMarkers: "-",
		ignoredStatusMarkers: "~",
		propertySchema: getSchemaImpl(PropertySchemaOption.TasksPlugin),
	};
	const { roots, nodesByRowIndex } = buildSourceTree({
		rows: contents.split("\n"),
		fileHandle: { path: "plan.md" } as never,
		parseContext: context,
		excludedTaskTags: new Set(),
	});
	return { forest: buildTaskForest(roots, "plan.md"), nodesByRowIndex, visibilityOf: visibilityFromSourceTree(nodesByRowIndex) };
}

function cards(policy: CardPolicy, shown: "visible" | "archived" = "visible") {
	const { forest, visibilityOf } = parse();
	return deriveCards(forest, visibilityOf, policy, shown)
		.map(({ node, scope }) => ({ row: node.rowIndex, separate: [...scope.separateCardRows] }));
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
		const { forest, visibilityOf } = parse();
		// Read "Ignored" (row 5) as shown, so it becomes a card; its archived
		// child (row 7) keeps its own reading.
		const shownIgnored = (node: Parameters<typeof visibilityOf>[0]) => node.rowIndex === 5 ? "visible" : visibilityOf(node);
		const card = deriveCards(forest, shownIgnored, NESTED_TASKS_AS_CARDS).find(({ node }) => node.rowIndex === 5);
		expect(visibilityOf(forest.byRowIndex.get(7) as never)).toBe("archived");
		expect(card && [...card.scope.separateCardRows]).toEqual([6, 7]);
	});
});

describe("coveredSourceNodes (SPEC 0069)", () => {
	const rowsOf = (nodes: ReturnType<typeof coveredSourceNodes>) => flattenSourceBlockNodes(nodes).map((node) => node.rowIndex);

	it("covers the whole subtree, the line alone, or the rows that are not cards", () => {
		const { forest, nodesByRowIndex, visibilityOf } = parse();
		const [plan] = deriveCards(forest, visibilityOf, NESTED_TASKS_AS_CARDS);
		const children = sourceChildrenOf(nodesByRowIndex, plan!.node);
		expect(rowsOf(coveredSourceNodes(children, "subtree", plan!.scope))).toEqual([1, 2, 3, 4]);
		expect(rowsOf(coveredSourceNodes(children, "line", plan!.scope))).toEqual([]);
		// "Book" goes with its subtree; the note stays, "Under a note" does not.
		expect(rowsOf(coveredSourceNodes(children, "own", plan!.scope))).toEqual([3]);
	});

	it("leaves the source tree it covers untouched", () => {
		const { forest, nodesByRowIndex, visibilityOf } = parse();
		const [plan] = deriveCards(forest, visibilityOf, NESTED_TASKS_AS_CARDS);
		const children = sourceChildrenOf(nodesByRowIndex, plan!.node);
		coveredSourceNodes(children, "own", plan!.scope);
		expect(rowsOf(children)).toEqual([1, 2, 3, 4]);
	});
});
