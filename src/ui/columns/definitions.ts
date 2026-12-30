import { createTextLiteralMatcher, type TextLiteralMatch } from "../../parsing/text_literals/text_literals";
import { sameHeading, isHeadingTarget, formatHeading, type HeadingTarget } from "../../parsing/headings";
import type { Brand } from "src/brand";
import { kebab } from "src/parsing/kebab/kebab";
import { formatPriorityColumnLabel } from "src/parsing/properties/display";
import { PropertySchemaOption, type TaskPropertyMap } from "src/parsing/properties/property_schema";
import { getTasksPriorityOption } from "src/parsing/properties/tasks_schema";
import { EDITABLE_DATE_PROPERTY_KEYS, type EditableDatePropertyKey } from "src/parsing/properties/write";
import { addCalendarDays, calendarDayOffset, getToday } from "../filters/date_filter";

export type ColumnTag = Brand<string, "ColumnTag">;
export type ColumnMatchMode = "name" | "tags" | "status" | "priority" | "text" | "file" | "date";
export type PriorityColumnSchema = PropertySchemaOption.TasksPlugin | PropertySchemaOption.Dataview;
export type DateColumnProperty = EditableDatePropertyKey;

export const DATE_COLUMN_PROPERTIES: readonly DateColumnProperty[] = EDITABLE_DATE_PROPERTY_KEYS;
export const MAX_DATE_COLUMN_OFFSET_DAYS = 3650;

export interface ColumnDateRule {
	/** Inclusive lower bound in calendar days from today (0 = today). Undefined = unbounded past. */
	minDays?: number;
	/** Inclusive upper bound in calendar days from today (0 = today). Undefined = unbounded future. */
	maxDays?: number;
}

export type ColumnDateConditionKind = "exact" | "between" | "on-or-before" | "on-or-after";

export interface DateColumnPreset {
	id: string;
	label: string;
	rule: ColumnDateRule;
}

export const DATE_COLUMN_PRESETS: readonly DateColumnPreset[] = [
	{ id: "overdue", label: "Overdue", rule: { maxDays: -1 } },
	{ id: "today", label: "Today", rule: { minDays: 0, maxDays: 0 } },
	{ id: "tomorrow", label: "Tomorrow", rule: { minDays: 1, maxDays: 1 } },
	{ id: "next-7-days", label: "Next 7 days", rule: { minDays: 1, maxDays: 7 } },
	{ id: "later", label: "Later", rule: { minDays: 8 } },
];

export interface ParsedColumn {
	raw: string;
	label: string;
	color?: string;
}

export interface ColumnDefinition {
	id: ColumnTag;
	label: string;
	color?: string;
	matchMode: ColumnMatchMode;
	matchTags: string[];
	matchStatus?: string;
	matchPriority?: string;
	matchPropertySchema?: PriorityColumnSchema;
	matchFile?: string;
	/** null retains malformed restrictions without broadening the file match. */
	matchHeading?: HeadingTarget | null;
	matchDateProperty?: DateColumnProperty;
	matchDateRule?: ColumnDateRule;
}

export type ColumnHeaderSubtitle =
	| { kind: "text"; value: string; label: string }
	| { kind: "status"; value: string; label: string }
	| { kind: "priority"; value: string; label: string; icon?: string }
	| { kind: "file"; value: string; label: string }
	| { kind: "date"; value: string; property: DateColumnProperty; label: string };

export const RESERVED_COLUMN_KEYS: ReadonlySet<string> = new Set<string>(["uncategorised", "done"]);
export const FORBIDDEN_COLUMN_IDS: ReadonlySet<string> = new Set<string>(["__proto__", "constructor", "prototype"]);

const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;

/** Accepts only 6-digit #RRGGBB hex colors so persisted column colors cannot inject CSS values like url(...). */
export function sanitizeColumnColor(value: unknown): string | undefined {
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	return HEX_COLOR_REGEX.test(trimmed) ? trimmed : undefined;
}

export function parseColumnSpec(columnSpec: string): ParsedColumn {
	const hashMatch = columnSpec.match(/^(.+?)\(#([0-9a-fA-F]{6})\)$/);
	const oxMatch = columnSpec.match(/^(.+?)\(0x([0-9a-fA-F]{6})\)$/);
	const match = hashMatch || oxMatch;

	if (match?.[1] && match?.[2]) {
		return {
			raw: columnSpec,
			label: match[1],
			color: `#${match[2]}`,
		};
	}

	return {
		raw: columnSpec,
		label: columnSpec,
	};
}

function sanitizeIdBase(label: string): string {
	const normalized = kebab(label).replace(/[^a-z0-9-]/g, "");
	return normalized.length > 0 ? normalized : "column";
}

export function createColumnId(label: string, usedIds: Set<string>): ColumnTag {
	const base = `column-${sanitizeIdBase(label)}`;
	let candidate = base;
	let suffix = 2;

	while (usedIds.has(candidate) || RESERVED_COLUMN_KEYS.has(candidate)) {
		candidate = `${base}-${suffix}`;
		suffix += 1;
	}

	usedIds.add(candidate);
	return candidate as ColumnTag;
}

export function normalizeMatchTags(tags: string[]): string[] {
	const normalized = tags
		.map((tag) => tag.trim().replace(/^#/, ""))
		.filter((tag) => tag.length > 0);

	return [...new Set(normalized)];
}

export function getNameModeWriteTag(column: ColumnDefinition): string {
	return kebab(column.label);
}

export function usesTagMatching(column: ColumnDefinition): boolean {
	return column.matchMode === "tags";
}

export function usesStatusMatching(column: ColumnDefinition): boolean {
	return column.matchMode === "status";
}

export function usesPriorityMatching(column: ColumnDefinition): boolean {
	return column.matchMode === "priority";
}

export function usesTextMatching(column: ColumnDefinition): boolean {
	return column.matchMode === "text";
}

export function usesFileMatching(column: ColumnDefinition): boolean {
	return column.matchMode === "file";
}

export function usesDateMatching(column: ColumnDefinition): boolean {
	return column.matchMode === "date";
}

export function hasDateColumns(columns: readonly ColumnDefinition[]): boolean {
	return columns.some(usesDateMatching);
}

export function isDateColumnProperty(value: unknown): value is DateColumnProperty {
	return typeof value === "string" && (DATE_COLUMN_PROPERTIES as readonly string[]).includes(value);
}

function normalizeDateOffset(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
		return undefined;
	}
	if (value < -MAX_DATE_COLUMN_OFFSET_DAYS || value > MAX_DATE_COLUMN_OFFSET_DAYS) {
		return undefined;
	}
	return Object.is(value, -0) ? 0 : value;
}

/** Validates and normalizes a relative-date column rule, or returns undefined if invalid. */
export function normalizeColumnDateRule(rule: ColumnDateRule | undefined | null): ColumnDateRule | undefined {
	if (!rule || typeof rule !== "object") return undefined;
	const hasMin = rule.minDays !== undefined;
	const hasMax = rule.maxDays !== undefined;
	if (!hasMin && !hasMax) return undefined;
	const minDays = hasMin ? normalizeDateOffset(rule.minDays) : undefined;
	const maxDays = hasMax ? normalizeDateOffset(rule.maxDays) : undefined;
	if ((hasMin && minDays === undefined) || (hasMax && maxDays === undefined)) return undefined;
	if (minDays !== undefined && maxDays !== undefined && minDays > maxDays) return undefined;
	const normalized: ColumnDateRule = {};
	if (minDays !== undefined) normalized.minDays = minDays;
	if (maxDays !== undefined) normalized.maxDays = maxDays;
	return normalized;
}

export function getColumnDateProperty(column: ColumnDefinition | undefined): DateColumnProperty | undefined {
	return column && usesDateMatching(column) && isDateColumnProperty(column.matchDateProperty)
		? column.matchDateProperty
		: undefined;
}

export function getColumnDateRule(column: ColumnDefinition | undefined): ColumnDateRule | undefined {
	return column && usesDateMatching(column) ? normalizeColumnDateRule(column.matchDateRule) : undefined;
}

export function getDateColumnConditionKind(rule: ColumnDateRule | undefined): ColumnDateConditionKind {
	if (!rule) return "exact";
	if (rule.minDays !== undefined && rule.maxDays !== undefined) {
		return rule.minDays === rule.maxDays ? "exact" : "between";
	}
	if (rule.minDays !== undefined) return "on-or-after";
	return "on-or-before";
}

export function dateMatchesColumnRule(value: Date, rule: ColumnDateRule, today: Date = getToday()): boolean {
	const deltaDays = calendarDayOffset(value, today);
	if (rule.minDays !== undefined && deltaDays < rule.minDays) return false;
	if (rule.maxDays !== undefined && deltaDays > rule.maxDays) return false;
	return true;
}

/**
 * Day offset written when moving or creating a task in a date column:
 * the start of the range (`minDays`) whenever a lower bound exists, or the
 * upper bound (`maxDays`) for open-ended past ranges (e.g. Overdue / <= today).
 */
export function getDateColumnWriteOffset(rule: ColumnDateRule): number {
	return rule.minDays !== undefined ? rule.minDays : rule.maxDays!;
}

export function resolveDateColumnWriteDate(
	column: ColumnDefinition | undefined,
	today: Date = getToday(),
): string | undefined {
	const rule = getColumnDateRule(column);
	if (!rule) return undefined;
	return addCalendarDays(today, getDateColumnWriteOffset(rule));
}

export function formatDateColumnPropertyLabel(property: DateColumnProperty): string {
	switch (property) {
		case "due": return "Due";
		case "scheduled": return "Scheduled";
		case "start": return "Start";
	}
}

function formatShortRelativeDay(days: number): string {
	if (days === 0) return "Today";
	if (days === 1) return "Tomorrow";
	if (days === -1) return "Yesterday";
	return days > 0 ? `+${days}d` : `${days}d`;
}

function formatProseRelativeDay(days: number): string {
	if (days === 0) return "today";
	if (days === 1) return "tomorrow";
	if (days === -1) return "yesterday";
	return days > 0 ? `in ${days} days` : `${Math.abs(days)} days ago`;
}

export function formatDateColumnRuleShort(rule: ColumnDateRule): string {
	if (rule.minDays === undefined && rule.maxDays === -1) {
		return "Overdue";
	}
	if (rule.minDays === undefined && rule.maxDays !== undefined) {
		return `≤ ${formatShortRelativeDay(rule.maxDays)}`;
	}
	if (rule.maxDays === undefined && rule.minDays !== undefined) {
		return `≥ ${formatShortRelativeDay(rule.minDays)}`;
	}
	if (rule.minDays !== undefined && rule.maxDays !== undefined) {
		if (rule.minDays === rule.maxDays) {
			return formatShortRelativeDay(rule.minDays);
		}
		return `${formatShortRelativeDay(rule.minDays)}..${formatShortRelativeDay(rule.maxDays)}`;
	}
	return "";
}

export function formatDateColumnSummary(property: DateColumnProperty, rule: ColumnDateRule): string {
	return `${formatDateColumnPropertyLabel(property)}: ${formatDateColumnRuleShort(rule)}`;
}

/** Human-readable description of both what matches and which date is written on drop/creation. */
export function formatDateColumnDescription(property: DateColumnProperty, rule: ColumnDateRule): string {
	const propLower = property;
	const writeDay = formatProseRelativeDay(getDateColumnWriteOffset(rule));
	if (rule.minDays === undefined && rule.maxDays === -1) {
		return `Matches ${propLower} before today (overdue). Moving or adding a card sets ${propLower} to ${writeDay}.`;
	}
	if (rule.minDays === undefined && rule.maxDays !== undefined) {
		const bound = formatProseRelativeDay(rule.maxDays);
		return `Matches ${propLower} ${bound} or earlier. Moving or adding a card sets ${propLower} to ${writeDay}.`;
	}
	if (rule.maxDays === undefined && rule.minDays !== undefined) {
		const bound = formatProseRelativeDay(rule.minDays);
		return `Matches ${propLower} ${bound} or later. Moving or adding a card sets ${propLower} to the start of the range (${writeDay}).`;
	}
	if (rule.minDays !== undefined && rule.maxDays !== undefined) {
		if (rule.minDays === rule.maxDays) {
			const day = formatProseRelativeDay(rule.minDays);
			return `Matches ${propLower} ${day}. Moving or adding a card sets ${propLower} to ${writeDay}.`;
		}
		const from = formatProseRelativeDay(rule.minDays);
		const to = formatProseRelativeDay(rule.maxDays);
		return `Matches ${propLower} from ${from} through ${to}. Moving or adding a card sets ${propLower} to the start of the range (${writeDay}).`;
	}
	return "";
}

/** Normalizes a vault-relative Markdown file path, or returns undefined if invalid. */
export function normalizeColumnFile(value: string | undefined): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim().replace(/\\/g, "/");
	if (!trimmed || trimmed.startsWith("/") || /^[a-z]:/i.test(trimmed)) return undefined;
	for (let i = 0; i < trimmed.length; i += 1) {
		const code = trimmed.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return undefined;
	}
	const parts = trimmed.split("/");
	if (parts.some((part) => part === "" || part === "." || part === "..")) return undefined;
	const basename = parts[parts.length - 1] ?? "";
	if (!/\.md$/i.test(basename) || basename.length <= 3) return undefined;
	return parts.join("/");
}

export function getColumnFile(column: ColumnDefinition | undefined): string | undefined {
	return column && usesFileMatching(column) ? normalizeColumnFile(column.matchFile) : undefined;
}

/** Text placement uses the column title verbatim, without tag normalization. */
export function getColumnText(column: ColumnDefinition | undefined): string | undefined {
	return column && usesTextMatching(column) ? column.label.trim() : undefined;
}

export function getColumnWriteTags(column: ColumnDefinition): string[] {
	return !usesTagBasedPlacement(column)
		? []
		: usesTagMatching(column)
		? column.matchTags
		: [getNameModeWriteTag(column)];
}

export function columnRuleSignature(column: ColumnDefinition): string {
	if (usesDateMatching(column)) {
		const prop = getColumnDateProperty(column) ?? "";
		const rule = getColumnDateRule(column);
		return `date:${prop}:${rule?.minDays ?? ""}..${rule?.maxDays ?? ""}`;
	}
	return usesFileMatching(column)
		? `file:${getColumnFile(column) ?? ""}${column.matchHeading === undefined ? "" : `:${JSON.stringify(column.matchHeading ? [column.matchHeading.level, column.matchHeading.text] : null)}`}`
		: usesTextMatching(column)
		? `text:${getColumnText(column) ?? ""}`
		: usesStatusMatching(column)
		? `status:${column.matchStatus ?? ""}`
		: usesPriorityMatching(column)
		? `priority:${getColumnPrioritySchema(column) ?? ""}:${normalizePriorityMatchValue(column.matchPriority, getColumnPrioritySchema(column)) ?? ""}`
		: usesTagMatching(column)
		? `tags:${[...getColumnWriteTags(column)].sort().join(",")}`
		: `name:${getNameModeWriteTag(column)}`;
}

export interface ColumnMatchContext {
	tags: ReadonlySet<string>;
	content?: string;
	filePath?: string;
	heading?: HeadingTarget | null;
	status?: string;
	priority?: string;
	prioritySchema?: PriorityColumnSchema;
	priorities?: Partial<Record<PriorityColumnSchema, string | undefined>>;
	properties?: TaskPropertyMap;
	today?: Date;
}

function normalizeColumnMatchContext(context: ReadonlySet<string> | ColumnMatchContext): ColumnMatchContext {
	return "tags" in context ? context : { tags: context };
}

export function getColumnStatus(column: ColumnDefinition | undefined): string | undefined {
	return column && usesStatusMatching(column) ? column.matchStatus : undefined;
}

export function getColumnPriority(column: ColumnDefinition | undefined): string | undefined {
	return column && usesPriorityMatching(column) ? column.matchPriority : undefined;
}

export function getColumnPrioritySchema(column: ColumnDefinition | undefined): PriorityColumnSchema | undefined {
	return column && usesPriorityMatching(column)
		? column.matchPropertySchema ?? PropertySchemaOption.TasksPlugin
		: undefined;
}

export function getStatusColumnLabel(status: string | undefined): string {
	return status === " " ? "unchecked" : status ?? "";
}

export function getPriorityColumnLabel(priority: string | undefined): string {
	return formatPriorityColumnLabel(priority);
}

export function normalizePriorityMatchValue(
	priority: string | undefined,
	schema: PriorityColumnSchema | undefined,
): string | undefined {
	const trimmed = priority?.trim();
	if (!trimmed) {
		return undefined;
	}
	return schema === PropertySchemaOption.Dataview ? trimmed.toLowerCase() : trimmed;
}

type CachedColumnMatcher = {
	label: string;
	matchMode: ColumnMatchMode;
	nameTag: string;
	textMatcher?: (content: string) => TextLiteralMatch[];
};

const columnMatcherCache = new WeakMap<ColumnDefinition, CachedColumnMatcher>();

function getCachedColumnMatcher(column: ColumnDefinition): CachedColumnMatcher {
	const cached = columnMatcherCache.get(column);
	if (cached && cached.label === column.label && cached.matchMode === column.matchMode) {
		return cached;
	}
	const next: CachedColumnMatcher = {
		label: column.label,
		matchMode: column.matchMode,
		nameTag: column.matchMode === "name" ? kebab(column.label) : "",
		textMatcher: column.matchMode === "text" ? createTextLiteralMatcher(column.label.trim()) : undefined,
	};
	columnMatcherCache.set(column, next);
	return next;
}

export function matchesColumnDefinition(column: ColumnDefinition, context: Set<string> | ColumnMatchContext): boolean {
	const {
		tags: taskTags,
		content,
		filePath,
		heading,
		status,
		priority,
		prioritySchema,
		priorities,
		properties,
		today,
	} = normalizeColumnMatchContext(context);

	if (usesDateMatching(column)) {
		const dateProperty = getColumnDateProperty(column);
		const dateRule = getColumnDateRule(column);
		if (!dateProperty || !dateRule) return false;
		const value = properties?.get(dateProperty)?.value;
		return value instanceof Date && dateMatchesColumnRule(value, dateRule, today ?? getToday());
	}

	if (usesFileMatching(column)) {
		const matchFile = getColumnFile(column);
		return !!matchFile && filePath === matchFile && (column.matchHeading === undefined
			|| (isHeadingTarget(column.matchHeading) && sameHeading(column.matchHeading, heading)));
	}

	if (usesTextMatching(column)) {
		return (getCachedColumnMatcher(column).textMatcher?.(content ?? "").length ?? 0) > 0;
	}

	if (usesStatusMatching(column)) {
		return !!column.matchStatus && status === column.matchStatus;
	}

	if (usesPriorityMatching(column)) {
		const columnPrioritySchema = getColumnPrioritySchema(column);
		const priorityForSchema = columnPrioritySchema ? priorities?.[columnPrioritySchema] : undefined;
		return !!column.matchPriority
			&& (
				priorityForSchema !== undefined
					? normalizePriorityMatchValue(priorityForSchema, columnPrioritySchema) === normalizePriorityMatchValue(column.matchPriority, columnPrioritySchema)
					: normalizePriorityMatchValue(priority, prioritySchema) === normalizePriorityMatchValue(column.matchPriority, columnPrioritySchema)
						&& prioritySchema === columnPrioritySchema
			);
	}

	if (usesTagMatching(column)) {
		const explicitTags = getColumnWriteTags(column);
		return explicitTags.length > 0 && explicitTags.every((tag) => taskTags.has(tag));
	}

	const derivedTag = getCachedColumnMatcher(column).nameTag;
	for (const tag of taskTags) {
		if (kebab(tag) === derivedTag) {
			return true;
		}
	}

	return false;
}

export function getColumnMatchSpecificity(column: ColumnDefinition): number {
	return usesTagMatching(column) ? getColumnWriteTags(column).length : 1;
}

function usesTagBasedPlacement(column: ColumnDefinition): boolean {
	return column.matchMode === "name" || column.matchMode === "tags";
}

export function resolveMatchedColumnDefinition(
	columns: ColumnDefinition[],
	context: Set<string> | ColumnMatchContext,
): ColumnDefinition | undefined {
	let matchedColumn: ColumnDefinition | undefined;
	let matchedSpecificity = -1;

	for (const column of columns) {
		if (!matchesColumnDefinition(column, context)) {
			continue;
		}

		const specificity = getColumnMatchSpecificity(column);
		if (!matchedColumn) {
			matchedColumn = column;
			matchedSpecificity = specificity;
			continue;
		}

		if (usesTagBasedPlacement(matchedColumn) && usesTagBasedPlacement(column) && specificity > matchedSpecificity) {
			matchedColumn = column;
			matchedSpecificity = specificity;
		}
	}

	return matchedColumn;
}

export function isPlacementTag(column: ColumnDefinition, tag: string): boolean {
	if (!usesTagBasedPlacement(column)) {
		return false;
	}
	if (usesTagMatching(column)) {
		return getColumnWriteTags(column).includes(tag);
	}
	return kebab(tag) === getCachedColumnMatcher(column).nameTag;
}

export function getColumnHeaderTags(column: ColumnDefinition): string[] {
	return usesTagMatching(column) ? column.matchTags : [];
}

export function getColumnHeaderSubtitle(column: ColumnDefinition): ColumnHeaderSubtitle | undefined {
	if (usesDateMatching(column)) {
		const property = getColumnDateProperty(column);
		const rule = getColumnDateRule(column);
		return property && rule
			? {
				kind: "date",
				property,
				label: formatDateColumnSummary(property, rule),
				value: formatDateColumnDescription(property, rule),
			}
			: undefined;
	}
	if (usesFileMatching(column)) {
		const file = getColumnFile(column);
		return file
			? { kind: "file", value: column.matchHeading ? `${file} → ${formatHeading(column.matchHeading)}` : file,
				label: `${file.split("/").pop() ?? file}${column.matchHeading ? ` → ${formatHeading(column.matchHeading)}` : ""}` }
			: undefined;
	}
	if (usesTextMatching(column)) {
		const literal = getColumnText(column);
		return literal
			? { kind: "text", value: literal, label: `Text: ${literal}` }
			: undefined;
	}
	if (usesStatusMatching(column)) {
		return column.matchStatus
			? { kind: "status", value: column.matchStatus, label: getStatusColumnLabel(column.matchStatus) }
			: undefined;
	}
	if (usesPriorityMatching(column)) {
		const priority = getTasksPriorityOption(column.matchPriority);
		return column.matchPriority
			? {
				kind: "priority",
				value: column.matchPriority,
				label: priority?.label ?? getPriorityColumnLabel(column.matchPriority),
				icon: priority?.emoji,
			}
			: undefined;
	}
	return undefined;
}

export function migrateColumnDefinitions(
	columns: Array<string | Partial<ColumnDefinition> | null | undefined>,
): ColumnDefinition[] {
	const usedIds = new Set<string>();

	return columns.flatMap<ColumnDefinition>((column) => {
		if (typeof column === "string") {
			const parsed = parseColumnSpec(column);
			return [
				{
					id: createColumnId(parsed.label, usedIds),
					label: parsed.label,
					color: parsed.color,
					matchMode: "name",
					matchTags: [],
					matchStatus: undefined,
					matchPriority: undefined,
					matchPropertySchema: undefined,
					matchFile: undefined,
					matchDateProperty: undefined,
					matchDateRule: undefined,
				},
			];
		}

		if (!column || typeof column !== "object") {
			return [];
		}

		const label = typeof column.label === "string" ? column.label : "";
		const idCandidate = typeof column.id === "string" ? column.id : "";
		const id =
			idCandidate &&
			!usedIds.has(idCandidate) &&
			!RESERVED_COLUMN_KEYS.has(idCandidate) &&
			!FORBIDDEN_COLUMN_IDS.has(idCandidate)
				? (usedIds.add(idCandidate), idCandidate)
				: createColumnId(label, usedIds);

		const matchMode: ColumnMatchMode =
			column.matchMode === "tags" ||
			column.matchMode === "status" ||
			column.matchMode === "priority" ||
			column.matchMode === "text" ||
			column.matchMode === "file" ||
			column.matchMode === "date"
				? column.matchMode
				: "name";
		const matchStatus = typeof column.matchStatus === "string" ? column.matchStatus : undefined;
		const matchPriority = typeof column.matchPriority === "string" ? column.matchPriority : undefined;
		const matchFile = matchMode === "file" ? normalizeColumnFile(column.matchFile) : undefined;
		const matchDateProperty = matchMode === "date" && isDateColumnProperty(column.matchDateProperty)
			? column.matchDateProperty
			: undefined;
		const matchDateRule = matchMode === "date"
			? normalizeColumnDateRule(column.matchDateRule)
			: undefined;
		const matchPropertySchema: PriorityColumnSchema | undefined =
			column.matchPropertySchema === PropertySchemaOption.Dataview ||
			column.matchPropertySchema === PropertySchemaOption.TasksPlugin
				? column.matchPropertySchema
				: matchMode === "priority"
				? PropertySchemaOption.TasksPlugin
				: undefined;

		return [
			{
				id,
				label,
				color: sanitizeColumnColor(column.color),
				matchMode,
				matchTags: normalizeMatchTags(Array.isArray(column.matchTags) ? column.matchTags : []),
				matchStatus,
				matchPriority,
				matchPropertySchema,
				matchFile,
				...(matchMode === "file" && column.matchHeading !== undefined ? { matchHeading: isHeadingTarget(column.matchHeading) ? column.matchHeading : null } : {}),
				matchDateProperty,
				matchDateRule,
			},
		];
	});
}

export function migrateCollapsedColumns(
	collapsedColumns: string[] | undefined,
	columns: ColumnDefinition[],
	options: { preserveUnmatched?: boolean } = {},
): string[] {
	if (!collapsedColumns || collapsedColumns.length === 0) {
		return [];
	}

	const placementTagToId = new Map<string, ColumnTag>();
	for (const column of columns) {
		placementTagToId.set(getNameModeWriteTag(column), column.id);
	}

	const migrated = new Set<string>();
	for (const value of collapsedColumns) {
		if (value === "done" || value === "uncategorised") {
			migrated.add(value);
			continue;
		}

		const matchedColumn = columns.find((column) => column.id === value);
		if (matchedColumn) {
			migrated.add(matchedColumn.id);
			continue;
		}

		const mappedId = placementTagToId.get(value);
		if (mappedId) {
			migrated.add(mappedId);
			continue;
		}

		if (options.preserveUnmatched) {
			migrated.add(value);
		}
	}

	return [...migrated];
}
