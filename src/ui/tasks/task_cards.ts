// Which task nodes are cards, and how much of its nested source each card
// covers (SPEC 0069). A card policy is the only place the board's nested
// mode is read: the tree never changes with it, and `Task` only follows the
// scope a policy hands it.
import type { SourceBlockNode } from "./source_block";
import type { TaskVisibility } from "./task_reading";
import { descendantsOf, enclosingTask, type TaskForest, type TaskNode } from "./task_tree";

/** How far into its nested source a card derivation reaches. */
export type CardExtent =
	/** Every nested item, and the task's own continuation lines. */
	| "subtree"
	/** Nested items that are not cards of their own, with their subtrees. */
	| "own"
	/** The task's first line alone. */
	| "line";

/** What a card's preview, progress count, and filter matches cover. */
export type CardCoverage = {
	readonly preview: CardExtent;
	readonly progress: CardExtent;
	readonly filters: CardExtent;
};

export type VisibilityOf = (node: TaskNode) => TaskVisibility;

export type CardPolicy = {
	/**
	 * Whether a visible or archived task node is a card of its own (on the
	 * board or in the archive). Ignored nodes are never cards.
	 */
	readonly isCard: (node: TaskNode, visibilityOf: VisibilityOf) => boolean;
	readonly coverage: CardCoverage;
};

/**
 * Nested mode off: every task is its own card. A card previews the nested
 * items that are not cards, counts progress over all its visible nested
 * tasks (never shown in this mode), and filters search its line alone.
 */
export const NESTED_TASKS_AS_CARDS: CardPolicy = {
	isCard: () => true,
	coverage: { preview: "own", progress: "subtree", filters: "line" },
};

/**
 * Nested mode on: a task is a card unless a task it sits under (other than
 * an ignored one) is. A card covers its whole subtree.
 */
export const NESTED_TASKS_AS_SUBTASKS: CardPolicy = {
	isCard: (node, visibilityOf) => {
		for (let task = enclosingTask(node); task; task = enclosingTask(task)) {
			if (visibilityOf(task) !== "ignored") return false;
		}
		return true;
	},
	coverage: { preview: "subtree", progress: "subtree", filters: "subtree" },
};

export function cardPolicy(treatNestedTasksAsSubtasks: boolean): CardPolicy {
	return treatNestedTasksAsSubtasks ? NESTED_TASKS_AS_SUBTASKS : NESTED_TASKS_AS_CARDS;
}

/** What one card covers: its policy's coverage and the nested rows that are cards of their own. */
export type CardScope = {
	readonly coverage: CardCoverage;
	readonly separateCardRows: ReadonlySet<number>;
};

/** A card that covers its whole subtree; what a `Task` built on its own gets. */
export const WHOLE_SUBTREE_SCOPE: CardScope = {
	coverage: NESTED_TASKS_AS_SUBTASKS.coverage,
	separateCardRows: new Set(),
};

export type DerivedCard = { readonly node: TaskNode; readonly scope: CardScope };

/**
 * The cards a policy makes from a file's forest, in file order: the nodes
 * with the given visibility (visible for the board, archived for the
 * archive) that the policy makes cards.
 */
export function deriveCards(
	forest: TaskForest,
	visibilityOf: VisibilityOf,
	policy: CardPolicy,
	shown: Exclude<TaskVisibility, "ignored"> = "visible",
): DerivedCard[] {
	const isSeparateCard = (node: TaskNode) => visibilityOf(node) !== "ignored" && policy.isCard(node, visibilityOf);
	return forest.tasks
		.filter((node) => visibilityOf(node) === shown && policy.isCard(node, visibilityOf))
		.map((node) => ({
			node,
			scope: {
				coverage: policy.coverage,
				separateCardRows: new Set(descendantsOf(node)
					.filter((item): item is TaskNode => item.kind === "task" && isSeparateCard(item))
					.map((item) => item.rowIndex)),
			},
		}));
}

/**
 * The part of a card's nested source an extent covers. Kept nodes are
 * copies with unchanged row indexes, so row actions still address the
 * right rows; "subtree" returns the nodes as they are.
 */
export function coveredSourceNodes(nodes: SourceBlockNode[], extent: CardExtent, scope: CardScope): SourceBlockNode[] {
	switch (extent) {
		case "subtree": return nodes;
		case "line": return [];
		case "own": return withoutRows(nodes, scope.separateCardRows);
	}
}

function withoutRows(nodes: SourceBlockNode[], rows: ReadonlySet<number>): SourceBlockNode[] {
	if (rows.size === 0) return nodes;
	return nodes.flatMap((node) => rows.has(node.rowIndex)
		? []
		: [{ ...node, sourceChildren: withoutRows(node.sourceChildren, rows) }]);
}
