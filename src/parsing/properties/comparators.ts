import type { Task } from "../../ui/tasks/task";
import { PropertySchemaOption, UNIVERSAL_STATUS_PROPERTY_KEY } from "./property_schema";
import { getTasksPriorityOption, NONE_PRIORITY_WEIGHT } from "./tasks_schema";

export enum ColumnOrderMode {
	FileOrder = "file",
	TaskName = "task-name",
	Property = "property",
	Manual = "manual",
}

export type SortDirection = "asc" | "desc";

export interface SortOrderCriterion {
	mode: ColumnOrderMode;
	/** Property key when `mode === ColumnOrderMode.Property`; omitted otherwise. */
	property?: string | null;
	/** Sort direction for directional modes (`TaskName`, `Property`); `"asc"` otherwise. */
	direction: SortDirection;
}

export interface LegacySortFields {
	sortOrders?: readonly SortOrderCriterion[] | undefined;
	columnOrderMode?: ColumnOrderMode | undefined;
	sortProperty?: string | null | undefined;
	sortDirection?: SortDirection | undefined;
}

export interface PropertyCompareOptions {
	statusMarkerOrder?: string;
	doneStatusMarkers?: string;
	propertySchema?: PropertySchemaOption;
}

const defaultCollator = new Intl.Collator();
// Numeric-aware so "Task 2" sorts before "Task 10".
const taskNameCollator = new Intl.Collator(undefined, { numeric: true });

export function compareLocaleStrings(a: string, b: string): number {
	return defaultCollator.compare(a, b);
}

export function compareByFile(
	a: Pick<Task, "path" | "rowIndex">,
	b: Pick<Task, "path" | "rowIndex">,
): number {
	if (a.path === b.path) {
		return a.rowIndex - b.rowIndex;
	}
	return compareLocaleStrings(a.path, b.path);
}

export function compareByTaskName(
	a: Pick<Task, "content">,
	b: Pick<Task, "content">,
	direction: SortDirection,
): number {
	const result = taskNameCollator.compare(a.content.trim(), b.content.trim());
	return direction === "desc" ? -result : result;
}

export function isDirectionalSortMode(mode: ColumnOrderMode): boolean {
	return mode === ColumnOrderMode.TaskName || mode === ColumnOrderMode.Property;
}

/**
 * Canonical deduplication key for a sort criterion, or `null` if invalid
 * (for example, a Property criterion with an empty key).
 */
export function sortCriterionKey(criterion: Pick<SortOrderCriterion, "mode" | "property">): string | null {
	switch (criterion.mode) {
		case ColumnOrderMode.FileOrder:
			return "file";
		case ColumnOrderMode.TaskName:
			return "task-name";
		case ColumnOrderMode.Manual:
			return "manual";
		case ColumnOrderMode.Property: {
			const trimmed = criterion.property?.trim();
			return trimmed ? `prop:${trimmed}` : null;
		}
		default:
			return null;
	}
}

export const DEFAULT_SORT_ORDERS: readonly SortOrderCriterion[] = [
	{ mode: ColumnOrderMode.FileOrder, direction: "asc" },
];

/**
 * Normalizes a multi-sort chain:
 * - drops invalid criteria (e.g. Property without a key),
 * - normalizes direction (`"asc"` for non-directional modes) and omits `property` on non-property modes,
 * - deduplicates by criterion key (keeping the first occurrence),
 * - treats `FileOrder` as terminal (nothing after it can ever tie-break) and drops a redundant
 *   trailing `FileOrder` when earlier criteria already exist,
 * - falls back to `[FileOrder]` when empty.
 */
export function normalizeSortOrders(
	criteria: readonly SortOrderCriterion[] | undefined,
): SortOrderCriterion[] {
	if (!criteria || criteria.length === 0) {
		return [{ mode: ColumnOrderMode.FileOrder, direction: "asc" }];
	}

	const result: SortOrderCriterion[] = [];
	const seen = new Set<string>();

	for (const item of criteria) {
		const key = sortCriterionKey(item);
		if (!key || seen.has(key)) continue;

		if (item.mode === ColumnOrderMode.FileOrder) {
			if (result.length === 0) {
				return [{ mode: ColumnOrderMode.FileOrder, direction: "asc" }];
			}
			// File order is already the implicit final tiebreaker; stop here.
			break;
		}

		seen.add(key);
		if (item.mode === ColumnOrderMode.Property) {
			result.push({
				mode: ColumnOrderMode.Property,
				property: item.property!.trim(),
				direction: item.direction === "desc" ? "desc" : "asc",
			});
		} else if (item.mode === ColumnOrderMode.TaskName) {
			result.push({
				mode: ColumnOrderMode.TaskName,
				direction: item.direction === "desc" ? "desc" : "asc",
			});
		} else {
			result.push({
				mode: ColumnOrderMode.Manual,
				direction: "asc",
			});
		}
	}

	return result.length > 0
		? result
		: [{ mode: ColumnOrderMode.FileOrder, direction: "asc" }];
}

/**
 * Resolves the active sort chain from settings, preferring `sortOrders` and
 * falling back to legacy single-sort fields (`columnOrderMode`, `sortProperty`,
 * `sortDirection`).
 */
export function resolveSortOrders(settings: LegacySortFields): SortOrderCriterion[] {
	if (settings.sortOrders && settings.sortOrders.length > 0) {
		return normalizeSortOrders(settings.sortOrders);
	}
	const mode = settings.columnOrderMode ?? ColumnOrderMode.FileOrder;
	const direction: SortDirection = settings.sortDirection === "desc" ? "desc" : "asc";
	if (mode === ColumnOrderMode.Property) {
		return normalizeSortOrders([{ mode, property: settings.sortProperty ?? null, direction }]);
	}
	return normalizeSortOrders([{ mode, direction }]);
}

export function hasManualSort(orders: readonly SortOrderCriterion[]): boolean {
	return orders.some((order) => order.mode === ColumnOrderMode.Manual);
}

export function splitSortOrdersAtManual(orders: readonly SortOrderCriterion[]): {
	hasManual: boolean;
	preceding: SortOrderCriterion[];
	following: SortOrderCriterion[];
} {
	const manualIndex = orders.findIndex((order) => order.mode === ColumnOrderMode.Manual);
	if (manualIndex === -1) {
		return { hasManual: false, preceding: [...orders], following: [] };
	}
	return {
		hasManual: true,
		preceding: orders.slice(0, manualIndex),
		following: orders.slice(manualIndex + 1),
	};
}

/**
 * Compares two tasks lexicographically across an ordered list of non-manual
 * sort criteria. Returns `0` when all criteria tie.
 */
export function compareTasksByCriteria(
	a: Task,
	b: Task,
	criteria: readonly SortOrderCriterion[],
	options: PropertyCompareOptions = {},
): number {
	for (const criterion of criteria) {
		let result = 0;
		switch (criterion.mode) {
			case ColumnOrderMode.FileOrder:
				result = compareByFile(a, b);
				break;
			case ColumnOrderMode.TaskName:
				result = compareByTaskName(a, b, criterion.direction);
				break;
			case ColumnOrderMode.Property:
				if (criterion.property) {
					result = compareByProperty(a, b, criterion.property, criterion.direction, options);
				}
				break;
			case ColumnOrderMode.Manual:
				result = 0;
				break;
		}
		if (result !== 0) {
			return result;
		}
	}
	return 0;
}

/**
 * Compares two parsed property values with typed ordering.
 *
 * - dates by chronological order
 * - numbers (including priority weights) by numeric order
 * - everything else by lexical order
 *
 * Callers are expected to handle missing values (null) before delegating here.
 */
export function compareValues(
	a: string | number | Date,
	b: string | number | Date
): number {
	if (a instanceof Date && b instanceof Date) {
		return a.getTime() - b.getTime();
	}
	if (typeof a === "number" && typeof b === "number") {
		return a - b;
	}
	return defaultCollator.compare(String(a), String(b));
}

export function getPriorityWeight(value: string | number | Date): number | null {
	if (typeof value === "number") {
		return value;
	}
	if (typeof value === "string") {
		return getTasksPriorityOption(value.toLowerCase().trim())?.weight ?? null;
	}
	return null;
}

/**
 * Compares two tasks by a parsed property value.
 *
 * Missing values sort after present values when ascending and before present
 * values when descending. The direction also flips the ordering of present
 * values.
 */
export function compareByProperty(
	a: Task,
	b: Task,
	key: string,
	direction: SortDirection,
	options: PropertyCompareOptions = {},
): number {
	const aValue = a.properties.get(key)?.value ?? null;
	const bValue = b.properties.get(key)?.value ?? null;

	if (key === "priority") {
		return comparePriorityValues(aValue, bValue, direction, options.propertySchema);
	}

	if (aValue === null && bValue === null) return 0;
	if (aValue === null) return direction === "desc" ? -1 : 1;
	if (bValue === null) return direction === "desc" ? 1 : -1;

	if (key === UNIVERSAL_STATUS_PROPERTY_KEY) {
		return compareStatusMarkerValues(
			aValue,
			bValue,
			options.statusMarkerOrder ?? "",
			options.doneStatusMarkers ?? "",
			direction,
		);
	}

	const result = compareValues(aValue, bValue);
	return direction === "desc" ? -result : result;
}

function comparePriorityValues(
	a: string | number | Date | null,
	b: string | number | Date | null,
	direction: SortDirection,
	propertySchema: PropertySchemaOption | undefined,
): number {
	const schema = propertySchema ?? inferPrioritySchema(a, b);
	if (a === null && b === null) return 0;
	if (schema === PropertySchemaOption.Dataview) {
		if (a === null) return 1;
		if (b === null) return -1;
	}
	const aWeight = a === null ? NONE_PRIORITY_WEIGHT : getPriorityWeight(a) ?? 0;
	const bWeight = b === null ? NONE_PRIORITY_WEIGHT : getPriorityWeight(b) ?? 0;
	const result = aWeight - bWeight;
	return direction === "desc" ? -result : result;
}

function inferPrioritySchema(
	a: string | number | Date | null,
	b: string | number | Date | null,
): PropertySchemaOption {
	return typeof a === "number" || typeof b === "number"
		? PropertySchemaOption.TasksPlugin
		: PropertySchemaOption.Dataview;
}

export function compareStatusMarkerValues(
	a: string | number | Date,
	b: string | number | Date,
	statusMarkerOrder: string,
	doneStatusMarkers = "",
	direction: SortDirection = "asc",
): number {
	const aMarker = String(a);
	const bMarker = String(b);
	const doneRankByMarker = createMarkerRankMap(doneStatusMarkers);
	const aDoneRank = doneRankByMarker.get(aMarker);
	const bDoneRank = doneRankByMarker.get(bMarker);

	if (aDoneRank !== undefined && bDoneRank !== undefined) {
		return aDoneRank - bDoneRank;
	}
	if (aDoneRank !== undefined) return 1;
	if (bDoneRank !== undefined) return -1;

	const rankByMarker = createStatusMarkerRankMap(statusMarkerOrder);
	const aRank = rankByMarker.get(aMarker);
	const bRank = rankByMarker.get(bMarker);
	let result: number;

	if (aRank !== undefined && bRank !== undefined) {
		result = aRank - bRank;
	} else if (aRank !== undefined) {
		result = -1;
	} else if (bRank !== undefined) {
		result = 1;
	} else {
		result = defaultCollator.compare(aMarker, bMarker);
	}

	return direction === "desc" ? -result : result;
}

const RANK_MAP_CACHE_LIMIT = 64;
const statusOrderRankCache = new Map<string, Map<string, number>>();
const markerRankCache = new Map<string, Map<string, number>>();

function createStatusMarkerRankMap(statusMarkerOrder: string): Map<string, number> {
	const cached = statusOrderRankCache.get(statusMarkerOrder);
	if (cached) return cached;
	const map = buildMarkerRankMap(getOrderedStatusMarkers(statusMarkerOrder));
	if (statusOrderRankCache.size >= RANK_MAP_CACHE_LIMIT) statusOrderRankCache.clear();
	statusOrderRankCache.set(statusMarkerOrder, map);
	return map;
}

export function getOrderedStatusMarkers(statusMarkerOrder: string): string[] {
	const orderedMarkers = Array.from(statusMarkerOrder);
	if (!orderedMarkers.includes(" ")) {
		orderedMarkers.unshift(" ");
	}
	return orderedMarkers;
}

function createMarkerRankMap(markers: string): Map<string, number> {
	const cached = markerRankCache.get(markers);
	if (cached) return cached;
	const map = buildMarkerRankMap(Array.from(markers));
	if (markerRankCache.size >= RANK_MAP_CACHE_LIMIT) markerRankCache.clear();
	markerRankCache.set(markers, map);
	return map;
}

function buildMarkerRankMap(markers: Iterable<string>): Map<string, number> {
	const rankByMarker = new Map<string, number>();
	for (const marker of markers) {
		if (!rankByMarker.has(marker)) {
			rankByMarker.set(marker, rankByMarker.size);
		}
	}

	return rankByMarker;
}
