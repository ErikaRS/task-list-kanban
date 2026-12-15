import { expect } from "vitest";
import { kebab } from "src/parsing/kebab/kebab";
import { type ColumnDefinition, type ColumnTag } from "src/ui/columns/columns";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
	Task,
	tryParseTaskLineFacts,
} from "../task";
import { taskVisibility } from "../task_reading";
import { getTagsFromContent } from "src/parsing/tags/tags";
import { NoneSchema } from "src/parsing/properties/none_schema";
import { PropertySchemaOption, type PropertySchema } from "src/parsing/properties/property_schema";

export function createNameModeColumns(labels: string[]): ColumnDefinition[] {
	return labels.map((label) => ({
		id: kebab<ColumnTag>(label),
		label,
		matchMode: "name",
		matchTags: [],
	}));
}

export function createTagModeColumns(
	definitions: Array<{ id: string; label: string; matchTags: string[] }>,
): ColumnDefinition[] {
	return definitions.map(({ id, label, matchTags }) => ({
		id: id as ColumnTag,
		label,
		matchMode: "tags",
		matchTags,
	}));
}

export function createStatusModeColumns(
	definitions: Array<{ id: string; label: string; matchStatus: string }>,
): ColumnDefinition[] {
	return definitions.map(({ id, label, matchStatus }) => ({
		id: id as ColumnTag,
		label,
		matchMode: "status",
		matchTags: [],
		matchStatus,
	}));
}

export function createPriorityModeColumns(
	definitions: Array<{ id: string; label: string; matchPriority: string; matchPropertySchema?: PropertySchemaOption.TasksPlugin | PropertySchemaOption.Dataview }>,
): ColumnDefinition[] {
	return definitions.map(({ id, label, matchPriority, matchPropertySchema }) => ({
		id: id as ColumnTag,
		label,
		matchMode: "priority",
		matchTags: [],
		matchPriority,
		matchPropertySchema,
	}));
}

export interface TaskParseOptions {
	columns?: ColumnDefinition[];
	consolidateTags?: boolean;
	noteTags?: ReadonlySet<string>;
	doneStatusMarkers?: string;
	cancelledStatusMarkers?: string;
	ignoredStatusMarkers?: string;
	replaceArchiveTagWithStatus?: boolean;
	archiveStatusMarkers?: string;
	propertySchema?: PropertySchema;
	rowIndex?: number;
	path?: string;
}

const defaultColumns = createNameModeColumns(["column"]);

export function parseTask(taskString: string, options: TaskParseOptions = {}): Task {
	const columns = options.columns ?? defaultColumns;

	const facts = tryParseTaskLineFacts(taskString);
	expect(facts).not.toBeNull();
	expect(taskVisibility(
		{ rawLine: taskString, status: facts!.status, content: facts!.content, tags: getTagsFromContent(facts!.content) },
		{
			ignoredStatusMarkers: options.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
			replaceArchiveTagWithStatus: options.replaceArchiveTagWithStatus,
			archiveStatusMarkers: options.archiveStatusMarkers,
			noteTags: options.noteTags,
		},
		new Set(),
	)).toBe("visible");

	return new Task(
		taskString,
		{ path: options.path ?? "/" },
		options.rowIndex ?? 0,
		{
			columnDefinitions: columns,
			consolidateTags: options.consolidateTags ?? false,
			inheritNoteTags: Boolean(options.noteTags && options.noteTags.size > 0),
			noteTags: options.noteTags,
			doneStatusMarkers: options.doneStatusMarkers ?? DEFAULT_DONE_STATUS_MARKERS,
			cancelledStatusMarkers: options.cancelledStatusMarkers ?? DEFAULT_CANCELLED_STATUS_MARKERS,
			ignoredStatusMarkers: options.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
			replaceArchiveTagWithStatus: options.replaceArchiveTagWithStatus ?? false,
			archiveStatusMarkers: options.archiveStatusMarkers ?? "",
			propertySchema: options.propertySchema ?? new NoneSchema(),
		}
	);
}

export function parseTaskWithColumns(taskString: string, columns: ColumnDefinition[], options: Omit<TaskParseOptions, "columns"> = {}): Task {
	return parseTask(taskString, {
		...options,
		columns,
	});
}

export { defaultColumns };
