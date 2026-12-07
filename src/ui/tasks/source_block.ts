import { editableMarkdownSource, markdownBlock, markdownBody, type MarkdownSource } from "./markdown_source";

export type SourceBlockNode = SourceTaskNode | SourceRawNode;

export type SourceTaskNode = {
	source?: MarkdownSource;
	kind: "task";
	taskVisibility: "visible" | "ignored" | "archived";
	rowIndex: number;
	rawLine: string;
	indentation: string;
	status: string;
	content: string;
	sourceChildren: SourceBlockNode[];
};

export type SourceRawNode = {
	source?: MarkdownSource;
	kind: "raw";
	rowIndex: number;
	rawLine: string;
	indentation: string;
	sourceChildren: SourceBlockNode[];
};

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

export function getSourceNodeText(node: SourceBlockNode): string {
	if (node.source) return markdownBody(node.source);
	return node.kind === "task"
		? node.content
		: node.rawLine.slice(node.indentation.length);
}

export function getRawListItemText(node: SourceRawNode): string | null {
	if (node.source?.listPrefix) return markdownBody(node.source);
	const match = node.rawLine.slice(node.indentation.length).match(/^[-*+]\s+(.+)$/);
	return match?.[1] ?? null;
}

export function getSourceNodePreview(node: SourceBlockNode): string {
	if (!node.source) return getRawListItemTextIfRaw(node) ?? getSourceNodeText(node);
	const definitions = node.source.referenceDefinitions ? "\n\n" + node.source.referenceDefinitions : "";
	return markdownBlock(editableMarkdownSource(node.source)) + definitions;
}

function getRawListItemTextIfRaw(node: SourceBlockNode): string | null {
	return node.kind === "raw" ? getRawListItemText(node) : null;
}

export function getVisibleSourceTaskDescendants(nodes: SourceBlockNode[]): SourceTaskNode[] {
	return flattenSourceBlockNodes(nodes).filter(
		(node): node is SourceTaskNode => node.kind === "task" && node.taskVisibility === "visible",
	);
}

/**
 * The source tree to render with completed subtasks hidden (SPEC 0059).
 * A closed task node is dropped with its whole subtree unless that subtree
 * holds an open visible task. Raw and ignored-status rows are never dropped
 * on their own. Kept nodes are copies, so the parsed tree is not mutated;
 * row indexes are unchanged, so row actions still address the right rows.
 */
export function filterCompletedSourceNodes(
	nodes: SourceBlockNode[],
	isClosed: (node: SourceTaskNode) => boolean,
): SourceBlockNode[] {
	const isOpenTask = (node: SourceBlockNode) =>
		node.kind === "task" && node.taskVisibility === "visible" && !isClosed(node);
	const hasOpenDescendant = (node: SourceBlockNode) => flattenSourceBlockNodes(node.sourceChildren).some(isOpenTask);
	return nodes.flatMap((node) => {
		const closed = node.kind === "task" && node.taskVisibility !== "ignored" && isClosed(node);
		if (closed && !hasOpenDescendant(node)) return [];
		return [{ ...node, sourceChildren: filterCompletedSourceNodes(node.sourceChildren, isClosed) }];
	});
}

/**
 * The source tree to preview inside a card when nested tasks are their own
 * cards (SPEC 0061). A nested task that gets a card of its own (visible or
 * archived) is dropped with its whole subtree, so it is not shown twice. Raw
 * and ignored-status rows have no card and stay. Kept nodes are copies with
 * unchanged row indexes, as in `filterCompletedSourceNodes`.
 */
export function withoutSeparateCardNodes(nodes: SourceBlockNode[]): SourceBlockNode[] {
	return nodes.flatMap((node) => node.kind === "task" && node.taskVisibility !== "ignored"
		? []
		: [{ ...node, sourceChildren: withoutSeparateCardNodes(node.sourceChildren) }]);
}

export function flattenSourceBlockNodes(nodes: SourceBlockNode[]): SourceBlockNode[] {
	return nodes.flatMap((node) => [
		node,
		...flattenSourceBlockNodes(node.sourceChildren),
	]);
}

/**
 * The source tree to preview inside a parent card whose subtasks can move
 * to their own column (SPEC 0068). A row whose card now lives in another
 * column carries its subtree on its own card, so the row is replaced by a
 * copy without its subtree — or dropped entirely (with its subtree) when the
 * board hides moved rows. As in `filterCompletedSourceNodes`, kept nodes are
 * copies and row indexes are unchanged, so row actions still address the
 * right rows and the parsed tree is never mutated.
 */
export function withoutDetachedSubtreeNodes(
	nodes: SourceBlockNode[],
	detachedRowIndexes: ReadonlySet<number>,
	dropRows: boolean,
): SourceBlockNode[] {
	return nodes.flatMap((node) => {
		if (detachedRowIndexes.has(node.rowIndex)) {
			return dropRows ? [] : [{ ...node, sourceChildren: [] }];
		}
		return [{
			...node,
			sourceChildren: withoutDetachedSubtreeNodes(node.sourceChildren, detachedRowIndexes, dropRows),
		}];
	});
}

const sourceTaskLineRegex = /^(\s*)([-*+])\s\[([^[\]]*)\]\s(.+)/;
