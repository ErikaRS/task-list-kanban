import { Notice, TextFileView, WorkspaceLeaf, type TFile } from "obsidian";
import { mount, unmount } from "svelte";

import Main from "./main.svelte";
import { SettingsModal, type SettingsSubmitOptions } from "./settings/settings";
import {
	createSettingsStore,
	ScopeOption,
	type BoardSettingsStore,
	type SavedView,
	type SettingValues,
} from "./settings/settings_store";
import { getProtectedBoardFolderPath, resolveScopeFilter } from "./tasks/scope";
import { get, writable, type Readable, type Writable } from "svelte/store";
import type { BoardIndexEntry } from "./boards/board_index";
import type { BoardListSettings, BoardRailSettings } from "./settings/global_settings";
import type { BoardTaskCounts } from "./dashboard/board_stats";
import { ArchivePageReader } from "./tasks/archive_reader";
import { getMarkerSettings } from "./tasks/tasks";
import { shouldIncludeFilePath } from "./tasks/scope";
import { createTasksStore } from "./tasks/store";
import { hasDateColumns } from "./columns/definitions";
import { createTodayStore } from "./filters/today_store";
import type { FileTaskForestCache } from "./tasks/file_forest_cache";
import { getDailyNoteSource } from "./tasks/daily_note";
import type { Task } from "./tasks/task";
import type { TaskActions } from "./tasks/actions";
import {
	parseKanbanPathScopeFromViewData,
	parseKanbanSettingsOverridesFromViewData,
	writeKanbanSettingsToViewData,
} from "./kanban_frontmatter";
import {
	pathScopeHasDateTemplate,
	setPathScopeActive,
	type PathScopeV2,
} from "./tasks/path_scope";
import {
	createColumnStores,
	type ColumnData,
	type ColumnDefinition,
} from "./columns/columns";
import { applyChangedColumnTagUpdates } from "./settings/column_rename_migration";
import { PARSE_SETTING_KEYS } from "./settings/setting_descriptors";
import type { SubtaskDeleteConfirmationForBoard } from "./settings/subtask_delete_confirmation";

export const KANBAN_VIEW_NAME = "kanban-view";

type MainComponent = Main & {
	openCurrentBoardSettings: () => Promise<boolean>;
	hasVisibleSelectedCards: () => boolean;
	markSelectedCardsDone: () => Promise<boolean>;
	archiveSelectedCards: () => Promise<boolean>;
	cancelSelectedCards: () => Promise<boolean>;
	duplicateSelectedCards: () => Promise<boolean>;
	deleteSelectedCardsCommand: () => Promise<boolean>;
	hasReschedulableOverdueTasks: () => boolean;
	rescheduleOverdueTasks: () => boolean;
};

export interface KanbanPluginHost {
	readonly inheritedSettingsStore?: Readable<Partial<SettingValues>>;
	readonly globalViewsStore?: Readable<SavedView[]>;
	readonly boardIndexStore?: Readable<BoardIndexEntry[]>;
	readonly boardListSettingsStore?: Readable<BoardListSettings | undefined>;
	readonly onSetBoardHidden?: (path: string, hidden: boolean) => void;
	readonly onReorderBoards?: (orderedPaths: string[]) => void;
	readonly boardCountsStore?: Readable<ReadonlyMap<string, BoardTaskCounts>>;
	readonly onRequestBoardCounts?: (paths: string[]) => void;
	readonly lastOpenedStore?: Readable<Record<string, number>>;
	readonly onBoardOpened?: (path: string) => void;
	readonly boardRailSettingsStore?: Readable<BoardRailSettings | undefined>;
	readonly onSetRailWidth?: (width: number) => void;
	readonly onCreateBoardFromDashboard?: (view: KanbanView) => Promise<boolean>;
	readonly onDeleteBoardFromDashboard?: (path: string) => Promise<boolean>;
	readonly subtaskDeleteConfirmation?: SubtaskDeleteConfirmationForBoard;
	readonly forestCache?: FileTaskForestCache;
}

export class KanbanView extends TextFileView {
	private archiveReader: ArchivePageReader;
	private readonly settingsStore: BoardSettingsStore;
	private readonly destroySettingsStore: () => void;

	private readonly columnDefinitionsStore: Readable<ColumnDefinition[]>;
	private readonly columnDataStore: Readable<ColumnData>;

	private filenameFilter: string[] | null = null;
	private excludeFilter: string[] | null = null;
	private boardFolderPath: string | null = null;
	private scopeBoardFolderPath: string | null = null;
	private pathScope: PathScopeV2 | undefined;
	private midnightRefreshUnsubscribe: (() => void) | null = null;
	private readonly currentPathStore = writable<string | null>(null);
	// Transient by design (SPEC 0033): the dashboard never reopens itself
	// after a reload or board switch.
	private readonly dashboardOpenStore = writable(false);

	private readonly tasksStore: Writable<Task[]>;
	private readonly tasksReadyStore: Readable<boolean>;
	private readonly taskActions: TaskActions;
	private readonly initialiseTasksStore: () => void;
	private readonly pendingSelfTaskFileWrites: string[] = [];

	component: MainComponent | undefined;
	icon = "kanban-square";

	constructor(
		leaf: WorkspaceLeaf,
		private readonly host: KanbanPluginHost = {},
	) {
		super(leaf);

		this.settingsStore = createSettingsStore(host.inheritedSettingsStore);
		this.destroySettingsStore = this.settingsStore.subscribe((settings) => {
			this.updateScopeFilters(settings);
		});

		const { columnDefinitions, columnData } = createColumnStores(this.settingsStore);
		this.columnDefinitionsStore = columnDefinitions;
		this.columnDataStore = columnData;

		this.archiveReader = new ArchivePageReader(this.app.vault, () => {
			const markers = getMarkerSettings(get(this.settingsStore));
			return {
				context: { ...markers, columnDefinitions: get(this.columnDefinitionsStore) },
				excludedTaskTags: markers.excludedTaskTags,
				nested: markers.treatNestedTasksAsSubtasks,
				includes: path => shouldIncludeFilePath(path, this.filenameFilter, this.excludeFilter, this.scopeBoardFolderPath),
			};
		}, (file, content) => this.prepareTaskWriteContent(file, content), host.forestCache);

		const { tasksStore, tasksReadyStore, taskActions, initialise } = createTasksStore(
			this.app.vault,
			this.app.workspace,
			this.registerEvent.bind(this),
			this.columnDefinitionsStore,
			this.columnDataStore,
			() => this.filenameFilter,
			() => this.excludeFilter,
			() => this.scopeBoardFolderPath,
			this.settingsStore,
			() => this.requestSave(),
			(fileHandle, nextContent) => this.prepareTaskWriteContent(fileHandle, nextContent),
			path => this.archiveReader.invalidate(path),
			() => getDailyNoteSource(this.app, get(this.settingsStore).dailyNotePath ?? ""),
			host.forestCache,
		);

		this.tasksStore = tasksStore;
		this.tasksReadyStore = tasksReadyStore;
		this.taskActions = taskActions;
		this.initialiseTasksStore = () => { void initialise(); };
	}

	private updateScopeFilters(settings: SettingValues) {
		const previousScope = JSON.stringify([this.filenameFilter, this.excludeFilter, this.scopeBoardFolderPath]);
		this.boardFolderPath = this.file?.parent?.path ?? null;
		this.filenameFilter = resolveScopeFilter(
			settings.scope,
			settings.scopeFolders,
			this.boardFolderPath,
			this.pathScope,
		);
		this.scopeBoardFolderPath = getProtectedBoardFolderPath(
			settings.scope,
			this.boardFolderPath,
		);

		const excludePaths = settings.excludePaths ?? [];
		this.excludeFilter = excludePaths.length > 0 ? excludePaths : null;
		if (previousScope !== JSON.stringify([this.filenameFilter, this.excludeFilter, this.scopeBoardFolderPath]))
			this.archiveReader?.invalidate();
	}

	private async onLocalSettingsChange(
		newSettings: SettingValues,
		options: SettingsSubmitOptions,
		pathScope?: PathScopeV2,
	) {
		const previousSettings = structuredClone(get(this.settingsStore));
		const previousPathScopeJson = JSON.stringify(this.pathScope);
		try {
			await applyChangedColumnTagUpdates({
				vault: this.app.vault,
				oldSettings: previousSettings,
				newSettings,
				boardFolderPath: this.file?.parent?.path ?? null,
				pathScope: this.pathScope,
				updateChoices: options.updateExistingTaskTagsByColumnId,
			});
		} catch (error) {
			console.error("Failed to update changed column task tags", error);
			new Notice("Failed to update existing task tags for changed columns.");
			return;
		}

		if (newSettings.scope === ScopeOption.SelectedPaths) {
			this.pathScope = pathScope
				? setPathScopeActive(pathScope, true, "selectedFolders", pathScope.paths) ?? pathScope
				: undefined;
		} else if (pathScope) {
			this.pathScope = setPathScopeActive(
				pathScope,
				false,
				newSettings.scope,
				newSettings.scopeFolders ?? [],
			) ?? undefined;
		} else {
			this.pathScope = undefined;
		}
		this.settingsStore.set(newSettings);
		// Pin/reset decisions from the modal come after the value write:
		// set() only records overrides for value-*changing* writes, so
		// pinning at the inherited value and shedding an override both need
		// the explicit lifecycle calls.
		if (options.pinnedSettingKeys.length > 0) {
			this.settingsStore.pinOverrides(options.pinnedSettingKeys);
		}
		if (options.clearedSettingKeys.length > 0) {
			this.settingsStore.clearOverrides(options.clearedSettingKeys);
		}
		const resolvedSettings = get(this.settingsStore);
		const parseSettingsChanged =
			JSON.stringify(this.pathScope) !== previousPathScopeJson ||
			PARSE_SETTING_KEYS.some(
				(key) => JSON.stringify(previousSettings[key]) !== JSON.stringify(resolvedSettings[key]),
			);
		if (parseSettingsChanged) {
			this.initialiseTasksStore();
		}
		this.scheduleScopeRefresh();
		this.requestSave();
	}

	private openSettingsModal(): Promise<void> {
		const settingsModal = new SettingsModal(
			this.app,
			structuredClone(get(this.settingsStore)),
			(newSettings, options, pathScope) => this.onLocalSettingsChange(newSettings, options, pathScope),
			this.file?.parent?.path ?? null,
			{
				overrideContext: {
					overriddenKeys: Object.keys(
						this.settingsStore.getOverrides(),
					) as (keyof SettingValues)[],
					baseSettings: this.settingsStore.getBaseSettings(),
				},
			},
			this.pathScope,
		);

		const originalOnClose = settingsModal.onClose.bind(settingsModal);
		settingsModal.open();
		return new Promise((resolve) => {
			settingsModal.onClose = () => {
				originalOnClose();
				resolve();
			};
		});
	}

	// In-leaf board switching (SPEC 0032). Setting the view state straight
	// to the kanban type skips the markdown-view detour `openFile` would
	// take; the unload of the current file flushes any pending save first.
	async openBoard(path: string): Promise<void> {
		if (path === this.file?.path) {
			return;
		}
		await this.leaf.setViewState({
			type: KANBAN_VIEW_NAME,
			state: { file: path },
			active: true,
		});
	}

	// The "Show board dashboard" command's entry point; the button in the
	// board chrome flips the same store.
	toggleDashboard(): void {
		this.dashboardOpenStore.update((open) => !open);
	}

	openCurrentBoardSettings(): void {
		void this.component?.openCurrentBoardSettings();
	}

	hasVisibleSelectedCards(): boolean {
		return this.component?.hasVisibleSelectedCards() ?? false;
	}

	hasReschedulableOverdueTasks(): boolean {
		return this.component?.hasReschedulableOverdueTasks() ?? false;
	}

	rescheduleOverdueTasks(): void {
		this.component?.rescheduleOverdueTasks();
	}

	markSelectedCardsDone(): void {
		void this.component?.markSelectedCardsDone();
	}

	archiveSelectedCards(): void {
		void this.component?.archiveSelectedCards();
	}

	cancelSelectedCards(): void {
		void this.component?.cancelSelectedCards();
	}

	duplicateSelectedCards(): void {
		void this.component?.duplicateSelectedCards();
	}

	deleteSelectedCards(): void {
		void this.component?.deleteSelectedCardsCommand();
	}

	getViewType() {
		return KANBAN_VIEW_NAME;
	}

	getViewData(): string {
		return writeKanbanSettingsToViewData(this.data, this.settingsStore.getOverrides(), this.pathScope);
	}

	getResolvedSettingsSnapshot(): SettingValues {
		return structuredClone(get(this.settingsStore));
	}

	getSettingsOverridesSnapshot(): Partial<SettingValues> {
		return structuredClone(this.settingsStore.getOverrides());
	}

	// The escape hatch for legacy fully-materialized boards (SPEC 0030
	// Part A): sheds every override that matches what the board would
	// inherit anyway, so those fields start following the defaults again.
	pruneSettingsMatchingDefaults(): void {
		const prunedKeys = this.settingsStore.pruneOverridesMatchingDefaults();
		if (prunedKeys.length === 0) {
			new Notice("No board settings match the defaults.");
			return;
		}
		this.requestSave();
		new Notice(
			`Pruned ${prunedKeys.length} board setting${prunedKeys.length === 1 ? "" : "s"} matching the defaults.`,
		);
	}

	// Fires once per file this view loads (initial open and in-leaf board
	// switches alike) — unlike setViewData, never on external edits — so it
	// is the "board opened" moment for the dashboard's last-opened stamps
	// (SPEC 0033 Phase 3c).
	async onLoadFile(file: TFile): Promise<void> {
		await super.onLoadFile(file);
		this.host.onBoardOpened?.(file.path);
	}

	// Renaming the open board keeps this view; only the path store needs to
	// follow so the active tab highlight does too.
	async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		this.currentPathStore.set(file.path);
	}

	setViewData(data: string, clear?: boolean): void {
		this.data = data;
		this.currentPathStore.set(this.file?.path ?? null);

		const selfWriteIndex = this.pendingSelfTaskFileWrites.indexOf(data);
		if (selfWriteIndex !== -1) {
			this.pendingSelfTaskFileWrites.splice(selfWriteIndex, 1);
			return;
		}

		this.pathScope = parseKanbanPathScopeFromViewData(data);
		const overrides = parseKanbanSettingsOverridesFromViewData(data);
		if (this.pathScope?.active) {
			overrides.scope = ScopeOption.SelectedPaths;
		}
		this.settingsStore.load(overrides);
		this.initialiseTasksStore();
		this.scheduleScopeRefresh();
	}

	private prepareTaskWriteContent(fileHandle: { path: string }, nextContent: string): string {
		if (fileHandle.path !== this.file?.path) {
			return nextContent;
		}

		const preparedContent = writeKanbanSettingsToViewData(nextContent, this.settingsStore.getOverrides(), this.pathScope);
		this.pendingSelfTaskFileWrites.push(preparedContent);
		return preparedContent;
	}

	private scheduleScopeRefresh() {
		this.midnightRefreshUnsubscribe?.();
		this.midnightRefreshUnsubscribe = null;
		const needsDayRefresh =
			pathScopeHasDateTemplate(this.pathScope)
			|| hasDateColumns(get(this.settingsStore).columns);
		if (!needsDayRefresh) return;
		let initialized = false;
		this.midnightRefreshUnsubscribe = createTodayStore().subscribe(() => {
			if (!initialized) {
				initialized = true;
				return;
			}
			this.updateScopeFilters(get(this.settingsStore));
			this.initialiseTasksStore();
		});
	}

	clear(): void {
		// TODO
	}

	async onOpen() {
		this.contentEl.addClass("task-list-kanban-view");
		this.component = mount(Main, {
			target: this.contentEl,
			props: {
				app: this.app,
				subtaskDeleteConfirmation: this.host.subtaskDeleteConfirmation,
				tasksStore: this.tasksStore,
				tasksReadyStore: this.tasksReadyStore,
				archiveReader: this.archiveReader,
				taskActions: this.taskActions,
				columnDataStore: this.columnDataStore,
				openSettings: () => this.openSettingsModal(),
				settingsStore: this.settingsStore,
				globalViewsStore: this.host.globalViewsStore,
				boardIndexStore: this.host.boardIndexStore,
				boardListSettingsStore: this.host.boardListSettingsStore,
				currentPathStore: this.currentPathStore,
				dashboardOpenStore: this.dashboardOpenStore,
				openBoard: (path: string) => void this.openBoard(path),
				onSetBoardHidden: this.host.onSetBoardHidden,
				onReorderBoards: this.host.onReorderBoards,
				boardCountsStore: this.host.boardCountsStore,
				onRequestBoardCounts: this.host.onRequestBoardCounts,
				lastOpenedStore: this.host.lastOpenedStore,
				boardRailSettingsStore: this.host.boardRailSettingsStore,
				onSetRailWidth: this.host.onSetRailWidth,
				onCreateBoard: () => this.host.onCreateBoardFromDashboard?.(this) ?? false,
				onDeleteBoard: (path: string) =>
					this.host.onDeleteBoardFromDashboard?.(path) ?? false,
				requestSave: () => this.requestSave(),
			},
		}) as MainComponent;
	}

	async onClose() {
		this.archiveReader.close();
		this.midnightRefreshUnsubscribe?.();
		this.midnightRefreshUnsubscribe = null;
		this.contentEl.removeClass("task-list-kanban-view");
		if (this.component) {
			void unmount(this.component);
		}
		this.destroySettingsStore();
		this.settingsStore.destroy();
	}
}
