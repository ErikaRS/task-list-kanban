import { isHeadingTarget } from "../../parsing/headings";
import { validateTextLiteral } from "../../parsing/text_literals/text_literals";
import { kebab } from "src/parsing/kebab/kebab";
import { isValidTag } from "src/parsing/tags/tags";
import { PropertySchemaOption } from "src/parsing/properties/property_schema";
import { TASKS_PRIORITY_OPTIONS } from "src/parsing/properties/tasks_schema";
import { RESERVED_COLUMN_KEYS, type ColumnDefinition } from "../columns/columns";
import {
	columnRuleSignature,
	getColumnPrioritySchema,
	getPriorityColumnLabel,
	isDateColumnProperty,
	MAX_DATE_COLUMN_OFFSET_DAYS,
	normalizeColumnDateRule,
	normalizeColumnFile,
	normalizePriorityMatchValue,
	getStatusColumnLabel,
	sanitizeColumnColor,
	usesDateMatching,
	usesFileMatching,
	usesPriorityMatching,
	usesStatusMatching,
	usesTagMatching,
} from "../columns/definitions";
import { validateArchiveStatusMarkers } from "../tasks/status_markers";

export function getColumnValidationError(
	columns: ColumnDefinition[],
	options: {
		doneStatusMarkers?: string;
		ignoredStatusMarkers?: string;
		cancelledStatusMarkers?: string;
		replaceArchiveTagWithStatus?: boolean;
		archiveStatusMarkers?: string;
		statusMarkerOrder?: string;
		propertySchema?: PropertySchemaOption;
		originalColumns?: ColumnDefinition[];
	} = {},
): string | null {
	const errors: string[] = [];
	const seenSignatures = new Map<string, string>();
	const doneStatusMarkers = Array.from(options.doneStatusMarkers ?? "");
	const ignoredStatusMarkers = Array.from(options.ignoredStatusMarkers ?? "");
	const cancelledStatusMarkers = Array.from(options.cancelledStatusMarkers ?? "");
	const archiveStatusMarkers = options.archiveStatusMarkers ?? "";
	const statusMarkerOrder = Array.from(options.statusMarkerOrder ?? "");
	const originalColumnsById = new Map((options.originalColumns ?? []).map((column) => [column.id, column]));

	for (const column of columns) {
		const label = column.label.trim();
		if (label.length === 0) {
			errors.push("Column labels cannot be empty.");
			continue;
		}
		if (column.color !== undefined && column.color.trim().length > 0 && !sanitizeColumnColor(column.color)) {
			errors.push(`Column "${label}" color must be #RRGGBB.`);
			continue;
		}

		if (column.matchMode === "text") {
			const error = validateTextLiteral(column.label);
			if (error) {
				errors.push(`Column "${label}": ${error}`);
				continue;
			}
		}
		const derivedTag = kebab(label);
		if (RESERVED_COLUMN_KEYS.has(derivedTag)) {
			errors.push(`Column name "${label}" conflicts with a built-in column.`);
		}

		if (usesTagMatching(column) && column.matchTags.length === 0) {
			errors.push(`Column "${label}" must define at least one explicit tag.`);
			continue;
		}

		if (usesTagMatching(column)) {
			for (const tag of column.matchTags) {
				if (!isValidTag(tag)) {
					errors.push(`Column "${label}" has an invalid tag "${tag}".`);
					break;
				}
			}
		}

		if (usesStatusMatching(column)) {
			const marker = column.matchStatus;
			if (marker == null || marker.length === 0) {
				errors.push(`Column "${label}" must define a status marker.`);
				continue;
			}
			if (Array.from(marker).length !== 1) {
				errors.push(`Column "${label}" status marker must be a single character.`);
				continue;
			}
			if (marker !== " " && /\s/.test(marker)) {
				errors.push(`Column "${label}" status marker cannot be whitespace.`);
				continue;
			}
			if (doneStatusMarkers.includes(marker)) {
				errors.push(`Column "${label}" uses done status marker "${getStatusColumnLabel(marker)}".`);
				continue;
			}
			if (ignoredStatusMarkers.includes(marker)) {
				errors.push(`Column "${label}" uses ignored status marker "${getStatusColumnLabel(marker)}".`);
				continue;
			}
		}

		if (usesPriorityMatching(column)) {
			const priority = column.matchPriority?.trim();
			if (!priority) {
				errors.push(`Column "${label}" must define a priority.`);
				continue;
			}

			const originalColumn = originalColumnsById.get(column.id);
			const priorityRuleUnchanged =
				!!originalColumn &&
				usesPriorityMatching(originalColumn) &&
				columnRuleSignature(originalColumn) === columnRuleSignature(column);
			const columnPrioritySchema = getColumnPrioritySchema(column);
			const schemaMatches = options.propertySchema === columnPrioritySchema;
			if (!schemaMatches) {
				if (priorityRuleUnchanged) {
					continue;
				}
				if (options.propertySchema === PropertySchemaOption.None) {
					errors.push(`Column "${label}" uses priority matching, but task properties are disabled.`);
					continue;
				}
				errors.push(`Column "${label}" priority matching requires the ${columnPrioritySchema === PropertySchemaOption.Dataview ? "Dataview" : "Tasks Plugin"} property schema.`);
				continue;
			}
			if (columnPrioritySchema === PropertySchemaOption.TasksPlugin && !TASKS_PRIORITY_OPTIONS.some((option) => option.value === priority)) {
				errors.push(`Column "${label}" has an unknown priority "${priority}".`);
				continue;
			}
		}

		if (usesFileMatching(column)) {
			if (column.matchHeading !== undefined && !isHeadingTarget(column.matchHeading)) {
				errors.push(`Column "${label}" has an invalid header. Enter a heading such as ## Doing.`);
				continue;
			}
			const rawPath = column.matchFile?.trim() ?? "";
			if (!rawPath) {
				errors.push(`Column "${label}" must define a file path.`);
				continue;
			}
			if (!/\.md$/i.test(rawPath)) {
				errors.push(`Column "${label}" file path must be a Markdown (.md) file.`);
				continue;
			}
			if (!normalizeColumnFile(rawPath)) {
				errors.push(`Column "${label}" has an invalid vault-relative file path.`);
				continue;
			}
		}

		if (usesDateMatching(column)) {
			const originalColumn = originalColumnsById.get(column.id);
			const dateRuleUnchanged =
				!!originalColumn &&
				usesDateMatching(originalColumn) &&
				columnRuleSignature(originalColumn) === columnRuleSignature(column);
			if (options.propertySchema === PropertySchemaOption.None) {
				if (dateRuleUnchanged) {
					continue;
				}
				errors.push(`Column "${label}" uses date matching, but task properties are disabled.`);
				continue;
			}
			if (!isDateColumnProperty(column.matchDateProperty)) {
				errors.push(`Column "${label}" must choose a date property (due, scheduled, or start).`);
				continue;
			}
			const rawRule = column.matchDateRule;
			if (!rawRule || (rawRule.minDays === undefined && rawRule.maxDays === undefined)) {
				errors.push(`Column "${label}" must define a relative date offset or range.`);
				continue;
			}
			if (
				(rawRule.minDays !== undefined && (!Number.isInteger(rawRule.minDays) || Math.abs(rawRule.minDays) > MAX_DATE_COLUMN_OFFSET_DAYS))
				|| (rawRule.maxDays !== undefined && (!Number.isInteger(rawRule.maxDays) || Math.abs(rawRule.maxDays) > MAX_DATE_COLUMN_OFFSET_DAYS))
			) {
				errors.push(`Column "${label}" date offsets must be whole numbers between -${MAX_DATE_COLUMN_OFFSET_DAYS} and ${MAX_DATE_COLUMN_OFFSET_DAYS} days.`);
				continue;
			}
			if (rawRule.minDays !== undefined && rawRule.maxDays !== undefined && rawRule.minDays > rawRule.maxDays) {
				errors.push(`Column "${label}" date range start cannot be after its end.`);
				continue;
			}
			if (!normalizeColumnDateRule(rawRule)) {
				errors.push(`Column "${label}" has an invalid relative date rule.`);
				continue;
			}
		}

		const signature = columnRuleSignature(column);
		const existingLabel = seenSignatures.get(signature);
		if (existingLabel) {
			const criterion = usesDateMatching(column)
				? "date rule"
				: usesFileMatching(column)
				? "file"
				: usesStatusMatching(column)
				? "status marker"
				: usesPriorityMatching(column)
				? `priority "${getPriorityColumnLabel(normalizePriorityMatchValue(column.matchPriority, getColumnPrioritySchema(column)))}"`
				: column.matchMode === "text"
				? "text"
				: "tag";
			errors.push(`Columns "${existingLabel}" and "${label}" match the same ${criterion}.`);
		} else {
			seenSignatures.set(signature, label);
		}

		if (usesTagMatching(column) && column.matchTags.length === 1) {
			const nameEquivalent = `name:${kebab(column.matchTags[0]!)}`;
			const nameCollision = seenSignatures.get(nameEquivalent);
			if (nameCollision) {
				errors.push(`Columns "${nameCollision}" and "${label}" match the same tag.`);
			}
		}

		if (column.matchMode === "name") {
			const tagsEquivalent = `tags:${derivedTag}`;
			const tagsCollision = seenSignatures.get(tagsEquivalent);
			if (tagsCollision) {
				errors.push(`Columns "${tagsCollision}" and "${label}" match the same tag.`);
			}
		}
	}

	if (options.replaceArchiveTagWithStatus) {
		const archiveErrors = validateArchiveStatusMarkers(archiveStatusMarkers);
		if (archiveErrors.length > 0) {
			errors.push(archiveErrors[0]!);
		} else {
			for (const marker of Array.from(archiveStatusMarkers)) {
				if (doneStatusMarkers.includes(marker)) {
					errors.push(`Archive status marker "${marker}" is also a done status marker.`);
					break;
				}
				if (cancelledStatusMarkers.includes(marker)) {
					errors.push(`Archive status marker "${marker}" is also a cancelled status marker.`);
					break;
				}
				if (ignoredStatusMarkers.includes(marker)) {
					errors.push(`Archive status marker "${marker}" is also an ignored status marker.`);
					break;
				}
				if (statusMarkerOrder.includes(marker)) {
					errors.push(`Archive status marker "${marker}" is also in the status marker order.`);
					break;
				}
				const column = columns.find((candidate) => usesStatusMatching(candidate) && candidate.matchStatus === marker);
				if (column) {
					errors.push(`Archive status marker "${marker}" is also used by column "${column.label.trim()}".`);
					break;
				}
			}
		}
	}

	return errors.length > 0 ? errors[0]! : null;
}
