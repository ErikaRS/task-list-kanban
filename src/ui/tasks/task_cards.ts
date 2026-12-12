// Which task nodes are cards, and how much of its nested source each card
// covers (SPEC 0069). A card policy is the only place the board's nested
// mode is read: the tree never changes with it, and `Task` only follows the
// scope a policy hands it.
import type { SourceBlockNode } from "./source_block";
import type { BoardColumn, TaskVisibility } from "./task_reading";
import { descendantsOf, enclosingTask, type TaskForest, type TaskNode } from "./task_tree";

/** How far into its nested source a card derivation reaches. */
export type CardExtent =
	/** Every nested item, and the task's own continuation lines. */
	| "subtree"
	/** Nested items that are not cards of their own, with their subtrees. */
	| "own"
	/**
	 * Like "own", but each nested card keeps its own line, with nothing under
	 * it, as a pointer to that card (SPEC 0070).
	 */
	| "pointers"
	/** The task's first line alone. */
	| "line";

/** What a card's preview, progress count, and filter matches cover. */
export type CardCoverage = {
	readonly preview: CardExtent;
	readonly progress: CardExtent;
	readonly filters: CardExtent;
};

export type VisibilityOf = (node: TaskNode) => TaskVisibility;

/** What a board reads from a task node, for deriving its cards. */
export type CardBoard = {
	readonly visibilityOf: VisibilityOf;
	/** Whether the node's status is a cancelled marker. */
	readonly isCancelled: (node: TaskNode) => boolean;
	/**
	 * The column the node's line puts it in: as a top-level task without a
	 * parent column, or as a subtask whose parent sits in `parentColumn`.
	 */
	readonly columnOf: (node: TaskNode, parentColumn: BoardColumn | undefined) => BoardColumn;
};

/** A board as a policy sees it: every node's column already resolved. */
export type CardContext = {
	readonly visibilityOf: VisibilityOf;
	readonly isCancelled: (node: TaskNode) => boolean;
	readonly columnOf: (node: TaskNode) => BoardColumn;
};

export type CardPolicy = {
	/**
	 * The task a node sits under on the board: it inherits that task's
	 * column, and a card for it names that task on its parent line.
	 * Undefined when the node stands alone.
	 */
	readonly parentOf: (node: TaskNode, visibilityOf: VisibilityOf) => TaskNode | undefined;
	/**
	 * Whether a visible or archived task node is a card of its own (on the
	 * board or in the archive). Ignored nodes are never cards.
	 */
	readonly isCard: (node: TaskNode, context: CardContext) => boolean;
	readonly coverage: CardCoverage;
};

/**
 * Nested mode off: every task is its own card. A card previews the nested
 * items that are not cards, counts progress over all its visible nested
 * tasks (never shown in this mode), and filters search its line alone.
 */
export const NESTED_TASKS_AS_CARDS: CardPolicy = {
	parentOf: () => undefined,
	isCard: () => true,
	coverage: { preview: "own", progress: "subtree", filters: "line" },
};

/** The nearest task a node sits under, through notes and ignored tasks. */
function placingParent(node: TaskNode, visibilityOf: VisibilityOf): TaskNode | undefined {
	let task = enclosingTask(node);
	while (task && visibilityOf(task) === "ignored") task = enclosingTask(task);
	return task;
}

/**
 * Nested mode on (SPEC 0070): a task under another task rides on that
 * task's card unless its own line places it in a different column, which
 * makes it a card of its own there with its whole subtree. Subtasks of a
 * cancelled or archived task never become cards. A card covers its subtree,
 * with each nested card shown as a pointer row.
 */
export const NESTED_TASKS_AS_SUBTASKS: CardPolicy = {
	parentOf: placingParent,
	isCard: (node, context) => {
		const parent = placingParent(node, context.visibilityOf);
		if (!parent) return true;
		if (context.visibilityOf(node) !== "visible") return false;
		for (let task: TaskNode | undefined = parent; task; task = placingParent(task, context.visibilityOf)) {
			if (context.visibilityOf(task) === "archived" || context.isCancelled(task)) return false;
		}
		return context.columnOf(node) !== context.columnOf(parent);
	},
	coverage: { preview: "pointers", progress: "pointers", filters: "pointers" },
};

export function cardPolicy(treatNestedTasksAsSubtasks: boolean): CardPolicy {
	return treatNestedTasksAsSubtasks ? NESTED_TASKS_AS_SUBTASKS : NESTED_TASKS_AS_CARDS;
}

/** What one card covers, as its board's policy decided. */
export type CardScope = {
	readonly coverage: CardCoverage;
	/** The nested rows that are cards of their own, with the column each sits in. */
	readonly separateCards: ReadonlyMap<number, BoardColumn>;
	/** The task this card sits under on the board, for its parent line (SPEC 0070). */
	readonly parent?: TaskNode;
	/** The column of the task it sits under, which it rejoins when dragged there. */
	readonly parentColumn?: BoardColumn;
};

/** A card that covers its whole subtree; what a `Task` built on its own gets. */
export const WHOLE_SUBTREE_SCOPE: CardScope = {
	coverage: { preview: "subtree", progress: "subtree", filters: "subtree" },
	separateCards: new Map(),
};

export type DerivedCard = { readonly node: TaskNode; readonly scope: CardScope };

/**
 * The cards a policy makes from a file's forest, in file order: the nodes
 * with the given visibility (visible for the board, archived for the
 * archive) that the policy makes cards.
 */
export function deriveCards(
	forest: TaskForest,
	board: CardBoard,
	policy: CardPolicy,
	shown: Exclude<TaskVisibility, "ignored"> = "visible",
): DerivedCard[] {
	const { visibilityOf } = board;
	// Parents resolve before children; each node once per derivation.
	const columns = new Map<TaskNode, BoardColumn>();
	const columnOf = (node: TaskNode): BoardColumn => {
		let column = columns.get(node);
		if (column === undefined) {
			const parent = policy.parentOf(node, visibilityOf);
			column = board.columnOf(node, parent && columnOf(parent));
			columns.set(node, column);
		}
		return column;
	};
	const context: CardContext = { visibilityOf, isCancelled: board.isCancelled, columnOf };
	const isSeparateCard = (node: TaskNode) => visibilityOf(node) !== "ignored" && policy.isCard(node, context);
	return forest.tasks
		.filter((node) => visibilityOf(node) === shown && policy.isCard(node, context))
		.map((node) => {
			const parent = policy.parentOf(node, visibilityOf);
			return {
				node,
				scope: {
					coverage: policy.coverage,
					separateCards: new Map(descendantsOf(node)
						.filter((item): item is TaskNode => item.kind === "task" && isSeparateCard(item))
						.map((item) => [item.rowIndex, columnOf(item)])),
					...(parent ? { parent, parentColumn: columnOf(parent) } : {}),
				},
			};
		});
}

/**
 * The part of a card's nested source an extent covers. Kept nodes are
 * copies with unchanged row indexes, so row actions still address the
 * right rows; "subtree", and any extent with no nested cards to leave out,
 * returns the nodes as they are.
 */
export function coveredSourceNodes(nodes: SourceBlockNode[], extent: CardExtent, scope: CardScope): SourceBlockNode[] {
	switch (extent) {
		case "subtree": return nodes;
		case "line": return [];
		case "own": return withoutRows(nodes, scope.separateCards);
		case "pointers": return asPointers(nodes, scope.separateCards);
	}
}

/** The nodes with a card's nested cards left out, pointer rows included: Hide moved (SPEC 0070). */
export function withoutSeparateCards(nodes: SourceBlockNode[], scope: CardScope): SourceBlockNode[] {
	return withoutRows(nodes, scope.separateCards);
}

function withoutRows(nodes: SourceBlockNode[], rows: ReadonlyMap<number, unknown>): SourceBlockNode[] {
	if (rows.size === 0) return nodes;
	return nodes.flatMap((node) => rows.has(node.rowIndex)
		? []
		: [{ ...node, sourceChildren: withoutRows(node.sourceChildren, rows) }]);
}

function asPointers(nodes: SourceBlockNode[], rows: ReadonlyMap<number, unknown>): SourceBlockNode[] {
	if (rows.size === 0) return nodes;
	return nodes.map((node) => ({
		...node,
		sourceChildren: rows.has(node.rowIndex) ? [] : asPointers(node.sourceChildren, rows),
	}));
}
