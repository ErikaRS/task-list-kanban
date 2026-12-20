import {
	ColumnOrderMode,
	isDirectionalSortMode,
	sortCriterionKey,
	type SortDirection,
	type SortOrderCriterion,
} from "../../parsing/properties/comparators";

/**
 * The option-value protocol shared by the view editor's sort and group
 * selects and the board logic that reads them: non-property choices use
 * sentinel values, property choices encode their key as `prop:<key>`.
 */
export const SORT_UNCHANGED_VALUE = "";
export const SORT_FILE_VALUE = "__file__";
export const SORT_TASK_NAME_VALUE = "__task_name__";
export const SORT_MANUAL_VALUE = "__manual__";

export interface SortKeyOption {
	key: string;
	label: string;
}

const PROPERTY_OPTION_PREFIX = "prop:";

export function propertyOptionValue(key: string): string {
	return `${PROPERTY_OPTION_PREFIX}${key}`;
}

/** The property key an option value encodes, or undefined for sentinels. */
export function propertyKeyFromOptionValue(value: string): string | undefined {
	return value.startsWith(PROPERTY_OPTION_PREFIX)
		? value.slice(PROPERTY_OPTION_PREFIX.length)
		: undefined;
}

export function sortSelectValueFor(
	mode: ColumnOrderMode,
	sortProperty: string | null | undefined,
): string {
	switch (mode) {
		case ColumnOrderMode.Manual:
			return SORT_MANUAL_VALUE;
		case ColumnOrderMode.TaskName:
			return SORT_TASK_NAME_VALUE;
		case ColumnOrderMode.Property:
			return sortProperty ? propertyOptionValue(sortProperty) : SORT_FILE_VALUE;
		default:
			return SORT_FILE_VALUE;
	}
}

export function sortOptionValueForCriterion(criterion: SortOrderCriterion): string {
	return sortSelectValueFor(criterion.mode, criterion.property);
}

/**
 * The sort selection an option value encodes. `property` is present only
 * for property sorts, so callers can leave the last-used sort property
 * untouched when switching between non-property modes.
 */
export function sortSelectionFromValue(value: string): {
	mode: ColumnOrderMode;
	property?: string;
} {
	const property = propertyKeyFromOptionValue(value);
	if (property !== undefined) {
		return { mode: ColumnOrderMode.Property, property };
	}
	if (value === SORT_TASK_NAME_VALUE) {
		return { mode: ColumnOrderMode.TaskName };
	}
	if (value === SORT_MANUAL_VALUE) {
		return { mode: ColumnOrderMode.Manual };
	}
	return { mode: ColumnOrderMode.FileOrder };
}

export function sortCriterionFromOptionValue(
	value: string,
	direction: SortDirection = "asc",
): SortOrderCriterion | null {
	if (value === SORT_UNCHANGED_VALUE) {
		return null;
	}
	const selection = sortSelectionFromValue(value);
	const effectiveDirection: SortDirection = isDirectionalSortMode(selection.mode)
		? direction
		: "asc";
	if (selection.mode === ColumnOrderMode.Property && selection.property) {
		return {
			mode: ColumnOrderMode.Property,
			property: selection.property,
			direction: effectiveDirection,
		};
	}
	return {
		mode: selection.mode,
		direction: effectiveDirection,
	};
}

/**
 * Returns the first unused non-`FileOrder` criterion that can be appended to
 * `orders`, or `null` when no additional tiebreaker can be added (empty list,
 * `FileOrder` at the end, or all options already used).
 */
export function nextAvailableSortCriterion(
	orders: readonly SortOrderCriterion[],
	availableSortKeys: readonly SortKeyOption[],
): SortOrderCriterion | null {
	if (orders.length === 0) {
		return null;
	}
	if (orders[orders.length - 1]?.mode === ColumnOrderMode.FileOrder) {
		return null;
	}

	const used = new Set(
		orders
			.map((order) => sortCriterionKey(order))
			.filter((key): key is string => key !== null),
	);

	for (const sortKey of availableSortKeys) {
		const candidate: SortOrderCriterion = {
			mode: ColumnOrderMode.Property,
			property: sortKey.key,
			direction: "asc",
		};
		const key = sortCriterionKey(candidate);
		if (key && !used.has(key)) {
			return candidate;
		}
	}
	if (!used.has("task-name")) {
		return { mode: ColumnOrderMode.TaskName, direction: "asc" };
	}
	if (!used.has("manual")) {
		return { mode: ColumnOrderMode.Manual, direction: "asc" };
	}
	return null;
}
