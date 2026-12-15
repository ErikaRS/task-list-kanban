import { TFile, Vault, type EventRef, Workspace } from "obsidian";
import { getMarkerSettings, updateMapsFromFile, type Metadata } from "./tasks";
import { Task } from "./task";
import { get, writable, type Readable, type Writable } from "svelte/store";
import type { ColumnData, ColumnDefinition } from "../columns/columns";
import { createTaskActions, type TaskActions } from "./actions";
import type { SettingValues } from "../settings/settings_store";
import { shouldIncludeFilePath } from "./scope";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { compareLocaleStrings } from "../../parsing/properties/comparators";
import type { PrepareFileContentsForWrite } from "./source_line_editor";
import type { DailyNoteSource } from "./daily_note";
import type { FileTaskForestCache } from "./file_forest_cache";

export function createTasksStore(
	vault: Vault,
	workspace: Workspace,
	registerEvent: (eventRef: EventRef) => void,
	columnDefinitionsStore: Readable<ColumnDefinition[]>,
	columnDataStore: Readable<ColumnData>,
	getFilenameFilter: () => string[] | null,
	getExcludeFilter: () => string[] | null,
	getBoardFolderPath: () => string | null,
	settingsStore: Writable<SettingValues>,
	requestSave: () => void,
	prepareFileContentsForWrite?: PrepareFileContentsForWrite,
	onArchiveWrite?: (path: string) => void,
	getDailyNoteSource?: () => DailyNoteSource,
	forestCache?: FileTaskForestCache,
): {
	tasksStore: Writable<Task[]>;
	tasksReadyStore: Readable<boolean>;
	taskActions: TaskActions;
	initialise: () => Promise<void>;
	knownStatusMarkers: () => Set<string>;
} {
	const tasksStore = writable<Task[]>([]);
	const tasksReadyStore = writable(false);
	let initialisationGeneration = 0;
	let timer: number | undefined;

	const tasksByTaskId = new Map<string, Task>();
	const metadataByTaskId = new Map<string, Metadata>();
	const taskIdsByFileHandle = new Map<TFile, Set<string>>();
	/** SPEC 0063: how often each status marker occurs on each file's task lines. */
	const statusMarkersByFileHandle = new Map<TFile, Map<string, number>>();

	/** Every status used on a task line in scope, read when the picker opens. */
	function knownStatusMarkers(): Set<string> {
		const markers = new Set<string>();
		for (const counts of statusMarkersByFileHandle.values()) {
			for (const [marker, count] of counts) if (count > 0) markers.add(marker);
		}
		return markers;
	}

	function publishTasks() {
		tasksStore.set(
			[...tasksByTaskId.values()].sort((a, b) => {
				if (a.path !== b.path) {
					return compareLocaleStrings(a.path, b.path);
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

	function removeTrackedFile(fileHandle: TFile): boolean {
		const hadMarkers = statusMarkersByFileHandle.delete(fileHandle);
		const tasksToDelete = taskIdsByFileHandle.get(fileHandle);
		if (!tasksToDelete) return hadMarkers;

		for (const taskId of tasksToDelete) {
			tasksByTaskId.delete(taskId);
			metadataByTaskId.delete(taskId);
		}
		taskIdsByFileHandle.delete(fileHandle);
		return true;
	}

	function processFile(fileHandle: TFile, { publish = true }: { publish?: boolean } = {}) {
		const generation = initialisationGeneration;
		return updateMapsFromFile({
			fileHandle,
			isCurrent: () => generation === initialisationGeneration,
			tasksByTaskId,
			metadataByTaskId,
			taskIdsByFileHandle,
			statusMarkersByFileHandle,
			vault,
			columnDefinitionsStore,
			forestCache,
			...getMarkerSettings(get(settingsStore)),
		}).then(
			(success) => {
				if (generation !== initialisationGeneration) return false;
				if (publish) debounceSetTasks();
				return success;
			},
			(error: unknown) => {
				console.error("Failed to process task file", error);
				return false;
			},
		);
	}

	async function initialise() {
		const generation = ++initialisationGeneration;
		tasksReadyStore.set(false);
		tasksByTaskId.clear();
		metadataByTaskId.clear();
		taskIdsByFileHandle.clear();
		statusMarkersByFileHandle.clear();
		publishTasksImmediately();

		const results = await Promise.all(
			vault.getMarkdownFiles()
				.filter(shouldHandle)
				.map((file) => processFile(file, { publish: false })),
		);
		if (generation !== initialisationGeneration) return;
		publishTasksImmediately();
		// Failed reads must not make saved view state look redundant.
		tasksReadyStore.set(results.every(Boolean));
	}

	registerEvent(
		vault.on("modify", (fileHandle) => {
			if (fileHandle instanceof TFile && shouldHandle(fileHandle)) {
				void processFile(fileHandle);
			}
		})
	);

	registerEvent(
		vault.on("create", (fileHandle) => {
			if (fileHandle instanceof TFile && shouldHandle(fileHandle)) {
				void processFile(fileHandle);
			}
		})
	);

	registerEvent(
		vault.on("delete", (fileHandle) => {
			if (fileHandle instanceof TFile && removeTrackedFile(fileHandle)) {
				debounceSetTasks();
			}
		})
	);

	registerEvent(
		vault.on("rename", (fileHandle, oldPath) => {
			if (!(fileHandle instanceof TFile)) return;
			const hadTracked = taskIdsByFileHandle.has(fileHandle) || statusMarkersByFileHandle.has(fileHandle);
			const inScopeNow = shouldHandle(fileHandle);
			const wasInScope = typeof oldPath === "string"
				? shouldIncludeFilePath(oldPath, getFilenameFilter(), getExcludeFilter(), getBoardFolderPath())
				: hadTracked;
			if (!hadTracked && !inScopeNow && !wasInScope) {
				return;
			}
			removeTrackedFile(fileHandle);
			if (inScopeNow) {
				void processFile(fileHandle);
			} else if (hadTracked) {
				debounceSetTasks();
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
		getPlacementTagsForColumn: (column) => get(columnDataStore).columnPlacementTagTable[column] ?? [column],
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
		getQuickAction: () => get(settingsStore).quickAction,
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
		getKnownStatusMarkers: knownStatusMarkers,
		getKeepColumnTagOnCompletion: () => get(settingsStore).keepColumnTagOnCompletion ?? false,
		getInheritNoteTags: () => get(settingsStore).inheritNoteTags ?? false,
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

	return { tasksStore, tasksReadyStore, taskActions, initialise, knownStatusMarkers };
}
