// Reading a task line under a board's settings (SPEC 0069). The task tree
// holds only what every reader agrees on; everything that needs a board
// setting to read (visibility, done, properties, column) is derived here,
// as pure functions of a line's facts and the settings.
import { getTagsFromContent } from "../../parsing/tags/tags";
import { computeEffectiveTags, EMPTY_NOTE_TAGS } from "../../parsing/tags/note_tags";
import { getSchemaImpl } from "../../parsing/properties";
import { PropertySchemaOption, type PropertySchema, type TaskPropertyMap } from "../../parsing/properties/property_schema";
import { getTasksPriorityValueFromWeight } from "../../parsing/properties/tasks_schema";
import type { ColumnDefinition, ColumnTag, DefaultColumns } from "../columns/columns";
import {
	getColumnPrioritySchema,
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

/** Returns line facts with effective tags (line tags + uncancelled note tags, SPEC 0067). */
export function effectiveTaskLineFacts(
	facts: TaskLineFacts,
	noteTags?: ReadonlySet<string>,
): TaskLineFacts {
	if (!noteTags || noteTags.size === 0) return facts;
	const { effectiveTags } = computeEffectiveTags(facts.content, facts.tags, noteTags);
	return { ...facts, tags: effectiveTags };
}

export function isArchivedTaskString(
	input: string,
	statusMode = false,
	markers = "",
	noteTags: ReadonlySet<string> = EMPTY_NOTE_TAGS,
): boolean {
	const parsed = parseSourceTaskLine(input);
	if (!parsed) return false;
	if (statusMode) return isStatusMatch(parsed.status, markers);
	const { effectiveTags } = computeEffectiveTags(parsed.content, getTagsFromContent(parsed.content), noteTags);
	return effectiveTags.has("archived");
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
		noteTags?: ReadonlySet<string>;
	},
	excludedTaskTags: ReadonlySet<string>,
): TaskVisibility {
	const effective = effectiveTaskLineFacts(facts, settings.noteTags);
	if (isStatusMatch(effective.status, settings.ignoredStatusMarkers)) {
		return "ignored";
	}
	for (const tag of effective.tags) {
		if (excludedTaskTags.has(tag.toLowerCase())) {
			return "ignored";
		}
	}
	const archived = settings.replaceArchiveTagWithStatus
		? isStatusMatch(effective.status, settings.archiveStatusMarkers ?? "")
		: effective.tags.has("archived");
	return archived ? "archived" : "visible";
}

export type TaskLineReading = {
	readonly done: boolean;
	readonly cancelled: boolean;
	readonly properties: TaskPropertyMap;
};

/** Done-ness, cancellation, and properties of a task line under the board's markers and schema. */
export function readTaskLine(
	rawLine: string,
	status: string,
	settings: { doneStatusMarkers: string; cancelledStatusMarkers?: string; propertySchema: PropertySchema },
): TaskLineReading {
	return {
		done: isStatusMatch(status, settings.doneStatusMarkers),
		cancelled: isStatusMatch(status, settings.cancelledStatusMarkers ?? ""),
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
 * listed before a tag column wins over that tag. Without `statusPlaces`,
 * the status is not matched at all (SPEC 0070: an open subtask).
 */
export function placeTaskLine(
	facts: TaskLineFacts,
	reading: TaskLineReading,
	columnDefinitions: ColumnDefinition[],
	propertySchema: PropertySchemaOption,
	{ statusPlaces = true }: { statusPlaces?: boolean } = {},
): TaskPlacement {
	const matched = resolveMatchedColumnDefinition(columnDefinitions, {
		tags: facts.tags,
		content: facts.content,
		status: statusPlaces ? facts.status : undefined,
		priority: getTaskPriorityMatchValue(propertySchema, reading.properties),
		prioritySchema: propertySchema === PropertySchemaOption.TasksPlugin
			? PropertySchemaOption.TasksPlugin
			: propertySchema === PropertySchemaOption.Dataview
			? PropertySchemaOption.Dataview
			: undefined,
		priorities: getTaskPriorityMatchValues(facts.rawLine, columnDefinitions, propertySchema, reading.properties),
	});
	let taggedColumn: ColumnTag | undefined;
	if (matched) {
		if (usesTextMatching(matched)) {
			taggedColumn = matched.id;
		} else {
			for (const tag of facts.tags) {
				if (isPlacementTag(matched, tag)) {
					taggedColumn = matched.id;
					break;
				}
			}
		}
	}
	return { matched, column: reading.done ? undefined : columnFromLine(facts, matched), taggedColumn };
}

/** The board column a task shows in: Done when done, else where its line places it. */
export type BoardColumn = ColumnTag | "done" | "uncategorised";

/**
 * Resolves the board column bucket for a parsed task, or `null` for an
 * unchecked archived task (which is excluded from active board buckets).
 */
export function resolveBoardColumn(task: {
	done: boolean;
	column: ColumnTag | DefaultColumns | "archived" | undefined;
}): BoardColumn | null;
export function resolveBoardColumn(task: {
	done: boolean;
	column: string | undefined;
}): string | null;
export function resolveBoardColumn(task: {
	done: boolean;
	column: string | undefined;
}): string | null {
	if (task.done || task.column === "done") return "done";
	if (task.column === "archived") return null;
	return task.column ?? "uncategorised";
}

/** Whether a subtask's status places it (SPEC 0070): open (`[ ]`) can't be told from unset, so it never does. */
export function subtaskStatusPlaces(status: string): boolean {
	return status !== " ";
}

/**
 * Resolves a task line's board column together with the `TaskPlacement`
 * computed along the way (when placement ran), so callers that build a card
 * immediately afterward don't need to run `placeTaskLine` a second time.
 */
export function resolveTaskColumn(
	facts: TaskLineFacts,
	reading: TaskLineReading,
	parentColumn: BoardColumn | undefined,
	columnDefinitions: ColumnDefinition[],
	propertySchema: PropertySchemaOption,
): { column: BoardColumn; placement?: TaskPlacement } {
	if (parentColumn === undefined) {
		if (reading.done) return { column: "done" };
		const placement = placeTaskLine(facts, reading, columnDefinitions, propertySchema);
		return { column: placement.column ?? "uncategorised", placement };
	}
	if (reading.done || reading.cancelled) return { column: parentColumn };
	const placement = placeTaskLine(
		facts,
		reading,
		columnDefinitions,
		propertySchema,
		{ statusPlaces: subtaskStatusPlaces(facts.status) },
	);
	return { column: placement.column ?? parentColumn, placement };
}

/**
 * The column a task line puts its task in. A top-level task (no
 * `parentColumn`) goes where its line places it, as it always has. A
 * subtask (SPEC 0070) goes where its own signals place it, or else rides
 * with its parent: done and cancelled subtasks always ride, and an open
 * status is no signal.
 */
export function taskColumn(
	facts: TaskLineFacts,
	reading: TaskLineReading,
	parentColumn: BoardColumn | undefined,
	columnDefinitions: ColumnDefinition[],
	propertySchema: PropertySchemaOption,
): BoardColumn {
	return resolveTaskColumn(facts, reading, parentColumn, columnDefinitions, propertySchema).column;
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

function getTaskPriorityMatchValues(
	rawLine: string,
	columnDefinitions: ColumnDefinition[],
	activeSchema: PropertySchemaOption,
	activeProperties: TaskPropertyMap,
): Partial<Record<PriorityColumnSchema, string | undefined>> | undefined {
	let needsTasks = false;
	let needsDataview = false;
	for (const column of columnDefinitions) {
		if (!usesPriorityMatching(column)) continue;
		const schema = getColumnPrioritySchema(column);
		if (schema === PropertySchemaOption.TasksPlugin) needsTasks = true;
		else if (schema === PropertySchemaOption.Dataview) needsDataview = true;
	}
	if (!needsTasks && !needsDataview) return undefined;

	const priorities: Partial<Record<PriorityColumnSchema, string | undefined>> = {};
	if (needsTasks) {
		priorities[PropertySchemaOption.TasksPlugin] = getTaskPriorityMatchValue(
			PropertySchemaOption.TasksPlugin,
			activeSchema === PropertySchemaOption.TasksPlugin
				? activeProperties
				: getSchemaImpl(PropertySchemaOption.TasksPlugin).parseProperties(rawLine),
		);
	}
	if (needsDataview) {
		priorities[PropertySchemaOption.Dataview] = getTaskPriorityMatchValue(
			PropertySchemaOption.Dataview,
			activeSchema === PropertySchemaOption.Dataview
				? activeProperties
				: getSchemaImpl(PropertySchemaOption.Dataview).parseProperties(rawLine),
		);
	}
	return priorities;
}
