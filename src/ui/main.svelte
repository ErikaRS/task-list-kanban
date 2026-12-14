<script lang="ts">
	import { setContext } from "svelte";
	import BoardToolbarLayout from "./components/BoardToolbarLayout.svelte";
	import CardActionModeSelector from "./components/CardActionModeSelector.svelte";
	import MobileCreationHost from "./board/MobileCreationHost.svelte";
	import BoardIntentBanner from "./board/BoardIntentBanner.svelte";
	import { normalizeBoardIntent } from "./board/board_intent";
	import { MOBILE_CREATION, type MobileCreationSession } from "./board/mobile_creation";

	import {
		type ColumnTag,
		type ColumnMatchTagTable,
		type ColumnSubtitleTable,
		type ColumnTagTable,
		type ColumnColourTable,
		type DefaultColumns,
		createCollapsedColumnsStore,
	} from "./columns/columns";
	import type { Task } from "./tasks/task";
	import ArchiveColumn from "./board/archive_column.svelte";
	import type { ArchivePageReader } from "./tasks/archive_reader";
	import BoardMatrixDesktop from "./board/board_matrix_desktop.svelte";
	import BoardList from "./board/board_list.svelte";
	import { listCellKey, shouldUseListRenderer, shouldUseMobileBoardLayout } from "./board/list_layout";
	import { mobileKeyboardBoardLayout } from "./mobile_editor_layout";
	import { mobileVisibleBottom } from "./mobile_visible_area";
	import { boardDisplayProps, presentBoard, resolveBoardFilter, toggleBoardSectionCollapse, boardFoldStateChanged } from "./board/board_presentation";
	import ViewEditor from "./view_editor.svelte";
	import {
		normalizeTagIncludeList,
		type GroupSource,
	} from "./tasks/task_grouping";
	import IconButton from "./components/icon_button.svelte";
	import Icon from "./components/icon.svelte";
	import { get, readable, writable, type Writable, type Readable } from "svelte/store";
	import type { TaskActions } from "./tasks/actions";
	import { type BoardSettingsStore, type SavedView, type SettingValues, type BoardLayout, type ColumnSizing, FlowDirection } from "./settings/settings_store";
	import { getSchemaImpl } from "../parsing/properties/index";
	import { PropertySchemaOption } from "../parsing/properties/property_schema";
	import { ColumnOrderMode } from "../parsing/properties/comparators";
	import { onMount, onDestroy, tick } from "svelte";
	import type { App } from "obsidian";
	import { collectPresentManualOrderKeys } from "./tasks/manual_order";
	import {
		readBoardFilterState,
		shouldApplyIncomingBoardFilterState,
		writeBoardFilterState,
		type SavedFilterEntry,
	} from "./filters/filter_state";
	import DeleteFilterModal from "./components/delete_filter_modal.svelte";
	import {
		parseFilterQueryResult,
		serializeFilterQuery,
		taskMatchesFilterQuery,
	} from "./filters/filter_query";
	import FilterEditor from "./filters/filter_editor.svelte";
	import FilterSuggestionList from "./filters/filter_suggestion_list.svelte";
	import {
		applyFilterSuggestion,
		collectPropertySuggestions,
		getFilterSuggestions,
		stepSuggestionIndex,
		type FilterSuggestion,
	} from "./filters/filter_suggestions";
	import { createTodayStore } from "./filters/today_store";
	import {
		applySavedViewProperties,
		captureSavedViewProperties,
		defaultSavedViewName,
		mergeLocalAndGlobalSavedViews,
		savedViewHasProperties,
		savedViewIsQueryOnly,
		type SavedViewListEntry,
	} from "./views/saved_views";
	import {
		propertyKeyFromOptionValue,
		propertyOptionValue,
		sortSelectValueFor,
		sortSelectionFromValue,
	} from "./views/view_editor_options";
	import type { BoardIndexEntry } from "./boards/board_index";
	import DashboardPanel from "./dashboard/dashboard_panel.svelte";
	import BoardRail from "./dashboard/board_rail.svelte";
	import { shouldSwitchBoard } from "./dashboard/dashboard_panel_state";
	import { railVisible as boardRailVisible, RAIL_MIN_WIDTH } from "./dashboard/board_rail_state";
	import { Notice, Platform, TFile } from "obsidian";
	import {
		openSourceFiles,
		openedMarkdownPaths,
		migrateSourceFileSelectionPaths as migrateSourceFileSelection,
		sourcePathsFromTasks,
		type SourceFileOpenMode,
	} from "./tasks/source_file_opener";
	import type { BoardListSettings, BoardRailSettings } from "./settings/global_settings";
	import type { BoardTaskCounts } from "./dashboard/board_stats";
	import {
		getVisibleBoardTasks,
		getVisibleSelectedTaskIds,
	} from "./commands/board_command_targets";
	import { getPropertyWriteAdapter } from "../parsing/properties/write";
	import { getToday } from "./filters/date_filter";
	import {
		getReschedulableDateKey,
		getReschedulableOverdueTasks,
	} from "./tasks/reschedule_overdue";
	import {
		clearTaskSelections,
		clearTaskIdSelections,
		taskSelectionStore,
		SELECTED_CARDS,
		type SelectedCards,
	} from "./selection/task_selection_store";
	import type { CardActionMode } from "./selection/card_action_mode";
	import { ConfirmModal } from "./settings/confirm_modal";
	import { SUBTASK_DELETE_CONFIRMATION, type SubtaskDeleteConfirmationForBoard } from "./settings/subtask_delete_confirmation";

	type TagGroupInputMode = "prefix" | "include";

	export let app: App;
	export let subtaskDeleteConfirmation: SubtaskDeleteConfirmationForBoard | undefined = undefined;
	export let tasksStore: Writable<Task[]>;
	export let tasksReadyStore: Readable<boolean> = readable(true);
	export let archiveReader: ArchivePageReader | undefined = undefined;
	export let taskActions: TaskActions;
	export let openSettings: () => Promise<void>;
	export let columnTagTableStore: Readable<ColumnTagTable>;
	export let columnColourTableStore: Readable<ColumnColourTable>;
	export let columnMatchTagTableStore: Readable<ColumnMatchTagTable>;
	export let columnSubtitleTableStore: Readable<ColumnSubtitleTable>;
	export let settingsStore: BoardSettingsStore;
	export let globalViewsStore: Readable<SavedView[]> = readable([]);
	export let boardIndexStore: Readable<BoardIndexEntry[]> = readable([]);
	export let boardListSettingsStore: Readable<BoardListSettings | undefined> =
		readable(undefined);
	export let currentPathStore: Readable<string | null> = readable(null);
	export let dashboardOpenStore: Writable<boolean> = writable(false);
	export let openBoard: (path: string) => void = () => undefined;
	export let onSetBoardHidden: ((path: string, hidden: boolean) => void) | undefined =
		undefined;
	export let onReorderBoards: ((orderedPaths: string[]) => void) | undefined = undefined;
	export let boardCountsStore: Readable<ReadonlyMap<string, BoardTaskCounts>> =
		readable(new Map());
	export let onRequestBoardCounts: ((paths: string[]) => void) | undefined = undefined;
	export let lastOpenedStore: Readable<Record<string, number>> = readable({});
	export let boardRailSettingsStore: Readable<BoardRailSettings | undefined> =
		readable(undefined);
	export let onSetRailWidth: ((width: number) => void) | undefined = undefined;
	export let onCreateBoard: (() => boolean | Promise<boolean>) | undefined = undefined;
	export let onDeleteBoard: ((path: string) => boolean | Promise<boolean>) | undefined =
		undefined;
	export let requestSave: () => void;

	const mobileCreation = writable<MobileCreationSession | null>(null);
	setContext(SUBTASK_DELETE_CONFIRMATION, () => subtaskDeleteConfirmation?.(get(currentPathStore)));
	setContext(MOBILE_CREATION, mobileCreation);
	setContext<SelectedCards>(SELECTED_CARDS, {
		getIds: () => getSelectedCommandTaskIds(),
		clear: clearTaskIdSelections,
	});
	let mobileSearchExpanded = false;
	$: cardActionMode = $settingsStore.cardActionMode ?? "done";
	function setCardActionMode(mode: CardActionMode) {
		if (mode === cardActionMode) return;
		if (cardActionMode === "select") clearTaskSelections();
		settingsStore.update((settings) => ({ ...settings, cardActionMode: mode }));
		requestSave();
	}
	function openCardActionModeMenu() {
		viewEditorExpanded = false;
		sourceFilePopoverExpanded = false;
		filterEditorExpanded = false;
	}
	let lastBoardPath: string | null = null;
	$: if ($currentPathStore !== lastBoardPath) {
		clearTaskSelections();
		lastBoardPath = $currentPathStore;
	}
	async function toggleMobileSearch() {
		mobileSearchExpanded = !mobileSearchExpanded;
		if (mobileSearchExpanded) { await tick(); filterInputEl?.focus(); }
	}

	// --- Board rail (SPEC 0034) ---
	// The rail exists exactly when the vault has something to switch to; the
	// count includes hidden boards, so dashboard curation can't remove it.
	$: railVisible = boardRailVisible($boardIndexStore.length);
	$: railWidth = $boardRailSettingsStore?.width ?? RAIL_MIN_WIDTH;
	let isMobileViewport = Platform.isMobile ||
		(typeof window !== "undefined" && window.innerWidth <= 760);
	const isMobileBoardLayout = shouldUseMobileBoardLayout(Platform.isMobile);
	// Platform mobile (above) drives the rail, toolbar, sheets and editors;
	// the list renderer only decides how the matrix is drawn (SPEC 0055).
	$: listRenderer = shouldUseListRenderer(Platform.isMobile, $settingsStore.layout);
	let columnsClientWidth = 0;
	let columnsOffsetWidth = 0;
	let boardPanesWidth = 0;
	let archivePaneWidth = 0;
	let matrixFits = false;
	let boardSummaryHeight = 0;
	// Dock side is a plugin setting (default left); top turns the content
	// row into a column with the rail strip on top, and the dashboard
	// slides down out of it instead of out from the left.
	$: railDock = $boardRailSettingsStore?.dock ?? "left";
	$: effectiveRailDock = isMobileBoardLayout ? "top" : railDock;
	$: railOnTop = railVisible && effectiveRailDock === "top";
	let railDashboardButtonEl: HTMLButtonElement | undefined;

	// --- Board dashboard panel (SPEC 0033) ---
	let dashboardWasOpen = false;

	export async function openCurrentBoardSettings() {
		dashboardOpenStore.set(false);
		viewEditorExpanded = false;
		filterEditorExpanded = false;
		await tick();
		await openSettings();
		return true;
	}

	function getSelectedCommandTaskIds() {
		return getVisibleSelectedTaskIds(
			activeMatrix,
			$taskSelectionStore,
			$dashboardOpenStore,
		);
	}

	export function hasVisibleSelectedCards() {
		return getSelectedCommandTaskIds().length > 0;
	}

	async function runSelectedCardsAction(
		action: (ids: string[]) => Promise<void>,
	) {
		const ids = getSelectedCommandTaskIds();
		if (ids.length === 0) {
			return false;
		}
		await action(ids);
		clearTaskIdSelections(ids);
		return true;
	}

	export async function markSelectedCardsDone() {
		return runSelectedCardsAction((ids) => taskActions.moveTasksToColumn(ids, "done"));
	}

	export async function archiveSelectedCards() {
		return runSelectedCardsAction((ids) => taskActions.archiveTasks(ids));
	}

	export async function cancelSelectedCards() {
		return runSelectedCardsAction((ids) => taskActions.cancelTasks(ids));
	}

	export async function duplicateSelectedCards() {
		const ids = getSelectedCommandTaskIds();
		const completed: string[] = [];
		for (const id of ids) {
			try {
				await taskActions.duplicateTask(id);
				completed.push(id);
			} catch (error) {
				console.error("Failed to duplicate selected card", error);
				new Notice("Failed to duplicate one selected card.");
			}
		}
		if (completed.length > 0) {
			clearTaskIdSelections(completed);
		}
		return completed.length > 0;
	}

	async function deleteSelectedCards(ids: string[]) {
		const completed: string[] = [];
		for (const id of ids) {
			try {
				await taskActions.deleteTask(id);
				completed.push(id);
			} catch (error) {
				console.error("Failed to delete selected card", error);
				new Notice("Failed to delete one selected card.");
			}
		}
		if (completed.length > 0) {
			clearTaskIdSelections(completed);
		}
		return completed.length > 0;
	}

	export async function deleteSelectedCardsCommand() {
		const ids = getSelectedCommandTaskIds();
		if (ids.length === 0) {
			return false;
		}
		if (ids.length === 1) {
			return deleteSelectedCards(ids);
		}
		new ConfirmModal(app, {
			title: "Delete selected cards?",
			body: `Delete ${ids.length} selected cards from their source files.`,
			note: "This removes each selected card's owned source block.",
			confirmText: "Delete cards",
			onConfirm: async () => {
				await deleteSelectedCards(ids);
			},
		}).open();
		return true;
	}

	// --- Reschedule overdue tasks to today (SPEC 0046) ---
	function getReschedulableTaskIds(): string[] {
		if (getPropertyWriteAdapter(propertySchemaOption) === null) {
			return [];
		}
		return getReschedulableOverdueTasks(
			getVisibleBoardTasks(activeMatrix, $dashboardOpenStore),
			$settingsStore.groupSource,
			getToday(),
		).map((task) => task.id);
	}

	export function hasReschedulableOverdueTasks() {
		return getReschedulableTaskIds().length > 0;
	}

	export function rescheduleOverdueTasks() {
		const key = getReschedulableDateKey($settingsStore.groupSource);
		const count = getReschedulableTaskIds().length;
		if (key === null || count === 0) {
			return false;
		}
		const taskNoun = count === 1 ? "task" : "tasks";
		const todayValue = getToday().toISOString().slice(0, 10);
		new ConfirmModal(app, {
			title: `Reschedule ${count} overdue ${taskNoun} to today?`,
			body: `Their ${key} date will be set to ${todayValue}.`,
			note: "Other dates and task text are unchanged.",
			confirmText: "Reschedule",
			onConfirm: async () => {
				// Recompute so a task that changed while the modal was open is
				// not written with a stale view of the board.
				const ids = getReschedulableTaskIds();
				if (ids.length === 0) return;
				await taskActions.updateSwimlaneProperty(ids, key, getToday());
				new Notice(`Rescheduled ${ids.length} ${ids.length === 1 ? "task" : "tasks"} to today`);
			},
		}).open();
		return true;
	}

	// Recomputed with the board so the toolbar button hides itself once
	// nothing is left to reschedule.
	$: overdueRescheduleCount = getPropertyWriteAdapter(propertySchemaOption) === null
		? 0
		: getReschedulableOverdueTasks(
			getVisibleBoardTasks(activeMatrix, $dashboardOpenStore),
			$settingsStore.groupSource,
			$todayStore,
		).length;
	$: overdueRescheduleLabel = `Reschedule ${overdueRescheduleCount} overdue ${overdueRescheduleCount === 1 ? "task" : "tasks"} to today (${getReschedulableDateKey($settingsStore.groupSource) ?? ""})`;

	// Every open/close path (Esc, scrim, X, card select, button, command)
	// flips the store, so acting on its edges covers them all: focus returns
	// to the rail dashboard trigger on close, and open collapses the toolbar
	// popovers before the toolbar goes inert.
	$: {
		if (dashboardWasOpen && !$dashboardOpenStore) {
			railDashboardButtonEl?.focus();
		} else if (!dashboardWasOpen && $dashboardOpenStore) {
			viewEditorExpanded = false;
			filterEditorExpanded = false;
			sourceFilePopoverExpanded = false;
		}
		dashboardWasOpen = $dashboardOpenStore;
	}

	function toggleDashboard() {
		dashboardOpenStore.update((open) => !open);
	}

	function handleDashboardSelect(path: string) {
		// Fire the in-leaf switch immediately: the same view and component
		// survive it (SPEC 0032), so the panel slides closed over the
		// incoming board.
		if (shouldSwitchBoard(path, $currentPathStore)) {
			openBoard(path);
		}
		dashboardOpenStore.set(false);
	}

	function getDashboardBoardStat(path: string) {
		const file = app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? { mtime: file.stat.mtime } : null;
	}

	const collapsedColumnsStore = createCollapsedColumnsStore(settingsStore);
	// Ticks at local midnight so $TODAY filters re-evaluate without a reload.
	const todayStore = createTodayStore();

	function toggleSectionCollapse(kind: "column" | "group" | "cell", id: string, folded: boolean, defaultCollapsed: boolean) {
		const next = toggleBoardSectionCollapse($settingsStore, kind, id, folded, defaultCollapsed);
		settingsStore.update(s => ({ ...s, ...next }));
		requestSave();
	}

	function toggleColumnCollapse(col: ColumnTag | DefaultColumns) {
		const bucket = activeMatrix.primaryAxis.find(bucket => bucket.id === col);
		toggleSectionCollapse("column", col, bucket?.collapsed ?? false, bucket?.defaultCollapsed ?? false);
	}

	function toggleGroupCollapse(groupId: string) {
		const bucket = activeMatrix.secondaryAxis.find(bucket => bucket.id === groupId);
		toggleSectionCollapse("group", groupId, bucket?.collapsed ?? false, bucket?.defaultCollapsed ?? false);
	}

	function toggleCellCollapse(primaryId: ColumnTag | DefaultColumns, secondaryId: string) {
		const key = listCellKey(secondaryId, primaryId);
		const cell = activeMatrix.cells[primaryId]?.[secondaryId];
		toggleSectionCollapse("cell", key, cell?.collapsed ?? false, cell?.defaultCollapsed ?? false);
	}

	$: tags = $tasksStore.reduce((acc, curr) => {
		for (const tag of curr.tags) {
			acc.add(tag);
		}
		return acc;
	}, new Set<string>());

	$: availableTags = [...tags].sort((a, b) => a.localeCompare(b));

	let tagGroupInputMode: TagGroupInputMode = "prefix";

	function tagGroupInputModeForSource(source: GroupSource | undefined): TagGroupInputMode {
		return source?.kind === "tag-prefix" && (source.includeTags?.length ?? 0) > 0
			? "include"
			: "prefix";
	}

	function updateTagGroupPrefix(prefix: string) {
		const src = $settingsStore.groupSource;
		if (!src || src.kind !== "tag-prefix") return;
		$settingsStore.groupSource = {
			kind: "tag-prefix",
			prefix,
		};
		requestSave();
	}

	function updateTagGroupIncludeTags(includeTags: string[]) {
		const src = $settingsStore.groupSource;
		if (!src || src.kind !== "tag-prefix") return;
		$settingsStore.groupSource = {
			kind: "tag-prefix",
			prefix: "",
			includeTags: normalizeTagIncludeList(includeTags),
		};
		requestSave();
	}

	function setTagGroupInputMode(mode: TagGroupInputMode) {
		const src = $settingsStore.groupSource;
		if (!src || src.kind !== "tag-prefix" || tagGroupInputMode === mode) return;

		tagGroupInputMode = mode;
		$settingsStore.groupSource = mode === "prefix"
			? { kind: "tag-prefix", prefix: src.prefix ?? "" }
			: { kind: "tag-prefix", prefix: "", includeTags: src.includeTags ?? [] };
		requestSave();
	}

	$: dateFilterKeys = activeSchema.knownKeys().filter((key) => key.type === "date");

	let columns: ColumnTag[];
	$: columns = $settingsStore.columns.map((column) => column.id);

	// The board's filter is one query string (SPEC 0029). The bar holds an
	// uncommitted draft as typed; the applied query — set on commit (Enter
	// in the bar, the editor's Search, or clear) — is what filters the
	// board and persists. Filtering never changes mid-keystroke.
	let filterQueryText = "";
	let appliedQueryText = "";
	let filterSyntaxError = "";
	let hydrated = false;
	let lastPersistedQuery = "";

	onMount(() => {
		tagGroupInputMode = tagGroupInputModeForSource($settingsStore.groupSource);

		const unsubscribe = settingsStore.subscribe(settings => {
			const incomingQuery = readBoardFilterState(settings);
			// The draft is the sync guard: an external change never clobbers
			// text the user is still composing.
			if (shouldApplyIncomingBoardFilterState(
				filterQueryText,
				incomingQuery,
				lastPersistedQuery,
				hydrated,
			)) {
				filterQueryText = incomingQuery;
				appliedQueryText = incomingQuery;
				lastPersistedQuery = incomingQuery;
				hydrated = true;
			}
		});

		const renameRef = app.vault.on("rename", (file, oldPath) => {
			migrateSourceFileSelectionPaths(oldPath, file.path);
		});
		const workspaceRef = app.workspace.on("layout-change", () => {
			workspaceRevision += 1;
		});
		return () => {
			unsubscribe();
			app.vault.offref(renameRef);
			app.workspace.offref(workspaceRef);
		};
	});
	onMount(() => {
		const viewport = window.visualViewport;
		const workspace = boardContentEl?.closest<HTMLElement>(".workspace-leaf-content, .workspace-tab-container");
		const observer = workspace && window.ResizeObserver ? new ResizeObserver(handleWindowViewportChange) : undefined;
		if (workspace) observer?.observe(workspace);
		viewport?.addEventListener("resize", handleWindowViewportChange);
		viewport?.addEventListener("scroll", handleWindowViewportChange);
		return () => {
			observer?.disconnect();
			viewport?.removeEventListener("resize", handleWindowViewportChange);
			viewport?.removeEventListener("scroll", handleWindowViewportChange);
		};
	});

	function saveFilterState() {
		if (!hydrated || appliedQueryText === lastPersistedQuery) {
			return;
		}

		lastPersistedQuery = appliedQueryText;
		settingsStore.update(settings => writeBoardFilterState(settings, appliedQueryText));
		requestSave();
	}

	$: if (hydrated) {
		appliedQueryText;
		saveFilterState();
	}

	$: dateFilterKeyNames = dateFilterKeys.map((key) => key.key);
	// Draft: mirrored by the expanded editor. Applied: filters the board.
	$: draftResult = parseFilterQueryResult(filterQueryText, dateFilterKeyNames);
	$: draftQuery = draftResult.query;
	$: appliedFilter = resolveBoardFilter(appliedQueryText, dateFilterKeyNames);
	$: appliedQuery = appliedFilter.query;
	$: savedViews = $settingsStore.savedViews ?? [];
	$: globalSavedViews = $globalViewsStore ?? [];
	$: mergedSavedViews = mergeLocalAndGlobalSavedViews(savedViews, globalSavedViews);
	$: currentSavedViewProperties = captureSavedViewProperties(
		$settingsStore,
		settingsStore.getOverrides(),
	);
	$: canSaveCurrentView = savedViewHasProperties(currentSavedViewProperties);

	// --- Expanded structured editor (two synced views of one query) ---
	let filterEditorExpanded = false;
	let viewEditorExpanded = false;
	let sourceFilePopoverExpanded = false;
	let sourceFilesOpening = false;
	let sourceFileControlContainer: HTMLDivElement | undefined;
	let workspaceRevision = 0;
	let sourceFilePaths: string[] = [];
	let sourceFileSelection: Record<string, boolean> = {};
	let sourceFileOpenMode: SourceFileOpenMode = "all";
	let selectedSourceFilePaths: string[] = [];
	let currentlyOpenMarkdownPaths = new Set<string>();
	let eligibleSelectedSourceFileCount = 0;
	let filterBarContainer: HTMLDivElement | undefined;
	let viewControlContainer: HTMLDivElement | undefined;
	let boardContentEl: HTMLDivElement | undefined;
	let viewEditorPopover: HTMLDivElement | undefined;
	let viewEditorPopoverStyle = "";
	let mobilePanelStyle = "";

	const VIEW_EDITOR_POPOVER_GAP = 8;
	const VIEW_EDITOR_POPOVER_MARGIN = 12;

	$: {
		viewEditorExpanded;
		isTagPrefixGrouping;
		savedViewListExpanded;
		sortSelectValue;
		groupSelectValue;
		if (viewEditorExpanded) {
			void tick().then(updateViewEditorPopoverPosition);
		}
	}
	$: if (isMobileBoardLayout && sourceFilePopoverExpanded) {
		void tick().then(updateMobilePanelPosition);
	}

	function toggleViewEditor() {
		viewEditorExpanded = !viewEditorExpanded;
		if (viewEditorExpanded) sourceFilePopoverExpanded = false;
	}

	function toggleSourceFilePopover() {
		sourceFilePopoverExpanded = !sourceFilePopoverExpanded;
		if (sourceFilePopoverExpanded) viewEditorExpanded = false;
	}

	function pluraliseFile(count: number): string {
		return `${count} file${count === 1 ? "" : "s"}`;
	}

	function setSourceFileSelection(next: Record<string, boolean>) {
		settingsStore.update((settings) => ({
			...settings,
			openSourceFileSelection: next,
		}));
		requestSave();
	}

	function setSourceFileChecked(path: string, checked: boolean) {
		setSourceFileSelection({ ...sourceFileSelection, [path]: checked });
	}

	function selectAllSourceFiles(checked: boolean) {
		setSourceFileSelection({
			...sourceFileSelection,
			...Object.fromEntries(sourceFilePaths.map((path) => [path, checked])),
		});
	}

	function setSourceFileOpenMode(mode: SourceFileOpenMode) {
		settingsStore.update((settings) => ({ ...settings, openSourceFileOpenMode: mode }));
		requestSave();
	}

	function toggleSkipAlreadyOpenSourceFiles() {
		setSourceFileOpenMode(sourceFileOpenMode === "unopened" ? "all" : "unopened");
	}

	function handleSkipAlreadyOpenSourceFilesKeydown(event: KeyboardEvent) {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		toggleSkipAlreadyOpenSourceFiles();
	}

	function migrateSourceFileSelectionPaths(oldPath: string, newPath: string) {
		const next = migrateSourceFileSelection(
			$settingsStore.openSourceFileSelection,
			oldPath,
			newPath,
		);
		if (next) setSourceFileSelection(next);
	}

	function sourceFileNotice(result: Awaited<ReturnType<typeof openSourceFiles>>) {
		const parts: string[] = [];
		if (result.openedPaths.length > 0) parts.push(`Opened ${pluraliseFile(result.openedPaths.length)}`);
		if (result.skippedAlreadyOpenPaths.length > 0) parts.push(`${pluraliseFile(result.skippedAlreadyOpenPaths.length)} already open`);
		if (result.unavailablePaths.length > 0) parts.push(`${pluraliseFile(result.unavailablePaths.length)} no longer available`);
		if (result.failedPaths.length > 0) parts.push(`failed to open ${pluraliseFile(result.failedPaths.length)}`);
		return parts.join("; ") + ".";
	}

	async function openChosenSourceFiles(paths: string[]) {
		if (sourceFilesOpening || $dashboardOpenStore) return;
		sourceFilesOpening = true;
		try {
			const result = await openSourceFiles({
				vault: app.vault,
				workspace: app.workspace,
				paths,
				mode: sourceFileOpenMode,
			});
			if (
				result.skippedAlreadyOpenPaths.length > 0 ||
				result.unavailablePaths.length > 0 ||
				result.failedPaths.length > 0 ||
				result.openedPaths.length === 0
			) {
				new Notice(sourceFileNotice(result));
			}
		} finally {
			sourceFilesOpening = false;
		}
	}

	function openSelectedSourceFiles() {
		sourceFilePopoverExpanded = false;
		void openChosenSourceFiles([...selectedSourceFilePaths]);
	}

	function updateViewEditorPopoverPosition() {
		if (isMobileBoardLayout) {
			updateMobilePanelPosition();
			return;
		}
		if (!viewEditorExpanded || !boardContentEl || !viewControlContainer || !viewEditorPopover) {
			return;
		}
		const boardRect = boardContentEl.getBoundingClientRect();
		const triggerRect = viewControlContainer.getBoundingClientRect();
		const popoverRect = viewEditorPopover.getBoundingClientRect();
		const margin = VIEW_EDITOR_POPOVER_MARGIN;
		const gap = VIEW_EDITOR_POPOVER_GAP;
		const maxWidth = Math.max(240, boardRect.width - margin * 2);
		const popoverWidth = Math.min(popoverRect.width || maxWidth, maxWidth);
		const minLeft = boardRect.left + margin;
		const maxLeft = boardRect.right - margin - popoverWidth;
		const left = Math.max(minLeft, Math.min(triggerRect.left, maxLeft));
		const availableBelow = boardRect.bottom - triggerRect.bottom - gap - margin;
		const maxHeight = Math.max(160, availableBelow);

		viewEditorPopoverStyle = [
			`left: ${Math.round(left - triggerRect.left)}px`,
			`max-width: ${Math.round(maxWidth)}px`,
			`max-height: ${Math.round(maxHeight)}px`,
		].join("; ");
	}

	function updateMobilePanelPosition() {
		if (!isMobileBoardLayout || !boardContentEl) return;
		const rect = boardContentEl.getBoundingClientRect();
		const viewport = window.visualViewport;
		const top = Math.max(rect.top, viewport?.offsetTop ?? 0);
		// The bottom mobile navigation overlaps the WebView. Keep the panel's
		// scrolling area and its final action entirely above that navigation.
		const bottom = Math.min(mobileVisibleBottom(boardContentEl, window), rect.bottom, window.innerHeight - 72);
		mobilePanelStyle = [
			`--mobile-panel-top: ${Math.round(top)}px`,
			`--mobile-panel-left: ${Math.round(rect.left)}px`,
			`--mobile-panel-width: ${Math.round(rect.width)}px`,
			`--mobile-panel-height: ${Math.max(0, Math.round(bottom - top))}px`,
		].join("; ");
	}

	// Committing canonicalizes the draft (quoting, $TODAY casing, token
	// order), so the bar always shows exactly what was understood.
	function applyFilter(): boolean {
		const result = parseFilterQueryResult(filterQueryText, dateFilterKeyNames);
		if (result.error) {
			filterSyntaxError = result.error;
			return false;
		}
		const canonical = serializeFilterQuery(result.query);
		filterQueryText = canonical;
		appliedQueryText = canonical;
		filterSyntaxError = "";
		hideBarSuggestions();
		return true;
	}

	function clearFilter() {
		filterQueryText = "";
		appliedQueryText = "";
		filterSyntaxError = "";
		hideBarSuggestions();
	}

	// --- Typed text suggestions (SPEC 0029 Phase 3) ---
	let filterInputEl: HTMLInputElement | undefined;
	let barSuggestions: FilterSuggestion[] = [];
	// -1 = list open but nothing highlighted, so Enter still applies the
	// query; ArrowDown opts into the list.
	let barSuggestionIndex = -1;
	let barSuggestionsVisible = false;

	$: taskFilePaths = [...new Set($tasksStore.map((task) => task.path))].sort(
		(a, b) => a.localeCompare(b),
	);
	$: propertySuggestions = collectPropertySuggestions($tasksStore, activeSchema.knownKeys());
	$: suggestionContext = {
		tags: availableTags,
		filePaths: taskFilePaths,
		dateKeys: dateFilterKeys,
		propertyKeys: propertySuggestions.keys,
		propertyValues: propertySuggestions.values,
		// Only named saves are suggestible — an unnamed entry has no text
		// to complete (its query still applies from the editor's list).
		savedFilterNames: savedFilterEntries
			.map((entry) => entry.name)
			.filter((name): name is string => !!name),
	};

	function refreshBarSuggestions() {
		const caret = filterInputEl?.selectionStart ?? filterQueryText.length;
		barSuggestions = getFilterSuggestions(
			filterQueryText,
			caret,
			suggestionContext,
		);
		barSuggestionIndex = -1;
		barSuggestionsVisible = barSuggestions.length > 0;
	}

	function handleFilterInput() {
		filterSyntaxError = "";
		refreshBarSuggestions();
	}

	function hideBarSuggestions() {
		barSuggestionsVisible = false;
		barSuggestionIndex = -1;
	}

	async function acceptBarSuggestion(suggestion: FilterSuggestion) {
		// A saved-filter suggestion applies that filter: the whole query is
		// replaced (never merged) and committed, matching the editor's list.
		if (suggestion.kind === "saved") {
			const entry = savedFilterEntries.find(
				(candidate) => candidate.name === suggestion.label,
			);
			if (entry) {
				applySavedFilter(entry);
				await tick();
				filterInputEl?.focus();
				filterInputEl?.setSelectionRange(
					filterQueryText.length,
					filterQueryText.length,
				);
				return;
			}
		}
		const applied = applyFilterSuggestion(filterQueryText, suggestion);
		filterQueryText = applied.text;
		filterSyntaxError = "";
		await tick();
		filterInputEl?.focus();
		filterInputEl?.setSelectionRange(applied.caret, applied.caret);
		// Accepting a prefix (`tag:` …) flows straight into value
		// suggestions; accepting a value completes the token.
		if (suggestion.kind === "prefix") {
			refreshBarSuggestions();
		} else {
			hideBarSuggestions();
		}
	}

	function handleFilterInputKeydown(e: KeyboardEvent) {
		if (barSuggestionsVisible && barSuggestions.length > 0) {
			if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				barSuggestionIndex = stepSuggestionIndex(
					barSuggestions.length,
					barSuggestionIndex,
					e.key === "ArrowDown" ? 1 : -1,
				);
				return;
			}
			if (e.key === "Tab") {
				e.preventDefault();
				acceptBarSuggestion(barSuggestions[Math.max(barSuggestionIndex, 0)]!);
				return;
			}
			if (e.key === "Enter" && barSuggestionIndex >= 0) {
				e.preventDefault();
				acceptBarSuggestion(barSuggestions[barSuggestionIndex]!);
				return;
			}
			if (e.key === "Escape") {
				// Dismiss only the suggestions; a second Esc (reaching the
				// window handler) collapses the expanded editor.
				e.stopPropagation();
				hideBarSuggestions();
				return;
			}
		}
		if (e.key === "Enter") {
			hideBarSuggestions();
			applyFilter();
		}
	}

	function handleFilterInputClick() {
		// A click moves the caret; retarget an already-open list rather than
		// popping it open on mere focus.
		if (barSuggestionsVisible) {
			refreshBarSuggestions();
		}
	}

	function applyEditorQuery(next: string) {
		filterQueryText = next;
		filterSyntaxError = "";
	}

	function searchFromEditor() {
		if (applyFilter()) filterEditorExpanded = false;
	}

	// --- Saved views (SPEC 0030 Phase 3) ---
	// Query-only saved views are also exposed to the filter editor so the
	// existing "Saved" filter affordance keeps working after migration.
	$: savedFilterEntries = mergedSavedViews
		.filter((view) => savedViewIsQueryOnly(view) && view.query !== undefined)
		.map(
			(view): SavedFilterEntry => ({
				id: `${view.isGlobal ? "global" : "local"}:${view.id}`,
				name: view.name === view.query ? undefined : view.name,
				query: view.query!,
				isGlobal: view.isGlobal,
			}),
		);

	// Applying replaces the whole query (never merges) and commits it.
	function applySavedFilter(entry: SavedFilterEntry) {
		filterQueryText = entry.query;
		applyFilter();
	}

	// A save captures the canonical draft (what the editor shows), so a
	// half-typed bar edit saves exactly as it will filter. Emptiness and
	// duplicates are guarded editor-side; the empty check here is a
	// backstop.
	function saveCurrentFilter(name: string | undefined) {
		if (draftResult.error) return;
		const query = serializeFilterQuery(draftQuery);
		if (query === "") {
			return;
		}
		$settingsStore.savedViews = [
			...savedViews,
			{ id: crypto.randomUUID(), name: name ?? query, query },
		];
		requestSave();
	}

	let savedFilterPendingDelete: SavedFilterEntry | undefined;
	let savedViewPendingDelete: SavedViewListEntry | undefined;
	// The editor unmounts when the panel collapses; holding the saved-list
	// zippy state here makes it stick across reopenings. Collapsed by
	// default.
	let savedFilterListExpanded = false;
	let savedViewListExpanded = false;

	function confirmDeleteSavedFilter() {
		const pending = savedFilterPendingDelete;
		savedFilterPendingDelete = undefined;
		if (!pending || pending.isGlobal) {
			return;
		}
		const localId = pending.id.startsWith("local:")
			? pending.id.slice("local:".length)
			: pending.id;
		$settingsStore.savedViews = savedViews.filter((view) => view.id !== localId);
		requestSave();
	}

	function saveCurrentView(name: string | undefined) {
		const properties = currentSavedViewProperties;
		if (!savedViewHasProperties(properties)) {
			return;
		}
		$settingsStore.savedViews = [
			...savedViews,
			{
				id: crypto.randomUUID(),
				name: name?.trim() || defaultSavedViewName(properties),
				...properties,
			},
		];
		requestSave();
	}

	function applySavedView(view: SavedView) {
		if (view.query !== undefined) {
			filterQueryText = view.query;
			appliedQueryText = view.query;
			lastPersistedQuery = view.query;
		}
		settingsStore.update((settings) => {
			const next = applySavedViewProperties(settings, view);
			return view.query !== undefined
				? writeBoardFilterState(next, view.query)
				: next;
		});
		if (view.showArchivedColumn !== undefined) settingsStore.pinOverrides(["showArchivedColumn"]);
		if (view.layout !== undefined) settingsStore.pinOverrides(["layout"]);
		if (view.columnSizing !== undefined) settingsStore.pinOverrides(["columnSizing"]);
		if (view.group?.source.kind === "tag-prefix") {
			tagGroupInputMode = tagGroupInputModeForSource(view.group.source);
		}
		hideBarSuggestions();
		requestSave();
	}

	function confirmDeleteSavedView() {
		const pending = savedViewPendingDelete;
		savedViewPendingDelete = undefined;
		if (!pending || pending.isGlobal) {
			return;
		}
		$settingsStore.savedViews = savedViews.filter((view) => view.id !== pending.id);
		requestSave();
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		// While the delete confirmation is open it owns Esc.
		if (savedFilterPendingDelete || savedViewPendingDelete) {
			return;
		}
		if (e.key === "Escape" && filterEditorExpanded) {
			filterEditorExpanded = false;
			return;
		}
		if (e.key === "Escape" && sourceFilePopoverExpanded) {
			sourceFilePopoverExpanded = false;
			return;
		}
		if (e.key === "Escape" && viewEditorExpanded) {
			viewEditorExpanded = false;
		}
	}

	function handleWindowMousedown(e: MouseEvent) {
		if (savedFilterPendingDelete || savedViewPendingDelete) {
			return;
		}
		if (
			filterEditorExpanded &&
			filterBarContainer &&
			e.target instanceof Node &&
			!filterBarContainer.contains(e.target)
		) {
			filterEditorExpanded = false;
		}
		if (
			viewEditorExpanded &&
			viewControlContainer &&
			e.target instanceof Node &&
			!viewControlContainer.contains(e.target)
		) {
			viewEditorExpanded = false;
		}
		if (
			sourceFilePopoverExpanded &&
			sourceFileControlContainer &&
			e.target instanceof Node &&
			!sourceFileControlContainer.contains(e.target)
		) {
			sourceFilePopoverExpanded = false;
		}
	}

	function handleWindowViewportChange() {
		isMobileViewport = Platform.isMobile || window.innerWidth <= 760;
		updateViewEditorPopoverPosition();
		updateMobilePanelPosition();
	}

	// Which tasks show and where is decided in board_presentation.ts, shared
	// with the embedded board (SPEC 0057). Add presentation rules there, not
	// inline here.
	$: presentation = presentBoard({
		tasks: $tasksStore,
		settings: $settingsStore,
		filter: appliedFilter,
		collapsedColumns: $collapsedColumnsStore,
		foldsReady: $tasksReadyStore,
		today: $todayStore,
	});
	// Persist expiry only after all task files have loaded, never from a
	// transient empty/partial index or an invalid filter.
	$: if ($tasksReadyStore && !appliedFilter.error && boardFoldStateChanged($settingsStore, presentation.foldState)) {
		settingsStore.update(s => ({ ...s, ...presentation.foldState }));
		requestSave();
	}
	$: filteredTasks = presentation.filteredTasks;
	$: activeMatrix = presentation.matrix;
	$: renderedMatrix = presentation.renderedMatrix;
	$: boardTaskCountLabel = presentation.countLabel;
	$: isVerticalFlow = presentation.isVerticalFlow;
	$: sourceFilePaths = sourcePathsFromTasks(filteredTasks).filter((path) =>
		app.vault.getAbstractFileByPath(path) instanceof TFile,
	);
	$: sourceFileSelection = $settingsStore.openSourceFileSelection ?? {};
	$: sourceFileOpenMode = $settingsStore.openSourceFileOpenMode ?? "all";
	$: selectedSourceFilePaths = sourceFilePaths.filter((path) => sourceFileSelection[path] !== false);
	$: workspaceRevision, currentlyOpenMarkdownPaths = sourceFilePopoverExpanded
		? openedMarkdownPaths(app.workspace)
		: new Set<string>();
	$: eligibleSelectedSourceFileCount = sourceFileOpenMode === "unopened"
		? selectedSourceFilePaths.filter((path) => !currentlyOpenMarkdownPaths.has(path)).length
		: selectedSourceFilePaths.length;

	$: ({
		columnWidth = 300,
		flowDirection = FlowDirection.LeftToRight,
	} = $settingsStore);
	// Display settings for the Table and List renderers, shared with embedded
	// boards. Add new ones in boardDisplayProps, not as props here.
	$: displayProps = boardDisplayProps($settingsStore);
	$: responsiveCardWidth = isMobileViewport && columnsClientWidth > 0
		? Math.max(200, Math.min(columnWidth, columnsClientWidth - 2))
		: columnWidth;
	// Fill (SPEC 0066). Beside the archive column, `.columns` is max-content,
	// so its own width is the grid's: measure the pane minus the archive
	// column and `.columns`' scrollbar gutter instead, which don't depend on
	// the grid. `.columns` stretches only while the columns fit; otherwise it
	// stays max-content and the whole pane scrolls, as in Fixed.
	$: isTableFill = !listRenderer && displayProps.columnSizing === "fill";
	$: fillBesideArchive = isTableFill && !!$settingsStore.showArchivedColumn;
	$: matrixViewportWidth = fillBesideArchive && boardPanesWidth > 0
		? Math.max(0, boardPanesWidth - archivePaneWidth - (columnsOffsetWidth - columnsClientWidth))
		: columnsClientWidth;
	$: fillStretch = fillBesideArchive && matrixFits;

	// Re-evaluate the target when settings change and at midnight (dated targets roll over)
	$: void $settingsStore, void $todayStore, targetDestination = taskActions.getTargetDestination();
	let targetDestination: import("./tasks/actions").TaskDestination | null = null;
	$: targetTaskFile = targetDestination?.target ?? null;
	// Resolution reports whether the target came from the default, so templated
	// and daily-note defaults are labeled too
	$: targetFileIsDefault = targetDestination?.isDefault ?? false;

	// --- Sort control (board header) ---
	// Available sort keys are the active schema's known keys, plus — for Dataview
	// only — inline keys discovered on currently parsed tasks.
	$: activeSchema = getSchemaImpl($settingsStore.propertySchema ?? PropertySchemaOption.None);
	$: propertySchemaOption = $settingsStore.propertySchema ?? PropertySchemaOption.None;
	$: availableSortKeys = (() => {
		const known = activeSchema.knownKeys().map((k) => ({ key: k.key, label: k.label }));
		if ($settingsStore.propertySchema !== PropertySchemaOption.Dataview) {
			return known;
		}
		const seen = new Set(known.map((k) => k.key));
		const discovered: { key: string; label: string }[] = [];
		for (const task of $tasksStore) {
			for (const key of task.properties.keys()) {
				if (!seen.has(key)) {
					seen.add(key);
					discovered.push({ key, label: key });
				}
			}
		}
		return [...known, ...discovered];
	})();
	$: availableGroupKeys = availableSortKeys;

	$: orderMode = $settingsStore.columnOrderMode ?? ColumnOrderMode.FileOrder;
	$: isTaskNameSort = orderMode === ColumnOrderMode.TaskName;
	$: isPropertySort = orderMode === ColumnOrderMode.Property;
	$: isDirectionalSort = isTaskNameSort || isPropertySort;
	$: isManualOrder = orderMode === ColumnOrderMode.Manual;
	$: sortSelectValue = sortSelectValueFor(orderMode, $settingsStore.sortProperty);
	$: groupSelectValue = $settingsStore.groupSource?.kind === "property"
		? propertyOptionValue($settingsStore.groupSource.key)
		: $settingsStore.groupSource?.kind ?? "none";
	$: isDirectionalGroup = ($settingsStore.groupSource?.kind ?? "none") !== "none";
	$: isTagPrefixGrouping = $settingsStore.groupSource?.kind === "tag-prefix";
	$: tagGroupPrefix = $settingsStore.groupSource?.kind === "tag-prefix"
		? $settingsStore.groupSource.prefix ?? ""
		: "";
	$: tagGroupIncludeTags = $settingsStore.groupSource?.kind === "tag-prefix"
		? $settingsStore.groupSource.includeTags ?? []
		: [];

	function onSortChange(value: string) {
		const selection = sortSelectionFromValue(value);
		$settingsStore.columnOrderMode = selection.mode;
		if (selection.property !== undefined) {
			$settingsStore.sortProperty = selection.property;
		}
		requestSave();
	}

	function onGroupChange(value: string) {
		const groupProperty = propertyKeyFromOptionValue(value);
		if (value === "file") {
			$settingsStore.groupSource = { kind: "file" };
		} else if (value === "folder") {
			$settingsStore.groupSource = { kind: "folder" };
		} else if (value === "text") {
			$settingsStore.groupSource = $settingsStore.groupSource?.kind === "text" ? $settingsStore.groupSource : { kind: "text", literals: [] };
		} else if (value === "tag-prefix") {
			const nextGroupSource: GroupSource = $settingsStore.groupSource?.kind === "tag-prefix"
				? {
					kind: "tag-prefix",
					prefix: $settingsStore.groupSource.prefix,
					includeTags: $settingsStore.groupSource.includeTags,
				}
				: { kind: "tag-prefix", prefix: "" };
			$settingsStore.groupSource = nextGroupSource;
			tagGroupInputMode = tagGroupInputModeForSource(nextGroupSource);
		} else if (groupProperty !== undefined) {
			$settingsStore.groupSource = {
				kind: "property",
				key: groupProperty,
				collapsePastDates: $settingsStore.groupSource?.kind === "property"
					? $settingsStore.groupSource.collapsePastDates
					: undefined,
			};
		} else {
			$settingsStore.groupSource = { kind: "none" };
		}
		requestSave();
	}

	$: manualOrder = $settingsStore.manualOrder ?? {};
	$: reorderEnabled = isManualOrder;

	// Prune stale manual-order entries when the full task set changes (tasks
	// deleted, archived, or moved out of a column). Pins are checked by column
	// only, never against the grouping on screen: other saved views' groupings
	// can share group ids (SPEC 0021). Display already ignores stale entries, so
	// this is purely persistence cleanup — never load-bearing for rendering.
	//
	// It MUST be debounced. A reorder writes block links to files and then sets the
	// new order synchronously, but the task store only reflects those block links
	// asynchronously (file-watch + a 50ms debounce in store.ts). Pruning eagerly in
	// that window would read the new entries against stale tasks, see the freshly
	// assigned block links as "absent", and delete the entries we just wrote. We
	// wait comfortably past the store's settle time so fresh pins always survive;
	// genuine deletions are still cleaned up, just a moment later.
	let pruneTimer: number | undefined;

	function schedulePrune() {
		if (pruneTimer) {
			window.clearTimeout(pruneTimer);
		}
		pruneTimer = window.setTimeout(() => {
			pruneTimer = undefined;
			taskActions.pruneManualOrder(collectPresentManualOrderKeys($tasksStore));
		}, 500);
	}

	$: if (isManualOrder && $tasksStore) {
		schedulePrune();
	}

	onDestroy(() => {
		if (pruneTimer) {
			window.clearTimeout(pruneTimer);
		}
	});

	function toggleSortDirection() {
		$settingsStore.sortDirection =
			($settingsStore.sortDirection ?? "asc") === "asc" ? "desc" : "asc";
		requestSave();
	}

	function toggleGroupDirection() {
		$settingsStore.groupDirection =
			($settingsStore.groupDirection ?? "asc") === "asc" ? "desc" : "asc";
		requestSave();
	}

	// Overdue smooshing only makes sense for date-typed group keys; for other
	// keys the flag is preserved but the toggle is hidden.
	$: propertyGroupSource =
		$settingsStore.groupSource?.kind === "property" ? $settingsStore.groupSource : null;
	$: showCollapsePastDatesToggle =
		propertyGroupSource !== null &&
		dateFilterKeys.some((key) => key.key === propertyGroupSource.key);

	function setCollapsePastDates(collapse: boolean) {
		const src = $settingsStore.groupSource;
		if (src?.kind !== "property") return;
		$settingsStore.groupSource = { ...src, collapsePastDates: collapse || undefined };
		requestSave();
	}

	function setFlowDirection(value: FlowDirection) {
		$settingsStore.flowDirection = value;
		requestSave();
	}

	function setColumnWidth(value: number) {
		const clamped = Math.min(600, Math.max(200, Math.round(value / 10) * 10));
		$settingsStore.columnWidth = clamped;
		requestSave();
	}

	// Pinned like Layout: a plugin-wide default for Columns arrives in
	// SPEC 0066 Phase 2, and the board keeps its own choice.
	function setColumnSizing(value: ColumnSizing) {
		$settingsStore.columnSizing = value;
		settingsStore.pinOverrides(["columnSizing"]);
		requestSave();
	}

	// Pinned so the board keeps its choice even when it matches the
	// plugin-wide default and that default later changes.
	function setLayout(value: BoardLayout) {
		$settingsStore.layout = value;
		settingsStore.pinOverrides(["layout"]);
		requestSave();
	}

	// Board-local, like cardActionMode: a blank intent sheds the override,
	// so no key is left behind in frontmatter (SPEC 0068).
	$: boardIntent = normalizeBoardIntent($settingsStore.intent);
	function setIntent(value: string) {
		settingsStore.update((settings) => ({ ...settings, intent: normalizeBoardIntent(value) }));
		requestSave();
	}

	function setShowArchivedColumn(show: boolean) {
		$settingsStore.showArchivedColumn = show;
		settingsStore.pinOverrides(["showArchivedColumn"]);
		requestSave();
	}
	$: archiveResetKey = JSON.stringify([$currentPathStore, $todayStore, appliedQueryText,
		$settingsStore.columns, $settingsStore.consolidateTags, $settingsStore.inheritNoteTags, $settingsStore.doneStatusMarkers,
		$settingsStore.cancelledStatusMarkers, $settingsStore.ignoredStatusMarkers,
		$settingsStore.replaceArchiveTagWithStatus, $settingsStore.archiveStatusMarkers,
		$settingsStore.excludedTaskTags, $settingsStore.treatNestedTasksAsSubtasks, $settingsStore.propertySchema]);
	$: archiveMatches = (task: Task) => taskMatchesFilterQuery(task, appliedQuery, $todayStore);

	async function handleOpenSettings() {
		openSettings();
	}
</script>

<svelte:window
	on:keydown={handleWindowKeydown}
	on:mousedown={handleWindowMousedown}
	on:resize={handleWindowViewportChange}
	on:scroll={handleWindowViewportChange}
/>



<div class="main" class:mobile-task-list={isMobileBoardLayout} use:mobileKeyboardBoardLayout={isMobileBoardLayout}>
	<!-- The rail (multi-board vaults) spans the view's full height on the
	     left — or its full width on top, per the dock setting. Because the
	     dashboard slide-over anchors inside .board-body, it can cover the
	     toolbar and board while the rail remains outside its positioning
	     subtree. -->
	<div class="board-content" class:rail-top={railOnTop}>
		{#if railVisible}
			<BoardRail
				{boardIndexStore}
				{boardListSettingsStore}
				currentPath={$currentPathStore}
				dashboardOpen={$dashboardOpenStore}
				onToggleDashboard={toggleDashboard}
				onSelect={handleDashboardSelect}
				{onReorderBoards}
				dock={effectiveRailDock}
				width={railWidth}
				onSetWidth={onSetRailWidth}
				bind:dashboardButtonEl={railDashboardButtonEl}
			/>
		{/if}
		<div class="board-body" bind:this={boardContentEl}>
		<div class="board-intent-container" inert={$dashboardOpenStore}>
			<BoardIntentBanner intent={boardIntent} onChange={setIntent} />
		</div>
		<div class="board-toolbar" class:dashboard-open={$dashboardOpenStore}>
			<BoardToolbarLayout mobile={isMobileBoardLayout}>
				<div slot="view" class="view-control" bind:this={viewControlContainer} inert={$dashboardOpenStore}>
					<button
						type="button"
						class="view-editor-toggle"
						class:active={viewEditorExpanded}
						aria-expanded={viewEditorExpanded}
						aria-label={viewEditorExpanded ? "Hide view settings" : "Show view settings"}
						on:click={toggleViewEditor}
					>
						<Icon name="panels-top-left" size={isMobileBoardLayout ? 20 : 16} />
						<span class="view-control-label">View</span>
						<span class="view-editor-chevron">
							<Icon name={viewEditorExpanded ? "chevron-up" : "chevron-down"} size={15} />
						</span>
					</button>
					{#if viewEditorExpanded}
						{#if isMobileBoardLayout}<button type="button" class="mobile-panel-backdrop" tabindex="-1" aria-label="Close view settings" on:click={() => viewEditorExpanded = false}></button>{/if}
						<div
							class="view-editor-popover"
							bind:this={viewEditorPopover}
							style={isMobileBoardLayout ? mobilePanelStyle : viewEditorPopoverStyle}
							role={isMobileBoardLayout ? "dialog" : undefined}
							aria-modal={isMobileBoardLayout ? "true" : undefined}
							aria-label={isMobileBoardLayout ? "View settings" : undefined}
						>
							{#if isMobileBoardLayout}<div class="mobile-panel-heading"><strong>View settings</strong><button type="button" on:click={() => viewEditorExpanded = false}>Done</button></div>{/if}
							<ViewEditor
								{sortSelectValue}
								{availableSortKeys}
								{isDirectionalSort}
								sortDirection={$settingsStore.sortDirection ?? "asc"}
								onSortChange={onSortChange}
								onToggleSortDirection={toggleSortDirection}
								{groupSelectValue}
								{availableGroupKeys}
								{isDirectionalGroup}
								groupDirection={$settingsStore.groupDirection ?? "asc"}
								onGroupChange={onGroupChange}
								onToggleGroupDirection={toggleGroupDirection}
								{showCollapsePastDatesToggle}
								collapsePastDates={propertyGroupSource?.collapsePastDates ?? false}
								onSetCollapsePastDates={setCollapsePastDates}
								textLiterals={$settingsStore.groupSource?.kind === "text" ? $settingsStore.groupSource.literals : []}
								textColumnLiterals={$settingsStore.columns.filter((column) => column.matchMode === "text").map((column) => column.label.trim())}
								onUpdateTextLiterals={(literals) => { $settingsStore.groupSource = { kind: "text", literals }; requestSave(); }}
								{isTagPrefixGrouping}
								{tagGroupInputMode}
								{availableTags}
								{tagGroupPrefix}
								{tagGroupIncludeTags}
								onSetTagGroupInputMode={setTagGroupInputMode}
								onUpdateTagGroupPrefix={updateTagGroupPrefix}
								onUpdateTagGroupIncludeTags={updateTagGroupIncludeTags}
								{flowDirection}
								{columnWidth}
								onSetFlowDirection={setFlowDirection}
								onSetColumnWidth={setColumnWidth}
								layout={$settingsStore.layout ?? "table"}
								isMobile={isMobileBoardLayout}
								onSetLayout={setLayout}
								columnSizing={$settingsStore.columnSizing ?? "fixed"}
								onSetColumnSizing={setColumnSizing}
								showArchivedColumn={$settingsStore.showArchivedColumn ?? false}
								intent={$settingsStore.intent ?? ""}
								onSetIntent={setIntent}
								onSetShowArchivedColumn={setShowArchivedColumn}
								savedViews={mergedSavedViews}
								{savedViewListExpanded}
								canSaveView={canSaveCurrentView}
								currentViewProperties={currentSavedViewProperties}
								onSaveCurrentView={saveCurrentView}
								onApplySavedView={applySavedView}
								onDeleteSavedView={(view) => (savedViewPendingDelete = view)}
								onToggleSavedViewList={(expanded) => (savedViewListExpanded = expanded)}
							/>
						</div>
					{/if}
				</div>

				<button
					slot="search"
					type="button"
					class="mobile-search-toggle"
					aria-label="Search tasks"
					aria-expanded={mobileSearchExpanded || !!appliedQueryText}
					on:click={toggleMobileSearch}
					inert={$dashboardOpenStore}
				>
					<Icon name="search" size={20} />
				</button>
				<div
					class="source-file-control"
					slot="files"
					bind:this={sourceFileControlContainer}
					inert={$dashboardOpenStore}
				>
					<div class="source-file-split-button">
						<button
							type="button"
							class="source-file-open-button"
							disabled={!isMobileBoardLayout && (sourceFilesOpening || selectedSourceFilePaths.length === 0)}
							aria-expanded={isMobileBoardLayout ? sourceFilePopoverExpanded : undefined}
							title={isMobileBoardLayout ? "Open source file options" : sourceFileOpenMode === "all"
								? "Open selected source files in new tabs"
								: "Open selected source files not already open"}
							aria-label={isMobileBoardLayout ? "Open source file options" : sourceFileOpenMode === "all"
								? "Open selected source files in new tabs"
								: "Open selected source files not already open"}
							on:click={() => isMobileBoardLayout ? toggleSourceFilePopover() : openSelectedSourceFiles()}
						>
							<Icon name="folder-open" size={isMobileBoardLayout ? 20 : 16} />
							<span class="source-file-control-label">Open files</span>
						</button>
						{#if !isMobileBoardLayout}
						<button
							type="button"
							class="source-file-chevron"
							disabled={sourceFilesOpening || sourceFilePaths.length === 0}
							aria-label="Choose source files to open"
							aria-expanded={sourceFilePopoverExpanded}
							on:click={() => (sourceFilePopoverExpanded = !sourceFilePopoverExpanded)}
						>
							<Icon name={sourceFilePopoverExpanded ? "chevron-up" : "chevron-down"} size={15} />
						</button>
						{/if}
					</div>
					{#if sourceFilePopoverExpanded}
						{#if isMobileBoardLayout}<button type="button" class="mobile-panel-backdrop" tabindex="-1" aria-label="Close source file options" on:click={() => sourceFilePopoverExpanded = false}></button>{/if}
						<div class="source-file-popover" role="dialog" aria-modal={isMobileBoardLayout ? "true" : undefined} aria-label="Open matching source files" style={isMobileBoardLayout ? mobilePanelStyle : ""}>
							{#if isMobileBoardLayout}<div class="mobile-panel-heading"><strong>Open matching source files</strong><button type="button" on:click={() => sourceFilePopoverExpanded = false}>Done</button></div>{/if}
							{#if !isMobileBoardLayout}<div class="source-file-popover-heading">Open matching source files</div>{/if}
							<div class="source-file-popover-count">
								{pluraliseFile(sourceFilePaths.length)} match the current filter
							</div>
							<div class="source-file-bulk-actions">
								<button type="button" on:click={() => selectAllSourceFiles(true)}>Select all</button>
								<button type="button" on:click={() => selectAllSourceFiles(false)}>Select none</button>
							</div>
							<div class="source-file-open-mode">
								<span>Skip files already open</span>
								<div
									class="checkbox-container source-file-skip-toggle"
									class:is-enabled={sourceFileOpenMode === "unopened"}
									role="switch"
									tabindex="0"
									aria-label="Skip files already open"
									aria-checked={sourceFileOpenMode === "unopened"}
									on:click={toggleSkipAlreadyOpenSourceFiles}
									on:keydown={handleSkipAlreadyOpenSourceFilesKeydown}
								></div>
							</div>
							<div class="source-file-list">
								{#each sourceFilePaths as path (path)}
									<label class="source-file-choice">
										<input
											type="checkbox"
											checked={sourceFileSelection[path] !== false}
											on:change={(event) => setSourceFileChecked(path, event.currentTarget.checked)}
										/>
										<span>{path}</span>
									</label>
								{/each}
							</div>
							<div class="source-file-popover-footer">
								{#if sourceFileOpenMode === "unopened" && selectedSourceFilePaths.length > 0 && eligibleSelectedSourceFileCount === 0}
									<span class="source-file-empty-note">All selected files are already open.</span>
								{/if}
								<button
									type="button"
									class="mod-cta"
									disabled={sourceFilesOpening || eligibleSelectedSourceFileCount === 0}
									on:click={openSelectedSourceFiles}
								>
									{sourceFileOpenMode === "unopened"
										? `Open ${pluraliseFile(eligibleSelectedSourceFileCount).replace("file", "unopened file")}`
										: `Open ${pluraliseFile(selectedSourceFilePaths.length)}`}
								</button>
							</div>
						</div>
					{/if}
				</div>
				<div slot="settings" class="settings-control" inert={$dashboardOpenStore}>
					{#if overdueRescheduleCount > 0}
						<IconButton icon="calendar-check" aria-label={overdueRescheduleLabel} on:click={rescheduleOverdueTasks} />
					{/if}
					<IconButton icon="lucide-settings" aria-label="Board settings" on:click={handleOpenSettings} />
				</div>
				<div slot="filter" class="filter-bar-container" class:mobile-search-hidden={isMobileBoardLayout && !mobileSearchExpanded && !appliedQueryText} bind:this={filterBarContainer} inert={$dashboardOpenStore}>
					<div class="filter-bar">
						<Icon name="search" size={16} opacity={0.7} />
						<input
							type="text"
							class="filter-bar-input"
							bind:this={filterInputEl}
							bind:value={filterQueryText}
							on:input={handleFilterInput}
							on:keydown={handleFilterInputKeydown}
							on:click={handleFilterInputClick}
							on:blur={hideBarSuggestions}
							placeholder={'Filter tasks — e.g. "big rocks" tag:home file:projects due:<$TODAY'}
							aria-label="Filter tasks (press Enter to apply)"
							spellcheck="false"
						/>
						{#if filterQueryText !== "" || appliedQueryText !== ""}
							<button
								class="filter-bar-clear"
								aria-label="Clear filter"
								on:click={clearFilter}
							>
								×
							</button>
						{/if}
						<button
							class="filter-bar-expand"
							aria-label={filterEditorExpanded
								? "Hide search options"
								: "Show search options"}
							aria-expanded={filterEditorExpanded}
							on:click={() => (filterEditorExpanded = !filterEditorExpanded)}
						>
							<Icon name="sliders-horizontal" size={18} />
						</button>
						</div>
						{#if filterSyntaxError}
							<div class="filter-syntax-error" role="alert">{filterSyntaxError}</div>
						{/if}
						{#if barSuggestionsVisible}
						<FilterSuggestionList
							suggestions={barSuggestions}
							selectedIndex={barSuggestionIndex}
							onAccept={acceptBarSuggestion}
						/>
					{/if}
					{#if filterEditorExpanded}
						<FilterEditor
							query={draftQuery}
							draftText={filterQueryText}
							dateKeys={dateFilterKeys}
							tagSuggestionItems={availableTags}
							fileSuggestionItems={taskFilePaths}
							propertyKeys={propertySuggestions.keys}
							propertyValues={propertySuggestions.values}
							savedFilters={savedFilterEntries}
							savedListExpanded={savedFilterListExpanded}
							onChange={applyEditorQuery}
							onSearch={searchFromEditor}
							onInvalidSearch={(message) => (filterSyntaxError = message)}
							onClear={clearFilter}
							onApplySavedFilter={applySavedFilter}
							onDeleteSavedFilter={(entry) => (savedFilterPendingDelete = entry)}
							onSaveFilter={saveCurrentFilter}
							onToggleSavedList={(expanded) => (savedFilterListExpanded = expanded)}
						/>
					{/if}
				</div>
</BoardToolbarLayout>
		</div>
		{#if savedFilterPendingDelete}
			<DeleteFilterModal
				filterText={savedFilterPendingDelete.name ?? savedFilterPendingDelete.query}
				onConfirm={confirmDeleteSavedFilter}
				onCancel={() => (savedFilterPendingDelete = undefined)}
			/>
		{/if}
		{#if savedViewPendingDelete}
			<DeleteFilterModal
				title="Delete saved view?"
				filterText={savedViewPendingDelete.name}
				onConfirm={confirmDeleteSavedView}
				onCancel={() => (savedViewPendingDelete = undefined)}
			/>
		{/if}
			<div class="board-main">
				<MobileCreationHost session={mobileCreation} />
				<div class="board-panes" class:with-archive={$settingsStore.showArchivedColumn} bind:clientWidth={boardPanesWidth}>
				<div
					class="columns"
					class:vertical-flow={isVerticalFlow && !listRenderer}
					class:list-layout={listRenderer}
					class:desktop-list-layout={listRenderer && !isMobileBoardLayout}
					class:fill-sizing={isTableFill}
					class:fill-stretch={fillStretch}
					style="--column-width: {columnWidth}px;"
					bind:clientWidth={columnsClientWidth}
					bind:offsetWidth={columnsOffsetWidth}
				>
					{#if listRenderer}
						<BoardList
							{app}
							matrix={activeMatrix}
							collapsedCells={$settingsStore.collapsedCells ?? []}
							onToggleCellCollapse={toggleCellCollapse}
							{taskActions}
							{columnTagTableStore}
							{columnColourTableStore}
							{columnMatchTagTableStore}
							{columnSubtitleTableStore}
							{...displayProps}
							{targetTaskFile}
							{targetFileIsDefault}
							onToggleCollapse={toggleColumnCollapse}
							onToggleGroupCollapse={toggleGroupCollapse}
							{cardActionMode}
							workflowColumns={columns}
							{isManualOrder}
							{manualOrder}
							{reorderEnabled}
							taskCountLabel={boardTaskCountLabel}
							{isVerticalFlow}
							mobileCreation={isMobileBoardLayout}
						>
							<svelte:fragment slot="summary-action">
								<CardActionModeSelector mode={cardActionMode} disabled={$dashboardOpenStore}
									onChange={setCardActionMode} onOpen={openCardActionModeMenu} />
							</svelte:fragment>
						</BoardList>
					{:else}
						<BoardMatrixDesktop
							{app}
							matrix={renderedMatrix}
							{taskActions}
							{columnTagTableStore}
							{columnColourTableStore}
							{columnMatchTagTableStore}
							{columnSubtitleTableStore}
							{...displayProps}
							{targetTaskFile}
							{targetFileIsDefault}
							onToggleCollapse={toggleColumnCollapse}
							onToggleGroupCollapse={toggleGroupCollapse}
							{cardActionMode}
							workflowColumns={columns}
							cardWidth={responsiveCardWidth}
							viewportWidth={matrixViewportWidth}
							fillViewport={!$settingsStore.showArchivedColumn || fillStretch}
							bind:fits={matrixFits}
							bind:summaryHeight={boardSummaryHeight}
							{isManualOrder}
							{manualOrder}
							{reorderEnabled}
							taskCountLabel={boardTaskCountLabel}
							{isVerticalFlow}
						>
							<svelte:fragment slot="summary-action">
								<CardActionModeSelector mode={cardActionMode} disabled={$dashboardOpenStore}
									onChange={setCardActionMode} onOpen={openCardActionModeMenu} />
							</svelte:fragment>
						</BoardMatrixDesktop>
					{/if}
				</div>
				{#if $settingsStore.showArchivedColumn && archiveReader}
					<div class="archive-pane" bind:offsetWidth={archivePaneWidth}>
						<ArchiveColumn {app} reader={archiveReader} width={columnWidth} headerSpacing={listRenderer ? 0 : boardSummaryHeight}
							title={$settingsStore.columns.some(column => column.label === "Archived") ? "Archived tasks" : "Archived"}
							resetKey={archiveResetKey} matches={archiveMatches} boardPath={$currentPathStore} />
					</div>
				{/if}
				</div>
			</div>
			{#if $dashboardOpenStore}
				<DashboardPanel
					{app}
					{boardIndexStore}
					{boardListSettingsStore}
					currentPath={$currentPathStore}
					getBoardStat={getDashboardBoardStat}
					onSelect={handleDashboardSelect}
					{onSetBoardHidden}
					{onReorderBoards}
					{boardCountsStore}
					{onRequestBoardCounts}
					{lastOpenedStore}
					{onCreateBoard}
					{onDeleteBoard}
					slideFrom={railOnTop ? "top" : "left"}
					onClose={() => dashboardOpenStore.set(false)}
				/>
			{/if}
			</div>
	</div>
</div>


<style lang="scss">
	.main {
		--view-toolbar-control-height: 42px;
		height: 100%;
		display: flex;
		flex-direction: column;
		font-size: var(--font-text-size);

		// While the dashboard is open the rest of the toolbar is inert (the
		// markup sets `inert`, which blocks pointer and keyboard input); the
		// dim is only visible during the panel's transition because the
		// dashboard overlay covers the toolbar in its final state.
		.board-toolbar.dashboard-open {
			.view-control,
			.filter-bar-container,
			.source-file-control,
			.settings-control {
				opacity: 0.5;
			}
		}

		.board-toolbar {
			position: relative;
			z-index: 120;
			display: flex;
			align-items: center;
			justify-content: center;
			gap: var(--size-2-2);
			width: 100%;
			max-width: min(1120px, calc(100% - var(--size-4-8)));
			margin: 0 auto var(--size-4-2) auto;
			line-height: 1;
		}

		// Positioning context for the expanded editor, which overlays the
		// board content instead of pushing it down. Constrained and centered
		// like a Google search bar rather than spanning the full board.
		.filter-bar-container {
			position: relative;
			z-index: 100;
			flex: 1 1 auto;
			min-width: 0;
			width: auto;
			max-width: none;
			margin: 0;
		}

		.view-control,
		.source-file-control,
		.settings-control {
			position: relative;
			display: flex;
			align-items: center;
			justify-content: center;
			flex: 0 0 auto;
			height: var(--view-toolbar-control-height);
			box-sizing: border-box;
		}

		.settings-control {
			gap: var(--size-2-1);
		}

		.settings-control :global(.clickable-icon) {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: var(--view-toolbar-control-height);
			height: var(--view-toolbar-control-height);
			box-sizing: border-box;
			margin: 0;
			border-radius: 999px;
		}

		.view-editor-toggle {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			gap: var(--size-2-2);
			height: var(--view-toolbar-control-height);
			min-height: 0;
			box-sizing: border-box;
			margin: 0;
			padding: 0 var(--size-4-3);
			border: var(--input-border-width, 1px) solid var(--background-modifier-border);
			border-radius: 999px;
			background: var(--background-primary);
			box-shadow: var(--shadow-s);
			color: var(--text-normal);
			font-size: var(--font-ui-small);
			font-weight: 600;
			line-height: 1;
			cursor: pointer;

			&:hover {
				background: var(--background-modifier-hover);
			}

			&.active {
				background: var(--background-primary);
				border-color: color-mix(in srgb, var(--interactive-accent) 24%, transparent);
				box-shadow: 0 0 0 2px color-mix(in srgb, var(--interactive-accent) 18%, transparent);
			}

			.view-editor-chevron {
				display: inline-flex;
				align-items: center;
				color: var(--text-muted);
			}
		}

		.view-editor-popover {
			position: absolute;
			top: calc(100% + var(--view-editor-popover-gap));
			left: 0;
			z-index: 130;
			width: max-content;
			max-width: calc(100vw - var(--size-4-8));
			max-height: min(680px, calc(100vh - 120px));
			overflow: auto;
		}

		.filter-bar {
			display: flex;
			align-items: center;
			gap: var(--size-2-3);
			height: var(--view-toolbar-control-height);
			min-height: 0;
			box-sizing: border-box;
			padding: 0 var(--size-2-3) 0 var(--size-4-3);
			background: var(--background-primary);
			border: var(--input-border-width, 1px) solid var(--background-modifier-border);
			border-radius: 999px;
			box-shadow: var(--shadow-s);

			&:focus-within {
				box-shadow: 0 0 0 2px var(--background-modifier-border-focus);
			}

			input.filter-bar-input {
				flex: 1 1 auto;
				min-width: 0;
				height: 100%;
				background: transparent;
				border: none;
				box-shadow: none;
				margin: 0;
				padding: 0;
				font-size: var(--font-ui-medium);
				line-height: 1;

				&:focus,
				&:focus-visible {
					border: none;
					box-shadow: none;
					outline: none;
				}
			}

			.filter-bar-clear,
			.filter-bar-expand {
				display: inline-flex;
				align-items: center;
				justify-content: center;
				flex: 0 0 auto;
				width: 30px;
				height: 30px;
				margin: 0;
				padding: 0;
				background: transparent;
				border: none;
				box-shadow: none;
				cursor: pointer;
				color: var(--text-muted);
				font-size: 18px;
				line-height: 1;

				&:hover {
					color: var(--text-normal);
				}
			}

			.filter-bar-expand {
				border-radius: 999px;

				&:hover {
					background: var(--background-modifier-hover);
				}
			}
		}

		// Row: the full-height rail beside .board-body. The padding lives on
		// the body so the rail can run edge to edge vertically; the shared
		// background keeps the rail gutter part of the same surface.
		.board-content {
			--view-editor-popover-gap: 8px;
			display: flex;
			flex-direction: row;
			height: 100%;
			overflow: visible;
			background: color-mix(in srgb, var(--background-primary) 92%, var(--background-secondary));

			// Top-docked rail: same two children, stacked instead of side by
			// side — the rail strip spans the full width above the body.
			&.rail-top {
				flex-direction: column;
			}
		}

		.board-body {
			position: relative;
			display: flex;
			flex-direction: column;
			flex: 1 1 0;
			min-width: 0;
			min-height: 0;
			overflow: visible;
			padding: var(--size-4-2) var(--size-4-4) 0 var(--size-4-4);
		}

		@media (max-width: 760px) {
			.board-body {
				padding-right: var(--size-4-2);
				padding-left: var(--size-4-2);
			}

			.board-toolbar {
				flex-wrap: wrap;
				justify-content: flex-start;
			}

			.filter-bar-container {
				flex-basis: 100%;
				width: 100%;
				max-width: 100%;
			}

			.settings-control {
				margin-left: auto;
			}

			.view-editor-popover {
				width: calc(100vw - var(--size-4-8));
			}

			.columns {
				scroll-snap-type: x proximity;
				scroll-padding-inline: var(--size-4-2);
				overscroll-behavior-inline: contain;
			}
		}

		// Holds the columns. The dashboard panel positions against
		// .board-body, one level up, so it covers the toolbar as well.
		.board-main {
			position: relative;
			display: flex;
			flex-direction: column;
			flex: 1 1 0;
			min-width: 0;
			min-height: 0;
		}

		.board-panes {
			display: flex;
			flex: 1 1 0;
			min-width: 0;
			min-height: 0;
			overflow-x: auto;
		}
		.board-panes.with-archive > .columns {
			flex: 0 1 auto;
			width: max-content;
			min-width: 200px;
		}
		// Fill beside the archive column, while the columns fit (SPEC 0066).
		.board-panes.with-archive > .columns.fill-stretch {
			flex: 1 1 0;
			width: auto;
		}
		// The archive column's wrapper, measured for Fill. It stretches to
		// the pane's height like the archive column did as a direct child.
		.archive-pane {
			display: flex;
			flex: 0 0 auto;
			min-height: 0;
		}

		.columns {
			flex: 1 1 0;
			width: 100%;
			min-width: 0;
			min-height: 0;
			max-width: 100%;
			box-sizing: border-box;
			overflow-x: scroll;
			overflow-y: auto;
			padding-bottom: var(--size-4-4);

			&.vertical-flow {
				overflow-x: auto;
				overflow-y: scroll;
			}

			// Fill measures this element's width; reserving the vertical
			// scrollbar keeps that width from changing when rows rewrap
			// and the scrollbar comes or goes (SPEC 0066).
			&.fill-sizing {
				scrollbar-gutter: stable;
			}

			// The stacked list fills the pane and scrolls only vertically; it
			// must not shrink to max-content beside the archived pane.
			&.list-layout {
				overflow-x: hidden;
				overflow-y: auto;
			}

			// Desktop List keeps a readable line length on wide panes instead
			// of stretching cards edge to edge (SPEC 0055). Mobile fills.
			&.desktop-list-layout > :global(.mobile-board-list) {
				max-width: var(--tlk-list-max-width, 800px);
				margin-inline: auto;
			}
		}
		.board-panes.with-archive > .columns.list-layout {
			flex: 1 1 0;
			width: auto;
		}
	}
</style>
