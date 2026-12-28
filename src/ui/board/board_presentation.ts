// Board presentation: which tasks a board shows and where (SPEC 0057).
//
// The single place that turns a board's tasks and resolved settings into
// what a renderer draws: the applied filter, the filtered tasks, the matrix
// (column grouping, uncategorized/done visibility, ordering with RTL/BTT
// reversal, swimlanes, collapse), the count label, and the flow axis.
//
// Renderers must not re-derive any of this inline: the full board
// (`main.svelte`) and the read-only embedded board both call it, and a rule
// added in one renderer only makes the two silently disagree.
import type { Task } from "../tasks/task";
import {
	FlowDirection,
	VisibilityOption,
	PropertyDisplayMode,
	type SettingValues,
} from "../settings/settings_store";
import {
	isEmptyFilterQuery,
	parseFilterQueryResult,
	taskMatchesFilterQuery,
	type FilterQuery,
} from "../filters/filter_query";
import { getSchemaImpl } from "../../parsing/properties/index";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { getBoardTaskCount } from "../board_counts";
import {
	deriveBoardMatrix,
	hideSwimlanesWithOnlyCollapsedContent,
	type BoardMatrix,
	type PrimaryBucketId,
} from "./board_matrix";
import { listCellKey } from "./list_layout";
import { groupBucketBelongsToSource } from "../tasks/task_grouping";

export interface BoardFilter {
	query: FilterQuery;
	/** The parser's message when the query text does not parse. */
	error?: string;
	/** True for a non-empty query, and for a query that failed to parse. */
	isFiltered: boolean;
}

/** Date property names the filter language accepts for this board. */
export function boardDateFilterKeys(
	settings: Pick<SettingValues, "propertySchema">,
): string[] {
	return getSchemaImpl(settings.propertySchema ?? PropertySchemaOption.None)
		.knownKeys()
		.filter((key) => key.type === "date")
		.map((key) => key.key);
}

export function resolveBoardFilter(
	queryText: string,
	dateFilterKeys: string[],
): BoardFilter {
	const { query, error } = parseFilterQueryResult(queryText, dateFilterKeys);
	return {
		query,
		...(error ? { error } : {}),
		isFiltered: !!error || !isEmptyFilterQuery(query),
	};
}

/** A filter that fails to parse shows nothing rather than everything. */
function filterBoardTasks(
	tasks: Task[],
	filter: BoardFilter,
	today: Date,
): Task[] {
	if (filter.error) return [];
	if (!filter.isFiltered) return tasks;
	return tasks.filter((task) => taskMatchesFilterQuery(task, filter.query, today));
}

export function boardTaskCountLabel(
	allTasks: readonly Task[],
	filteredTasks: readonly Task[],
	isFiltered: boolean,
	showArchivedColumn: boolean,
): string {
	const total = getBoardTaskCount(allTasks);
	const label = isFiltered
		? `${getBoardTaskCount(filteredTasks)} of ${total} tasks`
		: `Total: ${total} tasks`;
	return label + (showArchivedColumn ? " (active)" : "");
}

function isVerticalFlowDirection(flowDirection: FlowDirection | undefined): boolean {
	return flowDirection === FlowDirection.TopToBottom ||
		flowDirection === FlowDirection.BottomToTop;
}

/**
 * The display settings both renderers pass to the Table and List components
 * (and through them to cards). A new display setting goes here, so the full
 * board and embedded boards can't disagree on it.
 */
export function boardDisplayProps(settings: SettingValues) {
	return {
		taskColors: settings.taskColors,
		quickAction: settings.quickAction,
		showFilepath: settings.showFilepath ?? true,
		consolidateTags: settings.consolidateTags ?? false,
		excludedTags: settings.excludedTags ?? [],
		propertyDisplay: settings.propertyDisplay ?? PropertyDisplayMode.None,
		propertySchemaOption: settings.propertySchema ?? PropertySchemaOption.None,
		treatNestedTasksAsSubtasks: settings.treatNestedTasksAsSubtasks ?? true,
		uncategorizedColumnName: settings.uncategorizedColumnName,
		doneColumnName: settings.doneColumnName,
		columnSizing: settings.columnSizing ?? "fixed",
	};
}

export type BoardDisplayProps = ReturnType<typeof boardDisplayProps>;

/**
 * The exact slice of `SettingValues` that `presentBoard`, `deriveBoardMatrix`,
 * and `resolveBoardSectionFolds` read. Typing `BoardPresentationInput.settings`
 * against this list guarantees display-only settings (e.g. `columnWidth`,
 * `intent`, `taskColors`) cannot trigger or drift from presentation caching.
 */
export const PRESENTATION_SETTING_KEYS = [
	"columns",
	"sortOrders",
	"columnOrderMode",
	"sortProperty",
	"sortDirection",
	"statusMarkerOrder",
	"doneStatusMarkers",
	"propertySchema",
	"manualOrder",
	"collapsedColumns",
	"collapsedGroups",
	"collapsedCells",
	"expandedSections",
	"collapseEmptySections",
	"uncategorizedVisibility",
	"uncategorizedColumnName",
	"doneVisibility",
	"doneColumnName",
	"flowDirection",
	"groupSource",
	"groupDirection",
	"excludedTags",
	"showArchivedColumn",
] as const satisfies readonly (keyof SettingValues)[];

export type BoardPresentationSettings = Pick<
	SettingValues,
	(typeof PRESENTATION_SETTING_KEYS)[number]
>;

export function boardPresentationSettingsKey(
	settings: BoardPresentationSettings,
	collapsedColumns?: Iterable<string>,
): string {
	const values: Record<string, unknown> = {};
	for (const key of PRESENTATION_SETTING_KEYS) {
		values[key] = settings[key];
	}
	if (collapsedColumns !== undefined) {
		values.collapsedColumns = Array.from(collapsedColumns);
	}
	return JSON.stringify(values);
}

export interface BoardPresentationInput {
	/** Every parsed task in the board's scope. */
	tasks: Task[];
	settings: BoardPresentationSettings;
	filter: BoardFilter;
	/**
	 * Collapsed column ids. The full board keeps these in a session store
	 * seeded from settings; omitted, `settings.collapsedColumns` applies.
	 */
	collapsedColumns?: Iterable<string>;
	/** Do not discard saved exceptions while the task index is incomplete. */
	foldsReady?: boolean;
	today: Date;
}

export interface BoardPresentation {
	filteredTasks: Task[];
	/** The complete matrix; selection and task actions use this one. */
	matrix: BoardMatrix;
	/** `matrix` minus swimlanes whose cards are all in collapsed columns. */
	renderedMatrix: BoardMatrix;
	countLabel: string;
	isVerticalFlow: boolean;
	/** Saved exceptions after removing any that now match the default. */
	foldState: BoardFoldState;
}

export function presentBoard(input: BoardPresentationInput): BoardPresentation {
	const { tasks, settings, filter, today } = input;
	const filteredTasks = filterBoardTasks(tasks, filter, today);
	const collapsedColumns = input.collapsedColumns === undefined
		? settings.collapsedColumns
		: Array.from(input.collapsedColumns);
	const baseMatrix = deriveBoardMatrix(
		filteredTasks,
		settings.columns,
		{ ...settings, collapsedColumns },
		today,
	);
	const { matrix, foldState } = resolveBoardSectionFolds(baseMatrix, { ...settings, collapsedColumns }, input.foldsReady !== false && !filter.error);
	return {
		filteredTasks,
		matrix,
		foldState,
		renderedMatrix: hideSwimlanesWithOnlyCollapsedContent(matrix),
		countLabel: boardTaskCountLabel(
			tasks,
			filteredTasks,
			filter.isFiltered,
			settings.showArchivedColumn ?? false,
		),
		isVerticalFlow: isVerticalFlowDirection(settings.flowDirection),
	};
}

export type BoardSectionKind = "column" | "group" | "cell";
export interface BoardFoldState {
	collapsedColumns: string[];
	collapsedGroups: string[];
	collapsedCells: string[];
	expandedSections: string[];
}

export function boardSectionKey(kind: BoardSectionKind, id: string): string {
	return JSON.stringify([kind, id]);
}

/** A click stores only a departure from the current automatic default. */
export function toggleBoardSectionCollapse(
	settings: SettingValues,
	kind: BoardSectionKind,
	id: string,
	isCollapsed: boolean,
	defaultCollapsed: boolean,
): BoardFoldState {
	const state = readBoardFoldState(settings);
	const field = collapsedField(kind);
	const key = boardSectionKey(kind, id);
	state[field] = state[field].filter(value => value !== id);
	state.expandedSections = state.expandedSections.filter(value => value !== key);
	const nextCollapsed = !isCollapsed;
	if (nextCollapsed !== defaultCollapsed) {
		if (nextCollapsed) state[field].push(id);
		else state.expandedSections.push(key);
	}
	return state;
}

function collapsedField(kind: BoardSectionKind): "collapsedColumns" | "collapsedGroups" | "collapsedCells" {
	return kind === "column" ? "collapsedColumns" : kind === "group" ? "collapsedGroups" : "collapsedCells";
}

function readBoardFoldState(
	settings: Pick<SettingValues, "collapsedColumns" | "collapsedGroups" | "collapsedCells" | "expandedSections">,
): BoardFoldState {
	return {
		collapsedColumns: [...(settings.collapsedColumns ?? [])],
		collapsedGroups: [...(settings.collapsedGroups ?? [])],
		collapsedCells: [...(settings.collapsedCells ?? [])],
		expandedSections: [...(settings.expandedSections ?? [])],
	};
}

export function boardFoldStateChanged(settings: SettingValues, next: BoardFoldState): boolean {
	return (Object.keys(next) as (keyof BoardFoldState)[]).some(field =>
		JSON.stringify(settings[field] ?? []) !== JSON.stringify(next[field]));
}

function resolveBoardSectionFolds(
	base: BoardMatrix,
	settings: BoardPresentationSettings,
	ready: boolean,
): { matrix: BoardMatrix; foldState: BoardFoldState } {
	const foldState = readBoardFoldState(settings);
	const expanded = new Set(!settings.collapseEmptySections && ready ? [] : foldState.expandedSections);
	const collapsed = {
		column: new Set(foldState.collapsedColumns),
		group: new Set(foldState.collapsedGroups),
		cell: new Set(foldState.collapsedCells),
	};
	function resolve(kind: BoardSectionKind, id: string, empty: boolean): boolean {
		const defaultCollapsed = !!settings.collapseEmptySections && empty;
		const key = boardSectionKey(kind, id);
		if (ready) {
			if (defaultCollapsed) collapsed[kind].delete(id);
			else expanded.delete(key);
		}
		if (collapsed[kind].has(id)) return true;
		if (expanded.has(key)) return false;
		return defaultCollapsed;
	}
	const matrix: BoardMatrix = {
		primaryAxis: base.primaryAxis.map(bucket => {
			const empty = Object.values(base.cells[bucket.id] ?? {}).every(cell => cell.isEmpty);
			return { ...bucket, defaultCollapsed: !!settings.collapseEmptySections && empty,
				collapsed: resolve("column", bucket.id, empty) };
		}),
		secondaryAxis: base.secondaryAxis.map(bucket => {
			const realGroup = bucket.meta?.source?.kind !== "none";
			const empty = base.primaryAxis.every(primary => base.cells[primary.id]?.[bucket.id]?.isEmpty !== false);
			return { ...bucket, defaultCollapsed: realGroup && !!settings.collapseEmptySections && empty,
				collapsed: realGroup ? resolve("group", bucket.id, empty) : false };
		}),
		cells: Object.fromEntries(Object.entries(base.cells).map(([primaryId, cells]) => [
			primaryId,
			Object.fromEntries(Object.entries(cells).map(([secondaryId, cell]) => [
				secondaryId,
				{ ...cell, defaultCollapsed: !!settings.collapseEmptySections && cell.isEmpty,
					collapsed: resolve("cell", listCellKey(secondaryId, primaryId as PrimaryBucketId), cell.isEmpty) },
			])),
		])),
	};
	// Dynamic lanes disappear when their last task leaves. They are empty,
	// not a reason to preserve a now-redundant manual fold indefinitely.
	if (ready) {
		const source = settings.groupSource ?? { kind: "none" };
		const presentGroups = new Set(base.secondaryAxis.map(bucket => bucket.id));
		const presentColumns = new Set<string>(base.primaryAxis.map(bucket => bucket.id));
		const hiddenEmptyColumns = new Set<string>();
		for (const [id, visibility] of [["uncategorised", settings.uncategorizedVisibility ?? VisibilityOption.Auto], ["done", settings.doneVisibility ?? VisibilityOption.AlwaysShow]] as const) {
			if (visibility === VisibilityOption.Auto && !presentColumns.has(id)) {
				hiddenEmptyColumns.add(id);
				resolve("column", id, true);
			}
		}
		for (const id of collapsed.group) {
			if (!presentGroups.has(id) && groupBucketBelongsToSource(id, source)) resolve("group", id, true);
		}
		for (const id of collapsed.cell) {
			try {
				const pair: unknown = JSON.parse(id);
				if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string"
					&& groupBucketBelongsToSource(pair[0], source)
					&& ((!presentGroups.has(pair[0]) && presentColumns.has(pair[1])) || hiddenEmptyColumns.has(pair[1]))) {
					resolve("cell", id, true);
				}
			} catch { /* Legacy or foreign keys remain untouched. */ }
		}
	}
	foldState.collapsedColumns = [...collapsed.column];
	foldState.collapsedGroups = [...collapsed.group];
	foldState.collapsedCells = [...collapsed.cell];
	foldState.expandedSections = [...expanded];
	return { matrix, foldState };
}
