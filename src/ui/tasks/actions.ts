import { sameHeading, isHeadingTarget, type HeadingTarget, type HeadingDestination } from "../../parsing/headings";
import { insertIntoHeading } from "./heading_sections";
import { resolvesToColumn } from "./heading_placement";
import { addTextLiteral, findTextLiteralMatches, replaceTextLiteral } from "../../parsing/text_literals/text_literals";
import { EMPTY_NOTE_TAGS, getNoteTagsFromContents } from "../../parsing/tags/note_tags";
import { insertNewTask, type TaskInsertionSettings } from "./task_insertion";
import { editableMarkdownSource, flattenMarkdownSource, markdownBlock, markdownBody, parseMarkdownSource, removeContainerPrefix, replaceMarkdownBlock, replaceMarkdownBody, sourceLines, type MarkdownSource } from "./markdown_source";
import {
	Keymap,
	MarkdownView,
	Notice,
	TFile,
	type Vault,
	type Workspace,
} from "obsidian";
import type { Task } from "./task";
import type { Metadata } from "./tasks";
import type { ColumnDefinition, ColumnTag, DefaultColumns } from "../columns/columns";
import { getColumnDateProperty, getColumnFile, usesDateMatching, usesFileMatching } from "../columns/definitions";
import { localCalendarDay } from "../filters/date_filter";
import { shouldIncludeFilePath } from "./scope";
import type { DailyNoteSource } from "./daily_note";
import { createDuplicateLine } from "./duplicate";
import { flattenTreeItems, type TreeItem } from "./task_tree";
import { movedCardDrop } from "./subtask_drops";
import { getTaskTagGroupValue } from "./task_grouping";
import {
	applyPropertyEdits,
	formatLocalDate,
	getPropertyWriteAdapter,
	updateCompletionDateForTransition,
	PropertySchemaOption,
	type EditablePropertyValues,
	type PropertyEdit,
} from "../../parsing/properties";
import { createSwimlanePropertyTransform } from "./swimlane_property";
import {
	applyQuickActionTransform,
	type QuickActionDates,
	type QuickActionSettings,
} from "./quick_action";
import { getStatusChoices, getStatusRole, type StatusChoiceSection, type StatusChoiceSettings } from "./status_choices";
import type { ManualOrderStore, PresentManualOrderKeys } from "./manual_order";
import {
	processFileRows,
	readFileRows,
	replaceSourceRanges,
	serializeFileRows,
	transformSourceRows,
	type PrepareFileContentsForWrite,
} from "./source_line_editor";
import type { GroupProperty, NewTaskColumn } from "./task_line_builder";
import {
	archiveTransform,
	changeColumnTransform,
	replaceStatusMarker,
	replacePlacementTags,
	type ArchiveOptions,
	type ColumnChangeOptions,
} from "./column_change";
import {
	createTaskCreationActions,
	isDailyNoteDestination,
	type DailyNoteDestination,
	type NewTaskTarget,
	type TaskDestination,
} from "./task_creation_actions";
import { createManualOrderActions } from "./task_manual_order_actions";

export {
	isDailyNoteDestination,
	type DailyNoteDestination,
	type NewTaskTarget,
	type TaskDestination,
};

/** #253: the default body of a freshly inserted subtask row; rows still holding it pre-select the text. */
export const newSubtaskRowText = "New subtask";

export type TaskActions = {
	changeColumn: (id: string, column: ColumnTag | DefaultColumns) => Promise<void>;
	/**
	 * Moves tasks to a column, batching writes per file. Moving to "done"
	 * marks the tasks done (adding completion metadata where enabled) instead
	 * of retagging them.
	 */
	moveTasksToColumn: (ids: string[], column: ColumnTag | DefaultColumns) => Promise<void>;
	markDone: (id: string) => Promise<void>;
	toggleDone: (id: string) => Promise<void>;
	/**
	 * Sets each task's status marker in one step (SPEC 0063), writing what the
	 * matching action writes: a marker change, Move to Done, Cancel task, or
	 * Archive task. Tasks already at `status` are left alone.
	 */
	setTaskStatus: (ids: string[], status: string) => Promise<void>;
	/** The status picker's grid for these tasks: the board's statuses plus each task's own. */
	getStatusChoices: (ids: string[]) => StatusChoiceSection[];
	/** SPEC 0063: the status every one of these cards has, or undefined if they differ. */
	getSharedStatus: (ids: string[]) => string | undefined;
	/**
	 * Applies the board's configured Quick action (SPEC 0071) to one or more
	 * open tasks in a single per-file batched pass. Done tasks are skipped.
	 */
	applyQuickAction: (ids: string[], dates?: QuickActionDates) => Promise<void>;
	/**
	 * Applies one or more date or priority edits to one task in a single
	 * write. An empty value clears that property. Separate writes per field
	 * would go through the
	 * task id, which is a hash of the row content and goes stale after the
	 * first write.
	 */
	applyPropertyEdits: (id: string, edits: ReadonlyArray<PropertyEdit>) => Promise<void>;
	updateContent: (id: string, content: string, propertyEdits?: ReadonlyArray<PropertyEdit>, expectedSource?: MarkdownSource) => Promise<void>;
	updateSourceBlockRow: (id: string, rowIndex: number, content: string, expectedSource?: MarkdownSource, bodyMode?: boolean) => Promise<void>;
	toggleSourceTaskStatus: (id: string, rowIndex: number) => Promise<void>;
	/** SPEC 0063: sets a subtask's marker; done markers stamp a completion date. */
	setSourceTaskStatus: (id: string, rowIndex: number, status: string) => Promise<void>;
	/** @returns the inserted row's file index, so the caller can auto-open its editor (#253); undefined when nothing was inserted. */
	addSourceBlockRow: (
		id: string,
		rowIndex: number,
		location: "child" | "sibling",
		kind: "task" | "raw",
	) => Promise<number | undefined>;
	deleteSourceBlockRow: (id: string, rowIndex: number) => Promise<void>;
	/** SPEC 0070: writes a board column's signal on a subtask row, or ticks it for Done. */
	moveSourceRowToColumn: (id: string, rowIndex: number, column: ColumnTag | DefaultColumns) => Promise<void>;
	moveSourceBlockRow: (
		id: string,
		draggedRowIndex: number,
		targetRowIndex: number,
		position: "before" | "after",
		targetDepth: number,
	) => Promise<void>;
	viewFile: (id: string, event?: MouseEvent | KeyboardEvent) => Promise<void>;
	archiveTasks: (ids: string[]) => Promise<void>;
	cancelTasks: (ids: string[]) => Promise<void>;
	restoreTasks: (ids: string[]) => Promise<void>;
	deleteTask: (id: string) => Promise<void>;
	/** Deletes tasks in one batched pass per file, coalescing nested blocks. */
	deleteTasks: (ids: string[]) => Promise<void>;
	duplicateTask: (id: string) => Promise<void>;
	/** Duplicates tasks in one batched pass per file, coalescing nested blocks. */
	duplicateTasks: (ids: string[]) => Promise<void>;
	moveTasksToHeading: (ids: string[], destination: HeadingDestination, column: ColumnTag | DefaultColumns) => Promise<void>;
	moveTasksToFile: (
		ids: string[],
		destinationFile: TFile,
		destinationColumn: ColumnTag | DefaultColumns,
	) => Promise<void>;
	updateSwimlaneText: (
		ids: string[],
		literal: string | null,
		literals: string[],
		targetColumn?: ColumnTag | DefaultColumns,
	) => Promise<void>;
	updateSwimlaneTag: (
		ids: string[],
		newTag: string | null,
		prefix: string,
		excludedTags: string[],
		includeTags?: string[],
		targetColumn?: ColumnTag | DefaultColumns,
	) => Promise<void>;
	/**
	 * Rewrites only the grouped property on each task's source line when it is
	 * dropped into a property swimlane. A `null` value (the Unassigned lane)
	 * removes the property.
	 */
	updateSwimlaneProperty: (
		ids: string[],
		key: string,
		value: string | number | Date | null,
		targetColumn?: ColumnTag | DefaultColumns,
	) => Promise<void>;
	pickFileForNewTask: (
		column: NewTaskColumn,
		e: MouseEvent | KeyboardEvent,
		onTargetSelected: (target: NewTaskTarget) => void,
		forceShowPicker?: boolean,
	) => void;
	/**
	 * Creates Today's daily note first when the target is a daily note that
	 * doesn't exist yet.
	 */
	createTask: (
		target: NewTaskTarget,
		content: string,
		column: NewTaskColumn,
		additionalTags?: string[],
		propertyValues?: Partial<EditablePropertyValues>,
		groupProperty?: GroupProperty | null,
		additionalText?: string[],
		headingDestination?: HeadingDestination,
	) => Promise<void>;
	getTargetDestination: () => TaskDestination | null;
	/** Whether a vault-relative path is included by this board's current scope. */
	isPathInScope?: (path: string) => boolean;
	/**
	 * Pins a manual reorder: drops `draggedId` at `targetIndex` within a column's
	 * current `displayOrderIds`, assigning block links to the new prefix as needed.
	 */
	reorderTask: (
		groupId: string,
		columnTag: string,
		displayOrderIds: string[],
		draggedId: string,
		targetIndex: number,
	) => Promise<void>;
	/** Unpins a task: removes its store entry, leaving the block link in place. */
	unpinTask: (groupId: string, columnTag: string, taskId: string) => Promise<void>;
	/**
	 * Prunes stale order entries in every group: a key is dropped when its task
	 * is deleted, archived, or no longer in that column.
	 */
	pruneManualOrder: (presentByColumn: PresentManualOrderKeys) => void;
};

export function createTaskActions({
	tasksByTaskId,
	metadataByTaskId,
	vault,
	workspace,
	getFilenameFilter,
	getExcludeFilter,
	getBoardFolderPath,
	getPlacementTagsForColumn,
	getColumnDefinitions,
	getDefaultTaskFile,
	getTaskInsertionSettings = () => ({}),
	getLastUsedTaskFile,
	setLastUsedTaskFile,
	getDailyNoteSource = () => ({ kind: "unconfigured" }),
	getPropertySchemaOption,
	getQuickAction = () => undefined,
	getStatusMarkerOrder,
	getStatusChoiceSettings,
	getKnownStatusMarkers,
	getKeepColumnTagOnCompletion = () => false,
	getInheritNoteTags = () => false,
	getCurrentDate,
	getManualOrder,
	setManualOrder,
	onArchiveWrite,
	prepareFileContentsForWrite,
}: {
	tasksByTaskId: Map<string, Task>;
	metadataByTaskId: Map<string, Metadata>;
	vault: Vault;
	workspace: Workspace;
	getFilenameFilter: () => string[] | null;
	getExcludeFilter: () => string[] | null;
	getBoardFolderPath: () => string | null;
	getPlacementTagsForColumn: (column: ColumnTag) => string[];
	getColumnDefinitions: () => ColumnDefinition[];
	getDefaultTaskFile: () => string | null;
	getTaskInsertionSettings?: () => TaskInsertionSettings;
	getLastUsedTaskFile: () => string | null;
	setLastUsedTaskFile: (path: string) => void;
	getDailyNoteSource?: () => DailyNoteSource;
	getPropertySchemaOption: () => PropertySchemaOption;
	getQuickAction?: () => QuickActionSettings | undefined;
	getStatusMarkerOrder: () => string;
	/** The board's effective status settings; without them the picker offers only the tasks' own statuses. */
	getStatusChoiceSettings?: () => StatusChoiceSettings;
	/** SPEC 0063: statuses used on any task line in scope. */
	getKnownStatusMarkers?: () => Iterable<string>;
	getKeepColumnTagOnCompletion?: () => boolean;
	getInheritNoteTags?: () => boolean;
	getCurrentDate?: () => Date;
	getManualOrder: () => ManualOrderStore;
	setManualOrder: (next: ManualOrderStore) => void;
	prepareFileContentsForWrite?: PrepareFileContentsForWrite;
	onArchiveWrite?: (path: string) => void;
}): TaskActions {
	const creationActions = createTaskCreationActions({
		vault,
		getFilenameFilter,
		getExcludeFilter,
		getBoardFolderPath,
		getPlacementTagsForColumn,
		getColumnDefinitions,
		getDefaultTaskFile,
		getLastUsedTaskFile,
		setLastUsedTaskFile,
		getDailyNoteSource,
		getTaskInsertionSettings,
		getPropertySchemaOption,
		getInheritNoteTags,
		getCurrentDate,
		prepareFileContentsForWrite,
	});

	const manualOrderActions = createManualOrderActions({
		tasksByTaskId,
		metadataByTaskId,
		vault,
		getManualOrder,
		setManualOrder,
		prepareFileContentsForWrite,
	});

	function collectTaskEntriesByFile(
		ids: string[],
	): Map<TFile, { task: Task; metadata: Metadata }[]> {
		const byFile = new Map<TFile, { task: Task; metadata: Metadata }[]>();
		for (const id of ids) {
			const entry = getTaskWithMetadata(id);
			if (!entry) continue;
			const list = byFile.get(entry.metadata.fileHandle) ?? [];
			list.push(entry);
			byFile.set(entry.metadata.fileHandle, list);
		}
		return byFile;
	}

	/**
	 * Surfaces silently-skipped work: ids the board handed us that no longer
	 * resolve to a task (usually because the file changed underneath the
	 * board and the store has not caught up yet).
	 */
	function notifyMissingTasks(requestedCount: number, foundCount: number) {
		if (foundCount >= requestedCount) return;
		const missing = requestedCount - foundCount;
		new Notice(
			missing === 1
				? "A task could not be updated because it is out of sync with its file."
				: `${missing} tasks could not be updated because they are out of sync with their files.`,
		);
	}

	/**
	 * EDIT path: applies a surgical string transform to each task's raw
	 * source row, reading and writing each affected file exactly once.
	 * Everything the transform does not touch is preserved byte-for-byte.
	 */
	async function editTaskSourceRows(
		ids: string[],
		transform: (row: string) => string,
	) {
		await editTasks(ids, (_task, row) => transform(row));
	}

	/**
	 * EDIT path with the parsed task at hand: like `editTaskSourceRows`, but
	 * the transform may depend on the task's current state.
	 */
	async function editTasks(ids: string[], transform: (task: Task, row: string) => string) {
		const entriesByFile = collectTaskEntriesByFile(ids);
		notifyMissingTasks(
			ids.length,
			Array.from(entriesByFile.values()).reduce((sum, entries) => sum + entries.length, 0),
		);

		for (const [fileHandle, entries] of entriesByFile) {
			await transformSourceRows(
				vault,
				fileHandle,
				entries.map(({ task, metadata }) => ({
					rowIndex: metadata.rowIndex,
					transform: (row: string) => {
						if (row !== task.originalLine) throw new Error("Task changed in the source file. Refresh the board before updating it.");
						return transform(task, row);
					},
				})),
				prepareFileContentsForWrite,
			);
		}
	}

	/**
	 * The custom column a task is leaving. A done task leaves the column its
	 * kept metadata identifies, so the normal column-change rules still apply to it.
	 */
	function getSourceColumn(task: Task): ColumnTag | undefined {
		if (task.done) return task.taggedColumn;
		return task.column && task.column !== "archived" && task.column !== "done" && task.column !== "uncategorised"
			? task.column
			: undefined;
	}

	function getTodayFromCurrentDate(): Date {
		return localCalendarDay(getCurrentDate?.() ?? new Date());
	}

	function getColumnChangeOptions(
		task: Task,
		column: ColumnTag | DefaultColumns,
		noteTags: ReadonlySet<string> = task.noteTags,
	): ColumnChangeOptions {
		return {
			fromColumn: getSourceColumn(task),
			toColumn: column,
			columnDefinitions: getColumnDefinitions(),
			propertySchemaOption: getPropertySchemaOption(),
			doneStatusMarker: task.doneStatusMarker,
			wasDone: task.done,
			fromDoneTag: !task.done && task.column === "done",
			addCompletionDate: column === "done"
				? formatLocalDate(getCurrentDate?.() ?? new Date())
				: undefined,
			keepColumnTag: getKeepColumnTagOnCompletion(),
			noteTags,
			today: getTodayFromCurrentDate(),
		};
	}

	function applyColumnChangeToRow(
		task: Task,
		row: string,
		column: ColumnTag | DefaultColumns,
		noteTags: ReadonlySet<string> = task.noteTags,
	): string {
		const canWriteProperties = getPropertySchemaOption() !== PropertySchemaOption.None;
		const drop = task.parentColumn === undefined ? "move" : movedCardDrop(task.parentColumn, column, getColumnDefinitions(), canWriteProperties);
		if (drop === "refuse") return row;
		return changeColumnTransform(row, getColumnChangeOptions(task, drop === "reattach" ? "uncategorised" : column, noteTags));
	}

	function isPathInScope(path: string): boolean {
		return shouldIncludeFilePath(path, getFilenameFilter(), getExcludeFilter(), getBoardFolderPath());
	}

	type FileColumnDestination =
		| { kind: "not-file" }
		| { kind: "unavailable"; reason: string }
		| { kind: "file"; file: TFile; heading?: HeadingTarget };

	function resolveFileColumnDestination(column: ColumnTag | DefaultColumns): FileColumnDestination {
		if (column === "done" || column === "uncategorised") return { kind: "not-file" };
		const definition = getColumnDefinitions().find((candidate) => candidate.id === column);
		if (!definition || !usesFileMatching(definition)) return { kind: "not-file" };
		if (definition.matchHeading !== undefined && !isHeadingTarget(definition.matchHeading)) {
			return { kind: "unavailable", reason: "Repair this column's invalid Header destination in board settings." };
		}
		const matchFile = getColumnFile(definition);
		if (!matchFile) {
			return { kind: "unavailable", reason: `Column "${definition.label}" does not have a valid file path.` };
		}
		if (!isPathInScope(matchFile)) {
			return { kind: "unavailable", reason: `File "${matchFile}" is outside this board's scope.` };
		}
		const abstractFile = vault.getAbstractFileByPath(matchFile);
		if (!(abstractFile instanceof TFile)) {
			return { kind: "unavailable", reason: `File "${matchFile}" was not found.` };
		}
		return { kind: "file", file: abstractFile, heading: definition.matchHeading ?? undefined };
	}

	async function moveEntriesToFileLegacy(
		requested: Array<{ task: Task; metadata: Metadata }>,
		destinationFile: TFile,
		transformHeader: (task: Task, row: string, destinationNoteTags: ReadonlySet<string>) => string,
	) {
		if (!requested.length) return;
		const byFile = new Map<TFile, string[]>();
		for (const { metadata } of requested) {
			if (!byFile.has(metadata.fileHandle)) {
				byFile.set(metadata.fileHandle, await readFileRows(vault, metadata.fileHandle));
			}
		}
		const planned = requested.map((entry) => ({
			...entry,
			block: checkedTaskBlock(entry.task, byFile.get(entry.metadata.fileHandle)!, entry.metadata.rowIndex),
		}));
		const roots = planned.filter((entry) => !planned.some((other) => other !== entry
			&& other.metadata.fileHandle === entry.metadata.fileHandle
			&& other.block.start < entry.block.start
			&& other.block.end >= entry.block.end));
		const destinationContents = await vault.read(destinationFile);
		const destinationNoteTags = getInheritNoteTags() ? getNoteTagsFromContents(destinationContents) : EMPTY_NOTE_TAGS;
		let nextDestination = destinationContents;
		for (const root of roots) {
			const blockRows = byFile.get(root.metadata.fileHandle)!.slice(root.block.start, root.block.end);
			for (const entry of planned.filter((entry) => entry.metadata.fileHandle === root.metadata.fileHandle
				&& entry.block.start >= root.block.start && entry.block.end <= root.block.end)) {
				const index = entry.block.start - root.block.start;
				blockRows[index] = transformHeader(entry.task, blockRows[index]!, destinationNoteTags);
			}
			nextDestination = insertNewTask(nextDestination, blockRows.map((row) => removeContainerPrefix(row, root.block.indentation)).join("\n"));
		}
		await replaceSourceRanges(vault, destinationFile, [{ start: 0, end: destinationContents.length, expected: destinationContents, replacement: nextDestination }], prepareFileContentsForWrite);
		for (const [file, rows] of byFile) {
			const expected = serializeFileRows(rows);
			for (const root of roots.filter((entry) => entry.metadata.fileHandle === file).sort((a, b) => b.block.start - a.block.start)) {
				rows.splice(root.block.start, root.block.end - root.block.start);
			}
			await replaceSourceRanges(vault, file, [{ start: 0, end: expected.length, expected, replacement: serializeFileRows(rows) }], prepareFileContentsForWrite)
				.catch(() => { throw new Error("Source could not be removed after the move. The destination copy was kept; refresh before retrying."); });
		}
	}

	async function moveEntriesToFile(
		requested: Array<{ task: Task; metadata: Metadata }>, destinationFile: TFile,
		transformHeader: (task: Task, row: string, noteTags: ReadonlySet<string>) => string,
		heading?: HeadingTarget | null, targetColumn?: ColumnTag | DefaultColumns,
	) {
		if (!requested.length) return;
		const columns = getColumnDefinitions();
		const needsSections = heading !== undefined || columns.some(c => usesFileMatching(c) && c.matchHeading !== undefined
			&& (getColumnFile(c) === destinationFile.path || requested.some(e => e.task.path === getColumnFile(c))));
		if (!needsSections) {
			await moveEntriesToFileLegacy(requested, destinationFile, transformHeader);
			return;
		}
		if (!isPathInScope(destinationFile.path) || vault.getAbstractFileByPath(destinationFile.path) !== destinationFile) {
			throw new Error("The destination file is missing or outside this board's scope.");
		}
		const contentsByFile = new Map<TFile, string>();
		for (const file of new Set([destinationFile, ...requested.map(e => e.metadata.fileHandle)])) contentsByFile.set(file, await vault.read(file));
		const sourcesByFile = new Map([...contentsByFile].map(([file, contents]) => [file, flattenMarkdownSource(parseMarkdownSource(contents))]));
		const entries = requested.map(entry => {
			const contents = contentsByFile.get(entry.metadata.fileHandle)!;
			const source = sourcesByFile.get(entry.metadata.fileHandle)!.find(node => node.rowIndex === entry.metadata.rowIndex && node.listPrefix);
			if (!source || sourceLines(source.raw)[0] !== entry.task.originalLine
				|| (entry.task.source && sourceLines(source.raw).join("\n") !== sourceLines(entry.task.source.raw).join("\n"))
				|| (entry.task.node && !sameHeading(source.sectionHeading, entry.task.heading))) {
				throw new Error("Task or header changed in the source file. Refresh before moving it.");
			}
			return { ...entry, source, contents };
		});
		const roots = entries.filter(e => !entries.some(other => other !== e && other.metadata.fileHandle === e.metadata.fileHandle
			&& other.source.start < e.source.start && other.source.end >= e.source.end));
		const destinationContents = contentsByFile.get(destinationFile)!;
		const noteTags = getInheritNoteTags() ? getNoteTagsFromContents(destinationContents) : EMPTY_NOTE_TAGS;
		const changes = new Map<TFile, Array<{ start: number; end: number; replacement: string }>>();
		const addChange = (file: TFile, start: number, end: number, replacement: string) => {
			const edits = changes.get(file) ?? []; edits.push({ start, end, replacement }); changes.set(file, edits);
		};
		const incoming: Array<{ block: string; heading: HeadingTarget | null }> = [];
		for (const root of roots.sort((a, b) => a.task.path.localeCompare(b.task.path) || a.source.start - b.source.start)) {
			let block = root.source.raw;
			const selected = entries.filter(e => e.metadata.fileHandle === root.metadata.fileHandle && e.source.start >= root.source.start && e.source.end <= root.source.end);
			for (const entry of selected.sort((a, b) => b.source.start - a.source.start)) {
				const offset = entry.source.start - root.source.start;
				block = block.slice(0, offset) + transformHeader(entry.task, entry.task.originalLine, noteTags)
					+ block.slice(offset + entry.task.originalLine.length);
			}
			const sameFile = root.metadata.fileHandle === destinationFile;
			const row = sourceLines(block)[0]!;
			const resolves = (h: HeadingTarget | null | undefined) => !targetColumn || resolvesToColumn(row, destinationFile.path, h,
				targetColumn, columns, getPropertySchemaOption(), noteTags, root.task.doneStatusMarker, getTodayFromCurrentDate());
			const targetHeading = heading === undefined ? (sameFile && resolves(root.source.sectionHeading) ? root.source.sectionHeading ?? null : null) : heading;
			if (!resolves(targetHeading)) throw new Error("An earlier column matches this destination. Put specific section columns before whole-file columns or adjust the rules.");
			const retainsSection = sameFile && sameHeading(root.source.sectionHeading, targetHeading);
			if (root.task.parentColumn !== undefined && !retainsSection) throw new Error("Move the parent card instead: this section move would detach a nested task.");
			if (retainsSection) {
				if (block !== root.source.raw) addChange(destinationFile, root.source.start, root.source.end, block);
			} else {
				const followingEol = root.contents.slice(root.source.end).match(/^(?:\r\n|\n|\r)/)?.[0] ?? "";
				addChange(root.metadata.fileHandle, root.source.start, root.source.end + followingEol.length, "");
				incoming.push({ block: sourceLines(block).map(row => removeContainerPrefix(row, root.source.indentation)).join("\n"), heading: targetHeading });
			}
		}
		const applyChanges = (file: TFile) => {
			let result = contentsByFile.get(file)!;
			for (const edit of (changes.get(file) ?? []).sort((a,b) => b.start - a.start)) result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
			return result;
		};
		let nextDestination = applyChanges(destinationFile);
		for (const entry of incoming) nextDestination = insertIntoHeading(nextDestination, entry.block, entry.heading);
		await replaceSourceRanges(vault, destinationFile, [{ start: 0, end: destinationContents.length, expected: destinationContents, replacement: nextDestination }], prepareFileContentsForWrite, { preserveLineEndings: true, expectedContents: destinationContents });
		for (const [file, contents] of contentsByFile) {
			if (file === destinationFile || !changes.has(file)) continue;
			await replaceSourceRanges(vault, file, [{ start: 0, end: contents.length, expected: contents, replacement: applyChanges(file) }], prepareFileContentsForWrite, { preserveLineEndings: true, expectedContents: contents })
				.catch(() => { throw new Error("Source could not be removed after the move. The destination copy was kept; refresh before retrying."); });
		}
	}

	function columnsForSection(task: Task): boolean {
		return getColumnDefinitions().some(c => c.id === task.column && c.matchMode === "file" && c.matchHeading !== undefined);
	}

	async function editOrMoveForTargetColumn(
		ids: string[],
		targetColumn: ColumnTag | DefaultColumns | undefined,
		transformLine: (task: Task, row: string, noteTags: ReadonlySet<string>) => string,
		{ applyTransformAfterColumn = false }: { applyTransformAfterColumn?: boolean } = {},
	) {
		if (!targetColumn) {
			await editTasks(ids, (task, row) => transformLine(task, row, task.noteTags));
			return;
		}
		if (targetColumn !== "done" && targetColumn !== "uncategorised") {
			const targetDef = getColumnDefinitions().find((candidate) => candidate.id === targetColumn);
			if (targetDef && usesDateMatching(targetDef) && getPropertyWriteAdapter(getPropertySchemaOption()) === null) {
				new Notice(`Column "${targetDef.label}" requires a property schema (Tasks plugin or Dataview).`);
				return;
			}
		}
		const combine = (task: Task, row: string, noteTags: ReadonlySet<string>) =>
			applyTransformAfterColumn
				? transformLine(task, applyColumnChangeToRow(task, row, targetColumn, noteTags), noteTags)
				: applyColumnChangeToRow(task, transformLine(task, row, noteTags), targetColumn, noteTags);
		const fileDest = resolveFileColumnDestination(targetColumn);
		if (fileDest.kind === "unavailable") {
			new Notice(fileDest.reason);
			return;
		}
		if (fileDest.kind === "not-file") {
			const entries = [...new Set(ids)].map(getTaskWithMetadata).filter((e): e is { task: Task; metadata: Metadata } => !!e);
			const escaped = entries.filter(({ task }) => targetColumn !== "done" && task.parentColumn === undefined
				&& columnsForSection(task) && !resolvesToColumn(combine(task, task.originalLine, task.noteTags), task.path, task.heading,
					targetColumn, getColumnDefinitions(), getPropertySchemaOption(), task.noteTags, task.doneStatusMarker, getTodayFromCurrentDate()));
			const structuralFiles = new Set(escaped.map(e => e.metadata.fileHandle));
			for (const file of structuralFiles) {
				await moveEntriesToFile(entries.filter(e => e.metadata.fileHandle === file), file, combine, undefined, targetColumn);
			}
			await editTasks(entries.filter(e => !structuralFiles.has(e.metadata.fileHandle)).map(e => e.task.id), (task, row) => combine(task, row, task.noteTags));
			return;
		}

		const uniqueIds = [...new Set(ids)];
		const entries = uniqueIds
			.map(getTaskWithMetadata)
			.filter((entry): entry is { task: Task; metadata: Metadata } => !!entry);
		notifyMissingTasks(uniqueIds.length, entries.length);

		const columns = getColumnDefinitions();
		const canWriteProperties = getPropertySchemaOption() !== PropertySchemaOption.None;
		const allowedEntries = entries.filter(({ task }) =>
			task.parentColumn === undefined || movedCardDrop(task.parentColumn, targetColumn, columns, canWriteProperties) !== "refuse",
		);
		if (fileDest.heading !== undefined || columns.some(c => c.matchMode === "file" && c.matchHeading !== undefined
			&& (getColumnFile(c) === fileDest.file.path || allowedEntries.some(e => e.task.path === getColumnFile(c))))) {
			await moveEntriesToFile(allowedEntries, fileDest.file, combine, fileDest.heading, targetColumn);
			return;
		}
		const sameFileIds: string[] = [];
		const otherFileEntries: Array<{ task: Task; metadata: Metadata }> = [];
		for (const entry of allowedEntries) {
			if (entry.metadata.fileHandle.path === fileDest.file.path) {
				sameFileIds.push(entry.task.id);
			} else {
				otherFileEntries.push(entry);
			}
		}

		if (sameFileIds.length > 0) {
			await editTasks(sameFileIds, (task, row) => combine(task, row, task.noteTags));
		}
		if (otherFileEntries.length > 0) {
			await moveEntriesToFile(otherFileEntries, fileDest.file, (task, row, destinationNoteTags) =>
				combine(task, row, destinationNoteTags),
			);
		}
	}

	/**
	 * Every column change, completion included, goes through this one
	 * surgical transform (and moves task blocks when targeting a file column,
	 * SPEC 0073). A moved subtask card (SPEC 0070) rejoins its parent on its
	 * parent's column or Uncategorized, by losing the signal of the column it
	 * left, and is left alone on a column that can't place it.
	 */
	async function editTaskColumns(ids: string[], column: ColumnTag | DefaultColumns) {
		try {
			await editOrMoveForTargetColumn(ids, column, (_task, row) => row);
		} catch (error) {
			new Notice(`Could not move task: ${error instanceof Error ? error.message : String(error)}`);
			throw error;
		}
	}

	function changeTaskStatus(task: Task, row: string, status: string): string {
		const next = replaceStatusMarker(row, status);
		return updateCompletionDateForTransition(next, getPropertySchemaOption(),
			task.isSourceTaskLineComplete(row), task.isSourceTaskLineComplete(next), formatLocalDate(getCurrentDate?.() ?? new Date()));
	}

	/** Rewrites a task's line for a new status, by the path the status's role calls for. */
	function setStatusTransform(task: Task, row: string, status: string): string {
		switch (getStatusRole(status, task.statusRoleSettings)) {
			case "done":
				// Done to another done marker keeps the completion date.
				return task.done
					? replaceStatusMarker(row, status)
					: changeColumnTransform(row, { ...getColumnChangeOptions(task, "done"), doneStatusMarker: status });
			case "archive":
				return archiveTransform(row, { ...getArchiveOptions(task), archiveStatusMarker: status });
			default:
				return changeTaskStatus(task, row, status);
		}
	}

	/** Writes a subtask row's first line, keeping the rest of its block (continuations and nested rows). */
	async function writeSourceTaskRowLine(fileHandle: TFile, original: TreeItem, nextRow: string, changed: string) {
		if (original.source) {
			const source = original.source;
			await replaceSourceRanges(vault, fileHandle, [{ start: source.start, end: source.end, expected: source.raw,
				replacement: [nextRow, ...sourceLines(source.raw).slice(1)].join("\n") }], prepareFileContentsForWrite);
		} else {
			await transformSourceRows(vault, fileHandle, [{ rowIndex: original.rowIndex, transform: row => {
				if (row !== original.rawLine) throw new Error(`Subtask changed; refresh the board before ${changed}.`);
				return nextRow;
			} }], prepareFileContentsForWrite);
		}
	}

	/**
	 * SPEC 0070: a subtask row dropped on a board column takes that column's
	 * signal, which makes it a card there; on Done it is ticked and stays
	 * on its parent's card. Drops that can't move it do nothing.
	 */
	async function moveSourceRowToColumn(id: string, rowIndex: number, column: ColumnTag | DefaultColumns): Promise<void> {
		const entry = getTaskWithMetadata(id);
		if (!entry) throw new Error("Task is no longer on the board; refresh the board and try again.");
		const { task } = entry;
		const original = flattenTreeItems(task.sourceChildren).find(node => node.rowIndex === rowIndex);
		if (!original || original.kind !== "task") throw new Error(`Row ${rowIndex + 1} is not a subtask of this task; refresh the board and try again.`);
		if (!task.acceptsSubtaskRowDrop(rowIndex, column)) return;
		// The row rides in its card's column, so it leaves that column. A done
		// or cancelled row is reopened unless it goes to Done.
		const done = task.isSourceTaskStatusDone(original.status);
		const line = !done && task.isSourceTaskClosed(original) && column !== "done"
			? replaceStatusMarker(original.rawLine, " ")
			: original.rawLine;
		const nextRow = changeColumnTransform(line, { ...getColumnChangeOptions(task, column), wasDone: done });
		await writeSourceTaskRowLine(entry.metadata.fileHandle, original, nextRow, "moving it");
	}

	async function setSourceTaskStatus(id: string, rowIndex: number, status: string): Promise<void> {
		// Every no-op path throws a reason so the caller's notice reports it (SPEC 0056).
		const entry = getTaskWithMetadata(id);
		if (!entry) throw new Error("Task is no longer on the board; refresh the board and try again.");

		let nextRow = entry.task.setSourceTaskRowStatus(rowIndex, status);
		if (nextRow == null) throw new Error(`Row ${rowIndex + 1} is not a subtask of this task; refresh the board and try again.`);
		const original = flattenTreeItems(entry.task.sourceChildren).find(node => node.rowIndex === rowIndex);
		if (!original) throw new Error(`Row ${rowIndex + 1} is not a subtask of this task; refresh the board and try again.`);
		if (original.kind === "task") {
			if (entry.task.sourceTaskRowStatus(rowIndex) === status) return;
			nextRow = updateCompletionDateForTransition(nextRow, getPropertySchemaOption(),
				entry.task.isSourceTaskLineComplete(original.rawLine), entry.task.isSourceTaskLineComplete(nextRow),
				formatLocalDate(getCurrentDate?.() ?? new Date()));
		}

		await writeSourceTaskRowLine(entry.metadata.fileHandle, original, nextRow, "changing its status");
	}

	async function setTaskStatus(ids: string[], status: string) {
		const changing = ids.filter((id) => tasksByTaskId.get(id)?.displayStatus !== status);
		const archived = changing.filter((id) => {
			const task = tasksByTaskId.get(id);
			return task && getStatusRole(status, task.statusRoleSettings) === "archive";
		});
		const archivedFiles = [...collectTaskEntriesByFile(archived).keys()];
		await editTasks(changing, (task, row) => setStatusTransform(task, row, status));
		archivedFiles.forEach((file) => onArchiveWrite?.(file.path));
		const ignored = changing.some((id) => {
			const task = tasksByTaskId.get(id);
			return task && getStatusRole(status, task.statusRoleSettings) === "ignored";
		});
		if (ignored) new Notice(`[${status}] is ignored on this board, so the task is no longer shown.`);
	}

	function getArchiveOptions(task: Task): ArchiveOptions {
		return {
			fromColumn: getSourceColumn(task),
			columnDefinitions: getColumnDefinitions(),
			propertySchemaOption: getPropertySchemaOption(),
			doneStatusMarker: task.doneStatusMarker,
			wasDone: task.done,
			addCompletionDate: formatLocalDate(getCurrentDate?.() ?? new Date()),
			archiveStatusMarker: task.archiveStatusMarker,
			keepColumnTag: getKeepColumnTagOnCompletion(),
			noteTags: task.noteTags,
		};
	}

	function getTaskWithMetadata(id: string): { task: Task; metadata: Metadata } | null {
		const metadata = metadataByTaskId.get(id);
		const task = tasksByTaskId.get(id);
		return task && metadata ? { task, metadata } : null;
	}

	async function editableSource(task: Task, metadata: Metadata, rowIndex = metadata.rowIndex): Promise<MarkdownSource> {
		if (rowIndex === metadata.rowIndex && task.editableSource) return task.editableSource;
		const contents = await vault.read(metadata.fileHandle);
		const source = flattenMarkdownSource(parseMarkdownSource(contents)).find(source => source.rowIndex === rowIndex);
		if (!source || (rowIndex === metadata.rowIndex && sourceLines(source.raw)[0] !== task.originalLine)) {
			throw new Error("Task changed in the source file. Reopen the editor and try again.");
		}
		return editableMarkdownSource(source);
	}

	async function editTaskBlocks(
		ids: string[],
		mutateBlocks: (rows: string[], blocks: ReturnType<typeof coalesceTopLevelBlocks>) => boolean,
	) {
		const uniqueIds = [...new Set(ids)];
		const entriesByFile = collectTaskEntriesByFile(uniqueIds);
		notifyMissingTasks(
			uniqueIds.length,
			Array.from(entriesByFile.values()).reduce((sum, entries) => sum + entries.length, 0),
		);

		for (const [fileHandle, entries] of entriesByFile) {
			await processFileRows(
				vault,
				fileHandle,
				(rows) => mutateBlocks(rows, coalesceTopLevelBlocks(entries, rows)),
				prepareFileContentsForWrite,
			);
		}
	}

	async function deleteTasks(ids: string[]) {
		await editTaskBlocks(ids, (rows, blocks) => {
			if (blocks.length === 0) return false;
			for (const { block } of blocks) {
				rows.splice(block.start, block.end - block.start);
			}
			return true;
		});
	}

	async function duplicateTasks(ids: string[]) {
		await editTaskBlocks(ids, (rows, blocks) => {
			let changed = false;
			for (const { block } of blocks) {
				const sourceBlockRows = rows.slice(block.start, block.end);
				const originalLine = sourceBlockRows[0];
				if (!originalLine) continue;
				rows.splice(block.end, 0, createDuplicateLine(originalLine), ...sourceBlockRows.slice(1));
				changed = true;
			}
			return changed;
		});
	}

	return {
		async changeColumn(id, column) {
			await editTaskColumns([id], column);
		},

		async moveTasksToColumn(ids, column) {
			await editTaskColumns(ids, column);
		},

		moveSourceRowToColumn,

		...manualOrderActions,

		async applyQuickAction(ids, dates) {
			const quickAction = getQuickAction();
			const propertySchemaOption = getPropertySchemaOption();
			if (!quickAction || ids.length === 0) return;
			await editTasks(ids, (task, row) => {
				if (task.done) return row;
				return applyQuickActionTransform(row, {
					quickAction,
					propertySchemaOption,
					dates,
					noteTags: task.noteTags,
				});
			});
		},

		async markDone(id) {
			await editTaskColumns([id], "done");
		},

		async toggleDone(id) {
			const task = tasksByTaskId.get(id);
			if (!task) {
				notifyMissingTasks(1, 0);
				return;
			}
			await setTaskStatus([id], task.nextStatus(getStatusMarkerOrder()).status);
		},

		setTaskStatus,

		getSharedStatus(ids) {
			const statuses = new Set(ids.map((id) => tasksByTaskId.get(id)?.displayStatus));
			const [status] = statuses;
			return statuses.size === 1 ? status : undefined;
		},

		getStatusChoices(ids) {
			const tasks = ids.map((id) => tasksByTaskId.get(id)).filter((task): task is Task => !!task);
			const settings = getStatusChoiceSettings?.() ?? {
				...(tasks[0]?.statusRoleSettings ?? { doneStatusMarkers: "", cancelledStatusMarkers: "", ignoredStatusMarkers: "", replaceArchiveTagWithStatus: false, archiveStatusMarkers: "" }),
				statusMarkerOrder: getStatusMarkerOrder(),
				columnDefinitions: getColumnDefinitions(),
			};
			return getStatusChoices(settings, [...getKnownStatusMarkers?.() ?? [], ...tasks.map((task) => task.displayStatus)]);
		},

		async updateContent(id, content, propertyEdits = [], expectedSource) {
			const entry = getTaskWithMetadata(id);
			if (!entry) throw new Error("Task changed. Reopen the editor and try again.");
			const source = expectedSource ? editableMarkdownSource(expectedSource) : await editableSource(entry.task, entry.metadata);
			let replacement = content === markdownBody(source) ? source.raw : replaceMarkdownBody(source, content);
			if (propertyEdits.length) {
				const adapter = getPropertyWriteAdapter(getPropertySchemaOption());
				const lines = sourceLines(replacement);
				const trailing = lines[0]!.match(/[ \t]+$/)?.[0];
				if (adapter) lines[0] = applyPropertyEdits(adapter, lines[0]!, propertyEdits);
				if (trailing) lines[0] = lines[0]!.replace(/[ \t]*$/, trailing);
				replacement = lines.join("\n");
			}
			await replaceSourceRanges(vault, entry.metadata.fileHandle, [{ start: source.start, end: source.end, expected: source.raw, replacement }], prepareFileContentsForWrite);
		},

		async updateSourceBlockRow(id, rowIndex, content, expectedSource, bodyMode = false) {
			const entry = getTaskWithMetadata(id);
			if (!entry) throw new Error("Task changed. Reopen the editor and try again.");
			const node = flattenTreeItems(entry.task.sourceChildren).find(node => node.rowIndex === rowIndex);
			if (!node) throw new Error("Note changed. Reopen the editor and try again.");
			const source = editableMarkdownSource(expectedSource ?? node.source ?? await editableSource(entry.task, entry.metadata, rowIndex));
			let replacement = source.raw;
			// #253: body-mode content is the task body without its bullet/checkbox marker.
			if (bodyMode) {
				if (content !== markdownBody(source)) replacement = replaceMarkdownBody(source, content);
			} else if (content !== markdownBlock(source)) {
				replacement = replaceMarkdownBlock(source, content);
			}
			await replaceSourceRanges(vault, entry.metadata.fileHandle, [{ start: source.start, end: source.end, expected: source.raw, replacement }], prepareFileContentsForWrite);
		},

		async toggleSourceTaskStatus(id, rowIndex) {
			const entry = getTaskWithMetadata(id);
			if (!entry) throw new Error("Task is no longer on the board; refresh the board and try again.");
			const next = entry.task.nextSourceTaskRowStatus(rowIndex, getStatusMarkerOrder());
			if (next == null) throw new Error(`Row ${rowIndex + 1} is not a subtask of this task; refresh the board and try again.`);
			await setSourceTaskStatus(id, rowIndex, next);
		},

		setSourceTaskStatus,

		async addSourceBlockRow(id, rowIndex, location, kind) {
			const entry = getTaskWithMetadata(id);
			if (!entry) {
				return;
			}

			const { fileHandle } = entry.metadata;
			let insertedIndex: number | undefined;
			const wrote = await processFileRows(vault, fileHandle, (rows) => {
				const row = rows[rowIndex];
				if (row == null) {
					return false;
				}

				checkedTaskBlock(entry.task, rows, entry.metadata.rowIndex);
				const block = getNodeBlock(rows, rowIndex);
				let targetIndex = block.start;
				let indentation = block.indentation;

				if (location === "child") {
					// We append as a child, so we insert at the end of the block
					targetIndex = block.end;
					indentation = block.continuationPrefix;
				} else {
					// sibling: insert at the end of the block
					targetIndex = block.end;
				}

				// bullet style
				let bullet = "-";
				const bulletMatch = row.match(/^(\s*)([-*+])/);
				if (bulletMatch?.[2]) {
					bullet = bulletMatch[2];
				}

				const text = kind === "task" ? newSubtaskRowText : "New note";
				const newLine = kind === "task"
					? `${indentation}${bullet} [ ] ${text}`
					: `${indentation}${bullet} ${text}`;

				rows.splice(targetIndex, 0, newLine);
				insertedIndex = targetIndex;
				return true;
			}, prepareFileContentsForWrite);
			return wrote ? insertedIndex : undefined;
		},

		async deleteSourceBlockRow(id, rowIndex) {
			const entry = getTaskWithMetadata(id);
			if (!entry) {
				return;
			}

			const { fileHandle } = entry.metadata;
			await processFileRows(vault, fileHandle, (rows) => {
				checkedTaskBlock(entry.task, rows, entry.metadata.rowIndex);
				const block = getNodeBlock(rows, rowIndex);
				rows.splice(block.start, block.end - block.start);
				return true;
			}, prepareFileContentsForWrite);
		},

		async moveSourceBlockRow(id, draggedRowIndex, targetRowIndex, position, targetDepth) {
			const entry = getTaskWithMetadata(id);
			if (!entry) throw new Error("Task is no longer on the board; refresh the board and try again.");

			const { fileHandle } = entry.metadata;
			await processFileRows(vault, fileHandle, (rows) => {
				checkedTaskBlock(entry.task, rows, entry.metadata.rowIndex);
				const draggedBlock = getNodeBlock(rows, draggedRowIndex);
				const parentCardRow = rows[entry.task.rowIndex];
				if (parentCardRow == null) throw new Error("Task changed in the source file; refresh the board and try again.");
				const parentCardIndentation = parentCardRow.match(/^\s*/)?.[0] ?? "";
				const stepChar = detectIndentationStep(rows);

				const safeTargetDepth = Math.max(1, targetDepth);
				const newRootIndentation = parentCardIndentation + stepChar.repeat(safeTargetDepth);
				const blockRows = rows.slice(draggedBlock.start, draggedBlock.end).map((row) => {
					if (!row) return "";
					return newRootIndentation + removeContainerPrefix(row, draggedBlock.indentation);
				});

				const targetBlock = getNodeBlock(rows, targetRowIndex);
				if (targetBlock.start >= draggedBlock.start && targetBlock.start < draggedBlock.end) return false;
				let insertIndex = position === "before" ? targetBlock.start : targetBlock.end;

				// Remove dragged block
				rows.splice(draggedBlock.start, blockRows.length);

				// Adjust insertIndex
				if (draggedBlock.start < insertIndex) {
					insertIndex -= blockRows.length;
				}

				// Insert block
				rows.splice(insertIndex, 0, ...blockRows);
				return true;
			}, prepareFileContentsForWrite);
		},

		async applyPropertyEdits(id, edits) {
			if (edits.length === 0) return;
			await editTaskSourceRows([id], (row) => {
				const adapter = getPropertyWriteAdapter(getPropertySchemaOption());
				return adapter ? applyPropertyEdits(adapter, row, edits) : row;
			});
		},

		async archiveTasks(ids) {
			const files = [...collectTaskEntriesByFile(ids).keys()];
			await editTasks(ids, (task, row) => archiveTransform(row, getArchiveOptions(task)));
			files.forEach(file => onArchiveWrite?.(file.path));
		},

		async cancelTasks(ids) {
			await editTasks(ids, (task, row) => changeTaskStatus(task, row, task.cancelledStatusMarker));
		},

		async restoreTasks(ids) {
			await editTasks(ids, (task, row) => changeTaskStatus(task, row, " "));
		},

		async deleteTask(id) {
			await deleteTasks([id]);
		},

		deleteTasks,

		async updateSwimlaneText(ids, literal, literals, targetColumn) {
			await editOrMoveForTargetColumn(ids, targetColumn, (_task, row) => {
				const content = row.replace(/^\s*[-*+]\s+\[[^[\]]*\]\s/u, "");
				const old = literals.find((value) => findTextLiteralMatches(content, value).length > 0);
				return old ? replaceTextLiteral(row, old, literal) : literal ? addTextLiteral(row, literal) : row;
			});
		},

		async updateSwimlaneTag(ids, newTag, prefix, excludedTags, includeTags, targetColumn) {
			await editOrMoveForTargetColumn(ids, targetColumn, (task, row, noteTags) => {
				const oldTag = getTaskTagGroupValue(
					task,
					{ kind: "tag-prefix", prefix, includeTags },
					excludedTags,
				);
				return replacePlacementTags(row, oldTag ? [oldTag] : [], newTag ? [newTag] : [], noteTags);
			});
		},

		async updateSwimlaneProperty(ids, key, value, targetColumn) {
			const adapter = getPropertyWriteAdapter(getPropertySchemaOption());
			const transform = adapter ? createSwimlanePropertyTransform(adapter, key, value) : null;
			if (!transform && !targetColumn) return;

			// When writing the same date property a date column manages (either landing in a
			// compatible date range column or moving from a date column to Uncategorized), apply
			// the swimlane's exact date after the column change so the lane date wins.
			const columns = getColumnDefinitions();
			const targetDef = targetColumn && targetColumn !== "done" && targetColumn !== "uncategorised"
				? columns.find((candidate) => candidate.id === targetColumn)
				: undefined;
			const targetIsSameDateProp = !!targetDef && usesDateMatching(targetDef) && getColumnDateProperty(targetDef) === key;
			const leavingSameDatePropToUncategorized =
				targetColumn === "uncategorised"
				&& columns.some((candidate) => usesDateMatching(candidate) && getColumnDateProperty(candidate) === key);

			await editOrMoveForTargetColumn(
				ids,
				targetColumn,
				(_task, row) => (transform ? transform(row) : row),
				{ applyTransformAfterColumn: targetIsSameDateProp || leavingSameDatePropToUncategorized },
			);
		},

		async duplicateTask(id) {
			await duplicateTasks([id]);
		},

		duplicateTasks,

		async moveTasksToHeading(ids, destination, column) {
			const file = vault.getAbstractFileByPath(destination.filePath);
			if (!(file instanceof TFile) || !isPathInScope(file.path)) throw new Error("Destination file is missing or outside board scope.");
			const definition = getColumnDefinitions().find(c => c.id === column);
			if (definition && usesFileMatching(definition) && (getColumnFile(definition) !== file.path
				|| (definition.matchHeading !== undefined && !sameHeading(definition.matchHeading, destination.heading)))) throw new Error("The column and header group have conflicting destinations.");
			const entries = [...new Set(ids)].map(getTaskWithMetadata).filter((e): e is { task: Task; metadata: Metadata } => !!e);
			await moveEntriesToFile(entries, file, (task, row, noteTags) => applyColumnChangeToRow(task, row, column, noteTags), destination.heading, column);
		},

		async moveTasksToFile(ids, destinationFile, destinationColumn) {
			const definition = getColumnDefinitions().find(c => c.id === destinationColumn);
			if (definition && usesFileMatching(definition)) {
				if (getColumnFile(definition) !== destinationFile.path) throw new Error("The column and file group have conflicting destinations.");
				await editTaskColumns(ids, destinationColumn);
				return;
			}
			const columns = getColumnDefinitions();
			const requested = [...new Set(ids)]
				.map(getTaskWithMetadata)
				.filter((entry): entry is { task: Task; metadata: Metadata } => !!entry)
				.filter((entry) => entry.metadata.fileHandle.path !== destinationFile.path)
				.filter(({ task }) => task.parentColumn === undefined || movedCardDrop(task.parentColumn, destinationColumn, columns) !== "refuse");
			await moveEntriesToFile(requested, destinationFile, (task, row, destinationNoteTags) =>
				applyColumnChangeToRow(task, row, destinationColumn, destinationNoteTags),
				undefined, destinationColumn,
			);
		},

		isPathInScope,

		async viewFile(id, event) {
			const metadata = metadataByTaskId.get(id);

			if (!metadata) {
				new Notice("Could not open the task's file; the board may be out of sync.");
				return;
			}

			const { fileHandle, rowIndex } = metadata;

			const leaf = workspace.getLeaf(Keymap.isModEvent(event));
			await leaf.openFile(fileHandle);

			const editorView = workspace.getActiveViewOfType(MarkdownView);
			editorView?.editor.setCursor(rowIndex);
		},

		...creationActions,
	};
}

/**
 * Detects the indentation step used in a file: a tab when the first indented
 * row uses tabs, otherwise two spaces.
 */
function detectIndentationStep(rows: string[]): string {
	for (const row of rows) {
		if (!row) continue;
		const match = row.match(/^([ \t]+)[-*+]\s/);
		if (match?.[1]) {
			return match[1].includes("\t") ? "\t" : "  ";
		}
	}
	return "  ";
}

export function getNodeBlock(rows: string[], rowIndex: number): { start: number; end: number; indentation: string; continuationPrefix: string } {
	const rootRow = rows[rowIndex];
	if (rootRow == null) return { start: rowIndex, end: rowIndex, indentation: "", continuationPrefix: "" };

	const source = flattenMarkdownSource(parseMarkdownSource(rows.join("\n"))).find(source => source.rowIndex === rowIndex);
	if (!source) throw new Error("Markdown block changed; refresh the board before moving it.");
	return { start: source.rowIndex, end: source.endRowIndex, indentation: source.indentation, continuationPrefix: source.continuationPrefix };
}

function coalesceTopLevelBlocks(
	entries: Array<{ task: Task; metadata: Metadata }>,
	rows: string[],
) {
	const planned = entries
		.filter(({ metadata }) => metadata.rowIndex < rows.length)
		.map((entry) => ({
			...entry,
			block: checkedTaskBlock(entry.task, rows, entry.metadata.rowIndex),
		}));
	const roots = planned.filter(
		(entry) =>
			!planned.some(
				(other) =>
					other !== entry &&
					other.block.start < entry.block.start &&
					other.block.end >= entry.block.end,
			),
	);
	return roots.sort((a, b) => b.block.start - a.block.start);
}

function checkedTaskBlock(task: Task, rows: string[], rowIndex: number) {
	const block = getNodeBlock(rows, rowIndex);
	const actual = rows.slice(block.start, block.end).join("\n");
	if (rows[rowIndex] !== task.originalLine || (task.source && actual !== sourceLines(task.source.raw).join("\n"))) {
		throw new Error("Task changed in the source file. Refresh the board before moving or deleting it.");
	}
	return block;
}
