import { createTextLiteralMatcher, type TextLiteralMatch } from "../../parsing/text_literals/text_literals";
import type { Brand } from "src/brand";
import { kebab } from "src/parsing/kebab/kebab";
import { formatPriorityColumnLabel } from "src/parsing/properties/display";
import { PropertySchemaOption } from "src/parsing/properties/property_schema";
import { getTasksPriorityOption } from "src/parsing/properties/tasks_schema";

export type ColumnTag = Brand<string, "ColumnTag">;
export type ColumnMatchMode = "name" | "tags" | "status" | "priority" | "text" | "file";
export type PriorityColumnSchema = PropertySchemaOption.TasksPlugin | PropertySchemaOption.Dataview;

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
}

export type ColumnHeaderSubtitle =
	| { kind: "text"; value: string; label: string }
	| { kind: "status"; value: string; label: string }
	| { kind: "priority"; value: string; label: string; icon?: string }
	| { kind: "file"; value: string; label: string };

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
	return usesFileMatching(column)
		? `file:${getColumnFile(column) ?? ""}`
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
	status?: string;
	priority?: string;
	prioritySchema?: PriorityColumnSchema;
	priorities?: Partial<Record<PriorityColumnSchema, string | undefined>>;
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
	const { tags: taskTags, content, filePath, status, priority, prioritySchema, priorities } = normalizeColumnMatchContext(context);

	if (usesFileMatching(column)) {
		const matchFile = getColumnFile(column);
		return !!matchFile && filePath === matchFile;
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
	if (usesFileMatching(column)) {
		const file = getColumnFile(column);
		return file
			? { kind: "file", value: file, label: file.split("/").pop() ?? file }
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
			column.matchMode === "file"
				? column.matchMode
				: "name";
		const matchStatus = typeof column.matchStatus === "string" ? column.matchStatus : undefined;
		const matchPriority = typeof column.matchPriority === "string" ? column.matchPriority : undefined;
		const matchFile = matchMode === "file" ? normalizeColumnFile(column.matchFile) : undefined;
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
