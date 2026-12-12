// The task tree (SPEC 0069): what a Markdown file says, with no board
// setting applied. Every task line is a `TaskNode`; every other line in a
// list block is a `NoteNode`. Cards, columns, visibility, counts, and
// filters are derived from this tree per board, never stored on it.
import { getTagsFromContent } from "../../parsing/tags/tags";
import type { MarkdownSource } from "./markdown_source";
import type { SourceBlockNode } from "./source_block";
import { createTaskNodeId, parseTaskLineFacts } from "./task";

export type TreeItem = TaskNode | NoteNode;

type TreeItemBase = {
	readonly rowIndex: number;
	/** The item's first line, as written. */
	readonly rawLine: string;
	readonly indentation: string;
	readonly source: MarkdownSource | undefined;
	/** The item this one is nested under, task or note; undefined at the top. */
	readonly parent: TreeItem | undefined;
	/** Nested items in file order. */
	readonly items: readonly TreeItem[];
};

export type TaskNode = TreeItemBase & {
	readonly kind: "task";
	/** Today's task id formula: text, file path, and row. */
	readonly id: string;
	readonly path: string;
	/** The checkbox marker, `" "` when empty. */
	readonly status: string;
	/** The text after the checkbox, without a trailing block link. */
	readonly content: string;
	readonly blockLink: string | undefined;
	/** Tags written on the task's own line. */
	readonly tags: ReadonlySet<string>;
};

export type NoteNode = TreeItemBase & {
	readonly kind: "note";
};

export type TaskForest = {
	readonly path: string;
	/** Top-level items in file order. */
	readonly roots: readonly TreeItem[];
	/** Every task node in file order. */
	readonly tasks: readonly TaskNode[];
	readonly byRowIndex: ReadonlyMap<number, TreeItem>;
};

/**
 * Builds the task tree of one file from its parsed source blocks. Reads only
 * the line facts, so every board reading the file gets the same tree.
 */
export function buildTaskForest(roots: readonly SourceBlockNode[], path: string): TaskForest {
	const byRowIndex = new Map<number, TreeItem>();
	const tasks: TaskNode[] = [];

	function convert(block: SourceBlockNode, parent: TreeItem | undefined): TreeItem {
		const items: TreeItem[] = [];
		const base = {
			rowIndex: block.rowIndex,
			rawLine: block.rawLine,
			indentation: block.indentation,
			source: block.source,
			parent,
			items,
		};
		let item: TreeItem;
		if (block.kind === "task") {
			const facts = parseTaskLineFacts(block.rawLine);
			const task: TaskNode = {
				...base,
				kind: "task",
				id: createTaskNodeId(facts.content, path, block.rowIndex),
				path,
				status: facts.status || " ",
				content: facts.content,
				blockLink: facts.blockLink,
				tags: getTagsFromContent(facts.content),
			};
			tasks.push(task);
			item = task;
		} else {
			item = { ...base, kind: "note" };
		}
		byRowIndex.set(item.rowIndex, item);
		for (const child of block.sourceChildren) items.push(convert(child, item));
		return item;
	}

	return { path, roots: roots.map((root) => convert(root, undefined)), tasks, byRowIndex };
}

/** The nearest task an item is nested under, through any notes between. */
export function enclosingTask(item: TreeItem): TaskNode | undefined {
	let parent = item.parent;
	while (parent && parent.kind !== "task") parent = parent.parent;
	return parent;
}

/** Every item under `item`, depth first, in file order. */
export function descendantsOf(item: TreeItem): TreeItem[] {
	return item.items.flatMap((child) => [child, ...descendantsOf(child)]);
}
