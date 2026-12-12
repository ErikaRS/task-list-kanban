// Reading a task line under a board's settings (SPEC 0069). The task tree
// holds only what every reader agrees on; everything that needs a board
// setting to read (visibility, done, properties, column) is derived here,
// as pure functions of a line's facts and the settings.
import { getTagsFromContent } from "../../parsing/tags/tags";
import { getSchemaImpl } from "../../parsing/properties";
import { PropertySchemaOption, type PropertySchema, type TaskPropertyMap } from "../../parsing/properties/property_schema";
import { getTasksPriorityValueFromWeight } from "../../parsing/properties/tasks_schema";
import type { ColumnDefinition, ColumnTag } from "../columns/columns";
import {
	isPlacementTag,
	type PriorityColumnSchema,
	resolveMatchedColumnDefinition,
	usesPriorityMatching,
	usesStatusMatching,
	usesTextMatching,
} from "../columns/definitions";
import { parseSourceTaskLine } from "./source_block";

/** The facts of a task line a reading needs; a `TaskNode` has them all. */
export type TaskLineFacts = {
	/** The task's first line, as written. */
	readonly rawLine: string;
	/** The checkbox marker, `" "` when empty. */
	readonly status: string;
	/** The text after the checkbox, without a trailing block link. */
	readonly content: string;
	/** Tags written on the line itself. */
	readonly tags: ReadonlySet<string>;
};

/**
 * Common helper to check if a checkbox status matches any of the provided markers.
 * Properly handles multi-codepoint Unicode characters using Array.from.
 */
export function isStatusMatch(statusContent: string | undefined, markers: string): boolean {
	if (!statusContent || !markers) return false;

	// Convert to arrays of Unicode code points to handle multi-codepoint chars
	const contentChars = Array.from(statusContent);
	const markersChars = Array.from(markers);

	// Valid checkbox content must be exactly one code point
	// Note: This will work correctly for most emoji and Unicode characters
	// though it may not handle complex grapheme clusters perfectly
	if (contentChars.length !== 1) {
		return false;
	}

	const singleChar = contentChars[0];
	if (!singleChar) return false;

	// Check if the checkbox content matches any of the provided markers
	return markersChars.includes(singleChar);
}

export function isArchivedTaskString(input: string, statusMode = false, markers = ""): boolean {
	const parsed = parseSourceTaskLine(input);
	return parsed !== null && (statusMode
		? isStatusMatch(parsed.status, markers)
		: getTagsFromContent(parsed.content).has("archived"));
}

export type TaskVisibility = "visible" | "ignored" | "archived";

/**
 * Whether a board shows a task line: ignored by status marker or excluded
 * tag, archived by tag or status, or visible.
 */
export function taskVisibility(
	facts: TaskLineFacts,
	settings: {
		ignoredStatusMarkers: string;
		replaceArchiveTagWithStatus?: boolean;
		archiveStatusMarkers?: string;
	},
	excludedTaskTags: ReadonlySet<string>,
): TaskVisibility {
	if (isStatusMatch(facts.status, settings.ignoredStatusMarkers)
		|| Array.from(facts.tags).some((tag) => excludedTaskTags.has(tag.toLowerCase()))) {
		return "ignored";
	}
	return isArchivedTaskString(facts.rawLine, settings.replaceArchiveTagWithStatus ?? false, settings.archiveStatusMarkers ?? "")
		? "archived"
		: "visible";
}

export type TaskLineReading = {
	readonly done: boolean;
	readonly properties: TaskPropertyMap;
};

/** Done-ness and properties of a task line under the board's markers and schema. */
export function readTaskLine(
	rawLine: string,
	status: string,
	settings: { doneStatusMarkers: string; propertySchema: PropertySchema },
): TaskLineReading {
	return {
		done: isStatusMatch(status, settings.doneStatusMarkers),
		properties: settings.propertySchema.parseProperties(rawLine),
	};
}

export type TaskPlacement = {
	/** The board column the line matches, if any. */
	readonly matched: ColumnDefinition | undefined;
	/**
	 * The column the line places the task in, before done applies: a `#done`
	 * tag, a placement tag of the matched column, or a status, priority, or
	 * text match. Undefined for done tasks, which the board shows in Done.
	 */
	readonly column: ColumnTag | "done" | undefined;
	/**
	 * The column identified by placement tags or a text literal, set for done
	 * tasks too, so moving a done task out of Done follows the column its
	 * kept metadata identifies.
	 */
	readonly taggedColumn: ColumnTag | undefined;
};

/**
 * Where a task line goes on a board. The board's columns are matched in one
 * pass in board order (tag columns by specificity), so a status column
 * listed before a tag column wins over that tag.
 */
export function placeTaskLine(
	facts: TaskLineFacts,
	reading: TaskLineReading,
	columnDefinitions: ColumnDefinition[],
	propertySchema: PropertySchemaOption,
): TaskPlacement {
	const matched = resolveMatchedColumnDefinition(columnDefinitions, {
		tags: new Set(facts.tags),
		content: facts.content,
		status: facts.status,
		priority: getTaskPriorityMatchValue(propertySchema, reading.properties),
		prioritySchema: propertySchema === PropertySchemaOption.TasksPlugin
			? PropertySchemaOption.TasksPlugin
			: propertySchema === PropertySchemaOption.Dataview
			? PropertySchemaOption.Dataview
			: undefined,
		priorities: getTaskPriorityMatchValues(facts.rawLine),
	});
	const taggedColumn = matched && (usesTextMatching(matched) || Array.from(facts.tags).some((tag) => isPlacementTag(matched, tag)))
		? matched.id
		: undefined;
	return { matched, column: reading.done ? undefined : columnFromLine(facts, matched), taggedColumn };
}

function columnFromLine(facts: TaskLineFacts, matched: ColumnDefinition | undefined): ColumnTag | "done" | undefined {
	// The first tag that places the task wins, in the order the line has them.
	for (const tag of facts.tags) {
		if (tag === "done") return "done";
		if (matched && isPlacementTag(matched, tag)) return matched.id;
	}
	if (matched && (usesStatusMatching(matched) || usesPriorityMatching(matched) || usesTextMatching(matched))) {
		return matched.id;
	}
	return undefined;
}

function getTaskPriorityMatchValue(
	propertySchemaOption: PropertySchemaOption,
	properties: TaskPropertyMap,
): string | undefined {
	const priority = properties.get("priority");
	if (propertySchemaOption === PropertySchemaOption.TasksPlugin && typeof priority?.value === "number") {
		return getTasksPriorityValueFromWeight(priority.value);
	}
	if (propertySchemaOption === PropertySchemaOption.Dataview && typeof priority?.value === "string") {
		return priority.value.trim();
	}
	return undefined;
}

function getTaskPriorityMatchValues(rawLine: string): Partial<Record<PriorityColumnSchema, string | undefined>> {
	return {
		[PropertySchemaOption.TasksPlugin]: getTaskPriorityMatchValue(
			PropertySchemaOption.TasksPlugin,
			getSchemaImpl(PropertySchemaOption.TasksPlugin).parseProperties(rawLine),
		),
		[PropertySchemaOption.Dataview]: getTaskPriorityMatchValue(
			PropertySchemaOption.Dataview,
			getSchemaImpl(PropertySchemaOption.Dataview).parseProperties(rawLine),
		),
	};
}
