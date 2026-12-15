import { getNewTaskHeadingError } from "../tasks/task_insertion";
import { writable, type Readable, type Writable } from "svelte/store";
import { z } from "zod";
import { DEFAULT_DONE_STATUS_MARKERS, DEFAULT_IGNORED_STATUS_MARKERS, DEFAULT_CANCELLED_STATUS_MARKERS } from "../tasks/status_markers";
import {
	type ColumnDefinition,
	createColumnId,
	migrateCollapsedColumns,
	migrateColumnDefinitions,
} from "../columns/definitions";
import { DEFAULT_GROUP_BUCKET_ID, type GroupSource } from "../tasks/task_grouping";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { ColumnOrderMode, type SortDirection } from "../../parsing/properties/comparators";
import type { ManualOrderStore } from "../tasks/manual_order";
// Runtime-safe despite the module pair: filter_state imports only types
// from this module.
import { savedFilterToQuery } from "../filters/filter_state";
import type { SourceFileOpenMode } from "../tasks/source_file_opener";
import { emptyTaskColors, parseTaskColors, type TaskColorSettings } from "../board/task_colors";
import { parseQuickAction, type QuickActionSettings } from "../tasks/quick_action";

export interface SavedGrouping {
	id: string;
	name: string;
	source: GroupSource;
}

export interface SavedView {
	id: string;
	name: string;
	query?: string;
	sort?: {
		mode: ColumnOrderMode;
		property?: string | null;
		direction: SortDirection;
	};
	group?: {
		source: GroupSource;
		direction: SortDirection;
	};
	flowDirection?: FlowDirection;
	layout?: BoardLayout;
	columnWidth?: number;
	columnSizing?: ColumnSizing;
	showArchivedColumn?: boolean;
}

export type SavedViewProperties = Omit<SavedView, "id" | "name">;

export enum VisibilityOption {
	Auto = "auto",
	NeverShow = "never",
	AlwaysShow = "always",
}

export enum ScopeOption {
	Folder = "folder",
	Everywhere = "everywhere",
	SelectedFolders = "selectedFolders",
	/** Runtime-only; persisted Selected-paths data lives in PathScopeV2. */
	SelectedPaths = "selectedPaths",
}

export enum FlowDirection {
	LeftToRight = "ltr",
	RightToLeft = "rtl",
	TopToBottom = "ttb",
	BottomToTop = "btt",
}

export function isFlowDirection(value: string): value is FlowDirection {
	return (Object.values(FlowDirection) as string[]).includes(value);
}

/** How the board matrix is drawn on desktop (SPEC 0055). Mobile always lists. */
export const BOARD_LAYOUTS = ["table", "list"] as const;
export type BoardLayout = typeof BOARD_LAYOUTS[number];
/** Table column sizing (SPEC 0066). Fixed is the default and is not stored. */
export const COLUMN_SIZINGS = ["fixed", "fill"] as const;
export type ColumnSizing = typeof COLUMN_SIZINGS[number];

export enum PropertyDisplayMode {
	None = "none",
	Pretty = "pretty",
	Debug = "debug",
}

export interface ContentValue {
	text: string;
}

export interface TagValue {
	tags: string[];
}

export interface FileValue {
	filepaths: string[];
}

export interface DateValue {
	conditions: DateFilterCondition[];
}

export interface SavedFilter {
	id: string;
	// Optional user-chosen display name (e.g. "overdue"); the saved list
	// falls back to the query text when absent.
	name?: string;
	// The unified filter query string (SPEC 0029). New saves write only
	// this; the per-type slots below are legacy shapes, still parsed so old
	// frontmatter validates and converted at read time by
	// savedFilterToQuery.
	query?: string;
	content?: ContentValue;
	tag?: TagValue;
	file?: FileValue;
	date?: DateValue;
}

export type DateFilterOperator =
	| "before"
	| "on-or-before"
	| "on"
	| "on-or-after"
	| "after";

export interface DateFilterCondition {
	property: string; // a date-typed key of the active schema, e.g. "scheduled"
	operator: DateFilterOperator;
	value: string; // "$TODAY" or "YYYY-MM-DD"
}

const contentValueSchema = z.object({
	text: z.string(),
});

const tagValueSchema = z.object({
	tags: z.array(z.string()),
});

const fileValueSchema = z.object({
	filepaths: z.array(z.string()),
});

const dateFilterConditionSchema = z.object({
	property: z.string(),
	operator: z.enum(["before", "on-or-before", "on", "on-or-after", "after"]),
	value: z.string(),
});

const dateValueSchema = z.object({
	conditions: z.array(dateFilterConditionSchema),
});

const savedFilterSchema = z.object({
	id: z.string(),
	name: z.string().optional(),
	query: z.string().optional(),
	content: contentValueSchema.optional(),
	tag: tagValueSchema.optional(),
	file: fileValueSchema.optional(),
	date: dateValueSchema.optional(),
});

const groupSourceSchema = z
	.union([
		z.object({ kind: z.literal("none") }),
		z.object({ kind: z.literal("file") }),
		z.object({ kind: z.literal("folder") }),
		z.object({
			kind: z.literal("tag-prefix"),
			prefix: z.string().optional(),
			includeTags: z.array(z.string()).optional(),
		}),
		z.object({
			kind: z.literal("text"),
			literals: z.array(z.string().trim()),
		}),
		z.object({
			kind: z.literal("property"),
			key: z.string(),
			collapsePastDates: z.boolean().optional(),
		}),
	])
	.catch({ kind: "none" as const });

const savedGroupingSchema = z.object({
	id: z.string(),
	name: z.string(),
	source: groupSourceSchema,
});

const savedViewSchema = z.object({
	id: z.string(),
	name: z.string(),
	query: z.string().optional(),
	sort: z.object({
		mode: z.enum(ColumnOrderMode).catch(ColumnOrderMode.FileOrder),
		property: z.string().nullable().optional(),
		direction: z.enum(["asc", "desc"]).catch("asc"),
	}).optional(),
	group: z.object({
		source: groupSourceSchema,
		direction: z.enum(["asc", "desc"]).catch("asc"),
	}).optional(),
	flowDirection: z.enum(FlowDirection).catch(FlowDirection.LeftToRight).optional(),
	layout: z.enum(BOARD_LAYOUTS).catch("table").optional(),
	columnWidth: z.number().min(200).max(600).catch(300).optional(),
	columnSizing: z.enum(COLUMN_SIZINGS).catch("fixed").optional(),
	showArchivedColumn: z.boolean().optional(),
});

const savedViewPropertiesSchema = savedViewSchema.omit({ id: true, name: true });

const columnDefinitionSchema = z.object({
	id: z.string(),
	label: z.string(),
	color: z.string().optional(),
	matchMode: z.enum(["name", "tags", "status", "priority", "text"]).default("name"),
	matchTags: z.array(z.string()).default([]),
	matchStatus: z.string().optional(),
	matchPriority: z.string().optional(),
	matchPropertySchema: z.enum([PropertySchemaOption.TasksPlugin, PropertySchemaOption.Dataview]).optional(),
});

const manualOrderEntriesSchema = z.array(z.string());
const manualOrderCellSchema = z.record(z.string(), manualOrderEntriesSchema);
const manualOrderSchema = z.preprocess((value) => {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return {};
	}

	const record = value as Record<string, unknown>;
	const hasFlatEntries = Object.values(record).some((entry) => Array.isArray(entry));
	if (hasFlatEntries) {
		const migrated: Record<string, unknown> = {};
		for (const [columnTag, entries] of Object.entries(record)) {
			if (Array.isArray(entries)) {
				migrated[columnTag] = entries;
			}
		}
		return { [DEFAULT_GROUP_BUCKET_ID]: migrated };
	}

	return value;
}, z.record(z.string(), manualOrderCellSchema));

// Defaults are resolved by resolveSettings, not by this sparse schema. Zod 4
// applies defaults inside optional fields, which would promote absent settings
// into board overrides and prevent them from inheriting global defaults.
// Fields with strict validation (enums, ranges) use .catch() so that a single
// invalid value degrades gracefully instead of failing the entire settings parse.
// Without .catch(), an unrecognized scope like "file" would cause ALL settings
// (columns, colors, etc.) to be silently replaced with defaults.
const settingsObject = z.object({
	taskColors: z.unknown().transform(parseTaskColors).optional(),
	quickAction: z.unknown().transform(parseQuickAction).optional(),
	columns: z.array(z.union([z.string(), columnDefinitionSchema])),
	scope: z.enum(ScopeOption).catch(ScopeOption.Folder),
	showFilepath: z.boolean().optional(),
	consolidateTags: z.boolean().optional(),
	inheritNoteTags: z.boolean().optional(),
	uncategorizedVisibility: z
		.enum(VisibilityOption)
		.catch(VisibilityOption.Auto)
		.optional(),
	doneVisibility: z
		.enum(VisibilityOption)
		.catch(VisibilityOption.AlwaysShow)
		.optional(),
	doneStatusMarkers: z.string().optional(),
	cancelledStatusMarkers: z.string().optional(),
	ignoredStatusMarkers: z.string().optional(),
	replaceArchiveTagWithStatus: z.boolean().optional(),
	archiveStatusMarkers: z.string().optional(),
	keepColumnTagOnCompletion: z.boolean().optional(),
	statusMarkerOrder: z.string().optional(),
	savedFilters: z.array(savedFilterSchema).optional(),
	savedGroupings: z.array(savedGroupingSchema).optional(),
	savedViews: z.array(savedViewSchema).optional(),
	// The unified filter query string (SPEC 0029). The four last*Filter
	// fields below are its legacy predecessors: still parsed so old
	// frontmatter validates (and migrates at read time), never written.
	lastFilter: z.string().optional(),
	lastContentFilter: z.string().optional(),
	lastTagFilter: z.array(z.string()).optional(),
	lastFileFilter: z.array(z.string()).optional(),
	lastDateFilter: z.array(dateFilterConditionSchema).catch([]).optional(),
	// The retired sidebar's filtersExpanded / filtersSidebarExpanded /
	// filtersSidebarWidth fields are gone entirely: the schema strips
	// unknown keys, so old frontmatter still validates, and dropping them
	// here keeps them out of every future write.
	columnWidth: z.number().min(200).max(600).catch(300).optional(),
	columnSizing: z.enum(COLUMN_SIZINGS).catch("fixed").optional(),
	showArchivedColumn: z.boolean().optional(),
	flowDirection: z.enum(FlowDirection).catch(FlowDirection.LeftToRight).optional(),
	layout: z.enum(BOARD_LAYOUTS).catch("table").optional(),
	collapseEmptySections: z.boolean().catch(false).optional(),
	collapsedColumns: z.array(z.string()).optional(),
	collapsedGroups: z.array(z.string()).optional(),
	collapsedCells: z.array(z.string()).optional(),
	expandedSections: z.array(z.string()).catch([]).optional(),
	newTaskHeading: z.string().refine((value) => !getNewTaskHeadingError(value)).transform((value) => value.trim()).catch("").optional(),
	newTaskPosition: z.enum(["top", "bottom"]).catch("bottom").optional(),
	defaultTaskFile: z.string().optional(),
	lastUsedTaskFile: z.string().optional(),
	dailyNotePath: z.string().optional(),
	scopeFolders: z.array(z.string()).optional(),
	excludePaths: z.array(z.string()).optional(),
	excludedTags: z.array(z.string()).optional(),
	excludedTaskTags: z.array(z.string()).optional(),
	uncategorizedColumnName: z.string().optional(),
	doneColumnName: z.string().optional(),
	groupSource: groupSourceSchema.optional(),
	propertySchema: z.enum(PropertySchemaOption).catch(PropertySchemaOption.None).optional(),
	propertyDisplay: z.enum(PropertyDisplayMode).catch(PropertyDisplayMode.None).optional(),
	treatNestedTasksAsSubtasks: z.boolean().optional(),
	columnOrderMode: z.enum(ColumnOrderMode).catch(ColumnOrderMode.FileOrder).optional(),
	sortProperty: z.string().nullable().optional(),
	sortDirection: z.enum(["asc", "desc"]).catch("asc").optional(),
	groupDirection: z.enum(["asc", "desc"]).catch("asc").optional(),
	// Cell-local manual ordering: group bucket id -> column id -> `path::blockLink`.
	// Stored alongside display settings in the board's frontmatter (the plugin has
	// no separate data file), but kept as its own field so it is never conflated
	// with display configuration. Legacy column-local records are migrated under
	// the default group bucket id at parse time.
	manualOrder: manualOrderSchema.optional(),
	// Board-local toolbar state. These deliberately have no global default:
	// an absent selection means new paths begin checked, and an absent mode
	// means the historical "always create a tab" behaviour.
	openSourceFileSelection: z.record(z.string(), z.boolean()).optional(),
	openSourceFileOpenMode: z.enum(["all", "unopened"]).optional(),
	cardActionMode: z.enum(["done", "advance", "select"]).catch("done").optional(),
	// Board-local intent banner text (SPEC 0068). No global default, not
	// part of saved views; blank values are never stored.
	intent: z.string().optional().catch(undefined),
});

export interface SettingValues {
	taskColors?: TaskColorSettings;
	quickAction?: QuickActionSettings;
	columns: ColumnDefinition[];
	scope: ScopeOption;
	showFilepath?: boolean;
	consolidateTags?: boolean;
	inheritNoteTags?: boolean;
	uncategorizedVisibility?: VisibilityOption;
	doneVisibility?: VisibilityOption;
	doneStatusMarkers?: string;
	cancelledStatusMarkers?: string;
	ignoredStatusMarkers?: string;
	replaceArchiveTagWithStatus?: boolean;
	archiveStatusMarkers?: string;
	keepColumnTagOnCompletion?: boolean;
	statusMarkerOrder?: string;
	savedFilters?: SavedFilter[];
	savedGroupings?: SavedGrouping[];
	savedViews?: SavedView[];
	lastFilter?: string;
	lastContentFilter?: string;
	lastTagFilter?: string[];
	lastFileFilter?: string[];
	lastDateFilter?: DateFilterCondition[];
	columnWidth?: number;
	columnSizing?: ColumnSizing;
	showArchivedColumn?: boolean;
	flowDirection?: FlowDirection;
	layout?: BoardLayout;
	collapseEmptySections?: boolean;
	collapsedColumns?: string[];
	collapsedGroups?: string[];
	/** List-only folds of single cells (SPEC 0055); keys from listCellKey(). */
	collapsedCells?: string[];
	/** Manual expanded exceptions, keyed by boardSectionKey (SPEC 0065). */
	expandedSections?: string[];
	newTaskHeading?: string;
	newTaskPosition?: "top" | "bottom";
	defaultTaskFile?: string;
	lastUsedTaskFile?: string;
	/** Moment path for Today's daily note; blank uses core Daily notes. */
	dailyNotePath?: string;
	scopeFolders?: string[];
	excludePaths?: string[];
	excludedTags?: string[];
	excludedTaskTags?: string[];
	uncategorizedColumnName?: string;
	doneColumnName?: string;
	groupSource?: GroupSource;
	propertySchema?: PropertySchemaOption;
	propertyDisplay?: PropertyDisplayMode;
	treatNestedTasksAsSubtasks?: boolean;
	columnOrderMode?: ColumnOrderMode;
	sortProperty?: string | null;
	sortDirection?: SortDirection;
	groupDirection?: SortDirection;
	manualOrder?: ManualOrderStore;
	openSourceFileSelection?: Record<string, boolean>;
	openSourceFileOpenMode?: SourceFileOpenMode;
	cardActionMode?: "done" | "advance" | "select";
	/** Board intent shown in a banner above the toolbar (SPEC 0068). */
	intent?: string;
}

export const defaultSettings: SettingValues = {
	taskColors: emptyTaskColors(),
	columns: createDefaultColumns(["Later", "Soonish", "Next week", "This week", "Today", "Pending"]),
	scope: ScopeOption.Folder,
	showFilepath: true,
	consolidateTags: false,
	inheritNoteTags: false,
	uncategorizedVisibility: VisibilityOption.Auto,
	doneVisibility: VisibilityOption.AlwaysShow,
	doneStatusMarkers: DEFAULT_DONE_STATUS_MARKERS,
	cancelledStatusMarkers: DEFAULT_CANCELLED_STATUS_MARKERS,
	ignoredStatusMarkers: DEFAULT_IGNORED_STATUS_MARKERS,
	replaceArchiveTagWithStatus: false,
	archiveStatusMarkers: "",
	keepColumnTagOnCompletion: false,
	statusMarkerOrder: "",
	savedFilters: [],
	savedViews: [],
	columnWidth: 300,
	columnSizing: "fixed",
	flowDirection: FlowDirection.LeftToRight,
	layout: "table",
	collapseEmptySections: false,
	collapsedColumns: [],
	collapsedGroups: [],
	collapsedCells: [],
	expandedSections: [],
	newTaskHeading: "",
	newTaskPosition: "bottom",
	defaultTaskFile: "",
	lastUsedTaskFile: "",
	dailyNotePath: "",
	scopeFolders: [],
	excludePaths: [],
	excludedTags: [],
	excludedTaskTags: [],
	uncategorizedColumnName: "Uncategorized",
	doneColumnName: "Done",
	groupSource: { kind: "none" },
	propertySchema: PropertySchemaOption.None,
	propertyDisplay: PropertyDisplayMode.None,
	treatNestedTasksAsSubtasks: false,
	columnOrderMode: ColumnOrderMode.FileOrder,
	sortProperty: null,
	sortDirection: "asc",
	groupDirection: "asc",
	manualOrder: {},
};

/**
 * The board settings store keeps two layers (SPEC 0030 Part A):
 * - `overrides` — the sparse set of explicitly-set fields; the only thing
 *   that gets persisted to frontmatter.
 * - the resolved values (`defaultSettings ⊕ overrides`) — what subscribers
 *   read; identical in shape to the old single-layer store.
 *
 * `set`/`update` stay the mutation API for every consumer: a field becomes
 * an override when a write changes its value, and sheds its override when a
 * write deletes the key (e.g. writeBoardFilterState dropping legacy filter
 * fields). Loading parsed frontmatter goes through `load`, which replaces
 * the overrides wholesale instead of diffing.
 */
export interface BoardSettingsStore extends Writable<SettingValues> {
	/** Replaces state from parsed frontmatter (not a user mutation). */
	load(overrides: Partial<SettingValues>): void;
	/** The sparse overrides layer — what gets written to frontmatter. */
	getOverrides(): Partial<SettingValues>;
	/**
	 * The values the board falls back to where it has no override
	 * (builtin defaults ⊕ inherited globals). Deep-cloned.
	 */
	getBaseSettings(): SettingValues;
	/**
	 * Records the fields' current resolved values as overrides even when
	 * they equal the inherited value — the explicit "freeze this here"
	 * affordance diff-based tracking cannot express.
	 */
	pinOverrides(keys: readonly (keyof SettingValues)[]): void;
	/** Sheds overrides so the fields fall back to inherited/builtin values. */
	clearOverrides(keys: readonly (keyof SettingValues)[]): void;
	/**
	 * Sheds every override whose value equals what the board would inherit
	 * anyway. Returns the shed keys.
	 */
	pruneOverridesMatchingDefaults(): (keyof SettingValues)[];
	/** Releases subscriptions owned by this store. */
	destroy(): void;
}

export const createSettingsStore = (
	inheritedSettingsStore?: Readable<Partial<SettingValues>>,
): BoardSettingsStore => {
	let overrides: Partial<SettingValues> = {};
	let inheritedSettings: Partial<SettingValues> = {};
	// Per-key JSON snapshot of the last resolved value. Diffing must compare
	// against serialized snapshots rather than the previous object: Svelte's
	// `$store.field = x` sugar mutates the store's current object in place
	// before calling set(), so by set-time the "old" object already holds
	// the new values.
	let snapshot = new Map<string, string | undefined>();

	const resolve = (): SettingValues => ({ ...defaultSettings, ...inheritedSettings, ...overrides });
	const resolveBase = (): SettingValues => ({ ...defaultSettings, ...inheritedSettings });

	const takeSnapshot = (resolved: SettingValues) => {
		snapshot = new Map(
			Object.entries(resolved).map(([key, value]) => [key, JSON.stringify(value)]),
		);
	};

	const initial = resolve();
	takeSnapshot(initial);
	const inner = writable<SettingValues>(initial);

	const commit = () => {
		const resolved = resolve();
		takeSnapshot(resolved);
		inner.set(resolved);
	};

	const unsubscribeInherited = inheritedSettingsStore?.subscribe((nextInheritedSettings) => {
		inheritedSettings = { ...nextInheritedSettings };
		commit();
	});

	const set = (next: SettingValues) => {
		const record = next as unknown as Record<string, unknown>;
		const overridesRecord = overrides as Record<string, unknown>;
		for (const key of new Set([...Object.keys(record), ...snapshot.keys()])) {
			const nextJson = JSON.stringify(record[key]);
			if (nextJson === snapshot.get(key)) {
				continue;
			}
			if (nextJson === undefined) {
				delete overridesRecord[key];
			} else {
				// Deep copy so a caller mutating its object after set() can't
				// silently edit the overrides layer.
				overridesRecord[key] = JSON.parse(nextJson);
			}
		}
		commit();
	};

	return {
		subscribe: inner.subscribe,
		set,
		update: (updater) => set(updater(resolve())),
		load: (nextOverrides) => {
			overrides = { ...nextOverrides };
			commit();
		},
		getOverrides: () => ({ ...overrides }),
		getBaseSettings: () => structuredClone(resolveBase()),
		pinOverrides: (keys) => {
			const resolved = resolve() as unknown as Record<string, unknown>;
			const overridesRecord = overrides as Record<string, unknown>;
			for (const key of keys) {
				const json = JSON.stringify(resolved[key]);
				if (json !== undefined) {
					overridesRecord[key] = JSON.parse(json);
				}
			}
			commit();
		},
		clearOverrides: (keys) => {
			for (const key of keys) {
				delete overrides[key];
			}
			commit();
		},
		pruneOverridesMatchingDefaults: () => {
			const base = resolveBase() as unknown as Record<string, unknown>;
			const overridesRecord = overrides as Record<string, unknown>;
			const pruned: (keyof SettingValues)[] = [];
			for (const key of Object.keys(overridesRecord)) {
				if (JSON.stringify(overridesRecord[key]) === JSON.stringify(base[key])) {
					delete overridesRecord[key];
					pruned.push(key as keyof SettingValues);
				}
			}
			if (pruned.length > 0) {
				commit();
			}
			return pruned;
		},
		destroy: () => unsubscribeInherited?.(),
	};
};

function migrateLegacySavedViews(
	savedFilters: SavedFilter[] | undefined,
	savedGroupings: SavedGrouping[] | undefined,
): SavedView[] {
	return [
		...(savedFilters ?? [])
			.map((filter): SavedView | undefined => {
				const query = savedFilterToQuery(filter);
				if (query === "") {
					return undefined;
				}
				return {
					id: `filter:${filter.id}`,
					name: filter.name ?? query,
					query,
				};
			})
			.filter((view): view is SavedView => view !== undefined),
		...(savedGroupings ?? []).map((group): SavedView => ({
			id: `group:${group.id}`,
			name: group.name,
			group: {
				source: group.source,
				direction: "asc",
			},
		})),
	];
}

const columnEntrySchema = z.union([z.string(), columnDefinitionSchema]);

function parsePartialSettingsRecord(raw: Record<string, unknown>): Partial<z.infer<typeof settingsObject>> {
	const partial: Record<string, unknown> = {};
	const shape = settingsObject.shape as Record<string, z.ZodType>;
	for (const [key, fieldSchema] of Object.entries(shape)) {
		if (!Object.prototype.hasOwnProperty.call(raw, key)) {
			continue;
		}
		const value = raw[key];
		const parsed = fieldSchema.safeParse(value);
		if (parsed.success) {
			if (parsed.data !== undefined) {
				partial[key] = parsed.data;
			}
			continue;
		}
		// Salvage valid entries from malformed column or saved-view lists instead
		// of discarding the whole field or failing the entire settings parse.
		if (key === "columns" && Array.isArray(value)) {
			const salvaged = value.flatMap((entry) => {
				const entryResult = columnEntrySchema.safeParse(entry);
				return entryResult.success ? [entryResult.data] : [];
			});
			if (salvaged.length > 0) {
				partial[key] = salvaged;
			}
		} else if (key === "savedViews" && Array.isArray(value)) {
			partial[key] = value.flatMap((entry) => {
				const entryResult = savedViewSchema.safeParse(entry);
				return entryResult.success ? [entryResult.data] : [];
			});
		}
	}
	return partial;
}

/**
 * Parses frontmatter JSON into the sparse overrides layer: only fields
 * present in the input appear in the result. Parse-time migrations
 * (string columns, collapsed-column labels, legacy showProperties) apply
 * here so the migrated shapes get persisted, without promoting untouched
 * fields into overrides.
 */
export function parseSettingsOverrides(str: string): Partial<SettingValues> {
	try {
		const parsed: unknown = JSON.parse(str);
		if (!isRecord(parsed)) {
			return {};
		}
		const partial = parsePartialSettingsRecord(parsed);
		const {
			columns: rawColumns,
			collapsedColumns: rawCollapsed,
			savedFilters: rawSavedFilters,
			savedGroupings: rawSavedGroupings,
			savedViews: rawSavedViews,
			...rest
		} = partial;
		const overrides = { ...rest } as Partial<SettingValues>;
		const migratedViews = migrateLegacySavedViews(rawSavedFilters, rawSavedGroupings);
		if (rawSavedViews !== undefined || migratedViews.length > 0) {
			const existingIds = new Set((rawSavedViews ?? []).map((view) => view.id));
			overrides.savedViews = [
				...(rawSavedViews ?? []),
				...migratedViews.filter((view) => !existingIds.has(view.id)),
			];
		}
		if (rawColumns !== undefined) {
			overrides.columns = migrateColumnDefinitions(
				rawColumns as Array<string | Partial<ColumnDefinition>>,
			);
		}
		// Migrate the legacy `showProperties` boolean (a debug-only toggle) to the
		// `propertyDisplay` tri-state. `true` mapped to the JSON debug dump. The
		// migrated value is recorded as an override so the retired key's intent
		// survives once sparse writes drop it.
		const rawShowProperties = parsed.showProperties;
		if (partial.propertyDisplay === undefined && typeof rawShowProperties === "boolean") {
			overrides.propertyDisplay = rawShowProperties
				? PropertyDisplayMode.Debug
				: PropertyDisplayMode.None;
		}
		if (rawCollapsed !== undefined) {
			// When a board inherits columns from global defaults (`overrides.columns`
			// is absent), preserve column IDs not in the builtin list so collapsed
			// inherited columns survive reload.
			overrides.collapsedColumns = migrateCollapsedColumns(
				rawCollapsed,
				overrides.columns ?? defaultSettings.columns,
				{ preserveUnmatched: overrides.columns === undefined },
			);
		}
		return overrides;
	} catch {
		return {};
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function resolveSettings(
	overrides: Partial<SettingValues>,
	inheritedSettings: Partial<SettingValues> = {},
): SettingValues {
	return { ...defaultSettings, ...inheritedSettings, ...overrides };
}

export function parseSettingsString(str: string): SettingValues {
	return resolveSettings(parseSettingsOverrides(str));
}

export function parseSavedViewProperties(value: unknown): SavedViewProperties {
	const parsed = savedViewPropertiesSchema.safeParse(value ?? {});
	return parsed.success ? parsed.data : {};
}

export function toSettingsString(settings: Partial<SettingValues>): string {
	return JSON.stringify(settings);
}

function createDefaultColumns(labels: string[]): ColumnDefinition[] {
	const usedIds = new Set<string>();
	return labels.map((label) => ({
		id: createColumnId(label, usedIds),
		label,
		matchMode: "name",
		matchTags: [],
		matchStatus: undefined,
		matchPriority: undefined,
		matchPropertySchema: undefined,
	}));
}
