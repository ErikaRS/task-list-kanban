import { getTagsFromContent, isValidTag } from "../../parsing/tags/tags";
import { getSchemaImpl, PropertySchemaOption, type TaskPropertyMap } from "../../parsing/properties";
import { parseIsoDate, parseNumber } from "../../parsing/properties/value_parsers";

export const TASK_COLOR_SOURCES = ["column", "file", "tag", "status", "priority"] as const;
export type TaskColorSource = typeof TASK_COLOR_SOURCES[number];
export type ColorSchema = "tasks" | "dataview";
export interface FileColorRule { kind: "file" | "folder"; path: string; color: string }
export interface TagColorRule { tag: string; color: string }
export interface StatusColorRule { marker: string; color: string }
export interface PriorityColorRule { value: string | number | null; color: string }
export interface TaskColorSettings {
	source: TaskColorSource;
	defaultColor?: string;
	files: FileColorRule[];
	tags: TagColorRule[];
	status: Partial<Record<ColorSchema, StatusColorRule[]>>;
	priority: Partial<Record<ColorSchema, PriorityColorRule[]>>;
}

export function emptyTaskColors(): TaskColorSettings {
	return { source: "column", files: [], tags: [], status: {}, priority: {} };
}

export function taskColorHex(value: unknown): string | undefined {
	return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim())
		? value.trim().toUpperCase() : undefined;
}

export function taskColorPath(value: string): string | undefined {
	const path = value.trim().replace(/\\/g, "/");
	if (path.startsWith("/") || /^[a-z]:/i.test(path) || /[\r\n\0]/.test(path) || path.split("/").includes("..")) return undefined;
	return path.split("/").filter(part => part && part !== ".").join("/");
}

export function taskColorTag(value: string): string {
	return value.trim().replace(/^#/, "");
}

export function taskColorSchema(schema: PropertySchemaOption): ColorSchema | undefined {
	return schema === PropertySchemaOption.TasksPlugin || schema === PropertySchemaOption.Dataview ? schema : undefined;
}

/** Shared by tolerant loading, editor validation, and matching. Null is No priority. */
export function taskColorPriority(value: unknown, schema: ColorSchema): string | number | null | undefined {
	if (value === null) return null;
	if (schema === "tasks") return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5 ? value : undefined;
	if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
	if (typeof value !== "string" || !value.trim() || parseIsoDate(value)) return undefined;
	const number = parseNumber(value);
	return number === null ? value.trim().toLowerCase() : Number.isFinite(number) ? number : undefined;
}

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function rows(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.map(record) : [];
}

function unique<T>(values: T[], key: (value: T) => string): T[] {
	const seen = new Set<string>();
	return values.filter(value => {
		const id = key(value);
		if (seen.has(id)) return false;
		seen.add(id);
		return true;
	});
}

function validMarker(value: unknown): value is string {
	return typeof value === "string" && Array.from(value).length === 1 && !["[", "]", "\r", "\n", "\t"].includes(value);
}

/** Invalid color data is isolated from other settings and from each valid row. */
export function parseTaskColors(value: unknown): TaskColorSettings {
	const raw = record(value);
	const colors = emptyTaskColors();
	if (TASK_COLOR_SOURCES.includes(raw.source as TaskColorSource)) colors.source = raw.source as TaskColorSource;
	const fallback = taskColorHex(raw.defaultColor);
	if (fallback) colors.defaultColor = fallback;
	colors.files = unique(rows(raw.files).flatMap(row => {
		const path = typeof row.path === "string" ? taskColorPath(row.path) : undefined;
		const color = taskColorHex(row.color);
		if (!color || !path || (row.kind !== "file" && row.kind !== "folder")) return [];
		if (row.kind === "file" && !/\.md$/i.test(path)) return [];
		return [{ kind: row.kind, path, color }];
	}), row => `${row.kind}:${row.path}`);
	colors.tags = unique(rows(raw.tags).flatMap(row => {
		const tag = typeof row.tag === "string" ? taskColorTag(row.tag) : "";
		const color = taskColorHex(row.color);
		return tag && isValidTag(tag) && /\p{L}/u.test(tag) && color ? [{ tag, color }] : [];
	}), row => row.tag);
	for (const schema of ["tasks", "dataview"] as const) {
		const status = rows(record(raw.status)[schema]).flatMap(row => {
			const color = taskColorHex(row.color);
			return color && validMarker(row.marker) ? [{ marker: row.marker, color }] : [];
		});
		const priority = rows(record(raw.priority)[schema]).flatMap(row => {
			const color = taskColorHex(row.color);
			const value = taskColorPriority(row.value, schema);
			return color && value !== undefined ? [{ value, color }] : [];
		});
		if (status.length) colors.status[schema] = unique(status, row => row.marker);
		if (priority.length) colors.priority[schema] = unique(priority, row => JSON.stringify(row.value));
	}
	return colors;
}

/** Editor errors keep drafts intact; unlike the loader, nothing is silently dropped. */
export function taskColorValidationError(colors: TaskColorSettings | undefined): string | null {
	if (!colors) return null;
	if (colors.defaultColor !== undefined && !taskColorHex(colors.defaultColor)) return "Default task color must be #RRGGBB.";
	const clean = parseTaskColors(colors);
	if (clean.files.length !== colors.files.length) return "File colors need unique, valid file/folder paths and #RRGGBB colors.";
	if (clean.tags.length !== colors.tags.length) return "Tag colors need unique, valid tags and #RRGGBB colors.";
	for (const schema of ["tasks", "dataview"] as const) {
		if ((clean.status[schema]?.length ?? 0) !== (colors.status[schema]?.length ?? 0)) return `${schema} status colors need unique single markers and #RRGGBB colors.`;
		if ((clean.priority[schema]?.length ?? 0) !== (colors.priority[schema]?.length ?? 0)) return `${schema} priority colors need unique, valid priorities and #RRGGBB colors.`;
	}
	return null;
}

interface ColorTask {
	path: string;
	originalLine: string;
	column?: string;
	effectiveTags?: ReadonlySet<string>;
	properties?: TaskPropertyMap;
	propertySchemaOption?: PropertySchemaOption;
}

/** Display only. Always read the original header, never the cleaned display tags. */
export function resolveTaskAccent(
	task: ColorTask,
	colors: TaskColorSettings | undefined,
	schema: PropertySchemaOption,
	columnColor?: string,
	archived = task.column === "archived",
): string | undefined {
	if (archived) return undefined;
	if (!colors || colors.source === "column") return columnColor;
	let color: string | undefined;
	if (colors.source === "file") {
		color = colors.files.find(rule => rule.kind === "file" && rule.path === task.path)?.color;
		if (!color) {
			let depth = -1;
			for (const rule of colors.files) {
				if (rule.kind !== "folder" || !rule.path || !task.path.startsWith(`${rule.path}/`)) continue;
				const segments = rule.path.split("/").length;
				if (segments > depth) { color = rule.color; depth = segments; }
			}
		}
	} else if (colors.source === "tag") {
		const tags = task.effectiveTags ?? getTagsFromContent(task.originalLine);
		color = colors.tags.find(rule => tags.has(rule.tag))?.color;
	} else {
		const active = taskColorSchema(schema);
		if (active) {
			const properties = task.properties && task.propertySchemaOption === schema
				? task.properties
				: getSchemaImpl(schema).parseProperties(task.originalLine);
			if (colors.source === "status") {
				color = colors.status[active]?.find(rule => rule.marker === properties.get("status")?.value)?.color;
			} else if (colors.source === "priority") {
				const raw = properties.get("priority")?.value;
				const value = raw === undefined || raw === null || raw === "" ? null : taskColorPriority(raw, active);
				if (value !== undefined) color = colors.priority[active]?.find(rule => rule.value === value)?.color;
			}
		}
	}
	return color ?? colors.defaultColor;
}
