import { isHeadingTarget } from "../../parsing/headings";
import { App, Modal, Notice, Setting, TFile } from "obsidian";
import type { BoardIndexEntry } from "../boards/board_index";
import { createColumnData, type ColumnTag } from "../columns/columns";
import { getColumnFile, usesDateMatching } from "../columns/definitions";
import {
	parseKanbanPathScopeFromViewData,
	parseKanbanSettingsOverridesFromViewData,
	writeKanbanSettingsToViewData,
} from "../kanban_frontmatter";
import {
	inheritedSettingsFromGlobalSettings,
	type GlobalSettings,
} from "../settings/global_settings";
import {
	resolveSettings,
	ScopeOption,
	type SettingValues,
} from "../settings/settings_store";
import {
	getProtectedBoardFolderPath,
	resolveScopeFilter,
	shouldIncludeFilePath,
} from "./scope";
import { resolveDateTemplate, type PathScopeV2 } from "./path_scope";
import {
	createDailyNote,
	DAILY_NOTE_TARGET,
	getDailyNoteSource,
	resolveDailyNotePath,
	type DailyNoteSource,
} from "./daily_note";
import { insertIntoHeading } from "./heading_sections";
import { creationSection, insertedTaskHeading, resolvesToColumn } from "./heading_placement";
import { insertNewTask } from "./task_insertion";
import { buildNewTaskLine, type NewTaskColumn } from "./task_line_builder";
import { localCalendarDay } from "../filters/date_filter";
import { PropertySchemaOption } from "../../parsing/properties";

interface BoardOption {
	entry: BoardIndexEntry;
	file: TFile;
	settings: SettingValues;
	fileOptions: TFile[];
	pathScope?: PathScopeV2;
	dailyNoteSource: DailyNoteSource;
	isInScope: (path: string, now?: Date) => boolean;
}

interface ColumnOption {
	id: NewTaskColumn;
	label: string;
}

export async function openCreateCardModal(
	app: App,
	boards: BoardIndexEntry[],
	globalSettings: GlobalSettings,
	preferredBoardPath?: string,
): Promise<void> {
	const boardOptions = await loadBoardOptions(app, boards, globalSettings);
	if (boardOptions.length === 0) {
		new Notice("No kanban boards found.");
		return;
	}

	new CreateCardModal(app, boardOptions, preferredBoardPath).open();
}

async function loadBoardOptions(
	app: App,
	boards: BoardIndexEntry[],
	globalSettings: GlobalSettings,
): Promise<BoardOption[]> {
	const options: BoardOption[] = [];
	for (const entry of boards) {
		const file = app.vault.getAbstractFileByPath(entry.path);
		if (!(file instanceof TFile)) {
			continue;
		}
		const boardContents = await app.vault.cachedRead(file);
		const overrides = parseKanbanSettingsOverridesFromViewData(boardContents);
		let settings = resolveSettings(
			overrides,
			inheritedSettingsFromGlobalSettings(globalSettings),
		);
		const pathScope = parseKanbanPathScopeFromViewData(boardContents);
		if (pathScope?.active) {
			settings = { ...settings, scope: ScopeOption.SelectedPaths };
		}
		const boardFolderPath = file.parent?.path ?? null;
		const excludeFilter = (settings.excludePaths ?? []).length > 0
			? settings.excludePaths ?? []
			: null;
		// Dated Selected paths must resolve for the same day as the destination.
		const isInScope = (path: string, now = new Date()) =>
			shouldIncludeFilePath(
				path,
				resolveScopeFilter(settings.scope, settings.scopeFolders, boardFolderPath, pathScope, now),
				excludeFilter,
				getProtectedBoardFolderPath(settings.scope, boardFolderPath),
			);
		const fileOptions = app.vault
			.getMarkdownFiles()
			.filter((candidate) => isInScope(candidate.path))
			.sort((a, b) => a.path.localeCompare(b.path));
		const dailyNoteSource = getDailyNoteSource(app, settings.dailyNotePath ?? "");

		options.push({
			entry, file, settings, fileOptions, pathScope, dailyNoteSource, isInScope,
		});
	}
	return options;
}

class CreateCardModal extends Modal {
	private selectedBoardIndex = 0;
	private selectedColumn: NewTaskColumn;
	private selectedFilePath = "";
	private draftContent = "";
	private textAreaEl: HTMLTextAreaElement | null = null;
	private fileSelectEl: HTMLSelectElement | null = null;
	private submitButtonEl: HTMLButtonElement | null = null;

	constructor(
		app: App,
		private readonly boardOptions: BoardOption[],
		preferredBoardPath?: string,
	) {
		super(app);
		const preferredIndex = preferredBoardPath
			? this.boardOptions.findIndex((option) => option.entry.path === preferredBoardPath)
			: -1;
		this.selectedBoardIndex = preferredIndex >= 0 ? preferredIndex : 0;
		const initialBoard = this.boardOptions[this.selectedBoardIndex]!;
		this.selectedColumn = defaultColumnFor(initialBoard.settings);
		this.selectedFilePath = resolveInitialFileFor(initialBoard, this.selectedColumn);
	}

	onOpen() {
		this.modalEl.addClass("task-list-kanban-create-card-modal-container");
		this.contentEl.addClass("task-list-kanban-create-card-modal");
		this.render();
		window.requestAnimationFrame(() => this.textAreaEl?.focus());
	}

	onClose() {
		this.contentEl.empty();
	}

	private render() {
		this.contentEl.empty();
		this.contentEl.createEl("h2", { text: "Add card" });

		const contentSetting = new Setting(this.contentEl)
			.setName("Card text")
			.setClass("create-card-setting")
			.setClass("create-card-content-setting");
		this.textAreaEl = contentSetting.controlEl.createEl("textarea", {
			cls: "create-card-text",
			attr: { rows: "4" },
		});
		this.textAreaEl.value = this.draftContent;
		this.textAreaEl.addEventListener("input", () => {
			this.draftContent = this.textAreaEl?.value ?? "";
			this.updateSubmitState();
		});
		this.textAreaEl.addEventListener("keydown", (event) => {
			if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				void this.submit();
			}
		});

		this.createSelectField({
			label: "Board",
			options: this.boardOptions.map((option, index) => ({
				value: String(index),
				label: option.entry.name,
			})),
			value: String(this.selectedBoardIndex),
			onChange: (value) => {
				this.selectedBoardIndex = Number(value);
				const board = this.currentBoard();
				this.selectedColumn = defaultColumnFor(board.settings);
				this.selectedFilePath = resolveInitialFileFor(board, this.selectedColumn);
				this.render();
			},
		});

		this.createSelectField({
			label: "Column",
			options: columnOptionsFor(this.currentBoard().settings).map((option) => ({
				value: option.id,
				label: option.label,
			})),
			value: this.selectedColumn,
			onChange: (value) => {
				const previousLocked = columnFilePathFor(this.currentBoard(), this.selectedColumn);
				this.selectedColumn = value as NewTaskColumn;
				const nextLocked = columnFilePathFor(this.currentBoard(), this.selectedColumn);
				if (nextLocked !== undefined) {
					this.selectedFilePath = resolveInitialFileFor(this.currentBoard(), this.selectedColumn);
				} else if (previousLocked !== undefined || !this.selectedFilePath) {
					this.selectedFilePath = defaultFileFor(this.currentBoard());
				}
				this.syncFileSelect();
			},
		});

		this.fileSelectEl = this.createSelectField({
			label: "File",
			options: [],
			value: this.selectedFilePath,
			onChange: (value) => {
				this.selectedFilePath = value;
				this.updateSubmitState();
			},
		});
		this.syncFileSelect();

		const actions = this.contentEl.createDiv({ cls: "confirm-modal-actions" });
		const cancelButton = actions.createEl("button", { text: "Cancel" });
		cancelButton.addEventListener("click", () => this.close());
		this.submitButtonEl = actions.createEl("button", {
			text: "Add card",
			cls: "mod-cta",
		});
		this.submitButtonEl.addEventListener("click", () => void this.submit());
		this.updateSubmitState();
	}

	private createSelectField({
		label,
		options,
		value,
		onChange,
	}: {
		label: string;
		options: Array<{ value: string; label: string }>;
		value: string;
		onChange: (value: string) => void;
	}): HTMLSelectElement {
		const setting = new Setting(this.contentEl)
			.setName(label)
			.setClass("create-card-setting");
		const select = setting.controlEl.createEl("select", {
			cls: "create-card-select",
		});
		for (const option of options) {
			select.createEl("option", {
				text: option.label,
				value: option.value,
			});
		}
		select.value = value;
		select.addEventListener("change", () => onChange(select.value));
		return select;
	}

	private currentBoard(): BoardOption {
		return this.boardOptions[this.selectedBoardIndex] ?? this.boardOptions[0]!;
	}

	private syncFileSelect() {
		const select = this.fileSelectEl;
		const board = this.currentBoard();
		const lockedFile = columnFilePathFor(board, this.selectedColumn);
		if (select) {
			select.empty();
			if (lockedFile !== undefined) {
				const inScopeFile = board.fileOptions.find((file) => file.path === lockedFile);
				select.createEl("option", {
					value: inScopeFile ? inScopeFile.path : "",
					text: inScopeFile ? inScopeFile.path : `${lockedFile} (not found or outside scope)`,
				});
				select.disabled = true;
			} else {
				for (const option of fileSelectOptionsFor(this.app, board)) {
					select.createEl("option", {
						text: option.label,
						value: option.value,
					});
				}
				select.disabled = false;
			}
			select.value = this.selectedFilePath;
		}
		this.updateSubmitState();
	}

	private updateSubmitState() {
		if (!this.submitButtonEl) {
			return;
		}
		const board = this.currentBoard();
		this.submitButtonEl.disabled =
			(this.textAreaEl?.value.trim() ?? "") === "" ||
			!this.selectedFilePath ||
			fileSelectOptionsFor(this.app, board).length === 0 ||
			isUnavailableDateColumn(board, this.selectedColumn) || isInvalidHeaderColumn(board, this.selectedColumn);
	}

	private async submit() {
		const content = this.textAreaEl?.value ?? "";
		if (!content.trim()) {
			return;
		}
		const board = this.currentBoard();
		const now = new Date();
		const lockedFile = columnFilePathFor(board, this.selectedColumn);
		const dailyNotePath = lockedFile === undefined && this.selectedFilePath === DAILY_NOTE_TARGET
			? todaysDailyNotePath(board, now)
			: null;
		const targetFilePath = lockedFile ?? this.selectedFilePath;
		const targetFile = board.fileOptions.find(
			(file) => file.path === targetFilePath,
		);
		if (!targetFile && !dailyNotePath) {
			new Notice("Choose a file for the new card.");
			return;
		}

		if (isInvalidHeaderColumn(board, this.selectedColumn)) {
			new Notice("Repair this column's invalid header destination in board settings.");
			return;
		}
		if (lockedFile !== undefined && (this.app.vault.getAbstractFileByPath(lockedFile) !== targetFile || !board.isInScope(lockedFile, now))) {
			new Notice("The destination file is missing or outside board scope.");
			return;
		}
		const { columnPlacementTagTable } = createColumnData(board.settings.columns);
		const today = localCalendarDay(now);
		const definition = board.settings.columns.find(c => c.id === this.selectedColumn);
		const section = creationSection(definition, dailyNotePath ?? targetFile!.path);
		const taskLine = buildNewTaskLine({
			content,
			column: this.selectedColumn,
			columnDefinitions: board.settings.columns,
			getPlacementTagsForColumn: (column: ColumnTag) =>
				columnPlacementTagTable[column] ?? [column],
			propertySchemaOption: board.settings.propertySchema ?? PropertySchemaOption.None,
			filePath: dailyNotePath ?? targetFile!.path,
			heading: section ?? undefined,
			today,
		});
		const insert = (contents: string) => {
			if (section === undefined) {
				const result = insertNewTask(contents, taskLine, board.settings);
				if (definition?.matchMode === "file" && board.settings.columns.some(c => c.matchMode === "file" && c.matchFile === targetFile!.path && c.matchHeading !== undefined)
					&& !resolvesToColumn(taskLine.split(/\r\n|\n|\r/)[0]!, targetFile!.path, insertedTaskHeading(contents, result, targetFile!.path),
						this.selectedColumn, board.settings.columns, board.settings.propertySchema ?? PropertySchemaOption.None, undefined, board.settings.doneStatusMarkers ?? "xX", today)) {
					throw new Error("An earlier section column matches the insertion location.");
				}
				return result;
			}
			if (!resolvesToColumn(taskLine.split(/\r\n|\n|\r/)[0]!, targetFile!.path, section, this.selectedColumn, board.settings.columns,
				board.settings.propertySchema ?? PropertySchemaOption.None, undefined, board.settings.doneStatusMarkers ?? "xX", today)) {
				throw new Error("An earlier column matches this destination. Adjust the column order or rules.");
			}
			return insertIntoHeading(contents, taskLine, section, board.settings.newTaskPosition === "top");
		};
		const nextLastUsedTaskFile = dailyNotePath ? DAILY_NOTE_TARGET : targetFile!.path;
		const updateBoardOverrides = (contents: string) => {
			const currentOverrides = parseKanbanSettingsOverridesFromViewData(contents);
			const currentPathScope = parseKanbanPathScopeFromViewData(contents);
			return writeKanbanSettingsToViewData(
				contents,
				{ ...currentOverrides, lastUsedTaskFile: nextLastUsedTaskFile },
				currentPathScope,
			);
		};
		const processFile = async (target: TFile, transform: (contents: string) => string) => {
			if (this.app.vault.process) {
				await this.app.vault.process(target, transform);
			} else {
				const contents = await this.app.vault.read(target);
				await this.app.vault.modify(target, transform(contents));
			}
		};

		if (this.submitButtonEl) {
			this.submitButtonEl.disabled = true;
		}
		try {
			const { file, created } = dailyNotePath
				? await createDailyNote(
					this.app.vault,
					dailyNotePath,
					board.dailyNoteSource,
					now,
					(initialContents) => insert(initialContents),
				)
				: { file: targetFile!, created: false };
			if (!created) {
				await processFile(file, (contents) => {
					const nextContents = insert(contents);
					return file.path === board.file.path
						? updateBoardOverrides(nextContents)
						: nextContents;
				});
			}
			if (file.path !== board.file.path) {
				await processFile(board.file, updateBoardOverrides);
			}
			new Notice("Card added.");
			this.close();
		} catch (error) {
			console.error("Failed to add card from command", error);
			new Notice("Failed to add card.");
			if (this.submitButtonEl) {
				this.submitButtonEl.disabled = false;
			}
		}
	}
}

function columnOptionsFor(settings: SettingValues): ColumnOption[] {
	return [
		{ id: "uncategorised", label: settings.uncategorizedColumnName || "Uncategorized" },
		...settings.columns.map((column) => ({ id: column.id, label: column.label })),
		{ id: "done", label: settings.doneColumnName || "Done" },
	];
}

function defaultColumnFor(settings: SettingValues): NewTaskColumn {
	return settings.columns[0]?.id ?? "uncategorised";
}

function columnFilePathFor(board: BoardOption, column: NewTaskColumn): string | undefined {
	if (column === "uncategorised" || column === "done") return undefined;
	return getColumnFile(board.settings.columns.find((candidate) => candidate.id === column));
}

function isUnavailableDateColumn(board: BoardOption, column: NewTaskColumn): boolean {
	if (column === "uncategorised" || column === "done") return false;
	const definition = board.settings.columns.find((candidate) => candidate.id === column);
	return !!definition
		&& usesDateMatching(definition)
		&& (board.settings.propertySchema ?? PropertySchemaOption.None) === PropertySchemaOption.None;
}

function resolveInitialFileFor(board: BoardOption, column: NewTaskColumn): string {
	const lockedFile = columnFilePathFor(board, column);
	if (lockedFile !== undefined) {
		return board.fileOptions.some((file) => file.path === lockedFile) ? lockedFile : "";
	}
	return defaultFileFor(board);
}

/** Today's in-scope daily note path for a board, or null. */
function todaysDailyNotePath(board: BoardOption, now = new Date()): string | null {
	const path = resolveDailyNotePath(board.dailyNoteSource, now);
	return path && board.isInScope(path, now) ? path : null;
}

function fileSelectOptionsFor(app: App, board: BoardOption): Array<{ value: string; label: string }> {
	const options = board.fileOptions.map((file) => ({ value: file.path, label: file.path }));
	const dailyNotePath = todaysDailyNotePath(board);
	if (dailyNotePath) {
		const exists = app.vault.getAbstractFileByPath(dailyNotePath) instanceof TFile;
		options.unshift({
			value: DAILY_NOTE_TARGET,
			label: `Today's daily note — ${dailyNotePath}${exists ? "" : " (new)"}`,
		});
	}
	return options;
}

/** The File select's initial value: default, then last used, then the first file. */
function defaultFileFor(board: BoardOption): string {
	const preferredPaths = [
		board.settings.defaultTaskFile,
		board.settings.lastUsedTaskFile,
	].filter((path): path is string => !!path);
	for (const path of preferredPaths) {
		if (path === DAILY_NOTE_TARGET) {
			if (todaysDailyNotePath(board)) return DAILY_NOTE_TARGET;
			continue;
		}
		const resolvedPath = resolveDateTemplate(path);
		const file = board.fileOptions.find((candidate) => candidate.path === resolvedPath);
		if (file) {
			return file.path;
		}
	}
	return board.fileOptions[0]?.path ?? "";
}

function isInvalidHeaderColumn(board: BoardOption, column: NewTaskColumn): boolean {
	const definition = board.settings.columns.find(c => c.id === column);
	return definition?.matchMode === "file" && definition.matchHeading !== undefined && !isHeadingTarget(definition.matchHeading);
}
