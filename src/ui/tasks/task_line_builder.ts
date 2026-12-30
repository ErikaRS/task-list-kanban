import type { HeadingTarget } from "../../parsing/headings";
import { indentMarkdownBody, sourceLines, validateMarkdownBody } from "./markdown_source";
import { addTextLiteral } from "../../parsing/text_literals/text_literals";
import {
	type ColumnDefinition,
	type ColumnTag,
	type DefaultColumns,
} from "../columns/columns";
import { getTagsFromContent } from "../../parsing/tags/tags";
import {
	computeEffectiveTags,
	EMPTY_NOTE_TAGS,
	findMatchingNoteTag,
} from "../../parsing/tags/note_tags";
import { getSchemaImpl } from "../../parsing/properties";
import {
	dateMatchesColumnRule,
	getColumnDateProperty,
	getColumnDateRule,
	getColumnText,
	getColumnPriority,
	getColumnPrioritySchema,
	getColumnStatus,
	isPlacementTag,
	resolveDateColumnWriteDate,
} from "../columns/definitions";
import { getToday } from "../filters/date_filter";
import { replacePlacementTags } from "./column_change";
import { parseSourceTaskLine } from "./source_block";
import { placeTaskLine, readTaskLine } from "./task_reading";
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
	/** Note-level frontmatter tags of the destination note when inheritNoteTags is on (SPEC 0067). */
	noteTags?: ReadonlySet<string>;
	/** Vault-relative path of the destination note (SPEC 0073). */
	filePath?: string;
	heading?: HeadingTarget;
	/** Local calendar day as UTC midnight, used for relative-date columns (SPEC 0074). */
	today?: Date;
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
	noteTags = EMPTY_NOTE_TAGS,
	filePath,
	heading,
	today = getToday(),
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
	const rawPlacementTags =
		column === "uncategorised" || column === "done"
			? []
			: getPlacementTagsForColumn(column);
	const placementTags = noteTags.size === 0
		? rawPlacementTags
		: columnDefinition?.matchMode === "name"
		? Array.from(noteTags).some((noteTag) => isPlacementTag(columnDefinition, noteTag))
			? []
			: rawPlacementTags
		: rawPlacementTags.filter((tag) => !noteTags.has(tag));
	const filteredAdditionalTags = noteTags.size === 0
		? additionalTags
		: additionalTags.filter((tag) => !findMatchingNoteTag(noteTags, tag.trim().replace(/^#/, "")));
	let taskLine = createTaskLine(
		trailing ? header!.slice(0, -trailing.length) : header!,
		placementTags,
		filteredAdditionalTags,
		column === "done" ? "x" : getColumnStatus(columnDefinition) ?? " ",
	);

	const priority = getColumnPriority(columnDefinition);
	if (priority && priorityAdapter) {
		taskLine = priorityAdapter.upsertPriority(taskLine, priority);
	}

	const columnDateProp = getColumnDateProperty(columnDefinition);
	const columnDateRule = getColumnDateRule(columnDefinition);
	const columnWriteDate = resolveDateColumnWriteDate(columnDefinition, today);
	if (adapter && columnDateProp && columnWriteDate) {
		taskLine = adapter.upsertDate(taskLine, columnDateProp, columnWriteDate);
	}

	if (adapter && groupProperty) {
		// If the column itself defines a relative-date rule on the same property,
		// inherit the swimlane's exact date only when it satisfies the column's range.
		const conflictsWithDateColumn =
			columnDateProp !== undefined
			&& columnDateRule !== undefined
			&& groupProperty.key === columnDateProp
			&& !(groupProperty.value instanceof Date && dateMatchesColumnRule(groupProperty.value, columnDateRule, today));
		if (!conflictsWithDateColumn) {
			// Applied before the entered dates so a date typed in the new-task form wins.
			const transform = createSwimlanePropertyTransform(adapter, groupProperty.key, groupProperty.value);
			if (transform) {
				taskLine = transform(taskLine);
			}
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
	if (noteTags.size > 0 && column !== "done") {
		taskLine = cancelHijackingNoteTags(taskLine, column, columnDefinitions, propertySchemaOption, noteTags, filePath, today, heading);
	}
	return indentMarkdownBody([taskLine + trailing, ...continuation].join("\n"), "  ");
}

function cancelHijackingNoteTags(
	taskLine: string,
	targetColumn: NewTaskColumn,
	columnDefinitions: ColumnDefinition[],
	propertySchemaOption: PropertySchemaOption,
	noteTags: ReadonlySet<string>,
	filePath?: string,
	today?: Date,
	heading?: HeadingTarget,
): string {
	const schema = getSchemaImpl(propertySchemaOption);
	const expectedColumn = targetColumn === "uncategorised" ? undefined : targetColumn;
	let next = taskLine;
	for (let step = 0; step < noteTags.size; step += 1) {
		const parsed = parseSourceTaskLine(next);
		if (!parsed) break;
		const { effectiveTags } = computeEffectiveTags(parsed.content, getTagsFromContent(parsed.content), noteTags);
		const reading = readTaskLine(next, parsed.status || " ", { doneStatusMarkers: "xX", propertySchema: schema });
		const placement = placeTaskLine(
			{ rawLine: next, status: parsed.status || " ", content: parsed.content, tags: effectiveTags, path: filePath, heading },
			reading,
			columnDefinitions,
			propertySchemaOption,
			{ today },
		);
		if (placement.column === expectedColumn) break;
		if (placement.column === "done") {
			const updated = replacePlacementTags(next, ["done"], [], noteTags);
			if (updated === next) break;
			next = updated;
			continue;
		}
		const hijackingColumn = placement.matched;
		if (!hijackingColumn) break;
		const hijackingNoteTags = Array.from(noteTags).filter((noteTag) => isPlacementTag(hijackingColumn, noteTag));
		if (hijackingNoteTags.length === 0) break;
		const updated = replacePlacementTags(next, hijackingNoteTags, [], noteTags);
		if (updated === next) break;
		next = updated;
	}
	return next;
}
