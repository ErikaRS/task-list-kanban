import {
	EDITABLE_DATE_PROPERTY_KEYS,
	getPropertyWriteAdapter,
	getTasksPriorityOption,
	PropertySchemaOption,
	type EditableDatePropertyKey,
} from "../../parsing/properties";
import { parseDateOnly } from "../../parsing/properties/value_parsers";
import { isValidTag } from "../../parsing/tags/tags";
import { addTextLiteral, validateTextLiteral } from "../../parsing/text_literals/text_literals";
import { replacePlacementTags, replaceStatusMarker } from "./column_change";

export const DEFAULT_QUICK_ACTION_NAME = "Quick action";

export type QuickActionSchema = "tasks" | "dataview";

export interface QuickActionDateFlags {
	due?: boolean;
	scheduled?: boolean;
	start?: boolean;
}

export interface QuickActionPriorityBySchema {
	tasks?: string;
	dataview?: string;
}

export interface QuickActionSettings {
	name?: string;
	dates?: QuickActionDateFlags;
	priority?: QuickActionPriorityBySchema;
	status?: string;
	tags?: string[];
	textLiterals?: string[];
}

export type QuickActionDates = Partial<Record<EditableDatePropertyKey, string>>;

export function quickActionSchema(schema: PropertySchemaOption): QuickActionSchema | undefined {
	return schema === PropertySchemaOption.TasksPlugin || schema === PropertySchemaOption.Dataview
		? schema
		: undefined;
}

export function normalizeQuickActionTag(value: string): string {
	return value.trim().replace(/^#/, "");
}

export function isValidQuickActionTag(value: string): boolean {
	const tag = normalizeQuickActionTag(value);
	return Boolean(tag) && isValidTag(tag) && /\p{L}/u.test(tag);
}

export function isValidQuickActionStatus(value: unknown): value is string {
	return typeof value === "string"
		&& Array.from(value).length === 1
		&& !["[", "]", "\r", "\n", "\t"].includes(value);
}

export function isValidDataviewPriority(value: unknown): value is string {
	return typeof value === "string"
		&& value.trim().length > 0
		&& !/[\r\n\]]/u.test(value);
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function dedupeStrings(values: readonly string[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const value of values) {
		if (seen.has(value)) continue;
		seen.add(value);
		result.push(value);
	}
	return result;
}

/**
 * Tolerant sparse parser for persisted `quickAction` settings. Drops invalid
 * subfields individually and returns `undefined` when nothing is configured so
 * empty objects are not persisted to board frontmatter.
 */
export function parseQuickAction(value: unknown): QuickActionSettings | undefined {
	const raw = asRecord(value);
	const parsed: QuickActionSettings = {};

	if (typeof raw.name === "string") {
		const trimmed = raw.name.trim();
		if (trimmed) parsed.name = trimmed;
	}

	const rawDates = asRecord(raw.dates);
	const dates: QuickActionDateFlags = {};
	for (const key of EDITABLE_DATE_PROPERTY_KEYS) {
		if (rawDates[key] === true) {
			dates[key] = true;
		}
	}
	if (Object.keys(dates).length > 0) {
		parsed.dates = dates;
	}

	const rawPriority = asRecord(raw.priority);
	const priority: QuickActionPriorityBySchema = {};
	if (typeof rawPriority.tasks === "string") {
		const option = getTasksPriorityOption(rawPriority.tasks.trim().toLowerCase());
		if (option) priority.tasks = option.value;
	}
	if (isValidDataviewPriority(rawPriority.dataview)) {
		priority.dataview = rawPriority.dataview.trim();
	}
	if (Object.keys(priority).length > 0) {
		parsed.priority = priority;
	}

	if (isValidQuickActionStatus(raw.status)) {
		parsed.status = raw.status;
	}

	if (Array.isArray(raw.tags)) {
		const tags = dedupeStrings(
			raw.tags
				.filter((entry): entry is string => typeof entry === "string")
				.map(normalizeQuickActionTag)
				.filter((tag) => isValidQuickActionTag(tag)),
		);
		if (tags.length > 0) parsed.tags = tags;
	}

	if (Array.isArray(raw.textLiterals)) {
		const literals: string[] = [];
		for (const entry of raw.textLiterals) {
			if (typeof entry !== "string") continue;
			const trimmed = entry.trim();
			if (!validateTextLiteral(trimmed, literals)) {
				literals.push(trimmed);
			}
		}
		if (literals.length > 0) parsed.textLiterals = literals;
	}

	return Object.keys(parsed).length > 0 ? parsed : undefined;
}

/**
 * Strict editor validation. Returns an error message when a draft contains
 * invalid input so the settings modal keeps user text and blocks saving.
 */
export function quickActionValidationError(
	draft: QuickActionSettings | undefined,
): string | null {
	if (!draft) return null;

	if (draft.status !== undefined && !isValidQuickActionStatus(draft.status)) {
		return "Status marker must be a single character and cannot be [ or ].";
	}

	if (draft.priority?.tasks !== undefined) {
		if (!getTasksPriorityOption(draft.priority.tasks.trim().toLowerCase())) {
			return "Select a valid Tasks Plugin priority.";
		}
	}

	if (draft.priority?.dataview !== undefined) {
		if (!isValidDataviewPriority(draft.priority.dataview)) {
			return "Dataview priority cannot be empty or contain line breaks or ].";
		}
	}

	if (draft.tags) {
		const seen = new Set<string>();
		for (const rawTag of draft.tags) {
			const tag = normalizeQuickActionTag(rawTag);
			if (!isValidQuickActionTag(tag)) {
				return "Tags must contain at least one letter and only letters, numbers, _, -, or /.";
			}
			if (seen.has(tag)) {
				return "Duplicate tags are not allowed.";
			}
			seen.add(tag);
		}
	}

	if (draft.textLiterals) {
		const seen: string[] = [];
		for (const rawLiteral of draft.textLiterals) {
			const error = validateTextLiteral(rawLiteral, seen);
			if (error) return error;
			seen.push(rawLiteral.trim());
		}
	}

	return null;
}

export function getEnabledQuickActionDateKeys(
	quickAction: QuickActionSettings | undefined,
	schema: PropertySchemaOption,
): EditableDatePropertyKey[] {
	if (!quickAction || !quickActionSchema(schema)) return [];
	return EDITABLE_DATE_PROPERTY_KEYS.filter((key) => quickAction.dates?.[key] === true);
}

export function getQuickActionPriority(
	quickAction: QuickActionSettings | undefined,
	schema: PropertySchemaOption,
): string | undefined {
	const activeSchema = quickActionSchema(schema);
	if (!quickAction || !activeSchema) return undefined;
	const value = quickAction.priority?.[activeSchema]?.trim();
	if (!value) return undefined;
	if (activeSchema === "tasks") {
		return getTasksPriorityOption(value.toLowerCase())?.value;
	}
	return isValidDataviewPriority(value) ? value : undefined;
}

/**
 * Quick action is active if and only if at least one applicable field is set
 * for the board's current property schema. A display name alone is not enough.
 */
export function isQuickActionConfigured(
	quickAction: QuickActionSettings | undefined,
	schema: PropertySchemaOption,
): boolean {
	if (!quickAction) return false;
	if (getEnabledQuickActionDateKeys(quickAction, schema).length > 0) return true;
	if (getQuickActionPriority(quickAction, schema) !== undefined) return true;
	if (isValidQuickActionStatus(quickAction.status)) return true;
	if ((quickAction.tags?.length ?? 0) > 0) return true;
	if ((quickAction.textLiterals?.length ?? 0) > 0) return true;
	return false;
}

export function getQuickActionLabel(quickAction: QuickActionSettings | undefined): string {
	return quickAction?.name?.trim() || DEFAULT_QUICK_ACTION_NAME;
}

const MS_PER_DAY = 86_400_000;

/**
 * Formats a UTC-midnight date (as returned by `getToday()` or `parseDateOnly`)
 * shifted by `days` calendar days as `YYYY-MM-DD`.
 */
export function addCalendarDays(baseUtcMidnight: Date, days: number): string {
	const shifted = new Date(Date.UTC(
		baseUtcMidnight.getUTCFullYear(),
		baseUtcMidnight.getUTCMonth(),
		baseUtcMidnight.getUTCDate() + days,
	));
	return shifted.toISOString().slice(0, 10);
}

/** Exact calendar-day delta (`toIso - fromIso`), or null if either is invalid. */
export function calendarDayDiff(fromIso: string, toIso: string): number | null {
	const from = parseDateOnly(fromIso);
	const to = parseDateOnly(toIso);
	if (!from || !to) return null;
	return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}

/**
 * Adds `months` calendar months to a UTC-midnight date, clamping to the end of
 * the target month (e.g. Jan 31 + 1 month -> Feb 28/29).
 */
export function addCalendarMonths(baseUtcMidnight: Date, months: number): string {
	const year = baseUtcMidnight.getUTCFullYear();
	const month = baseUtcMidnight.getUTCMonth() + months;
	const day = baseUtcMidnight.getUTCDate();
	const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	const shifted = new Date(Date.UTC(year, month, Math.min(day, lastDay)));
	return shifted.toISOString().slice(0, 10);
}

/** Short human-readable date label for menu rows, e.g. "Mon, Dec 14". */
export function formatQuickActionDateHint(isoDate: string): string {
	const date = parseDateOnly(isoDate);
	if (!date) return isoDate;
	return date.toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});
}

export interface QuickActionDatePreset {
	id: string;
	label: string;
	isoDate: string;
	dateHint: string;
}

/** Built-in relative date presets shown in the Quick action menu, counting from today. */
export function getQuickActionDatePresets(today: Date): QuickActionDatePreset[] {
	const entries: Array<{ id: string; label: string; isoDate: string }> = [
		{ id: "tomorrow", label: "Tomorrow", isoDate: addCalendarDays(today, 1) },
		{ id: "3-days", label: "In 3 days", isoDate: addCalendarDays(today, 3) },
		{ id: "1-week", label: "In 1 week", isoDate: addCalendarDays(today, 7) },
		{ id: "1-month", label: "In 1 month", isoDate: addCalendarMonths(today, 1) },
	];
	return entries.map((entry) => ({
		...entry,
		dateHint: formatQuickActionDateHint(entry.isoDate),
	}));
}

/** Concise one-line description of non-date metadata applied by a Quick action. */
export function getQuickActionMetadataSummary(
	quickAction: QuickActionSettings | undefined,
	schema: PropertySchemaOption,
): string[] {
	if (!quickAction) return [];
	const items: string[] = [];
	if (isValidQuickActionStatus(quickAction.status)) {
		items.push(quickAction.status === " " ? "Status [ ]" : `Status [${quickAction.status}]`);
	}
	const priority = getQuickActionPriority(quickAction, schema);
	if (priority) {
		if (schema === PropertySchemaOption.TasksPlugin) {
			const opt = getTasksPriorityOption(priority);
			items.push(opt ? `${opt.emoji} ${opt.label}` : priority);
		} else {
			items.push(`Priority ${priority}`);
		}
	}
	if (quickAction.tags && quickAction.tags.length > 0) {
		items.push(quickAction.tags.map((tag) => `#${tag}`).join(" "));
	}
	if (quickAction.textLiterals && quickAction.textLiterals.length > 0) {
		items.push(quickAction.textLiterals.join(" "));
	}
	return items;
}

export interface QuickActionTransformOptions {
	quickAction: QuickActionSettings | undefined;
	propertySchemaOption: PropertySchemaOption;
	dates?: QuickActionDates;
	noteTags?: ReadonlySet<string>;
}

/**
 * Pure add/upsert transform for a single task's raw header line (SPEC 0071).
 * Preserves indentation, list bullet, continuation body, and trailing block
 * links. Does not synthesize or remove completion dates.
 */
export function applyQuickActionTransform(
	rawLine: string,
	options: QuickActionTransformOptions,
): string {
	const { quickAction, propertySchemaOption, dates } = options;
	if (!quickAction || !isQuickActionConfigured(quickAction, propertySchemaOption)) {
		return rawLine;
	}

	let next = rawLine;

	if (isValidQuickActionStatus(quickAction.status)) {
		next = replaceStatusMarker(next, quickAction.status);
	}

	const adapter = getPropertyWriteAdapter(propertySchemaOption);
	if (adapter) {
		for (const key of getEnabledQuickActionDateKeys(quickAction, propertySchemaOption)) {
			const value = dates?.[key];
			if (value && parseDateOnly(value)) {
				next = adapter.upsertDate(next, key, value);
			}
		}

		const priority = getQuickActionPriority(quickAction, propertySchemaOption);
		if (priority) {
			next = adapter.upsertPriority(next, priority);
		}
	}

	if (quickAction.tags && quickAction.tags.length > 0) {
		next = replacePlacementTags(next, [], quickAction.tags, options.noteTags);
	}

	if (quickAction.textLiterals && quickAction.textLiterals.length > 0) {
		for (const literal of quickAction.textLiterals) {
			next = addTextLiteral(next, literal);
		}
	}

	return next;
}
