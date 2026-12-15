import { getTagsFromContent } from "../../parsing/tags/tags";
import { computeEffectiveTags, EMPTY_NOTE_TAGS, getNoteTagsFromContents } from "../../parsing/tags/note_tags";
import type { TFile, Vault } from "obsidian";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
	Task,
	type PrecomputedTaskReading,
} from "./task";
import type { SettingValues } from "../settings/settings_store";
import { getSchemaImpl } from "../../parsing/properties/index";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import {
	parseSourceTaskLine,
	type SourceBlockNode,
} from "./source_block";
import { buildTaskForest, type TaskNode } from "./task_tree";
import { isStatusMatch, readTaskLine, resolveTaskColumn, taskVisibility } from "./task_reading";
import { cardPolicy, deriveCards, type CardBoard, type VisibilityOf } from "./task_cards";
import type { ColumnDefinition, ColumnPlacementTagTable } from "../columns/columns";
import { get, type Readable } from "svelte/store";
import { parseMarkdownSource, sourceLines, type MarkdownSource } from "./markdown_source";
import type { PropertySchema } from "../../parsing/properties/property_schema";

export type Metadata = {
	rowIndex: number;
	fileHandle: TFile;
};

/**
 * The parse-affecting slice of a board's settings, with defaults applied —
 * everything `updateMapsFromFile` needs beyond the column tables. Shared by
 * the live tasks store and the dashboard's stats pass (SPEC 0033) so both
 * parse identically.
 */
export function getMarkerSettings(settings: SettingValues) {
	return {
		consolidateTags: settings.consolidateTags ?? false,
		inheritNoteTags: settings.inheritNoteTags ?? false,
		doneStatusMarkers: settings.doneStatusMarkers ?? DEFAULT_DONE_STATUS_MARKERS,
		cancelledStatusMarkers: settings.cancelledStatusMarkers ?? DEFAULT_CANCELLED_STATUS_MARKERS,
		ignoredStatusMarkers: settings.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
		replaceArchiveTagWithStatus: settings.replaceArchiveTagWithStatus ?? false,
		archiveStatusMarkers: settings.archiveStatusMarkers ?? "",
		excludedTaskTags: new Set(
			(settings.excludedTaskTags ?? []).map((t) => t.trim().toLowerCase())
		),
		propertySchema: getSchemaImpl(settings.propertySchema ?? PropertySchemaOption.None),
		treatNestedTasksAsSubtasks: settings.treatNestedTasksAsSubtasks ?? false,
	};
}

/**
 * mutates the supplied Maps
 */
export async function updateMapsFromFile({
	fileHandle,
	taskIdsByFileHandle,
	tasksByTaskId,
	metadataByTaskId,
	statusMarkersByFileHandle,
	vault,
	columnDefinitionsStore,
	columnPlacementTagTableStore,
	consolidateTags,
	inheritNoteTags = false,
	doneStatusMarkers,
	cancelledStatusMarkers,
	ignoredStatusMarkers,
	replaceArchiveTagWithStatus = false,
	archiveStatusMarkers = "",
	excludedTaskTags,
	propertySchema,
	treatNestedTasksAsSubtasks,
	isCurrent = () => true,
}: {
	fileHandle: TFile;
	tasksByTaskId: Map<string, Task>;
	metadataByTaskId: Map<string, Metadata>;
	taskIdsByFileHandle: Map<TFile, Set<string>>;
	/**
	 * When given, records how often each status marker occurs on the file's
	 * task lines, cards or not: ignored, archived, excluded-tag, and nested
	 * tasks too (SPEC 0063).
	 */
	statusMarkersByFileHandle?: Map<TFile, Map<string, number>>;
	// Only reads — so the dashboard's stats pass can substitute a
	// `cachedRead` facade for the tasks store's live vault (SPEC 0033).
	vault: Pick<Vault, "read">;
	columnDefinitionsStore: Readable<ColumnDefinition[]>;
	columnPlacementTagTableStore: Readable<ColumnPlacementTagTable>;
	consolidateTags: boolean;
	inheritNoteTags?: boolean;
	doneStatusMarkers: string;
	cancelledStatusMarkers: string;
	ignoredStatusMarkers: string;
	replaceArchiveTagWithStatus?: boolean;
	archiveStatusMarkers?: string;
	excludedTaskTags: Set<string>;
	propertySchema: PropertySchema;
	treatNestedTasksAsSubtasks?: boolean;
	/** Reject obsolete asynchronous reads before touching the shared cache. */
	isCurrent?: () => boolean;
}) {
	try {
		const previousTaskIds =
			taskIdsByFileHandle.get(fileHandle) ?? new Set();
		const newTaskIds = new Set<string>();

		const contents = await vault.read(fileHandle);
		if (!isCurrent()) return false;
		const rows = contents.split("\n");
		const columnDefinitions = get(columnDefinitionsStore);
		const columnPlacementTagTable = get(columnPlacementTagTableStore);
		const noteTags = inheritNoteTags ? getNoteTagsFromContents(contents) : EMPTY_NOTE_TAGS;
		const parseContext = {
			columnDefinitions,
			columnPlacementTagTable,
			consolidateTags,
			inheritNoteTags,
			noteTags,
			doneStatusMarkers,
			cancelledStatusMarkers,
			ignoredStatusMarkers,
			replaceArchiveTagWithStatus,
			archiveStatusMarkers,
			propertySchema,
		};

		const { roots, nodesByRowIndex } = buildSourceTree({ rows, fileHandle, parseContext, excludedTaskTags });
		const forest = buildTaskForest(roots, fileHandle.path);
		if (statusMarkersByFileHandle) {
			statusMarkersByFileHandle.set(fileHandle, countStatusMarkers(nodesByRowIndex.values()));
		}
		const cardBoard = cardBoardFromSourceTree(nodesByRowIndex, parseContext);
		for (const card of deriveCards(forest, cardBoard, cardPolicy(treatNestedTasksAsSubtasks ?? false))) {
			const { node, scope } = card;
			const task = new Task(node.rawLine as ConstructorParameters<typeof Task>[0], fileHandle,
				node.rowIndex, parseContext, sourceChildrenOf(nodesByRowIndex, node), node.source, scope, node,
				cardBoard.getPrecomputed(node));
			cacheParsedTask({ task, rowIndex: node.rowIndex, fileHandle, tasksByTaskId, metadataByTaskId, newTaskIds });
			previousTaskIds.delete(task.id);
		}

		for (const prevId of previousTaskIds) {
			tasksByTaskId.delete(prevId);
			metadataByTaskId.delete(prevId);
		}

		taskIdsByFileHandle.set(fileHandle, newTaskIds);
		return true;
	} catch (error) {
		console.error(`Failed to update task cache for ${fileHandle.path}`, error);
		return false;
	}
}

/** How often each status marker occurs among a file's task nodes. */
export function countStatusMarkers(nodes: Iterable<SourceBlockNode>): Map<string, number> {
	const counts = new Map<string, number>();
	for (const node of nodes) {
		if (node.kind === "task") counts.set(node.status, (counts.get(node.status) ?? 0) + 1);
	}
	return counts;
}

function cacheParsedTask({
	task,
	rowIndex,
	fileHandle,
	tasksByTaskId,
	metadataByTaskId,
	newTaskIds,
}: {
	task: Task;
	rowIndex: number;
	fileHandle: TFile;
	tasksByTaskId: Map<string, Task>;
	metadataByTaskId: Map<string, Metadata>;
	newTaskIds: Set<string>;
}) {
	newTaskIds.add(task.id);
	tasksByTaskId.set(task.id, task);
	metadataByTaskId.set(task.id, { rowIndex, fileHandle });
}

type BuildSourceTreeOptions = {
	rows: string[];
	sources?: MarkdownSource[];
	fileHandle: TFile;
	parseContext: ConstructorParameters<typeof Task>[3];
	excludedTaskTags: Set<string>;
};

export function buildSourceTree({ rows, sources, parseContext, excludedTaskTags }: BuildSourceTreeOptions) {
	const nodesByRowIndex = new Map<number, SourceBlockNode>();
	function convert(source: MarkdownSource): SourceBlockNode {
		const rawLine = sourceLines(source.raw)[0] ?? "";
		const parsed = source.listPrefix ? parseSourceTaskLine(rawLine) : null;
		const node: SourceBlockNode = parsed ? {
			kind: "task", source, rawLine, rowIndex: source.rowIndex, indentation: source.indentation,
			content: parsed.content, status: parsed.status || " ", sourceChildren: [],
			taskVisibility: taskVisibility(
				{ rawLine, status: parsed.status, content: parsed.content, tags: getTagsFromContent(parsed.content) },
				parseContext,
				excludedTaskTags,
			),
		} : { kind: "raw", source, rawLine, rowIndex: source.rowIndex, indentation: source.indentation, sourceChildren: [] };
		nodesByRowIndex.set(node.rowIndex, node);
		node.sourceChildren.push(...source.children.map(child => convert(child)));
		return node;
	}
	const roots = (sources ?? parseMarkdownSource(rows.join("\n"))).map(source => convert(source));
	return { roots, nodesByRowIndex };
}

/**
 * A node's visibility as `buildSourceTree` read it under the board's
 * settings, for card derivations over the task tree (SPEC 0069).
 */
export function visibilityFromSourceTree(nodesByRowIndex: ReadonlyMap<number, SourceBlockNode>): VisibilityOf {
	return (node) => {
		const source = nodesByRowIndex.get(node.rowIndex);
		return source?.kind === "task" ? source.taskVisibility : "ignored";
	};
}

export type SourceTreeCardBoard = CardBoard & {
	/** Returns the reading/placement already computed while deriving columns, if any. */
	getPrecomputed(node: TaskNode): PrecomputedTaskReading | undefined;
};

/**
 * A board's reading of a file's task nodes, for card derivations: their
 * visibility as `buildSourceTree` read it, and their columns and
 * cancellation under the board's settings.
 */
export function cardBoardFromSourceTree(
	nodesByRowIndex: ReadonlyMap<number, SourceBlockNode>,
	parseContext: ConstructorParameters<typeof Task>[3],
): SourceTreeCardBoard {
	const noteTags = parseContext.noteTags ?? EMPTY_NOTE_TAGS;
	const precomputedByNode = new Map<TaskNode, PrecomputedTaskReading>();
	return {
		visibilityOf: visibilityFromSourceTree(nodesByRowIndex),
		isCancelled: (node) => isStatusMatch(node.status, parseContext.cancelledStatusMarkers),
		columnOf: (node, parentColumn) => {
			const { effectiveTags, cancelledNoteTags } = computeEffectiveTags(node.content, node.tags, noteTags);
			const facts = { rawLine: node.rawLine, status: node.status, content: node.content, tags: effectiveTags };
			const reading = readTaskLine(node.rawLine, node.status, parseContext);
			const { column, placement } = resolveTaskColumn(
				facts,
				reading,
				parentColumn,
				parseContext.columnDefinitions,
				parseContext.propertySchema.id,
			);
			precomputedByNode.set(node, { effectiveTags, cancelledNoteTags, reading, placement });
			return column;
		},
		getPrecomputed: (node) => precomputedByNode.get(node),
	};
}

/** The nested source rows a card renders and rewrites, from the source tree. */
export function sourceChildrenOf(nodesByRowIndex: ReadonlyMap<number, SourceBlockNode>, node: TaskNode): SourceBlockNode[] {
	return nodesByRowIndex.get(node.rowIndex)?.sourceChildren ?? [];
}
