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

export interface PropertyCompareOptions {
	statusMarkerOrder?: string;
	doneStatusMarkers?: string;
	propertySchema?: PropertySchemaOption;
}

const defaultCollator = new Intl.Collator();

export function compareLocaleStrings(a: string, b: string): number {
	return defaultCollator.compare(a, b);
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
