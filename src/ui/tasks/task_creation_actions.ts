import type { HeadingDestination } from "../../parsing/headings";
import { insertIntoHeading } from "./heading_sections";
import { creationSection, insertedTaskHeading, resolvesToColumn } from "./heading_placement";
import { TFile, type Vault } from "obsidian";
import { getNoteTagsFromContents } from "../../parsing/tags/note_tags";
import { insertNewTask, type TaskInsertionSettings } from "./task_insertion";
import type { ColumnDefinition, ColumnTag } from "../columns/columns";
import { shouldIncludeFilePath } from "./scope";
import { resolveDateTemplate } from "./path_scope";
import {
	createDailyNote,
	DAILY_NOTE_TARGET,
	resolveDailyNotePath,
	type DailyNoteSource,
} from "./daily_note";
import type { EditablePropertyValues, PropertySchemaOption } from "../../parsing/properties";
import { showFilePickerMenu, type PinnedPickerEntry } from "../components/file_picker_menu";
import type { PrepareFileContentsForWrite } from "./source_line_editor";
import { buildNewTaskLine, type GroupProperty, type NewTaskColumn } from "./task_line_builder";
import { localCalendarDay } from "../filters/date_filter";

/**
 * Today's daily note as a new-task destination. `file` is null until the
 * note exists; the path is re-resolved when the task is written, so a draft
 * started before midnight lands in the new day's note.
 */
export type DailyNoteDestination = {
	kind: "dailyNote";
	path: string;
	file: TFile | null;
	source: DailyNoteSource;
};

/** Where a new task goes: a specific file, or Today's daily note. */
export type NewTaskTarget = TFile | DailyNoteDestination;

export function isDailyNoteDestination(target: NewTaskTarget): target is DailyNoteDestination {
	return (target as Partial<DailyNoteDestination>).kind === "dailyNote";
}

/** The resolved target plus whether it came from the Default task file. */
export type TaskDestination = { target: NewTaskTarget; isDefault: boolean };

type DailyNoteState =
	| { status: "ready"; path: string; file: TFile }
	| { status: "missing"; path: string }
	| { status: "outsideScope"; path: string };

export interface TaskCreationActionsDeps {
	vault: Vault;
	getFilenameFilter: () => string[] | null;
	getExcludeFilter: () => string[] | null;
	getBoardFolderPath: () => string | null;
	getPlacementTagsForColumn: (column: ColumnTag) => string[];
	getColumnDefinitions: () => ColumnDefinition[];
	getDefaultTaskFile: () => string | null;
	getLastUsedTaskFile: () => string | null;
	setLastUsedTaskFile: (path: string) => void;
	getDailyNoteSource: () => DailyNoteSource;
	getTaskInsertionSettings: () => TaskInsertionSettings;
	getPropertySchemaOption: () => PropertySchemaOption;
	getInheritNoteTags: () => boolean;
	getCurrentDate?: () => Date;
	prepareFileContentsForWrite?: PrepareFileContentsForWrite;
}

export function createTaskCreationActions({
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
}: TaskCreationActionsDeps) {
	function isInScope(path: string): boolean {
		return shouldIncludeFilePath(path, getFilenameFilter(), getExcludeFilter(), getBoardFolderPath());
	}

	/** Today's daily note, resolved now; null when no source is configured. */
	function getDailyNoteState(): DailyNoteState | null {
		const path = resolveDailyNotePath(getDailyNoteSource(), getCurrentDate?.());
		if (!path) return null;
		// Scope is checked first: an out-of-scope note is never offered,
		// whether or not it exists.
		if (!isInScope(path)) return { status: "outsideScope", path };
		const abstractFile = vault.getAbstractFileByPath(path);
		return abstractFile instanceof TFile
			? { status: "ready", path, file: abstractFile }
			: { status: "missing", path };
	}

	function dailyNoteDestination(path: string, file: TFile | null): DailyNoteDestination {
		return { kind: "dailyNote", path, file, source: getDailyNoteSource() };
	}

	/** A stored default / last-used value as a target; null when unusable. */
	function resolveTarget(value: string | null): NewTaskTarget | null {
		if (!value) return null;
		if (value === DAILY_NOTE_TARGET) {
			const dailyNote = getDailyNoteState();
			if (dailyNote?.status === "ready") return dailyNoteDestination(dailyNote.path, dailyNote.file);
			if (dailyNote?.status === "missing") return dailyNoteDestination(dailyNote.path, null);
			return null;
		}
		const resolvedPath = resolveDateTemplate(value, getCurrentDate?.());
		if (!resolvedPath) return null;
		const abstractFile = vault.getAbstractFileByPath(resolvedPath);
		if (!(abstractFile instanceof TFile)) return null;
		if (!isInScope(resolvedPath)) return null;
		return abstractFile;
	}

	function getTargetDestination(): TaskDestination | null {
		const fromDefault = resolveTarget(getDefaultTaskFile());
		if (fromDefault) return { target: fromDefault, isDefault: true };
		const fromLastUsed = resolveTarget(getLastUsedTaskFile());
		return fromLastUsed ? { target: fromLastUsed, isDefault: false } : null;
	}

	/** The file to write into, creating Today's daily note when needed. */
	async function prepareTarget(
		target: NewTaskTarget,
		buildNewNoteContents: (initialContents: string) => string,
	): Promise<{ file: TFile; written: boolean }> {
		if (!isDailyNoteDestination(target)) return { file: target, written: false };
		const dailyNote = getDailyNoteState();
		if (!dailyNote) throw new Error("Today's daily note isn't configured.");
		if (dailyNote.status === "outsideScope") {
			throw new Error(`Today's daily note (${dailyNote.path}) is outside the board's scope.`);
		}
		if (dailyNote.status === "ready") return { file: dailyNote.file, written: false };
		const { file, created } = await createDailyNote(
			vault,
			dailyNote.path,
			getDailyNoteSource(),
			getCurrentDate?.() ?? new Date(),
			buildNewNoteContents,
		);
		return { file, written: created };
	}

	function defaultFilePickerEntry(
		defaultTaskFilePath: string,
		onFileSelected: (file: TFile) => void,
	): PinnedPickerEntry {
		const resolvedPath = resolveDateTemplate(defaultTaskFilePath, getCurrentDate?.());
		if (!resolvedPath) return { title: `★ ${defaultTaskFilePath} (not found)` };
		const abstractFile = vault.getAbstractFileByPath(resolvedPath);
		if (!(abstractFile instanceof TFile)) return { title: `★ ${resolvedPath} (not found)` };
		if (!isInScope(resolvedPath)) return { title: `★ ${resolvedPath} (outside scope)` };
		return { title: `★ ${abstractFile.path}`, onSelect: () => onFileSelected(abstractFile) };
	}

	function dailyNotePickerEntry(
		dailyNote: DailyNoteState | null,
		isDefault: boolean,
		onSelected: (target: DailyNoteDestination) => void,
	): PinnedPickerEntry {
		const label = `${isDefault ? "★" : "📅"} Today's daily note`;
		switch (dailyNote?.status) {
			case undefined:
				return { title: `${label} (not configured)` };
			case "outsideScope":
				return { title: `${label} (outside scope)` };
			case "missing": {
				const target = dailyNoteDestination(dailyNote.path, null);
				return { title: `${label} — ${dailyNote.path} (new)`, onSelect: () => onSelected(target) };
			}
			case "ready": {
				const target = dailyNoteDestination(dailyNote.path, dailyNote.file);
				return { title: `${label} — ${dailyNote.path}`, onSelect: () => onSelected(target) };
			}
		}
	}

	return {
		getTargetDestination,

		pickFileForNewTask(
			_column: NewTaskColumn,
			e: MouseEvent | KeyboardEvent,
			onTargetSelected: (target: NewTaskTarget) => void,
			forceShowPicker = false,
		) {
			if (!forceShowPicker) {
				const destination = getTargetDestination();
				if (destination) {
					onTargetSelected(destination.target);
					return;
				}
			}

			// Wrap onTargetSelected to persist last-used file when picking through the menu
			const onFileSelectedWithPersist = (file: TFile) => {
				setLastUsedTaskFile(file.path);
				onTargetSelected(file);
			};

			const files = vault
				.getMarkdownFiles()
				.filter((file) => isInScope(file.path))
				.sort((a, b) => a.path.localeCompare(b.path));

			const target = e.target as HTMLButtonElement | undefined;
			if (!target) {
				return;
			}

			const boundingRect = target.getBoundingClientRect();
			const y = boundingRect.top + boundingRect.height / 2;
			const x = boundingRect.left + boundingRect.width / 2;

			// Pinned rows: the default (★) first, then Today's daily note
			// when it isn't already the default.
			const defaultTaskFilePath = getDefaultTaskFile();
			const defaultIsDailyNote = defaultTaskFilePath === DAILY_NOTE_TARGET;
			const dailyNote = getDailyNoteState();
			const onDailyNoteSelected = (selectedTarget: DailyNoteDestination) => {
				setLastUsedTaskFile(DAILY_NOTE_TARGET);
				onTargetSelected(selectedTarget);
			};
			const pinnedEntries: PinnedPickerEntry[] = [];
			if (defaultTaskFilePath && !defaultIsDailyNote) {
				pinnedEntries.push(defaultFilePickerEntry(defaultTaskFilePath, onFileSelectedWithPersist));
			}
			if (dailyNote || defaultIsDailyNote) {
				pinnedEntries.push(dailyNotePickerEntry(dailyNote, defaultIsDailyNote, onDailyNoteSelected));
			}

			showFilePickerMenu({
				files,
				position: { x, y },
				pinnedEntries,
				onFileSelected: onFileSelectedWithPersist,
			});
		},

		async createTask(
			target: NewTaskTarget,
			content: string,
			column: NewTaskColumn,
			additionalTags: string[] = [],
			propertyValues: Partial<EditablePropertyValues> = {},
			groupProperty: GroupProperty | null = null,
			additionalText: string[] = [],
			headingDestination?: HeadingDestination,
		) {
			const definition = getColumnDefinitions().find(c => c.id === column);
			if ((definition?.matchMode === "file" || headingDestination) && (isDailyNoteDestination(target)
				|| vault.getAbstractFileByPath(target.path) !== target || !isInScope(target.path))) {
				throw new Error("Destination file is missing or outside board scope.");
			}
			const insert = (contents: string, filePath: string) => {
				const section = creationSection(definition, filePath, headingDestination);
				const noteTags = getInheritNoteTags() ? getNoteTagsFromContents(contents) : undefined;
				const today = localCalendarDay(getCurrentDate?.() ?? new Date());
				const taskLine = buildNewTaskLine({
					content,
					column,
					columnDefinitions: getColumnDefinitions(),
					getPlacementTagsForColumn,
					propertySchemaOption: getPropertySchemaOption(),
					additionalTags,
					propertyValues,
					groupProperty,
					additionalText,
					noteTags,
					filePath,
					heading: section ?? undefined,
					today,
				});
				if (section !== undefined) {
					if (!resolvesToColumn(taskLine.split(/\r\n|\n|\r/)[0]!, filePath, section, column, getColumnDefinitions(), getPropertySchemaOption(), noteTags, "xX", today)) {
						throw new Error("An earlier column matches this destination. Adjust the column order or rules.");
					}
					return insertIntoHeading(contents, taskLine, section, getTaskInsertionSettings().newTaskPosition === "top");
				}
				const result = insertNewTask(contents, taskLine, getTaskInsertionSettings());
				if (definition?.matchMode === "file" && getColumnDefinitions().some(c => c.matchMode === "file" && c.matchHeading !== undefined && c.matchFile === filePath)
					&& !resolvesToColumn(taskLine.split(/\r\n|\n|\r/)[0]!, filePath, insertedTaskHeading(contents, result, filePath), column,
						getColumnDefinitions(), getPropertySchemaOption(), noteTags, "xX", today)) {
					throw new Error("An earlier section column matches the insertion location. Adjust the column order or insertion heading.");
				}
				return result;
			};

			// A new daily note is written once, with the task already in it.
			const { file, written } = await prepareTarget(target, (contents) => insert(contents, target.path));
			if (written) return;

			const apply = (contents: string) => {
				const nextContents = insert(contents, file.path);
				return prepareFileContentsForWrite
					? prepareFileContentsForWrite(file, nextContents)
					: nextContents;
			};
			if (vault.process) {
				await vault.process(file, apply);
			} else {
				const contents = await vault.read(file);
				await vault.modify(file, apply(contents));
			}
		},
	};
}
