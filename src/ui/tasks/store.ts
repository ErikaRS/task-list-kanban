import { TFile, Vault, type EventRef, Workspace } from "obsidian";
import { getMarkerSettings, updateMapsFromFile, type Metadata } from "./tasks";
import { Task } from "./task";
import { get, writable, type Readable, type Writable } from "svelte/store";
import type { ColumnDefinition, ColumnPlacementTagTable } from "../columns/columns";
import { createTaskActions, type TaskActions } from "./actions";
import type { SettingValues } from "../settings/settings_store";
import { shouldIncludeFilePath } from "./scope";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import type { PrepareFileContentsForWrite } from "./source_line_editor";
import type { DailyNoteSource } from "./daily_note";

export function createTasksStore(
	vault: Vault,
	workspace: Workspace,
	registerEvent: (eventRef: EventRef) => void,
	columnDefinitionsStore: Readable<ColumnDefinition[]>,
	columnPlacementTagTableStore: Readable<ColumnPlacementTagTable>,
	getFilenameFilter: () => string[] | null,
	getExcludeFilter: () => string[] | null,
	getBoardFolderPath: () => string | null,
	settingsStore: Writable<SettingValues>,
	requestSave: () => void,
	prepareFileContentsForWrite?: PrepareFileContentsForWrite,
	onArchiveWrite?: (path: string) => void,
	getDailyNoteSource?: () => DailyNoteSource,
): {
	tasksStore: Writable<Task[]>;
	taskActions: TaskActions;
	initialise: () => void;
} {
	const tasksStore = writable<Task[]>([]);
	let timer: number | undefined;

	const tasksByTaskId = new Map<string, Task>();
	const metadataByTaskId = new Map<string, Metadata>();
	const taskIdsByFileHandle = new Map<TFile, Set<string>>();

	function publishTasks() {
		tasksStore.set(
			[...tasksByTaskId.values()].sort((a, b) => {
				if (a.path !== b.path) {
					return a.path.localeCompare(b.path);
				}
				return a.rowIndex - b.rowIndex;
			})
		);
	}

	function debounceSetTasks() {
		if (timer) {
			return;
		}

		timer = window.setTimeout(() => {
			timer = undefined;
			publishTasks();
		}, 50);
	}

	function publishTasksImmediately() {
		if (timer) {
			window.clearTimeout(timer);
			timer = undefined;
		}
		publishTasks();
	}

	function shouldHandle(file: TFile): boolean {
		return shouldIncludeFilePath(file.path, getFilenameFilter(), getExcludeFilter(), getBoardFolderPath());
	}

	function processFile(fileHandle: TFile) {
		updateMapsFromFile({
			fileHandle,
			tasksByTaskId,
			metadataByTaskId,
			taskIdsByFileHandle,
			vault,
			columnDefinitionsStore,
			columnPlacementTagTableStore,
			...getMarkerSettings(get(settingsStore)),
		}).then(
			() => {
				debounceSetTasks();
			},
			(error: unknown) => {
				console.error("Failed to process task file", error);
			},
		);
	}

	function initialise() {
		tasksByTaskId.clear();
		metadataByTaskId.clear();
		taskIdsByFileHandle.clear();
		publishTasksImmediately();

		for (const fileHandle of vault.getMarkdownFiles()) {
			if (!shouldHandle(fileHandle)) {
				continue;
			}

			processFile(fileHandle);
		}
	}

	registerEvent(
		vault.on("modify", (fileHandle) => {
			if (fileHandle instanceof TFile && shouldHandle(fileHandle)) {
				processFile(fileHandle);
			}
		})
	);

	registerEvent(
		vault.on("create", (fileHandle) => {
			if (fileHandle instanceof TFile && shouldHandle(fileHandle)) {
				processFile(fileHandle);
			}
		})
	);

	registerEvent(
		vault.on("delete", (fileHandle) => {
			if (fileHandle instanceof TFile) {
				const tasksToDelete = taskIdsByFileHandle.get(fileHandle);
				if (!tasksToDelete) return;

				for (const taskId of tasksToDelete) {
					tasksByTaskId.delete(taskId);
					metadataByTaskId.delete(taskId);
				}
				taskIdsByFileHandle.delete(fileHandle);
				debounceSetTasks();
			}
		})
	);

	registerEvent(
		vault.on("rename", (fileHandle) => {
			if (fileHandle instanceof TFile) {
				initialise();
			}
		})
	);

	const taskActions = createTaskActions({
		tasksByTaskId,
		metadataByTaskId,
		vault,
		workspace,
		getFilenameFilter,
		getExcludeFilter,
		getBoardFolderPath,
		getPlacementTagsForColumn: (column) => get(columnPlacementTagTableStore)[column] ?? [column],
		getColumnDefinitions: () => get(columnDefinitionsStore),
		getTaskInsertionSettings: () => get(settingsStore),
		getDefaultTaskFile: () => get(settingsStore).defaultTaskFile || null,
		getLastUsedTaskFile: () => get(settingsStore).lastUsedTaskFile || null,
		setLastUsedTaskFile: (path: string) => {
			settingsStore.update((s) => ({ ...s, lastUsedTaskFile: path }));
			requestSave();
		},
		getDailyNoteSource,
		getPropertySchemaOption: () => get(settingsStore).propertySchema ?? PropertySchemaOption.None,
		getStatusMarkerOrder: () => get(settingsStore).statusMarkerOrder ?? "",
		getStatusChoiceSettings: () => {
			const settings = get(settingsStore);
			return {
				...getMarkerSettings(settings),
				statusMarkerOrder: settings.statusMarkerOrder ?? "",
				columnDefinitions: get(columnDefinitionsStore),
				doneColumnName: settings.doneColumnName,
			};
		},
		getKeepColumnTagOnCompletion: () => get(settingsStore).keepColumnTagOnCompletion ?? false,
		getManualOrder: () => get(settingsStore).manualOrder ?? {},
		setManualOrder: (next) => {
			// Lightweight settings mutation: unlike the settings modal, this must not
			// re-initialise the tasks store (that would clobber the just-set order).
			settingsStore.update((s) => ({ ...s, manualOrder: next }));
			requestSave();
		},
		onArchiveWrite,
		prepareFileContentsForWrite,
	});

	return { tasksStore, taskActions, initialise };
}
