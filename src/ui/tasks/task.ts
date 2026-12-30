import { flattenTreeItems, type TaskNode, type TreeItem } from "./task_tree";
import { editableMarkdownSource, legacyBreaksToMarkdown, markdownBlock, markdownBody, paragraphContinuation, sourceLines, type MarkdownSource } from "./markdown_source";
import type {
	ColumnDefinition,
	ColumnTag,
	DefaultColumns,
} from "../columns/columns";
import { getTagsFromContent } from "src/parsing/tags/tags";
import {
	computeEffectiveTags,
	EMPTY_NOTE_TAGS,
	stripActiveOptOutMarkersFromContent,
} from "src/parsing/tags/note_tags";
import { isPlacementTag } from "../columns/definitions";
import { PropertySchemaOption, type PropertySchema, type TaskPropertyMap } from "../../parsing/properties/property_schema";
import { escapeRegExp } from "../../parsing/properties/value_parsers";
import { getSchemaImpl } from "../../parsing/properties";
import { getOrderedStatusMarkers } from "../../parsing/properties/comparators";
import type { StatusRoleSettings } from "./status_choices";
import { isArchivedTaskString, isStatusMatch, placeTaskLine, readTaskLine, resolveBoardColumn, subtaskStatusPlaces, taskVisibility, type BoardColumn, type TaskLineReading, type TaskPlacement, type TaskVisibility } from "./task_reading";
import { coveredSourceNodes, WHOLE_SUBTREE_SCOPE, type CardScope, type VisibilityOf } from "./task_cards";
import { acceptsSubtaskRowDrop as rowDropAccepted, movedCardDrop } from "./subtask_drops";
import {
	getVisibleSourceTaskDescendants,
	parseSourceTaskLine,
} from "./source_block";

export { isArchivedTaskString, isStatusMatch };
export {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
	createCancelledStatusMarkers,
	createDoneStatusMarkers,
	createIgnoredStatusMarkers,
	validateArchiveStatusMarkers,
	validateCancelledStatusMarkers,
	validateDoneStatusMarkers,
	validateIgnoredStatusMarkers,
	validateStatusMarkerOrder,
	type CancelledStatusMarkers,
	type DoneStatusMarkers,
	type IgnoredStatusMarkers,
} from "./status_markers";

export interface TaskParseContext {
	columnDefinitions: ColumnDefinition[];
	consolidateTags: boolean;
	inheritNoteTags?: boolean;
	noteTags?: ReadonlySet<string>;
	doneStatusMarkers: string;
	cancelledStatusMarkers: string;
	ignoredStatusMarkers: string;
	replaceArchiveTagWithStatus?: boolean;
	archiveStatusMarkers?: string;
	excludedTaskTags?: ReadonlySet<string>;
	propertySchema: PropertySchema;
	/** Local calendar day as UTC midnight, used for relative-date columns (SPEC 0074). */
	today?: Date;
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

export interface PrecomputedTaskReading {
	readonly effectiveTags?: ReadonlySet<string>;
	readonly cancelledNoteTags?: ReadonlySet<string>;
	readonly reading?: TaskLineReading;
	readonly placement?: TaskPlacement;
	readonly visibilityOf?: VisibilityOf;
}

const EMPTY_EXCLUDED_TAGS: ReadonlySet<string> = new Set();

export class Task {
	readonly properties: TaskPropertyMap;
	readonly sourceChildren: readonly TreeItem[];
	readonly originalLine: string;

	constructor(
		rawContent: string,
		fileHandle: { path: string },
		readonly rowIndex: number,
		context: TaskParseContext,
		sourceChildren?: readonly TreeItem[],
		readonly source?: MarkdownSource,
		/**
		 * What this card covers of its nested source (SPEC 0069), as its
		 * board's card policy decided. Tasks built on their own cover their
		 * whole subtree.
		 */
		readonly scope: CardScope = WHOLE_SUBTREE_SCOPE,
		/**
		 * This card's node in the file's task tree (SPEC 0069). Set by the
		 * parsers; tasks built on their own (tests, previews) have none.
		 */
		readonly node?: TaskNode,
		precomputed?: PrecomputedTaskReading,
	) {
		this.originalLine = node ? node.rawLine : (sourceLines(rawContent)[0] ?? rawContent);
		const { blockLink, indentation, status, content } = node ?? parseTaskLineFacts(rawContent);
		this.blockLink = blockLink;

		this.sourceChildren = sourceChildren ?? node?.items ?? [];
		this._visibilityOf = precomputed?.visibilityOf;
		this.excludedTaskTags = context.excludedTaskTags ?? EMPTY_EXCLUDED_TAGS;
		const lineTags = node ? node.tags : getTagsFromContent(content);
		const noteTags = context.noteTags && context.noteTags.size > 0
			? context.noteTags
			: EMPTY_NOTE_TAGS;
		const { effectiveTags, cancelledNoteTags } =
			precomputed?.effectiveTags && precomputed.cancelledNoteTags
				? { effectiveTags: precomputed.effectiveTags, cancelledNoteTags: precomputed.cancelledNoteTags }
				: computeEffectiveTags(content, lineTags, noteTags);
		const tags = new Set(effectiveTags);

		this._id = node ? node.id : createTaskNodeId(content, fileHandle.path, rowIndex);
		this._lineTags = lineTags;
		this._noteTags = noteTags;
		this._cancelledNoteTags = cancelledNoteTags;
		this.effectiveTags = effectiveTags;
		let displayContent = stripActiveOptOutMarkersFromContent(content, noteTags);
		this.rawTextContent = content;
		this._displayStatus = status || " ";
		this._path = fileHandle.path;
		this._indentation = indentation || "";
		this.propertySchemaOption = context.propertySchema.id;
		// Done-ness, properties, and column are readings of the line under
		// this board's settings (SPEC 0069).
		const facts = { rawLine: rawContent, status: this._displayStatus, content, tags: effectiveTags, path: fileHandle.path, heading: node?.heading ?? source?.sectionHeading };
		const reading = precomputed?.reading ?? readTaskLine(rawContent, this._displayStatus, context);
		// A card that sits under another task is placed by its own signals,
		// where an open status or its parent's file is none (SPEC 0070, 0073);
		// the policy made it a card because those signals put it in a different column.
		const placement = precomputed?.placement ?? placeTaskLine(facts, reading, context.columnDefinitions, this.propertySchemaOption,
			{ statusPlaces: !scope.parent || subtaskStatusPlaces(this._displayStatus), filePlaces: !scope.parent, today: context.today });
		const matchedColumn = placement.matched;
		this.properties = reading.properties;
		this._done = reading.done;
		this._column = placement.column;
		this.taggedColumn = placement.taggedColumn;

		// What the card shows: placement tags and `#done` leave the displayed
		// tags and, unless tags are consolidated, the displayed text.
		for (const tag of tags) {
			// A done task's column tags are ordinary tags: Done takes priority, and
			// rewriting the task (e.g. editing its text) must keep every tag.
			if (this._done) {
				if (context.consolidateTags && lineTags.has(tag)) {
					displayContent = this.stripTagFromContent(displayContent, tag);
				}
				continue;
			}

			if (tag === "done") {
				tags.delete(tag);
				if (!context.consolidateTags && lineTags.has(tag)) {
					displayContent = this.stripTagFromContent(displayContent, tag);
				}
				continue;
			}

			if (matchedColumn && isPlacementTag(matchedColumn, tag)) {
				tags.delete(tag);
				if (!context.consolidateTags && lineTags.has(tag)) {
					displayContent = this.stripTagFromContent(displayContent, tag);
				}
			}
			if (context.consolidateTags && lineTags.has(tag)) {
				displayContent = this.stripTagFromContent(displayContent, tag);
			}
		}

		this.content = displayContent;
		this._tags = tags;
		this.columnDefinitions = context.columnDefinitions;
		this.doneStatusMarkers = context.doneStatusMarkers;
		this.cancelledStatusMarkers = context.cancelledStatusMarkers;
		this.ignoredStatusMarkers = context.ignoredStatusMarkers;
		this.replaceArchiveTagWithStatus = context.replaceArchiveTagWithStatus ?? false;
		this.archiveStatusMarkers = context.archiveStatusMarkers ?? "";

	}

	private readonly _id: string;
	get id() {
		return this._id;
	}

	/** Original task-line content, before placement-tag display cleanup. */
	get textMatchContent(): string {
		return this.rawTextContent;
	}
	private readonly rawTextContent: string;
	readonly content: string;
	private readonly columnDefinitions: ColumnDefinition[];
	private readonly doneStatusMarkers: string;
	private readonly cancelledStatusMarkers: string;
	private readonly ignoredStatusMarkers: string;
	private readonly replaceArchiveTagWithStatus: boolean;
	private readonly archiveStatusMarkers: string;
	private readonly excludedTaskTags: ReadonlySet<string>;
	private readonly _visibilityOf?: VisibilityOf;
	readonly propertySchemaOption: PropertySchemaOption;

	private readonly _done: boolean;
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

	private readonly _displayStatus: string;
	get displayStatus(): string {
		return this._displayStatus;
	}

	private readonly _path: string;
	get path() {
		return this._path;
	}

	private readonly _indentation: string;
	get indentation() {
		return this._indentation;
	}

	private readonly _column: ColumnTag | DefaultColumns | "archived" | undefined;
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
	private readonly _lineTags: ReadonlySet<string>;
	/** Tags written on the task line itself. */
	get lineTags(): ReadonlySet<string> {
		return this._lineTags;
	}
	private readonly _noteTags: ReadonlySet<string>;
	/** Note-level frontmatter tags active for this task (empty when inheritNoteTags is off). */
	get noteTags(): ReadonlySet<string> {
		return this._noteTags;
	}
	private readonly _cancelledNoteTags: ReadonlySet<string>;
	/** Note-level tags cancelled by an active `-#tag` marker on the task line. */
	get cancelledNoteTags(): ReadonlySet<string> {
		return this._cancelledNoteTags;
	}
	/** All effective tags (line tags + uncancelled note tags) before placement stripping. */
	readonly effectiveTags: ReadonlySet<string>;
	private readonly _tags: ReadonlySet<string>;
	get tags(): ReadonlySet<string> {
		return this._tags;
	}

	private stripTagFromContent(value: string, tag: string): string {
		if (!value.includes("#")) return value;
		const escapedTag = escapeRegExp(tag);
		return value
			.replace(new RegExp(`(^|\\s)#${escapedTag}(?=$|\\s|[^-_/\\p{L}\\p{N}])`, "gu"), "$1")
			.replace(/[ \t]{2,}/g, " ")
			.trim();
	}

	/**
	 * The nested source the card previews, as its card scope covers it: with
	 * nested tasks as their own cards, those are left out (SPEC 0061).
	 * Display only: writes use `sourceChildren`.
	 */
	get previewSourceChildren(): readonly TreeItem[] {
		return this._previewSourceChildren ??= coveredSourceNodes(this.sourceChildren, this.scope.coverage.preview, this.scope);
	}
	private _previewSourceChildren?: readonly TreeItem[];

	/**
	 * The text of the task this card sits under on the board, for its parent
	 * line (SPEC 0070). Undefined for cards that stand alone.
	 */
	get parentLine(): string | undefined {
		return this.scope.parent?.content.trim();
	}

	/** The column of the task this card sits under on the board (SPEC 0070); undefined for cards that stand alone. */
	get parentColumn(): BoardColumn | undefined {
		return this.scope.parentColumn;
	}

	/** The board column this card shows in. */
	get boardColumn(): BoardColumn {
		return resolveBoardColumn(this) ?? "uncategorised";
	}

	/**
	 * The columns this card can't be dropped on (SPEC 0070): for a moved
	 * card, those only an open status reaches, other than its parent's.
	 */
	get refusedDropColumns(): ColumnTag[] {
		const parentColumn = this.parentColumn;
		if (parentColumn === undefined) return [];
		const canWriteProperties = this.propertySchemaOption !== PropertySchemaOption.None;
		return this.columnDefinitions
			.filter((definition) => movedCardDrop(parentColumn, definition.id, this.columnDefinitions, canWriteProperties) === "refuse")
			.map((definition) => definition.id);
	}

	/**
	 * Whether a subtask row of this card can be dragged onto a board column
	 * (SPEC 0070). Only with nested mode on, and only task rows shown here.
	 */
	acceptsSubtaskRowDrop(rowIndex: number, column: string): boolean {
		if (this.scope.coverage.preview !== "pointers" || this.pointerColumn(rowIndex) !== undefined) return false;
		const node = this.findSourceBlockNode(rowIndex);
		if (!node || node.kind !== "task" || this.sourceTaskVisibility(node) !== "visible") return false;
		const canWriteProperties = this.propertySchemaOption !== PropertySchemaOption.None;
		return rowDropAccepted(this.boardColumn, column, this.columnDefinitions, this.isSourceTaskStatusDone(node.status), canWriteProperties);
	}

	/**
	 * The column of the nested card a preview row points to (SPEC 0070), or
	 * undefined when the row is an ordinary row of this card.
	 */
	pointerColumn(rowIndex: number): BoardColumn | undefined {
		return this.scope.coverage.preview === "pointers" ? this.scope.separateCards.get(rowIndex) : undefined;
	}

	/** The nested source rows filters search, as the card scope covers them. */
	get searchedSourceChildren(): readonly TreeItem[] {
		return this._searchedSourceChildren ??= coveredSourceNodes(this.sourceChildren, this.scope.coverage.filters, this.scope);
	}
	private _searchedSourceChildren?: readonly TreeItem[];

	/** The task's own continuation lines, when filters reach past its first line. */
	get searchedContinuation(): string {
		return this.scope.coverage.filters === "line" ? "" : this.previewContinuation;
	}

	get sourceBlockLineCount(): number {
		if (this.source) return this.source.endRowIndex - this.source.rowIndex;
		return 1 + flattenTreeItems(this.sourceChildren).length;
	}

	get editableContent(): string {
		const source = this.editableSource;
		return legacyBreaksToMarkdown(source ? markdownBody(source) : this.rawTextContent + (this.blockLink ? ` ^${this.blockLink}` : ""),
			this.legacyHeaderTokens(this.originalLine), header => this.legacyHeaderTokens(header));
	}

	get editableSource(): MarkdownSource | undefined {
		return this.source ? editableMarkdownSource(this.source) : undefined;
	}

	get heading() { return this.node?.heading ?? this.source?.sectionHeading; }

	getSourceNodeEditContent(node: TreeItem): string {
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
			...Array.from(this._cancelledNoteTags, tag => `-#${tag}`),
			...Array.from(getSchemaImpl(this.propertySchemaOption).parseProperties(header).values())
				.filter(property => property.key !== "status").map(property => property.rawValue),
			header.match(/\s(\^[a-zA-Z0-9-]+)$/)?.[1] ?? "",
		];
	}

	get previewContinuation(): string {
		return this._previewContinuation ??= this.source ? paragraphContinuation(this.source) : "";
	}
	private _previewContinuation?: string;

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

	isSourceTaskStatusDone(status: string): boolean {
		return isStatusMatch(status, this.doneStatusMarkers);
	}

	/** Visibility of a nested task node under this board's settings. */
	sourceTaskVisibility(node: TaskNode): TaskVisibility {
		if (this._visibilityOf) return this._visibilityOf(node);
		return taskVisibility(
			node,
			{
				ignoredStatusMarkers: this.ignoredStatusMarkers,
				replaceArchiveTagWithStatus: this.replaceArchiveTagWithStatus,
				archiveStatusMarkers: this.archiveStatusMarkers,
				noteTags: this._noteTags,
			},
			this.excludedTaskTags,
		);
	}

	/**
	 * Done, cancelled, or archived (SPEC 0059). For subtask display only:
	 * progress and Hide completed. Completion dates use
	 * `isSourceTaskLineComplete`, so cancelling never stamps a done date.
	 */
	isSourceTaskClosed(node: TaskNode): boolean {
		return this.sourceTaskVisibility(node) === "archived"
			|| this.isSourceTaskStatusDone(node.status)
			|| isStatusMatch(node.status, this.cancelledStatusMarkers);
	}

	/** Progress over visible subtasks; archived ones are not counted. */
	get subtaskProgress(): { closed: number; total: number; percentage: number } {
		if (this._subtaskProgress) return this._subtaskProgress;
		const subtasks = getVisibleSourceTaskDescendants(
			coveredSourceNodes(this.sourceChildren, this.scope.coverage.progress, this.scope),
			(node) => this.sourceTaskVisibility(node),
		);
		const closed = subtasks.filter((node) => this.isSourceTaskClosed(node)).length;
		const total = subtasks.length;
		return this._subtaskProgress = { closed, total, percentage: total > 0 ? Math.round((closed / total) * 100) : 0 };
	}
	private _subtaskProgress?: { closed: number; total: number; percentage: number };

	isSourceTaskLineComplete(rawLine: string): boolean {
		const parsed = parseSourceTaskLine(rawLine);
		return !!parsed && (this.isSourceTaskStatusDone(parsed.status)
			|| isArchivedTaskString(rawLine, this.replaceArchiveTagWithStatus, this.archiveStatusMarkers, this._noteTags));
	}

	private findSourceBlockNode(rowIndex: number): TreeItem | null {
		return flattenTreeItems(this.sourceChildren).find((node) => node.rowIndex === rowIndex) ?? null;
	}

	get cancelledStatusMarker(): string {
		return Array.from(this.cancelledStatusMarkers)[0] ?? "-";
	}
}

export type ParsedTaskLineFacts = {
	indentation: string;
	status: string;
	content: string;
	blockLink: string | undefined;
};

/**
 * Parses a line's task facts (indentation, status marker, text, block link),
 * or returns `null` when the line is not a valid task line.
 */
export function tryParseTaskLineFacts(rawContent: string): ParsedTaskLineFacts | null {
	const [, blockLink] = rawContent.match(blockLinkRegexp) ?? [];
	const match = (
		blockLink ? rawContent.replace(blockLinkRegexp, "") : rawContent
	).match(taskStringRegex);

	if (!match) {
		return null;
	}

	const [, indentation, status, content] = match;
	if (!content) {
		return null;
	}
	return { indentation: indentation ?? "", status: status ?? "", content, blockLink };
}

/**
 * The facts every reader agrees on for a task line, before any board
 * setting applies: indentation, status marker, text, and block link
 * (SPEC 0069). Shared by `Task` and the task tree so ids never drift.
 */
export function parseTaskLineFacts(rawContent: string): ParsedTaskLineFacts {
	const facts = tryParseTaskLineFacts(rawContent);
	if (!facts) {
		throw new Error(
			"Attempted to create a task from invalid raw content"
		);
	}
	return facts;
}

/** A task's id: its text, file path, and row (SPEC 0069 keeps today's formula). */
export function createTaskNodeId(content: string, path: string, rowIndex: number): string {
	return createMobileTaskId(content + path + rowIndex);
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

// begins with 0 or more whitespace chars
// then follows the pattern "- [ ]", "* [ ]", or "+ [ ]" with checkbox content
// then contains an additional whitespace before any trailing content
// excludes backlinks by ensuring brackets don't contain nested brackets
const taskStringRegex = /^(\s*)[-*+]\s\[([^[\]]*)\]\s(.+)/;
const blockLinkRegexp = /[ \t]\^([a-zA-Z0-9-]+)[ \t]*$/;

