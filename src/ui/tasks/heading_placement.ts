import { computeEffectiveTags, EMPTY_NOTE_TAGS } from "../../parsing/tags/note_tags";
import { getTagsFromContent } from "../../parsing/tags/tags";
import { getSchemaImpl, type PropertySchemaOption } from "../../parsing/properties";
import { sameHeading, isHeadingTarget, type HeadingDestination, type HeadingTarget } from "../../parsing/headings";
import { getColumnFile, type ColumnDefinition } from "../columns/definitions";
import { parseTaskForest } from "./task_tree";
import { parseSourceTaskLine } from "./source_block";
import { placeTaskLine, readTaskLine } from "./task_reading";

export function resolvesToColumn(row: string, filePath: string, heading: HeadingTarget | null | undefined,
	column: string, columns: ColumnDefinition[], schema: PropertySchemaOption,
	noteTags: ReadonlySet<string> = EMPTY_NOTE_TAGS, doneStatusMarkers = "xX", today?: Date): boolean {
	const parsed = parseSourceTaskLine(row);
	if (!parsed) return false;
	const status = parsed.status || " ";
	const { effectiveTags } = computeEffectiveTags(parsed.content, getTagsFromContent(parsed.content), noteTags);
	const reading = readTaskLine(row, status, { doneStatusMarkers, propertySchema: getSchemaImpl(schema) });
	if (reading.done) return column === "done";
	const placement = placeTaskLine({ rawLine: row, content: parsed.content, status, tags: effectiveTags, path: filePath, heading: heading ?? undefined },
		reading, columns, schema, { today });
	return (placement.column ?? "uncategorised") === column;
}

/** Validate the two creation axes before any file or heading is written. */
export function creationSection(column: ColumnDefinition | undefined, filePath: string, group?: HeadingDestination): HeadingTarget | null | undefined {
	if (column?.matchMode === "file") {
		if (getColumnFile(column) !== filePath) throw new Error("The column fixes a different destination file.");
		if (column.matchHeading !== undefined && !isHeadingTarget(column.matchHeading)) throw new Error("Repair this column's invalid Header destination.");
	}
	if (group) {
		if (group.filePath !== filePath || (column?.matchMode === "file" && column.matchHeading !== undefined && !sameHeading(column.matchHeading, group.heading))) {
			throw new Error("The column and header group have conflicting destinations.");
		}
		return group.heading;
	}
	return column?.matchMode === "file" ? column.matchHeading : undefined;
}

/** Find the newly inserted item around the changed source range, including identical neighboring cards. */
export function insertedTaskHeading(before: string, after: string, path: string): HeadingTarget | undefined {
	let offset = 0;
	while (offset < before.length && offset < after.length && before[offset] === after[offset]) offset++;
	const nodes = parseTaskForest(after, path).tasks;
	return (nodes.find(node => node.source && node.source.start <= offset && node.source.end > offset)
		?? nodes.find(node => node.source && node.source.start >= offset))?.heading;
}
