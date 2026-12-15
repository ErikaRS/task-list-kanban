import { editableMarkdownSource, markdownBlock, markdownBody } from "./markdown_source";
import type { VisibilityOf } from "./task_cards";
import { flattenTreeItems, type NoteNode, type TaskNode, type TreeItem } from "./task_tree";

export type ParsedTaskLine = {
	indentation: string;
	bullet: string;
	status: string;
	content: string;
};

export function parseSourceTaskLine(input: string): ParsedTaskLine | null {
	const match = input.match(sourceTaskLineRegex);
	if (!match) {
		return null;
	}

	const [, indentation, bullet, status, content] = match;
	if (indentation == null || bullet == null || status == null || content == null) {
		return null;
	}

	return { indentation, bullet, status, content };
}

export function getSourceNodeText(node: TreeItem): string {
	if (node.source) return markdownBody(node.source);
	return node.kind === "task"
		? node.content
		: node.rawLine.slice(node.indentation.length);
}

export function getRawListItemText(node: NoteNode): string | null {
	if (node.source?.listPrefix) return markdownBody(node.source);
	const match = node.rawLine.slice(node.indentation.length).match(/^[-*+]\s+(.+)$/);
	return match?.[1] ?? null;
}

export function getSourceNodePreview(node: TreeItem): string {
	if (!node.source) return getRawListItemTextIfNote(node) ?? getSourceNodeText(node);
	const definitions = node.source.referenceDefinitions ? "\n\n" + node.source.referenceDefinitions : "";
	return markdownBlock(editableMarkdownSource(node.source)) + definitions;
}

function getRawListItemTextIfNote(node: TreeItem): string | null {
	return node.kind === "note" ? getRawListItemText(node) : null;
}

export function getVisibleSourceTaskDescendants(
	nodes: readonly TreeItem[],
	visibilityOf: VisibilityOf,
): TaskNode[] {
	return flattenTreeItems(nodes).filter(
		(node): node is TaskNode => node.kind === "task" && visibilityOf(node) === "visible",
	);
}

/**
 * The source tree to render with completed subtasks hidden (SPEC 0059).
 * A closed task node is dropped with its whole subtree unless that subtree
 * holds an open visible task. Note and ignored-status rows are never dropped
 * on their own. Kept nodes are copies, so the parsed tree is not mutated;
 * row indexes are unchanged, so row actions still address the right rows.
 */
export function filterCompletedSourceNodes(
	nodes: readonly TreeItem[],
	isClosed: (node: TaskNode) => boolean,
	visibilityOf: VisibilityOf,
): TreeItem[] {
	const isOpenTask = (node: TreeItem) =>
		node.kind === "task" && visibilityOf(node) === "visible" && !isClosed(node);
	const hasOpenDescendant = (node: TreeItem) => flattenTreeItems(node.items).some(isOpenTask);
	return nodes.flatMap((node) => {
		const closed = node.kind === "task" && visibilityOf(node) !== "ignored" && isClosed(node);
		if (closed && !hasOpenDescendant(node)) return [];
		return [{ ...node, items: filterCompletedSourceNodes(node.items, isClosed, visibilityOf) }];
	});
}

const sourceTaskLineRegex = /^(\s*)([-*+])\s\[([^[\]]*)\]\s(.+)/;
