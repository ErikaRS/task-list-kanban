import { parseDateOnly } from "../../parsing/properties/value_parsers";
import type { TaskPropertyMap } from "../../parsing/properties/property_schema";
import type {
	DateFilterCondition,
	DateFilterOperator,
} from "../settings/settings_store";

export const TODAY_FILTER_VALUE = "$TODAY";
const MS_PER_DAY = 86_400_000;

/**
 * Formats a UTC-midnight date (as returned by `getToday()` or `parseDateOnly`)
 * shifted by `days` calendar days as `YYYY-MM-DD`.
 */
export function addCalendarDays(baseUtcMidnight: Date, days: number): string {
	const shifted = new Date(Date.UTC(
		baseUtcMidnight.getUTCFullYear(),
		baseUtcMidnight.getUTCMonth(),
		baseUtcMidnight.getUTCDate() + days,
	));
	return shifted.toISOString().slice(0, 10);
}

/** Exact signed calendar-day delta (`toCalendarDay(value) - today`), 0 = today. */
export function calendarDayOffset(value: Date, today: Date): number {
	return Math.round((toCalendarDay(value).getTime() - today.getTime()) / MS_PER_DAY);
}

/** Formats a UTC-midnight day (as returned by `getToday()`) as `YYYY-MM-DD`. */
export function formatUtcDayKey(utcMidnight: Date): string {
	return utcMidnight.toISOString().slice(0, 10);
}

export const DATE_FILTER_OPERATORS: ReadonlyArray<{
	value: DateFilterOperator;
	label: string;
	symbol: string;
}> = [
	{ value: "before", label: "before", symbol: "<" },
	{ value: "on-or-before", label: "on or before", symbol: "<=" },
	{ value: "on", label: "on", symbol: "=" },
	{ value: "on-or-after", label: "on or after", symbol: ">=" },
	{ value: "after", label: "after", symbol: ">" },
];

/**
 * Encodes the user's local calendar day of `now` as UTC midnight so it compares
 * against `parseDateOnly()` values without timezone drift. Never reads UTC
 * year/month/day from `now`, so late-evening local times stay on the local day.
 */
export function localCalendarDay(now: Date = new Date()): Date {
	return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

/**
 * UTC midnight of the user's local calendar day. Parsed date-only values are
 * stored as UTC midnight of their written calendar date (see parseDateOnly),
 * so encoding "today" the same way makes every comparison an exact
 * local-calendar-day comparison via getTime().
 */
export function getToday(): Date {
	return localCalendarDay(new Date());
}

/**
 * Resolves the condition's value to a comparison date, or null for an
 * invalid/incomplete condition (unparseable or empty fixed date). Null
 * conditions are skipped rather than hiding tasks.
 */
export function resolveConditionDate(
	condition: DateFilterCondition,
	today: Date,
): Date | null {
	if (condition.value === TODAY_FILTER_VALUE) {
		return today;
	}
	return parseDateOnly(condition.value);
}

/**
 * Values at exactly UTC midnight are the canonical date-only encoding and
 * pass through; datetime values (Dataview) are truncated to their local
 * calendar day so they compare consistently with $TODAY and date-only values.
 */
export function toCalendarDay(value: Date): Date {
	const isDateOnlyEncoding =
		value.getUTCHours() === 0 &&
		value.getUTCMinutes() === 0 &&
		value.getUTCSeconds() === 0 &&
		value.getUTCMilliseconds() === 0;
	if (isDateOnlyEncoding) {
		return value;
	}
	return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
}

export function matchesOperator(
	actual: number,
	expected: number,
	operator: DateFilterOperator,
): boolean {
	switch (operator) {
		case "before":
			return actual < expected;
		case "on-or-before":
			return actual <= expected;
		case "on":
			return actual === expected;
		case "on-or-after":
			return actual >= expected;
		case "after":
			return actual > expected;
	}
}

/**
 * ANDs all valid conditions. A task with no value (or a non-date value) for
 * a condition's property always passes that condition: filters never hide
 * tasks that lack the filtered property.
 */
export function taskMatchesDateConditions(
	task: { properties: TaskPropertyMap },
	conditions: DateFilterCondition[],
	today: Date,
): boolean {
	for (const condition of conditions) {
		const conditionDate = resolveConditionDate(condition, today);
		if (!conditionDate) {
			continue;
		}

		const value = task.properties.get(condition.property)?.value;
		if (!(value instanceof Date)) {
			continue;
		}

		if (
			!matchesOperator(
				toCalendarDay(value).getTime(),
				conditionDate.getTime(),
				condition.operator,
			)
		) {
			return false;
		}
	}
	return true;
}
