// The task tree (SPEC 0069): what a Markdown file says, with no board
// setting applied. Every task line is a `TaskNode`; every other line in a
// list block is a `NoteNode`. Cards, columns, visibility, counts, and
// filters are derived from this tree per board, never stored on it.
import type { HeadingTarget } from "../../parsing/headings";
import { getTagsFromContent } from "../../parsing/tags/tags";
import { parseMarkdownSource, type MarkdownSource } from "./markdown_source";
import { createTaskNodeId, tryParseTaskLineFacts } from "./task";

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
	readonly heading?: HeadingTarget;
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
	/** Top-level task-bearing items in file order. */
	readonly roots: readonly TreeItem[];
	/** Every task node in file order. */
	readonly tasks: readonly TaskNode[];
	readonly byRowIndex: ReadonlyMap<number, TreeItem>;
};

const EMPTY_BY_ROW_INDEX: ReadonlyMap<number, TreeItem> = new Map();

export function createEmptyTaskForest(path: string): TaskForest {
	return { path, roots: [], tasks: [], byRowIndex: EMPTY_BY_ROW_INDEX };
}

/**
 * Conservative fast pre-check before invoking the Markdown AST parser.
 * Matches any line that could parse as a Markdown task line (including optional
 * leading BOM), so files with zero task-like lines skip `fromMarkdown` cleanly.
 */
const taskLikeLineRegex = /^\uFEFF?[^\S\r\n]*[-*+][^\S\r\n]\[[^[\]\r\n]*\][^\S\r\n]/m;

export function hasTaskLikeLine(contents: string): boolean {
	return taskLikeLineRegex.test(contents);
}

/**
 * Parses a Markdown file's contents directly into its board-independent
 * `TaskForest`. Every board reading the file gets the exact same tree.
 */
export function parseTaskForest(contents: string, path: string): TaskForest {
	if (!hasTaskLikeLine(contents)) {
		return createEmptyTaskForest(path);
	}
	return buildTaskForestFromSources(parseMarkdownSource(contents), path);
}

/**
 * Builds the task tree of one file directly from its parsed `MarkdownSource`
 * blocks. Reads only line facts, so every board reading the file gets the same
 * tree. Top-level non-task blocks with no task descendants are omitted so
 * prose-heavy notes keep minimal memory in cache.
 */
export function buildTaskForestFromSources(sources: readonly MarkdownSource[], path: string): TaskForest {
	const byRowIndex = new Map<number, TreeItem>();
	const tasks: TaskNode[] = [];
	const roots: TreeItem[] = [];

	function firstLine(raw: string): string {
		for (let i = 0; i < raw.length; i += 1) {
			const code = raw.charCodeAt(i);
			if (code === 10 || code === 13) return raw.slice(0, i);
		}
		return raw;
	}

	function build(source: MarkdownSource, parent: TreeItem | undefined): { item: TreeItem; hasTask: boolean } {
		const rawLine = firstLine(source.raw);
		const facts = source.listPrefix ? tryParseTaskLineFacts(rawLine) : null;
		const items: TreeItem[] = [];
		const base = {
			rowIndex: source.rowIndex,
			rawLine,
			indentation: source.indentation,
			source,
			parent,
			items,
		};
		let item: TreeItem;
		let hasTask = false;
		if (facts) {
			const task: TaskNode = {
				...base,
				kind: "task",
				id: createTaskNodeId(facts.content, path, source.rowIndex),
				path,
				heading: source.sectionHeading,
				status: facts.status || " ",
				content: facts.content,
				blockLink: facts.blockLink,
				tags: getTagsFromContent(facts.content),
			};
			item = task;
			hasTask = true;
		} else {
			item = { ...base, kind: "note" };
		}
		for (const childSource of source.children) {
			const child = build(childSource, item);
			items.push(child.item);
			if (child.hasTask) hasTask = true;
		}
		return { item, hasTask };
	}

	function index(item: TreeItem): void {
		byRowIndex.set(item.rowIndex, item);
		if (item.kind === "task") tasks.push(item);
		for (const child of item.items) index(child);
	}

	for (const source of sources) {
		// Top-level non-list blocks (headings, paragraphs, code blocks, tables)
		// never have children and can never contain a task.
		if (!source.listPrefix && source.children.length === 0) continue;
		const built = build(source, undefined);
		if (!built.hasTask) continue;
		roots.push(built.item);
		index(built.item);
	}

	return { path, roots, tasks, byRowIndex };
}

/** The nearest task an item is nested under, through any notes between. */
export function enclosingTask(item: TreeItem): TaskNode | undefined {
	let parent = item.parent;
	while (parent && parent.kind !== "task") parent = parent.parent;
	return parent;
}

function collectTreeItems(items: readonly TreeItem[], out: TreeItem[]): void {
	for (const item of items) {
		out.push(item);
		if (item.items.length > 0) {
			collectTreeItems(item.items, out);
		}
	}
}

/** Every item under `item`, depth first, in file order. */
export function descendantsOf(item: TreeItem): TreeItem[] {
	const out: TreeItem[] = [];
	collectTreeItems(item.items, out);
	return out;
}

/** Flattens a slice of tree items depth first, in file order. */
export function flattenTreeItems(items: readonly TreeItem[]): TreeItem[] {
	const out: TreeItem[] = [];
	collectTreeItems(items, out);
	return out;
}
