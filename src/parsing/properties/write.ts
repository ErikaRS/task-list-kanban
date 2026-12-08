import { DataviewSchema } from "./dataview_schema";
import { getPropertyByKey } from "./normalization";
import { PropertySchemaOption, type PropertySchema, type TaskProperty, type TaskPropertyMap } from "./property_schema";
import { TasksPluginSchema, getTasksPriorityOption, getTasksPriorityValueFromWeight } from "./tasks_schema";

export type WritableDatePropertyKey = "due" | "scheduled" | "start" | "completion";
export type EditableDatePropertyKey = Exclude<WritableDatePropertyKey, "completion">;

// Record keys force this set to stay in sync with EditableDatePropertyKey:
// adding a key to the type without listing it here (or vice versa) is a
// compile error.
const EDITABLE_DATE_PROPERTY_KEY_SET: Record<EditableDatePropertyKey, true> = {
	due: true,
	scheduled: true,
	start: true,
};

/**
 * Canonical ordered list of the editable date keys. Declaration order above
 * is the order the UI renders date fields in.
 */
export const EDITABLE_DATE_PROPERTY_KEYS = Object.keys(
	EDITABLE_DATE_PROPERTY_KEY_SET,
) as readonly EditableDatePropertyKey[];

/** Properties the date/priority editor fields can set (issue #244). */
export type EditablePropertyKey = EditableDatePropertyKey | "priority";

/** Editor field values; an empty string means the property is absent. */
export type EditablePropertyValues = Record<EditablePropertyKey, string>;

/** A changed editor field; an empty value removes the property. */
export interface PropertyEdit {
	key: EditablePropertyKey;
	value: string;
}

/**
 * The editor values for a task's current properties. Priority is the named
 * Tasks-plugin level (`high`, …). A Dataview priority outside those levels,
 * such as `[priority:: 2]`, is returned as written so the editor can show it
 * and leave it alone.
 */
export function getEditablePropertyValues(
	schema: PropertySchemaOption,
	properties: TaskPropertyMap,
): EditablePropertyValues {
	// Date-only values are parsed at UTC midnight (parseDateOnly), so read the
	// UTC day. Local formatting showed the previous day west of UTC.
	const date = (key: EditableDatePropertyKey) => {
		const value = getPropertyByKey(properties, key)?.value;
		return value instanceof Date ? value.toISOString().slice(0, 10) : "";
	};
	return {
		due: date("due"),
		scheduled: date("scheduled"),
		start: date("start"),
		priority: getEditablePriorityValue(schema, getPropertyByKey(properties, "priority")?.value),
	};
}

function getEditablePriorityValue(
	schema: PropertySchemaOption,
	value: TaskProperty["value"] | undefined,
): string {
	if (value === undefined || value === null || value instanceof Date) return "";
	if (schema === PropertySchemaOption.TasksPlugin) {
		return typeof value === "number" ? getTasksPriorityValueFromWeight(value) ?? "" : "";
	}
	const text = String(value).trim();
	return getTasksPriorityOption(text.toLowerCase())?.value ?? text;
}

/** Applies editor field changes to a task's header line in the adapter's format. */
export function applyPropertyEdits(
	adapter: PropertyWriteAdapter,
	rawLine: string,
	edits: ReadonlyArray<PropertyEdit>,
): string {
	return edits.reduce((line, { key, value }) => {
		if (key === "priority") {
			return value ? adapter.upsertPriority(line, value) : adapter.removePriority(line);
		}
		return value ? adapter.upsertDate(line, key, value) : adapter.removeDate(line, key);
	}, rawLine);
}

/** The fields whose values differ from the task's current ones. */
export function getChangedPropertyEdits(
	current: EditablePropertyValues,
	draft: EditablePropertyValues,
): PropertyEdit[] {
	return (Object.keys(current) as EditablePropertyKey[])
		.filter((key) => (draft[key] ?? "") !== current[key])
		.map((key) => ({ key, value: draft[key] ?? "" }));
}

export type WritablePropertyTarget =
	| { kind: "date"; key: EditableDatePropertyKey }
	| { kind: "priority" };

/**
 * Single source of truth for which property keys the write adapters can
 * upsert or remove on a task line. Drives both the swimlane drop
 * affordance (can this lane be a drop target?) and the write dispatch
 * (which adapter method applies).
 */
export function getWritablePropertyTarget(key: string): WritablePropertyTarget | null {
	if (key in EDITABLE_DATE_PROPERTY_KEY_SET) {
		return { kind: "date", key: key as EditableDatePropertyKey };
	}
	if (key === "priority") {
		return { kind: "priority" };
	}
	return null;
}

export interface PropertyWriteAdapter {
	schema: PropertySchemaOption.TasksPlugin | PropertySchemaOption.Dataview;
	addCompletionDateIfMissing(rawLine: string, date: string): string;
	upsertDate(rawLine: string, key: EditableDatePropertyKey, date: string): string;
	removeDate(rawLine: string, key: WritableDatePropertyKey): string;
	upsertPriority(rawLine: string, priority: string): string;
	removePriority(rawLine: string): string;
}

const TASKS_WRITERS: Record<EditableDatePropertyKey | "done", string> = {
	due: "📅",
	scheduled: "⏳",
	start: "🛫",
	done: "✅",
};

const DATAVIEW_WRITERS: Record<WritableDatePropertyKey, string> = {
	due: "due",
	scheduled: "scheduled",
	start: "start",
	completion: "completion",
};

const DATAVIEW_PRIORITY_KEY = "priority";

const TRAILING_BLOCK_LINK_REGEX = /(\s\^[a-zA-Z0-9-]+)$/;

class TasksPluginWriteAdapter implements PropertyWriteAdapter {
	schema = PropertySchemaOption.TasksPlugin as const;
	private readonly propertySchema: PropertySchema = new TasksPluginSchema();

	addCompletionDateIfMissing(rawLine: string, date: string): string {
		if (this.propertySchema.parseProperties(rawLine).has("done")) {
			return rawLine;
		}
		return appendBeforeBlockLink(rawLine, `${TASKS_WRITERS.done} ${date}`);
	}

	upsertDate(rawLine: string, key: EditableDatePropertyKey, date: string): string {
		const marker = markerForExistingTasksProperty(rawLine, key) ?? TASKS_WRITERS[key];
		const property = this.propertySchema.parseProperties(rawLine).get(key);
		return upsertProperty(rawLine, property, `${marker} ${date}`);
	}

	removeDate(rawLine: string, key: WritableDatePropertyKey): string {
		if (key === "completion") return removeCompletionDates(rawLine, this.propertySchema);
		const property = this.propertySchema.parseProperties(rawLine).get(key);
		return property ? removeProperty(rawLine, property) : rawLine;
	}

	upsertPriority(rawLine: string, priority: string): string {
		const option = getTasksPriorityOption(priority);
		if (!option) {
			return rawLine;
		}
		const property = this.propertySchema.parseProperties(rawLine).get("priority");
		return upsertProperty(rawLine, property, option.emoji);
	}

	removePriority(rawLine: string): string {
		const property = this.propertySchema.parseProperties(rawLine).get("priority");
		return property ? removeProperty(rawLine, property) : rawLine;
	}
}

class DataviewWriteAdapter implements PropertyWriteAdapter {
	schema = PropertySchemaOption.Dataview as const;
	private readonly propertySchema: PropertySchema = new DataviewSchema();

	addCompletionDateIfMissing(rawLine: string, date: string): string {
		if (hasDataviewCompletionProperty(rawLine, this.propertySchema)) {
			return rawLine;
		}
		return appendBeforeBlockLink(rawLine, formatDataviewField("completion", date));
	}

	upsertDate(rawLine: string, key: EditableDatePropertyKey, date: string): string {
		const property = this.propertySchema.parseProperties(rawLine).get(key);
		return upsertProperty(rawLine, property, formatDataviewField(DATAVIEW_WRITERS[key], date));
	}

	removeDate(rawLine: string, key: WritableDatePropertyKey): string {
		if (key === "completion") return removeCompletionDates(rawLine, this.propertySchema);
		const property = this.propertySchema.parseProperties(rawLine).get(key);
		return property ? removeProperty(rawLine, property) : rawLine;
	}

	upsertPriority(rawLine: string, priority: string): string {
		const normalizedPriority = priority.trim();
		if (!normalizedPriority) {
			return rawLine;
		}
		const property = this.propertySchema.parseProperties(rawLine).get(DATAVIEW_PRIORITY_KEY);
		return upsertProperty(rawLine, property, formatDataviewField(DATAVIEW_PRIORITY_KEY, normalizedPriority));
	}

	removePriority(rawLine: string): string {
		const property = this.propertySchema.parseProperties(rawLine).get(DATAVIEW_PRIORITY_KEY);
		return property ? removeProperty(rawLine, property) : rawLine;
	}
}

const WRITE_ADAPTERS = {
	[PropertySchemaOption.TasksPlugin]: new TasksPluginWriteAdapter(),
	[PropertySchemaOption.Dataview]: new DataviewWriteAdapter(),
} as const;

export function getPropertyWriteAdapter(
	schema: PropertySchemaOption,
): PropertyWriteAdapter | null {
	if (schema === PropertySchemaOption.TasksPlugin || schema === PropertySchemaOption.Dataview) {
		return WRITE_ADAPTERS[schema];
	}
	return null;
}

export function formatLocalDate(date: Date = new Date()): string {
	const year = date.getFullYear();
	const month = `${date.getMonth() + 1}`.padStart(2, "0");
	const day = `${date.getDate()}`.padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/** Done and Archived share a completion date until the task leaves both states. */
export function updateCompletionDateForTransition(
	rawLine: string,
	schema: PropertySchemaOption,
	wasComplete: boolean,
	isComplete: boolean,
	date?: string,
): string {
	const adapter = getPropertyWriteAdapter(schema);
	if (!adapter) return rawLine;
	if (isComplete) return date ? adapter.addCompletionDateIfMissing(rawLine, date) : rawLine;
	return wasComplete ? adapter.removeDate(rawLine, "completion") : rawLine;
}

function removeCompletionDates(rawLine: string, schema: PropertySchema): string {
	let next = rawLine;
	while (true) {
		// Bare Dataview fields extend to the end of the line. Keep the block
		// link outside the parsed field so clearing a date cannot remove it.
		const blockLink = next.match(/\s\^[a-zA-Z0-9-]+\s*$/);
		const properties = schema.parseProperties(blockLink?.index ? next.slice(0, blockLink.index) : next);
		const property = properties.get("completion") ?? properties.get("done");
		if (!property) return next;
		next = removeProperty(next, property);
	}
}

function formatDataviewField(key: string, date: string): string {
	return `[${key}:: ${date}]`;
}

function upsertProperty(rawLine: string, property: TaskProperty | undefined, replacement: string): string {
	if (!property) {
		return appendBeforeBlockLink(rawLine, replacement);
	}
	return replaceProperty(rawLine, property, replacement);
}

function replaceProperty(rawLine: string, property: TaskProperty, replacement: string): string {
	return `${rawLine.slice(0, property.startIndex)}${replacement}${rawLine.slice(property.endIndex)}`;
}

function removeProperty(rawLine: string, property: TaskProperty): string {
	const next = `${rawLine.slice(0, property.startIndex)}${rawLine.slice(property.endIndex)}`;
	return normalizeWhitespaceAroundIndex(next, property.startIndex);
}

function appendBeforeBlockLink(rawLine: string, metadata: string): string {
	const match = rawLine.match(TRAILING_BLOCK_LINK_REGEX);
	if (!match?.index) {
		return `${rawLine.trimEnd()} ${metadata}`;
	}

	const body = rawLine.slice(0, match.index).trimEnd();
	return `${body} ${metadata}${match[0]}`;
}

function normalizeWhitespaceAroundIndex(rawLine: string, index: number): string {
	let start = Math.max(0, index);
	while (start > 0 && /[ \t]/.test(rawLine[start - 1] ?? "")) {
		start -= 1;
	}

	let end = Math.min(rawLine.length, index);
	while (end < rawLine.length && /[ \t]/.test(rawLine[end] ?? "")) {
		end += 1;
	}

	const before = rawLine.slice(0, start);
	const after = rawLine.slice(end);
	const separator = before && after ? " " : "";
	return `${before}${separator}${after}`.trimEnd();
}

function markerForExistingTasksProperty(rawLine: string, key: EditableDatePropertyKey): string | undefined {
	const property = new TasksPluginSchema().parseProperties(rawLine).get(key);
	if (!property) return undefined;
	const marker = Array.from(property.rawValue.trim())[0];
	return marker;
}

function hasDataviewCompletionProperty(rawLine: string, schema: PropertySchema): boolean {
	const properties = schema.parseProperties(rawLine);
	return properties.has("completion") || properties.has("done");
}
