import {
	type PropertySchema,
	PropertySchemaOption,
	type TaskPropertyMap,
	type PropertyKeyMeta,
	createPropertyMapWithStatus,
	UNIVERSAL_STATUS_PROPERTY_KEY,
} from "./property_schema";
import { getPropertyAliases } from "./normalization";
import { DATE_ONLY_PATTERN, escapeRegExp, parseDateOnly } from "./value_parsers";

const DATE_FIELDS = [
	{ key: "due", label: "Due", emojis: ["📅"] },
	{ key: "scheduled", label: "Scheduled", emojis: ["⏳", "⏰"] },
	{ key: "start", label: "Start", emojis: ["🛫"] },
	{ key: "done", label: "Done", emojis: ["✅", "🏁"] },
	{ key: "created", label: "Created", emojis: ["➕"] },
] as const;

export const TASKS_PRIORITY_OPTIONS = [
	{ value: "highest", label: "Highest", emoji: "🔺", weight: 5 },
	{ value: "high", label: "High", emoji: "⏫", weight: 4 },
	{ value: "medium", label: "Medium", emoji: "🔼", weight: 3 },
	{ value: "low", label: "Low", emoji: "🔽", weight: 2 },
	{ value: "lowest", label: "Lowest", emoji: "⏬", weight: 1 },
] as const;

export const NONE_PRIORITY_WEIGHT = 2.5;

export type TasksPriorityValue = (typeof TASKS_PRIORITY_OPTIONS)[number]["value"];

const PRIORITY_VALUES = new Map<string, number>(
	TASKS_PRIORITY_OPTIONS.map((option) => [option.emoji, option.weight]),
);

const METADATA_EMOJIS = [
	...DATE_FIELDS.flatMap((field) => field.emojis),
	...PRIORITY_VALUES.keys(),
	"🔁",
];

const RECURRENCE_EMOJI = "🔁";

/**
 * Canonical Tasks-plugin icon for each property key whose icon is fixed
 * (i.e. independent of the value). The primary emoji is used for display.
 * Priority is excluded because its icon encodes the value — see
 * {@link getTasksPriorityEmoji}.
 */
export const TASKS_PROPERTY_ICONS: Readonly<Record<string, string>> = {
	...Object.fromEntries(DATE_FIELDS.map((field) => [field.key, field.emojis[0]])),
	recurrence: RECURRENCE_EMOJI,
};

export function getTasksPriorityByWeight(weight: number) {
	return TASKS_PRIORITY_OPTIONS.find((option) => option.weight === weight);
}

/**
 * Maps a numeric Tasks-plugin priority weight back to its emoji
 * (5 -> 🔺 … 1 -> ⏬). Returns undefined for unknown weights.
 */
export function getTasksPriorityEmoji(value: number): string | undefined {
	return getTasksPriorityByWeight(value)?.emoji;
}

export function getTasksPriorityOption(value: string | undefined) {
	return TASKS_PRIORITY_OPTIONS.find((option) => option.value === value);
}

export function getTasksPriorityValueFromWeight(weight: number): TasksPriorityValue | undefined {
	return getTasksPriorityByWeight(weight)?.value;
}

type ParsedField = {
	index: number;
	endIndex: number;
	key: string;
	rawValue: string;
	value: string | number | Date | null;
};

const DATE_FIELD_PATTERNS: ReadonlyArray<{ key: string; regex: RegExp }> = DATE_FIELDS.flatMap((field) =>
	field.emojis.map((emoji) => ({
		key: field.key,
		regex: new RegExp(`${escapeRegExp(emoji)}\\s*(${DATE_ONLY_PATTERN})`, "gu"),
	})),
);

const PRIORITY_REGEX = new RegExp(
	Array.from(PRIORITY_VALUES.keys()).map(escapeRegExp).join("|"),
	"gu",
);

const ANY_METADATA_EMOJI_REGEX = new RegExp(
	METADATA_EMOJIS.map(escapeRegExp).join("|"),
	"u",
);

const ANY_METADATA_EMOJI_GLOBAL_REGEX = new RegExp(
	METADATA_EMOJIS.map(escapeRegExp).join("|"),
	"gu",
);

function parseDateFields(rawLine: string): ParsedField[] {
	return DATE_FIELD_PATTERNS.flatMap(({ key, regex }) =>
		[...rawLine.matchAll(regex)].map((match) => ({
			index: match.index ?? Number.MAX_SAFE_INTEGER,
			endIndex: (match.index ?? 0) + match[0].length,
			key,
			rawValue: match[0],
			value: match[1] ? parseDateOnly(match[1]) : null,
		})),
	);
}

function parsePriorityFields(rawLine: string): ParsedField[] {
	return [...rawLine.matchAll(PRIORITY_REGEX)].map((match) => ({
		index: match.index ?? Number.MAX_SAFE_INTEGER,
		endIndex: (match.index ?? 0) + match[0].length,
		key: "priority",
		rawValue: match[0],
		value: PRIORITY_VALUES.get(match[0]) ?? null,
	}));
}

function parseRecurrenceFields(rawLine: string): ParsedField[] {
	const fields: ParsedField[] = [];
	let searchFrom = 0;
	while (searchFrom < rawLine.length) {
		const start = rawLine.indexOf(RECURRENCE_EMOJI, searchFrom);
		if (start < 0) break;
		const bodyStart = start + RECURRENCE_EMOJI.length;
		ANY_METADATA_EMOJI_GLOBAL_REGEX.lastIndex = bodyStart;
		const nextEmoji = ANY_METADATA_EMOJI_GLOBAL_REGEX.exec(rawLine);
		const end = nextEmoji ? nextEmoji.index : rawLine.length;
		const rawValue = rawLine.slice(start, end).trimEnd();
		const value = rawValue.slice(RECURRENCE_EMOJI.length).trim();
		if (value !== "") {
			fields.push({
				index: start,
				endIndex: start + rawValue.length,
				key: "recurrence",
				rawValue,
				value,
			});
		}
		searchFrom = end;
	}
	return fields;
}

export class TasksPluginSchema implements PropertySchema {
	id = PropertySchemaOption.TasksPlugin;
	label = "Tasks Plugin";

	parseProperties(rawLine: string): TaskPropertyMap {
		const properties = createPropertyMapWithStatus(rawLine);
		if (!ANY_METADATA_EMOJI_REGEX.test(rawLine)) {
			return properties;
		}
		const parsedFields = [
			...parseDateFields(rawLine),
			...parsePriorityFields(rawLine),
			...parseRecurrenceFields(rawLine),
		].sort((a, b) => a.index - b.index);

		for (const field of parsedFields) {
			if (!properties.has(field.key)) {
				properties.set(field.key, {
					key: field.key,
					rawValue: field.rawValue,
					value: field.value,
					startIndex: field.index,
					endIndex: field.endIndex,
				});
			}
		}

		return properties;
	}

	knownKeys(): PropertyKeyMeta[] {
		return [
			{ key: UNIVERSAL_STATUS_PROPERTY_KEY, label: "Status", type: "text" },
			...DATE_FIELDS.map(({ key, label }): PropertyKeyMeta => {
				const aliases = getPropertyAliases(key);
				return aliases.length > 0 ? { key, label, type: "date", aliases } : { key, label, type: "date" };
			}),
			{ key: "priority", label: "Priority", type: "priority" },
			{ key: "recurrence", label: "Recurrence", type: "text", aliases: getPropertyAliases("recurrence") },
		];
	}
}
