import { computeEffectiveTags, EMPTY_NOTE_TAGS, getNoteTagsFromContents } from "../../parsing/tags/note_tags";
import type { TFile, Vault } from "obsidian";
import {
	Task,
	type PrecomputedTaskReading,
} from "./task";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
} from "./status_markers";
import type { SettingValues } from "../settings/settings_store";
import { getSchemaImpl } from "../../parsing/properties/index";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { parseTaskForest, type TaskNode } from "./task_tree";
import { isStatusMatch, readTaskLine, resolveTaskColumn, taskVisibility, type TaskVisibility } from "./task_reading";
import { cardPolicy, deriveCards, type CardBoard } from "./task_cards";
import type { FileTaskForestCache } from "./file_forest_cache";
import type { ColumnDefinition } from "../columns/columns";
import { get, type Readable } from "svelte/store";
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
		treatNestedTasksAsSubtasks: settings.treatNestedTasksAsSubtasks ?? true,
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
	forestCache,
	today,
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
	/** Optional shared per-file `TaskForest` cache across boards and views. */
	forestCache?: FileTaskForestCache;
	/** Local calendar day as UTC midnight, used for relative-date columns (SPEC 0074). */
	today?: Date;
	/** Reject obsolete asynchronous reads before touching the shared cache. */
	isCurrent?: () => boolean;
}) {
	try {
		const previousTaskIds =
			taskIdsByFileHandle.get(fileHandle) ?? new Set();
		const newTaskIds = new Set<string>();

		const contents = await vault.read(fileHandle);
		if (!isCurrent()) return false;
		const parsed = forestCache
			? forestCache.get(fileHandle.path, contents)
			: (() => {
				const forest = parseTaskForest(contents, fileHandle.path);
				const noteTags = inheritNoteTags && forest.tasks.length > 0
					? getNoteTagsFromContents(contents)
					: EMPTY_NOTE_TAGS;
				return { forest, noteTags };
			})();
		const { forest } = parsed;
		if (statusMarkersByFileHandle) {
			statusMarkersByFileHandle.set(fileHandle, countStatusMarkers(forest.tasks));
		}

		if (forest.tasks.length > 0) {
			const columnDefinitions = get(columnDefinitionsStore);
			const noteTags = inheritNoteTags ? parsed.noteTags : EMPTY_NOTE_TAGS;
			const parseContext = {
				columnDefinitions,
				consolidateTags,
				inheritNoteTags,
				noteTags,
				doneStatusMarkers,
				cancelledStatusMarkers,
				ignoredStatusMarkers,
				replaceArchiveTagWithStatus,
				archiveStatusMarkers,
				excludedTaskTags,
				propertySchema,
				today,
			};

			const cardBoard = createCardBoard(parseContext, excludedTaskTags);
			for (const card of deriveCards(forest, cardBoard, cardPolicy(treatNestedTasksAsSubtasks ?? true))) {
				const { node, scope } = card;
				const task = new Task(
					node.rawLine,
					fileHandle,
					node.rowIndex,
					parseContext,
					node.items,
					node.source,
					scope,
					node,
					cardBoard.getPrecomputed(node),
				);
				cacheParsedTask({ task, rowIndex: node.rowIndex, fileHandle, tasksByTaskId, metadataByTaskId, newTaskIds });
				previousTaskIds.delete(task.id);
			}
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
export function countStatusMarkers(tasks: Iterable<TaskNode>): Map<string, number> {
	const counts = new Map<string, number>();
	for (const node of tasks) {
		counts.set(node.status, (counts.get(node.status) ?? 0) + 1);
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

export type DerivedCardBoard = CardBoard & {
	/** Returns the reading, placement, and visibility cache computed while deriving cards. */
	getPrecomputed(node: TaskNode): PrecomputedTaskReading;
};

/**
 * Derives a board's per-node visibility, cancellation, and column placement
 * directly over a board-independent `TaskForest` (SPEC 0069), memoizing
 * effective tags and visibility per node so each line is read once.
 */
export function createCardBoard(
	parseContext: ConstructorParameters<typeof Task>[3],
	excludedTaskTags: ReadonlySet<string>,
): DerivedCardBoard {
	const noteTags = parseContext.noteTags ?? EMPTY_NOTE_TAGS;
	const visibilitySettings = {
		ignoredStatusMarkers: parseContext.ignoredStatusMarkers,
		replaceArchiveTagWithStatus: parseContext.replaceArchiveTagWithStatus,
		archiveStatusMarkers: parseContext.archiveStatusMarkers,
	};
	const effectiveByNode = new Map<TaskNode, ReturnType<typeof computeEffectiveTags>>();
	const visibilityByNode = new Map<TaskNode, TaskVisibility>();
	const precomputedByNode = new Map<TaskNode, PrecomputedTaskReading>();

	const effectiveOf = (node: TaskNode) => {
		let result = effectiveByNode.get(node);
		if (!result) {
			result = computeEffectiveTags(node.content, node.tags, noteTags);
			effectiveByNode.set(node, result);
		}
		return result;
	};

	const visibilityOf = (node: TaskNode): TaskVisibility => {
		let visibility = visibilityByNode.get(node);
		if (visibility === undefined) {
			const { effectiveTags } = effectiveOf(node);
			visibility = taskVisibility(
				{ rawLine: node.rawLine, status: node.status, content: node.content, tags: effectiveTags },
				visibilitySettings,
				excludedTaskTags,
			);
			visibilityByNode.set(node, visibility);
		}
		return visibility;
	};

	return {
		visibilityOf,
		isCancelled: (node) => isStatusMatch(node.status, parseContext.cancelledStatusMarkers),
		columnOf: (node, parentColumn) => {
			const { effectiveTags, cancelledNoteTags } = effectiveOf(node);
			const facts = { rawLine: node.rawLine, status: node.status, content: node.content, tags: effectiveTags, path: node.path, heading: node.heading };
			const reading = readTaskLine(node.rawLine, node.status, parseContext);
			const { column, placement } = resolveTaskColumn(
				facts,
				reading,
				parentColumn,
				parseContext.columnDefinitions,
				parseContext.propertySchema.id,
				parseContext.today,
			);
			precomputedByNode.set(node, { effectiveTags, cancelledNoteTags, reading, placement, visibilityOf });
			return column;
		},
		getPrecomputed: (node) => {
			const existing = precomputedByNode.get(node);
			if (existing) return existing;
			const { effectiveTags, cancelledNoteTags } = effectiveOf(node);
			return { effectiveTags, cancelledNoteTags, visibilityOf };
		},
	};
}
