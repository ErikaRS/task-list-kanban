import type { Brand } from "src/brand";
import { editableMarkdownSource, legacyBreaksToMarkdown, markdownBlock, markdownBody, paragraphContinuation, sourceLines, type MarkdownSource } from "./markdown_source";
import type {
	ColumnPlacementTagTable,
	ColumnDefinition,
	ColumnTag,
	DefaultColumns,
} from "../columns/columns";
import { getTagsFromContent, isValidTag } from "src/parsing/tags/tags";
import {
	isPlacementTag,
	type PriorityColumnSchema,
	resolveMatchedColumnDefinition,
	usesPriorityMatching,
	usesStatusMatching,
	usesTextMatching,
} from "../columns/definitions";
import { PropertySchemaOption, type PropertySchema, type TaskPropertyMap } from "../../parsing/properties/property_schema";
import { getTasksPriorityValueFromWeight } from "../../parsing/properties/tasks_schema";
import { getSchemaImpl } from "../../parsing/properties";
import { getOrderedStatusMarkers } from "../../parsing/properties/comparators";
import type { StatusRoleSettings } from "./status_choices";
import {
	flattenSourceBlockNodes,
	getVisibleSourceTaskDescendants,
	parseSourceTaskLine,
	type SourceBlockNode,
	type SourceTaskNode,
	withoutSeparateCardNodes,
} from "./source_block";

/**
 * A string containing characters that mark tasks as completed.
 * Each character represents a valid checkbox status that indicates completion.
 */
export type DoneStatusMarkers = Brand<string, "DoneStatusMarkers">;

/**
 * Default characters that mark a task as done in checkbox notation.
 * 
 * - 'x': Standard lowercase completion marker (e.g., `- [x] Task`)
 * - 'X': Standard uppercase completion marker (e.g., `- [X] Task`)
 * 
 * These characters are recognized as "done" status when parsing task checkboxes.
 * Users can customize this via settings to include additional Unicode characters
 * like emoji (✓, ✅, 👍) or other symbols.
 * 
 * @example
 * ```typescript
 * // These would all be considered "done" with default markers:
 * "- [x] Completed task"
 * "- [X] Another completed task"
 * 
 * // These would NOT be considered done:
 * "- [ ] Incomplete task"
 * "- [?] Unknown status"
 * ```
 */
export const DEFAULT_DONE_STATUS_MARKERS: DoneStatusMarkers = "xX" as DoneStatusMarkers;

/**
 * A string containing characters that mark tasks as non-tasks (ignored).
 * Each character represents a checkbox status that should be completely ignored by the kanban.
 */
export type IgnoredStatusMarkers = Brand<string, "IgnoredStatusMarkers">;

/**
 * Default characters that mark a task as ignored/non-task in checkbox notation.
 * 
 * By default, no tasks are ignored (empty string). Users can customize this via 
 * settings to include characters like '-', '~', or emoji that should be ignored.
 * 
 * These characters are recognized as "ignored" status when parsing task checkboxes.
 * Tasks with these markers are not processed as kanban tasks at all.
 * 
 * @example
 * ```typescript
 * // With default settings, all these would be processed normally:
 * "- [ ] Regular task"
 * "- [x] Completed task" 
 * "- [-] This would also be processed"
 * 
 * // If configured with ignored markers like "-~":
 * "- [-] Cancelled task"    // ignored
 * "- [~] Irrelevant task"   // ignored
 * "- [ ] Regular task"      // processed normally
 * ```
 */
export const DEFAULT_IGNORED_STATUS_MARKERS: IgnoredStatusMarkers = "" as IgnoredStatusMarkers;

/**
 * A string containing characters that mark tasks as cancelled.
 * Each character represents a checkbox status that indicates a cancelled task.
 */
export type CancelledStatusMarkers = Brand<string, "CancelledStatusMarkers">;

/**
 * Default character that marks a task as cancelled in checkbox notation.
 * 
 * - '-': Standard cancellation marker (e.g., `- [-] Cancelled task`)
 */
export const DEFAULT_CANCELLED_STATUS_MARKERS: CancelledStatusMarkers = "-" as CancelledStatusMarkers;

/**
 * Common validation logic for status marker strings.
 * 
 * Valid markers must:
 * - Be single Unicode code points (properly handles emoji and accented characters)
 * - Not contain whitespace, newlines, or control characters
 * - Not contain duplicates
 * 
 * @param markers - The string to validate
 * @returns Array of validation errors, empty if valid
 */
function validateStatusMarkers(markers: string): string[] {
	const errors: string[] = [];
	const chars = Array.from(markers);
	const seen = new Set<string>();

	for (let i = 0; i < chars.length; i++) {
		const char = chars[i];
		if (!char) continue;

		// Check for duplicates
		if (seen.has(char)) {
			errors.push(`Duplicate marker '${char}' at position ${i + 1}`);
			continue;
		}
		seen.add(char);

		// Check for whitespace
		if (/\s/.test(char)) {
			errors.push(`Marker at position ${i + 1} is whitespace`);
		}

		// Check for control characters
		if (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) {
			errors.push(`Marker at position ${i + 1} is a control character`);
		}
	}

	return errors;
}

/**
 * Validates a status markers string with configurable empty-string handling.
 *
 * @param markers - The string to validate
 * @param label - Human-readable label for error messages (e.g., "Done", "Cancelled")
 * @param allowEmpty - Whether an empty string is valid
 * @returns Array of validation errors, empty if valid
 */
function validateTypedStatusMarkers(markers: string, label: string, allowEmpty: boolean): string[] {
	if (!markers || markers.length === 0) {
		return allowEmpty ? [] : [`${label} status markers cannot be empty`];
	}
	return validateStatusMarkers(markers);
}

export function validateDoneStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Done", false);
}

export function createDoneStatusMarkers(markers: string): DoneStatusMarkers {
	const errors = validateDoneStatusMarkers(markers);
	if (errors.length > 0) {
		throw new Error(`Invalid done status markers: ${errors.join(', ')}`);
	}
	return markers as DoneStatusMarkers;
}

export function validateIgnoredStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Ignored", true);
}

export function validateArchiveStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Archive", false);
}

export function createIgnoredStatusMarkers(markers: string): IgnoredStatusMarkers {
	const errors = validateIgnoredStatusMarkers(markers);
	if (errors.length > 0) {
		throw new Error(`Invalid ignored status markers: ${errors.join(', ')}`);
	}
	return markers as IgnoredStatusMarkers;
}

export function validateCancelledStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Cancelled", false);
}

export function validateStatusMarkerOrder(markers: string): string[] {
	const errors: string[] = [];
	const chars = Array.from(markers);
	const seen = new Set<string>();

	for (let i = 0; i < chars.length; i++) {
		const char = chars[i]!;
		if (char !== " " && /\s/.test(char)) {
			errors.push(`Marker at position ${i + 1} is whitespace`);
		}
		if (seen.has(char)) {
			errors.push(`Duplicate marker '${char}' at position ${i + 1}`);
		}
		seen.add(char);
	}

	return errors;
}

export function createCancelledStatusMarkers(markers: string): CancelledStatusMarkers {
	const errors = validateCancelledStatusMarkers(markers);
	if (errors.length > 0) {
		throw new Error(`Invalid cancelled status markers: ${errors.join(', ')}`);
	}
	return markers as CancelledStatusMarkers;
}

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


export interface TaskParseContext {
	columnDefinitions: ColumnDefinition[];
	columnPlacementTagTable: ColumnPlacementTagTable;
	consolidateTags: boolean;
	doneStatusMarkers: string;
	cancelledStatusMarkers: string;
	ignoredStatusMarkers: string;
	replaceArchiveTagWithStatus?: boolean;
	archiveStatusMarkers?: string;
	propertySchema: PropertySchema;
}

function getNextStatusMarker(
	currentStatus: string,
	doneStatusMarkers: string,
	statusMarkerOrder: string,
): { status: string; done: boolean } {
	if (isStatusMatch(currentStatus, doneStatusMarkers)) {
		return { status: " ", done: false };
	}

	const orderedMarkers = getOrderedStatusMarkers(statusMarkerOrder);
	const currentIndex = orderedMarkers.indexOf(currentStatus);
	const nextMarker = currentIndex >= 0 ? orderedMarkers[currentIndex + 1] : undefined;

	if (!nextMarker || isStatusMatch(nextMarker, doneStatusMarkers)) {
		return {
			status: Array.from(doneStatusMarkers)[0] ?? "x",
			done: true,
		};
	}

	return { status: nextMarker, done: false };
}

export class Task {
	readonly properties: TaskPropertyMap;
	readonly sourceChildren: SourceBlockNode[];
	readonly originalLine: string;

	constructor(
		rawContent: TaskString,
		fileHandle: { path: string },
		readonly rowIndex: number,
		context: TaskParseContext,
		sourceChildren: SourceBlockNode[] = [],
		readonly source?: MarkdownSource,
		readonly includeDescendantsInFilters = true,
	) {
		this.originalLine = sourceLines(rawContent)[0] ?? rawContent;
		const [, blockLink] = rawContent.match(blockLinkRegexp) ?? [];
		this.blockLink = blockLink;

		const match = (
			blockLink ? rawContent.replace(blockLinkRegexp, "") : rawContent
		).match(taskStringRegex);

		if (!match) {
			throw new Error(
				"Attempted to create a task from invalid raw content"
			);
		}

		const [, indentation, status, content] = match;
		if (!content) {
			throw new Error("Content not found in raw content");
		}

		this.sourceChildren = sourceChildren;
		const tags = getTagsFromContent(content);

		this._id = createTaskId(content + fileHandle.path + rowIndex);
		this.content = content;
		this.rawTextContent = content;
		this._displayStatus = status || " ";
		this._path = fileHandle.path;
		this._indentation = indentation || "";
		this.properties = context.propertySchema.parseProperties(rawContent);
		this.propertySchemaOption = context.propertySchema.id;
		const priorityMatches = getTaskPriorityMatchValues(rawContent);
		const matchedColumn = resolveMatchedColumnDefinition(context.columnDefinitions, {
			tags,
			content,
			status: this._displayStatus,
			priority: getTaskPriorityMatchValue(this.propertySchemaOption, this.properties),
			prioritySchema: this.propertySchemaOption === PropertySchemaOption.TasksPlugin
				? PropertySchemaOption.TasksPlugin
				: this.propertySchemaOption === PropertySchemaOption.Dataview
				? PropertySchemaOption.Dataview
				: undefined,
			priorities: priorityMatches,
		});

		this._done = isStatusMatch(this._displayStatus, context.doneStatusMarkers);
		this.taggedColumn = matchedColumn && (usesTextMatching(matchedColumn) || Array.from(tags).some((tag) => isPlacementTag(matchedColumn, tag)))
			? matchedColumn.id
			: undefined;

		for (const tag of tags) {
			// A done task's column tags are ordinary tags: Done takes priority, and
			// rewriting the task (e.g. editing its text) must keep every tag.
			if (this._done) {
				if (context.consolidateTags) {
					this.content = this.stripTagFromContent(this.content, tag);
				}
				continue;
			}

			if (tag === "done") {
				if (!this._column) {
					this._column = "done";
				}
				tags.delete(tag);
				if (!context.consolidateTags) {
					this.content = this.stripTagFromContent(this.content, tag);
				}
				continue;
			}

			if (matchedColumn && isPlacementTag(matchedColumn, tag)) {
				if (!this._column) {
					this._column = matchedColumn.id;
				}
				tags.delete(tag);
				if (!context.consolidateTags) {
					this.content = this.stripTagFromContent(this.content, tag);
				}
			}
			if (context.consolidateTags) {
				this.content = this.stripTagFromContent(this.content, tag);
			}
		}

		if (matchedColumn && usesStatusMatching(matchedColumn) && !this._column) {
			this._column = matchedColumn.id;
		}
		if (matchedColumn && (usesPriorityMatching(matchedColumn) || usesTextMatching(matchedColumn)) && !this._column) {
			this._column = matchedColumn.id;
		}

		this._tags = tags;
		this.blockLink = blockLink;
		this.consolidateTags = context.consolidateTags;
		this.columnDefinitions = context.columnDefinitions;
		this.columnPlacementTagTable = context.columnPlacementTagTable;
		this.doneStatusMarkers = context.doneStatusMarkers;
		this.cancelledStatusMarkers = context.cancelledStatusMarkers;
		this.ignoredStatusMarkers = context.ignoredStatusMarkers;
		this.replaceArchiveTagWithStatus = context.replaceArchiveTagWithStatus ?? false;
		this.archiveStatusMarkers = context.archiveStatusMarkers ?? "";

		if (this._done) {
			this._column = undefined;
		}
	}

	private _id: string;
	get id() {
		return this._id;
	}

	/** Original task-line content, before placement-tag display cleanup. */
	get textMatchContent(): string {
		return this.rawTextContent;
	}
	private readonly rawTextContent: string;
	content: string;
	private consolidateTags: boolean;
	private columnDefinitions: ColumnDefinition[];
	private columnPlacementTagTable: ColumnPlacementTagTable;
	private doneStatusMarkers: string;
	private cancelledStatusMarkers: string;
	private ignoredStatusMarkers: string;
	private replaceArchiveTagWithStatus: boolean;
	private archiveStatusMarkers: string;
	private propertySchemaOption: PropertySchemaOption;

	private _done: boolean;
	get done(): boolean {
		return this._done;
	}
	get doneStatusMarker(): string {
		return Array.from(this.doneStatusMarkers)[0] ?? "x";
	}
	/**
	 * First archive status marker when the board archives by status instead
	 * of the `#archived` tag.
	 */
	get archiveStatusMarker(): string | undefined {
		return this.replaceArchiveTagWithStatus
			? Array.from(this.archiveStatusMarkers)[0] ?? this.doneStatusMarker
			: undefined;
	}

	/** The marker settings this task was parsed with, for classifying a status (SPEC 0063). */
	get statusRoleSettings(): StatusRoleSettings {
		return {
			doneStatusMarkers: this.doneStatusMarkers,
			cancelledStatusMarkers: this.cancelledStatusMarkers,
			ignoredStatusMarkers: this.ignoredStatusMarkers,
			replaceArchiveTagWithStatus: this.replaceArchiveTagWithStatus,
			archiveStatusMarkers: this.archiveStatusMarkers,
		};
	}

	get isCancelled(): boolean {
		return isStatusMatch(this._displayStatus, this.cancelledStatusMarkers);
	}

	/** The status the board's checkbox advances this task to. */
	nextStatus(statusMarkerOrder: string): { status: string; done: boolean } {
		return getNextStatusMarker(this._displayStatus, this.doneStatusMarkers, statusMarkerOrder);
	}

	private _displayStatus: string;
	get displayStatus(): string {
		return this._displayStatus;
	}

	private _deleted: boolean = false;

	private readonly _path: string;
	get path() {
		return this._path;
	}

	private readonly _indentation: string;
	get indentation() {
		return this._indentation;
	}

	private _column: ColumnTag | DefaultColumns | "archived" | undefined;
	get column(): ColumnTag | DefaultColumns | "archived" | undefined {
		return this._column;
	}
	/**
	 * The column identified by this task's placement tags or text literal. Unlike `column`, this is
	 * set for done tasks too, so moving a done task out of Done follows the
	 * normal column-change rules for the column its kept metadata identifies.
	 */
	readonly taggedColumn: ColumnTag | undefined;

	readonly blockLink: string | undefined;
	private _tags: Set<string>;
	get tags(): ReadonlySet<string> {
		return this._tags;
	}

	private getPlacementTagsForColumn(column: ColumnTag): string[] {
		return (this.columnPlacementTagTable[column] ?? []).filter((tag) => isValidTag(tag));
	}

	private getCurrentPlacementTags(): string[] {
		if (!this.column || this.column === "archived" || this.column === "done" || this.column === "uncategorised") {
			return [];
		}

		return this.getPlacementTagsForColumn(this.column);
	}

	private getColumnDefinition(column: ColumnTag | undefined): ColumnDefinition | undefined {
		if (!column) return undefined;
		return this.columnDefinitions.find((definition) => definition.id === column);
	}

	private stripTagFromContent(value: string, tag: string): string {
		const escapedTag = escapeRegExp(tag);
		return value
			.replace(new RegExp(`(^|\\s)#${escapedTag}(?=$|\\s|[^-_/\\p{L}\\p{N}])`, "gu"), "$1")
			.replace(/[ \t]{2,}/g, " ")
			.trim();
	}

	replaceTag(oldTag: string | null, newTag: string | null) {
		if (oldTag) {
			this._tags.delete(oldTag);
			this.content = this.stripTagFromContent(this.content, oldTag);
		}
		if (newTag) {
			this._tags.add(newTag);
			const contentTags = Array.from(getTagsFromContent(this.content)).map((tag) => tag.toLowerCase());
			if (!this.consolidateTags && !contentTags.includes(newTag.toLowerCase())) {
				this.content = `${this.content.trim()} #${newTag}`.trim();
			}
		}
	}

	private stripPlacementTags(value: string, placementTags: string[]): string {
		return placementTags.reduce((nextValue, tag) => this.stripTagFromContent(nextValue, tag), value);
	}

	serialise(): string {
		if (this._deleted) {
			return "";
		}

		const placementTags = this.getCurrentPlacementTags();
		const currentColumnDefinition = this.getColumnDefinition(
			this.column && this.column !== "archived" && this.column !== "done" && this.column !== "uncategorised"
				? this.column
				: undefined,
		);
		const usesStatusPlacement = !!currentColumnDefinition && usesStatusMatching(currentColumnDefinition);
		const usesPriorityPlacement = !!currentColumnDefinition && usesPriorityMatching(currentColumnDefinition);
		const usesTextPlacement = !!currentColumnDefinition && usesTextMatching(currentColumnDefinition);
		const serialisedContent = placementTags.length > 0
			? this.stripPlacementTags(this.content.trim(), placementTags)
			: this.content.trim();
		const serialisedTags = this.consolidateTags
			? Array.from(this.tags).filter((tag) => !placementTags.includes(tag))
			: [];

		return [
			this.indentation,
			`- [${this._displayStatus}] `,
			serialisedContent,
			this.consolidateTags && serialisedTags.length > 0
				? ` ${serialisedTags
					.map((tag) => `#${tag}`)
					.join(" ")}`
				: "",
			this.column
				? this.column === "archived"
					? ` #${this.column}`
					: usesStatusPlacement || usesPriorityPlacement || usesTextPlacement
						? ""
						: placementTags.length > 0
						? ` ${placementTags.map((tag) => `#${tag}`).join(" ")}`
						: ` #${this.column}`
				: "",
			this.blockLink ? ` ^${this.blockLink}` : "",
		]
			.join("")
			.trimEnd();
	}

	/**
	 * The nested source the card previews. With nested tasks treated as
	 * subtasks this is everything; otherwise nested tasks are their own cards
	 * and are left out (SPEC 0061). Display only: writes use `sourceChildren`.
	 */
	get previewSourceChildren(): SourceBlockNode[] {
		return this._previewSourceChildren ??= this.includeDescendantsInFilters
			? this.sourceChildren
			: withoutSeparateCardNodes(this.sourceChildren);
	}
	private _previewSourceChildren?: SourceBlockNode[];

	get sourceBlockLineCount(): number {
		if (this.source) return this.source.endRowIndex - this.source.rowIndex;
		return 1 + flattenSourceBlockNodes(this.sourceChildren).length;
	}

	get editableContent(): string {
		const source = this.editableSource;
		return legacyBreaksToMarkdown(source ? markdownBody(source) : this.rawTextContent + (this.blockLink ? ` ^${this.blockLink}` : ""),
			this.legacyHeaderTokens(this.originalLine), header => this.legacyHeaderTokens(header));
	}

	get editableSource(): MarkdownSource | undefined {
		return this.source ? editableMarkdownSource(this.source) : undefined;
	}

	getSourceNodeEditContent(node: SourceBlockNode): string {
		if (node.kind === "task" && node.source) {
			// #253: the row's checkbox renders as its own status button, so the
			// editor edits just the task body; the marker is re-attached on save.
			return legacyBreaksToMarkdown(markdownBody(editableMarkdownSource(node.source)),
				this.legacyHeaderTokens(node.rawLine), header => this.legacyHeaderTokens(header));
		}
		const content = node.source ? markdownBlock(editableMarkdownSource(node.source)) : node.rawLine.slice(node.indentation.length);
		return legacyBreaksToMarkdown(content, node.kind === "task" ? this.legacyHeaderTokens(node.rawLine) : [],
			header => this.legacyHeaderTokens(header));
	}

	private legacyHeaderTokens(header: string): string[] {
		return [
			...Array.from(getTagsFromContent(header), tag => `#${tag}`),
			...Array.from(getSchemaImpl(this.propertySchemaOption).parseProperties(header).values())
				.filter(property => property.key !== "status").map(property => property.rawValue),
			header.match(/\s(\^[a-zA-Z0-9-]+)$/)?.[1] ?? "",
		];
	}

	get previewContinuation(): string {
		return this.source ? paragraphContinuation(this.source) : "";
	}

	sourceBlockRows(serializedParent = this.serialise()): string[] {
		if (this.source) return [serializedParent, ...sourceLines(this.source.raw).slice(1)];
		return [
			serializedParent,
			...flattenSourceBlockNodes(this.sourceChildren).map((node) => node.rawLine),
		];
	}

	/** The status a click on a subtask's marker advances it to, or null if the row isn't a subtask. */
	nextSourceTaskRowStatus(rowIndex: number, statusMarkerOrder: string): string | null {
		const status = this.sourceTaskRowStatus(rowIndex);
		return status == null ? null : getNextStatusMarker(status, this.doneStatusMarkers, statusMarkerOrder).status;
	}

	/** The subtask row's current marker, or null if the row isn't a subtask. */
	sourceTaskRowStatus(rowIndex: number): string | null {
		const node = this.findSourceBlockNode(rowIndex);
		if (!node || node.kind !== "task") return null;
		const parsed = parseSourceTaskLine(node.rawLine);
		return parsed ? parsed.status || " " : null;
	}

	/** The subtask row rewritten with `status`, or null if the row isn't a subtask. */
	setSourceTaskRowStatus(rowIndex: number, status: string): string | null {
		const node = this.findSourceBlockNode(rowIndex);
		if (!node || node.kind !== "task") return null;
		const parsed = parseSourceTaskLine(node.rawLine);
		if (!parsed) return null;
		return `${parsed.indentation}${parsed.bullet} [${status}] ${parsed.content}`;
	}

	cycleSourceTaskRowStatus(rowIndex: number, statusMarkerOrder: string): string | null {
		const next = this.nextSourceTaskRowStatus(rowIndex, statusMarkerOrder);
		return next == null ? null : this.setSourceTaskRowStatus(rowIndex, next);
	}

	isSourceTaskStatusDone(status: string): boolean {
		return isStatusMatch(status, this.doneStatusMarkers);
	}

	/**
	 * Done, cancelled, or archived (SPEC 0059). For subtask display only:
	 * progress and Hide completed. Completion dates use
	 * `isSourceTaskLineComplete`, so cancelling never stamps a done date.
	 */
	isSourceTaskClosed(node: SourceTaskNode): boolean {
		return node.taskVisibility === "archived"
			|| this.isSourceTaskStatusDone(node.status)
			|| isStatusMatch(node.status, this.cancelledStatusMarkers);
	}

	/** Progress over visible subtasks; archived ones are not counted. */
	get subtaskProgress(): { closed: number; total: number; percentage: number } {
		const subtasks = getVisibleSourceTaskDescendants(this.sourceChildren);
		const closed = subtasks.filter((node) => this.isSourceTaskClosed(node)).length;
		const total = subtasks.length;
		return { closed, total, percentage: total > 0 ? Math.round((closed / total) * 100) : 0 };
	}

	/**
	 * The column encoded on a nested task row of this task, for subtask
	 * column moves (SPEC 0068). Same rule as this card's `taggedColumn`,
	 * applied to the row's own line: a placement tag or a text literal
	 * matched against the card's column definitions. Status, priority, and
	 * done markers resolve to undefined, so a move only rewrites placement
	 * info that the detached-card rule reads.
	 */
	sourceRowColumn(rowIndex: number): ColumnTag | undefined {
		const node = this.findSourceBlockNode(rowIndex);
		if (!node || node.kind !== "task") return undefined;
		const parsed = parseSourceTaskLine(node.rawLine);
		if (!parsed) return undefined;
		const tags = getTagsFromContent(parsed.content);
		const matchedColumn = resolveMatchedColumnDefinition(this.columnDefinitions, {
			tags,
			content: parsed.content,
			status: node.status,
		});
		return matchedColumn && (usesTextMatching(matchedColumn) || Array.from(tags).some((tag) => isPlacementTag(matchedColumn, tag)))
			? matchedColumn.id
			: undefined;
	}

	isSourceTaskLineComplete(rawLine: string): boolean {
		const parsed = parseSourceTaskLine(rawLine);
		return !!parsed && (this.isSourceTaskStatusDone(parsed.status)
			|| isArchivedTaskString(rawLine, this.replaceArchiveTagWithStatus, this.archiveStatusMarkers));
	}

	/**
	 * Subtask rows that moved to a column of their own and became cards
	 * elsewhere (SPEC 0068): rowIndex → the column id their card lives in.
	 * Set by the parser only in movable mode; display only — writes, row
	 * lookup, progress, and filters keep using the full `sourceChildren`.
	 */
	private readonly _detachedSubtaskRows = new Map<number, string>();
	markDetachedSubtaskRow(rowIndex: number, column: string): void {
		this._detachedSubtaskRows.set(rowIndex, column);
	}
	get detachedSubtaskRows(): ReadonlyMap<number, string> {
		return this._detachedSubtaskRows;
	}

	/**
	 * The nearest ancestor card this subtask moved away from (SPEC 0068),
	 * set by the parser on detached subtask cards. Display only: the parent
	 * hint at the top of the card.
	 */
	parentTask: Task | undefined = undefined;

	/** The column this card is shown in, including the implicit Done and Uncategorised buckets. */
	get cardColumn(): ColumnTag | DefaultColumns | "archived" {
		return this.done ? "done" : this.column ?? "uncategorised";
	}

	private findSourceBlockNode(rowIndex: number): SourceBlockNode | null {
		return flattenSourceBlockNodes(this.sourceChildren).find((node) => node.rowIndex === rowIndex) ?? null;
	}

	get cancelledStatusMarker(): string {
		return Array.from(this.cancelledStatusMarkers)[0] ?? "-";
	}

	delete() {
		this._deleted = true;
	}
}

function createTaskId(value: string): string {
	return createMobileTaskId(value);
}

/** A deterministic, browser-safe fallback for ephemeral task-store keys. */
function createMobileTaskId(value: string): string {
	let first = 0xdeadbeef;
	let second = 0x41c6ce57;
	for (let index = 0; index < value.length; index += 1) {
		const codePoint = value.codePointAt(index) ?? 0;
		first = Math.imul(first ^ codePoint, 2_654_435_761);
		second = Math.imul(second ^ codePoint, 1_597_334_677);
	}
	first = Math.imul(first ^ (first >>> 16), 2_246_822_507) ^ Math.imul(second ^ (second >>> 13), 3_266_489_909);
	second = Math.imul(second ^ (second >>> 16), 2_246_822_507) ^ Math.imul(first ^ (first >>> 13), 3_266_489_909);
	return [first, second]
		.map((part) => (part >>> 0).toString(16).padStart(8, "0"))
		.join("");
}

type TaskString = Brand<string, "TaskString">;

export function isArchivedTaskString(input: string, statusMode = false, markers = ""): boolean {
	const parsed = parseSourceTaskLine(input);
	return parsed !== null && (statusMode
		? isStatusMatch(parsed.status, markers)
		: getTagsFromContent(parsed.content).has("archived"));
}

export function isTrackedTaskString(
	input: string,
	ignoredStatusMarkers: string = DEFAULT_IGNORED_STATUS_MARKERS,
	replaceArchiveTagWithStatus: boolean = false,
	archiveStatusMarkers: string = "",
): input is TaskString {
	if (isArchivedTaskString(input, replaceArchiveTagWithStatus, archiveStatusMarkers)) {
		return false;
	}

	const parsed = parseSourceTaskLine(input);
	if (!parsed) {
		return false;
	}

	if (isStatusMatch(parsed.status, ignoredStatusMarkers)) {
		return false;
	}

	return true;
}

// begins with 0 or more whitespace chars
// then follows the pattern "- [ ]", "* [ ]", or "+ [ ]" with checkbox content
// then contains an additional whitespace before any trailing content
// excludes backlinks by ensuring brackets don't contain nested brackets
const taskStringRegex = /^(\s*)[-*+]\s\[([^[\]]*)\]\s(.+)/;
const blockLinkRegexp = /[ \t]\^([a-zA-Z0-9-]+)[ \t]*$/;

function escapeRegExp(input: string): string {
	return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
