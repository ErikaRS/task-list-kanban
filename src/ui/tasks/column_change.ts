import { addTextLiteral, removeSpanCleanly, removeTextLiteral, replaceTextLiteral } from "../../parsing/text_literals/text_literals";
import { escapeRegExp } from "../../parsing/properties/value_parsers";
import {
	EMPTY_NOTE_TAGS,
	findMatchingNoteTag,
	hasOptOutMarker,
	removeOptOutMarkers,
} from "../../parsing/tags/note_tags";
import {
	getColumnDateProperty,
	getColumnText,
	getColumnPriority,
	getColumnPrioritySchema,
	getColumnWriteTags,
	isPlacementTag,
	resolveDateColumnWriteDate,
	usesDateMatching,
	usesPriorityMatching,
	usesStatusMatching,
	usesTextMatching,
	type ColumnDefinition,
} from "../columns/definitions";
import type { ColumnTag, DefaultColumns } from "../columns/columns";
import {
	getPropertyWriteAdapter,
	updateCompletionDateForTransition,
	type PropertySchemaOption,
} from "../../parsing/properties";

export type ColumnChangeOptions = {
	fromColumn: ColumnTag | undefined;
	toColumn: ColumnTag | DefaultColumns;
	columnDefinitions: ColumnDefinition[];
	propertySchemaOption: PropertySchemaOption;
	doneStatusMarker: string;
	wasDone?: boolean;
	addCompletionDate?: string;
	/** Leave the source column's placement tags in place when completing. Text is always preserved. */
	keepColumnTag?: boolean;
	/** Definitions that encoded `fromColumn`, when they differ from the destination's (column rule edits). */
	sourceColumnDefinitions?: ColumnDefinition[];
	/** Note-level frontmatter tags active for this task (SPEC 0067). */
	noteTags?: ReadonlySet<string>;
	/** True when leaving Done via a `#done` tag (or `done` note tag) on an unchecked task. */
	fromDoneTag?: boolean;
	/** Local calendar day as UTC midnight, used for relative-date columns (SPEC 0074). */
	today?: Date;
};

export type ArchiveOptions = {
	fromColumn: ColumnTag | undefined;
	columnDefinitions: ColumnDefinition[];
	propertySchemaOption: PropertySchemaOption;
	doneStatusMarker: string;
	wasDone: boolean;
	addCompletionDate?: string;
	/** Archive-status mode writes this marker instead of adding `#archived`. */
	archiveStatusMarker?: string;
	keepColumnTag?: boolean;
	/** Note-level frontmatter tags active for this task (SPEC 0067). */
	noteTags?: ReadonlySet<string>;
};

/**
 * Changes only the source fragments that encode a task's column.  In
 * particular, it never parses and rebuilds the task body, so inline tags,
 * spacing, list bullets, indentation, and block links survive unchanged.
 */
export function changeColumnTransform(rawLine: string, options: ColumnChangeOptions): string {
	const source = findColumn(options.sourceColumnDefinitions ?? options.columnDefinitions, options.fromColumn);
	const destination = isCustomColumn(options.toColumn)
		? options.columnDefinitions.find((column) => column.id === options.toColumn)
		: undefined;

	let next = rawLine;
	if (options.wasDone && options.toColumn !== "done") {
		next = replaceStatusMarker(next, " ");
	}

	// Priority describes the task, not its workflow state, so completing a
	// task never removes it.
	if (source && usesPriorityMatching(source) && options.toColumn !== "done") {
		next = getPropertyWriteAdapter(getColumnPrioritySchema(source) ?? options.propertySchemaOption)
			?.removePriority(next) ?? next;
	}

	// Dates describe the task's schedule, so completing a task never removes them.
	if (source && usesDateMatching(source) && options.toColumn !== "done") {
		const sourceDateProp = getColumnDateProperty(source);
		const destDateProp = destination && usesDateMatching(destination)
			? getColumnDateProperty(destination)
			: undefined;
		if (sourceDateProp && sourceDateProp !== destDateProp) {
			next = getPropertyWriteAdapter(options.propertySchemaOption)
				?.removeDate(next, sourceDateProp) ?? next;
		}
	}

	if (source && usesStatusMatching(source)) {
		next = replaceStatusMarker(next, " ");
	}

	if (options.toColumn === "uncategorised") {
		for (const column of options.columnDefinitions) {
			if (usesTextMatching(column)) next = removeTextLiteral(next, getColumnText(column) ?? "");
		}
	} else if (options.toColumn !== "done" && source && usesTextMatching(source)) {
		// Text may be part of the task's meaning, so completion never removes it.
		next = replaceTextLiteral(next, getColumnText(source) ?? "", getColumnText(destination) ?? null);
	}
	if (destination && usesTextMatching(destination)) {
		next = addTextLiteral(next, getColumnText(destination) ?? "");
	}

	const noteTags = options.noteTags ?? EMPTY_NOTE_TAGS;
	const sourceTags = options.toColumn === "uncategorised"
		? [...getAllPlacementTags(options.columnDefinitions, noteTags), "done"]
		: options.toColumn === "done" && options.keepColumnTag
		? []
		: [
			...(source ? getColumnSourceTags(source, noteTags) : []),
			...(options.toColumn !== "done" && (options.wasDone || options.fromDoneTag) ? ["done"] : []),
		];
	const destinationTags = destination
		? getColumnDestinationTags(destination, noteTags)
		: isCustomColumn(options.toColumn)
		? [options.toColumn]
		: [];
	next = replacePlacementTags(next, sourceTags, destinationTags, noteTags);

	if (destination && usesStatusMatching(destination)) {
		next = replaceStatusMarker(next, destination.matchStatus ?? " ");
	}

	if (destination && usesPriorityMatching(destination)) {
		const priority = getColumnPriority(destination);
		if (priority) {
			next = getPropertyWriteAdapter(getColumnPrioritySchema(destination) ?? options.propertySchemaOption)
				?.upsertPriority(next, priority) ?? next;
		}
	}

	if (destination && usesDateMatching(destination)) {
		const destDateProp = getColumnDateProperty(destination);
		const writeDate = resolveDateColumnWriteDate(destination, options.today);
		if (destDateProp && writeDate) {
			next = getPropertyWriteAdapter(options.propertySchemaOption)
				?.upsertDate(next, destDateProp, writeDate) ?? next;
		}
	}

	if (options.toColumn === "done") {
		next = replaceStatusMarker(next, options.doneStatusMarker);
	}

	return updateCompletionDateForTransition(next, options.propertySchemaOption,
		options.wasDone ?? false, options.toColumn === "done", options.addCompletionDate);
}

/**
 * Archives a task by writing only its status marker and `#archived` tag (or
 * the archive status), leaving the rest of the line untouched. Like
 * completion, archiving never removes a priority. An already-done task keeps
 * all its metadata, including the absence of a completion date.
 */
export function archiveTransform(rawLine: string, options: ArchiveOptions): string {
	const source = findColumn(options.columnDefinitions, options.fromColumn);
	const noteTags = options.noteTags ?? EMPTY_NOTE_TAGS;
	let next = rawLine;
	if (source && !options.keepColumnTag && !options.wasDone) {
		next = replacePlacementTags(next, getColumnSourceTags(source, noteTags), [], noteTags);
		if (usesTextMatching(source)) next = removeTextLiteral(next, getColumnText(source) ?? "");
	}

	if (options.archiveStatusMarker) {
		next = replaceStatusMarker(next, options.archiveStatusMarker);
	} else {
		if (!options.wasDone) {
			next = replaceStatusMarker(next, options.doneStatusMarker);
		}
		next = replacePlacementTags(next, [], ["archived"], noteTags);
	}
	if (options.addCompletionDate && !options.wasDone) {
		next = getPropertyWriteAdapter(options.propertySchemaOption)
			?.addCompletionDateIfMissing(next, options.addCompletionDate) ?? next;
	}
	return next;
}

/** Replaces only the checkbox marker. */
export function replaceStatusMarker(rawLine: string, marker: string): string {
	return rawLine.replace(/^(\s*[-*+]\s+\[)[^[\]]*(\]\s)/u, `$1${marker}$2`);
}

function findColumn(columns: ColumnDefinition[], id: ColumnTag | undefined): ColumnDefinition | undefined {
	return id ? columns.find((column) => column.id === id) : undefined;
}

function isCustomColumn(column: ColumnTag | DefaultColumns): column is ColumnTag {
	return column !== "done" && column !== "uncategorised";
}

function getColumnSourceTags(column: ColumnDefinition, noteTags: ReadonlySet<string>): string[] {
	const tags = [...getColumnWriteTags(column)];
	if (noteTags.size > 0) {
		for (const noteTag of noteTags) {
			if (isPlacementTag(column, noteTag) && !tags.includes(noteTag)) {
				tags.push(noteTag);
			}
		}
	}
	return tags;
}

function getColumnDestinationTags(column: ColumnDefinition, noteTags: ReadonlySet<string>): string[] {
	if (column.matchMode === "name" && noteTags.size > 0) {
		const matchingNoteTags = Array.from(noteTags).filter((noteTag) => isPlacementTag(column, noteTag));
		if (matchingNoteTags.length > 0) {
			return matchingNoteTags;
		}
	}
	return getColumnWriteTags(column);
}

function getAllPlacementTags(columns: ColumnDefinition[], noteTags: ReadonlySet<string>): string[] {
	return [...new Set(columns.flatMap((column) => getColumnSourceTags(column, noteTags)))];
}

export function replacePlacementTags(
	rawLine: string,
	oldTags: string[],
	newTags: string[],
	noteTags: ReadonlySet<string> = EMPTY_NOTE_TAGS,
): string {
	const newTagsLower = new Set(newTags.map((tag) => tag.toLowerCase()));
	const removableTags = oldTags.filter((tag) => !newTagsLower.has(tag.toLowerCase()));

	const lineTagsToRemove: string[] = [];
	const lineTagsToRemoveLower = new Set<string>();
	const noteMatchesToRemove = new Set<string>();
	const markersToAdd: string[] = [];
	const markersToAddLower = new Set<string>();
	const lineContent = rawLine.replace(/^\s*[-*+]\s+\[[^[\]]*\]\s/u, "");

	for (const tag of removableTags) {
		if (!lineTagsToRemoveLower.has(tag.toLowerCase())) {
			lineTagsToRemoveLower.add(tag.toLowerCase());
			lineTagsToRemove.push(tag);
		}
		const noteMatch = findMatchingNoteTag(noteTags, tag);
		if (noteMatch) {
			noteMatchesToRemove.add(noteMatch.toLowerCase());
			if (!lineTagsToRemove.includes(noteMatch)) {
				lineTagsToRemove.push(noteMatch);
			}
			const markerKey = noteMatch.toLowerCase();
			if (!markersToAddLower.has(markerKey) && !hasOptOutMarker(lineContent, noteMatch)) {
				markersToAddLower.add(markerKey);
				markersToAdd.push(noteMatch);
			}
		}
	}

	const markersToRemove: string[] = [];
	const lineTagsToAdd: string[] = [];
	for (const tag of newTags) {
		const noteMatch = findMatchingNoteTag(noteTags, tag);
		if (noteMatch) {
			markersToRemove.push(noteMatch);
			continue;
		}
		if (!hasTag(rawLine, tag)) {
			lineTagsToAdd.push(tag);
		}
	}

	let next = markersToRemove.length > 0 ? removeOptOutMarkers(rawLine, markersToRemove) : rawLine;
	const tokensToInsert = [
		...markersToAdd.map((tag) => `-#${tag}`),
		...lineTagsToAdd.map((tag) => `#${tag}`),
	];

	if (lineTagsToRemove.length === 0 && tokensToInsert.length === 0) return next;

	const matches = findTagMatches(next, lineTagsToRemove, noteMatchesToRemove);
	if (matches.length === 0) {
		return tokensToInsert.length > 0 ? appendBeforeBlockLink(next, tokensToInsert) : next;
	}

	for (let index = matches.length - 1; index >= 0; index -= 1) {
		const match = matches[index]!;
		if (index === 0 && tokensToInsert.length > 0) {
			next = `${next.slice(0, match.start)}${tokensToInsert.join(" ")}${next.slice(match.end)}`;
			continue;
		}
		next = removeSpanCleanly(next, match.start, match.end);
	}
	return next;
}

function findTagMatches(
	rawLine: string,
	tags: string[],
	caseInsensitiveLower?: ReadonlySet<string>,
): Array<{ start: number; end: number }> {
	if (tags.length === 0) return [];
	const exactTags = caseInsensitiveLower?.size
		? tags.filter((tag) => !caseInsensitiveLower.has(tag.toLowerCase()))
		: tags;
	const ciTags = caseInsensitiveLower?.size
		? tags.filter((tag) => caseInsensitiveLower.has(tag.toLowerCase()))
		: [];
	const results: Array<{ start: number; end: number }> = [];
	const collect = (list: string[], flags: string) => {
		if (list.length === 0) return;
		const alternatives = list.map(escapeRegExp).join("|");
		const expression = new RegExp(`(?<![\\p{L}\\p{N}_/-])#(?:${alternatives})(?![-_/\\p{L}\\p{N}])`, flags);
		for (const match of rawLine.matchAll(expression)) {
			results.push({ start: match.index, end: match.index + match[0].length });
		}
	};
	collect(exactTags, "gu");
	collect(ciTags, "giu");
	results.sort((a, b) => a.start - b.start);
	// Deduplicate overlapping matches in case both exact and ci matched the same span.
	return results.filter((item, idx) => idx === 0 || item.start !== results[idx - 1]!.start);
}

function hasTag(rawLine: string, tag: string): boolean {
	return findTagMatches(rawLine, [tag]).length > 0;
}

function appendBeforeBlockLink(rawLine: string, tokens: string[]): string {
	const suffix = rawLine.match(/(?:\s+\^[a-zA-Z0-9-]+\s*|\s*)$/u)!;
	return `${rawLine.slice(0, suffix.index)} ${tokens.join(" ")}${suffix[0]}`;
}
