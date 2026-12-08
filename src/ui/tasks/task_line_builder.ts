import { indentMarkdownBody, sourceLines, validateMarkdownBody } from "./markdown_source";
import { addTextLiteral } from "../../parsing/text_literals/text_literals";
import {
	type ColumnDefinition,
	type ColumnTag,
	type DefaultColumns,
} from "../columns/columns";
import {
	getColumnText,
	getColumnPriority,
	getColumnPrioritySchema,
	getColumnStatus,
} from "../columns/definitions";
import {
	getPropertyWriteAdapter,
	type EditablePropertyValues,
	type PropertySchemaOption,
} from "../../parsing/properties";
import { createSwimlanePropertyTransform } from "./swimlane_property";
import { createTaskLine } from "./task_creation";

export type NewTaskColumn = ColumnTag | DefaultColumns;

/** A swimlane property value a new task inherits from the lane it was added in. */
export interface GroupProperty {
	key: string;
	value: string | number | Date;
}

export interface NewTaskLineOptions {
	content: string;
	column: NewTaskColumn;
	columnDefinitions: ColumnDefinition[];
	getPlacementTagsForColumn: (column: ColumnTag) => string[];
	propertySchemaOption: PropertySchemaOption;
	additionalTags?: string[];
	/** Values from the new-task form's date and priority fields. */
	propertyValues?: Partial<EditablePropertyValues>;
	groupProperty?: GroupProperty | null;
	additionalText?: string[];
}

export function buildNewTaskLine({
	content,
	column,
	columnDefinitions,
	getPlacementTagsForColumn,
	propertySchemaOption,
	additionalTags = [],
	propertyValues = {},
	groupProperty = null,
	additionalText = [],
}: NewTaskLineOptions): string {
	validateMarkdownBody(content);
	const [header, ...continuation] = sourceLines(content);
	const trailing = header!.match(/[ \t]+$/)?.[0] ?? "";
	const columnDefinition =
		column === "uncategorised" || column === "done"
			? undefined
			: columnDefinitions.find((definition) => definition.id === column);
	const adapter = getPropertyWriteAdapter(propertySchemaOption);
	const priorityAdapter = getPropertyWriteAdapter(
		getColumnPrioritySchema(columnDefinition) ?? propertySchemaOption,
	);
	let taskLine = createTaskLine(
		trailing ? header!.slice(0, -trailing.length) : header!,
		column === "uncategorised" || column === "done"
			? []
			: getPlacementTagsForColumn(column),
		additionalTags,
		column === "done" ? "x" : getColumnStatus(columnDefinition) ?? " ",
	);

	const priority = getColumnPriority(columnDefinition);
	if (priority && priorityAdapter) {
		taskLine = priorityAdapter.upsertPriority(taskLine, priority);
	}

	if (adapter && groupProperty) {
		// Applied before the entered dates so a date typed in the new-task form wins.
		const transform = createSwimlanePropertyTransform(adapter, groupProperty.key, groupProperty.value);
		if (transform) {
			taskLine = transform(taskLine);
		}
	}

	if (adapter) {
		for (const key of ["due", "scheduled", "start"] as const) {
			const date = propertyValues[key];
			if (date) {
				taskLine = adapter.upsertDate(taskLine, key, date);
			}
		}
		// Last, so a priority picked in the form wins over the column's and
		// lane's. Left at None, the form adds nothing.
		if (propertyValues.priority) {
			taskLine = adapter.upsertPriority(taskLine, propertyValues.priority);
		}
	}

	for (const literal of additionalText) {
		taskLine = addTextLiteral(taskLine, literal);
	}
	const columnText = getColumnText(columnDefinition);
	if (columnText) {
		taskLine = addTextLiteral(taskLine, columnText);
	}
	return indentMarkdownBody([taskLine + trailing, ...continuation].join("\n"), "  ");
}
