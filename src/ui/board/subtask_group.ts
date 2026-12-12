// Board cell item grouping (SPEC 0068): detached subtask cards that moved to
// another column are Jira-style cards. Two or more detached subtasks of the
// same parent card in the same cell (same column, group, and lane) render as
// one card — a parent hint over that parent's rows as they appear in the
// parent card. Singletons stay their own cards with the full card features.
//
// A presentation-only rule, shared by the full board and embedded boards
// (SPEC 0057): a new rule for what a cell renders belongs here, not inline in
// a renderer.
import { withoutDetachedSubtreeNodes, type SourceBlockNode } from "../tasks/source_block";
import type { Task } from "../tasks/task";
import type { SubtaskDraggingData } from "../dnd/store";

export type BoardCellItem =
	| { kind: "card"; key: string; task: Task }
	| { kind: "subtaskGroup"; key: string; parentTask: Task; rows: SourceBlockNode[] };

/**
 * Splits a cell's tasks into cards and subtask group cards, keeping the
 * cell's order: every subtree of detached rows is stripped, because deeper
 * content belongs to the row's own card when it has one (SPEC 0061) and to
 * the row's own group elsewhere. Copies the nodes; row indexes are
 * unchanged, so rows address the right lines in the parent's block.
 */
export function deriveBoardCellItems(tasks: readonly Task[]): BoardCellItem[] {
	const detachedByParent = new Map<string, Task[]>();
	for (const task of tasks) {
		if (!task.parentTask) continue;
		const siblings = detachedByParent.get(task.parentTask.id);
		if (siblings) siblings.push(task);
		else detachedByParent.set(task.parentTask.id, [task]);
	}
	const items: BoardCellItem[] = [];
	const consumed = new Set<string>();
	for (const task of tasks) {
		if (consumed.has(task.id)) continue;
		const parent = task.parentTask;
		if (!parent) {
			items.push({ kind: "card", key: task.id, task });
			continue;
		}
		const siblings = detachedByParent.get(parent.id) ?? [];
		if (siblings.length < 2) {
			items.push({ kind: "card", key: task.id, task });
			continue;
		}
		siblings.forEach((sibling) => consumed.add(sibling.id));
		const preview = withoutDetachedSubtreeNodes(
			parent.previewSourceChildren,
			new Set(parent.detachedSubtaskRows.keys()),
			false,
		);
		const rowIndexes = new Set(siblings.map((sibling) => sibling.rowIndex));
		items.push({
			kind: "subtaskGroup",
			key: `subtask-group:${parent.id}`,
			parentTask: parent,
			rows: preview.filter((node) => rowIndexes.has(node.rowIndex)),
		});
	}
	return items;
}

/**
 * The subtask row drag a board cell in `column` takes, or null (SPEC 0069).
 * The column the row was dragged from refuses it: a drop there is most
 * often a reorder inside the card that missed its target row, and must not
 * write anything.
 */
export function subtaskRowDropFor(
	drag: SubtaskDraggingData | null,
	column: string,
): SubtaskDraggingData | null {
	return drag?.fromColumn !== undefined && drag.fromColumn !== column ? drag : null;
}
