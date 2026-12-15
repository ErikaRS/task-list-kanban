import type { SettingValues } from "./settings_store";

export type SettingsSectionId =
	| "columns"
	| "task-properties"
	| "task-colors"
	| "new-tasks"
	| "scope"
	| "display"
	| "status-markers"
	| "quick-action";

export interface SettingDescriptor {
	/** Can be configured as a plugin-wide default in `GlobalSettings.boardDefaults`. */
	readonly globalDefault: boolean;
	/** Affects which files or tasks a board parses (snapshot/stats cache key). */
	readonly affectsParse: boolean;
	/** Affects how archived tasks are discovered or read in the Archive column. */
	readonly affectsArchiveRead: boolean;
	/** Settings modal section whose "Reset to defaults" covers this field (for globalDefault keys). */
	readonly section?: SettingsSectionId;
}

const BOARD_LOCAL: SettingDescriptor = {
	globalDefault: false,
	affectsParse: false,
	affectsArchiveRead: false,
};

/**
 * Exhaustive registry of every `SettingValues` key. Adding a new board setting
 * requires classifying it here so global defaults, snapshot/stats cache keys,
 * archive reset keys, and section resets stay in sync automatically.
 */
export const SETTING_DESCRIPTORS = {
	// Columns section
	columns: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "columns" },
	uncategorizedColumnName: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "columns" },
	uncategorizedVisibility: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "columns" },
	doneColumnName: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "columns" },
	doneVisibility: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "columns" },
	keepColumnTagOnCompletion: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "columns" },

	// Task properties section
	propertySchema: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "task-properties" },
	propertyDisplay: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "task-properties" },
	treatNestedTasksAsSubtasks: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "task-properties" },
	inheritNoteTags: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "task-properties" },

	// Task colors section
	taskColors: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "task-colors" },

	// New tasks section
	newTaskHeading: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "new-tasks" },
	newTaskPosition: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "new-tasks" },
	dailyNotePath: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "new-tasks" },
	defaultTaskFile: BOARD_LOCAL,
	lastUsedTaskFile: BOARD_LOCAL,

	// Scope section
	scope: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "scope" },
	scopeFolders: { globalDefault: false, affectsParse: true, affectsArchiveRead: true },
	excludePaths: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "scope" },

	// Display section
	collapseEmptySections: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "display" },
	excludedTags: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "display" },
	excludedTaskTags: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "display" },
	showFilepath: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "display" },
	consolidateTags: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "display" },

	// Status markers section
	statusMarkerOrder: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "status-markers" },
	doneStatusMarkers: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "status-markers" },
	cancelledStatusMarkers: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "status-markers" },
	ignoredStatusMarkers: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "status-markers" },
	replaceArchiveTagWithStatus: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "status-markers" },
	archiveStatusMarkers: { globalDefault: true, affectsParse: true, affectsArchiveRead: true, section: "status-markers" },

	// Quick action section
	quickAction: { globalDefault: true, affectsParse: false, affectsArchiveRead: false, section: "quick-action" },

	// Board-local view, filter, layout, ordering, and UI state
	savedFilters: BOARD_LOCAL,
	savedGroupings: BOARD_LOCAL,
	savedViews: BOARD_LOCAL,
	lastFilter: BOARD_LOCAL,
	lastContentFilter: BOARD_LOCAL,
	lastTagFilter: BOARD_LOCAL,
	lastFileFilter: BOARD_LOCAL,
	lastDateFilter: BOARD_LOCAL,
	columnWidth: BOARD_LOCAL,
	columnSizing: BOARD_LOCAL,
	showArchivedColumn: BOARD_LOCAL,
	flowDirection: BOARD_LOCAL,
	layout: BOARD_LOCAL,
	collapsedColumns: BOARD_LOCAL,
	collapsedGroups: BOARD_LOCAL,
	collapsedCells: BOARD_LOCAL,
	expandedSections: BOARD_LOCAL,
	groupSource: BOARD_LOCAL,
	columnOrderMode: BOARD_LOCAL,
	sortProperty: BOARD_LOCAL,
	sortDirection: BOARD_LOCAL,
	groupDirection: BOARD_LOCAL,
	manualOrder: BOARD_LOCAL,
	openSourceFileSelection: BOARD_LOCAL,
	openSourceFileOpenMode: BOARD_LOCAL,
	cardActionMode: BOARD_LOCAL,
	intent: BOARD_LOCAL,
} as const satisfies Record<keyof SettingValues, SettingDescriptor>;

type KeysWithFlag<Flag extends "globalDefault" | "affectsParse" | "affectsArchiveRead"> = {
	[K in keyof typeof SETTING_DESCRIPTORS]: (typeof SETTING_DESCRIPTORS)[K][Flag] extends true ? K : never;
}[keyof typeof SETTING_DESCRIPTORS];

export type BoardDefaultSettingKey = KeysWithFlag<"globalDefault">;
export type ParseSettingKey = KeysWithFlag<"affectsParse">;
export type ArchiveReadSettingKey = KeysWithFlag<"affectsArchiveRead">;

const ALL_SETTING_KEYS = Object.keys(SETTING_DESCRIPTORS) as Array<keyof SettingValues>;

export const BOARD_DEFAULT_SETTING_KEYS: readonly BoardDefaultSettingKey[] = ALL_SETTING_KEYS.filter(
	(key): key is BoardDefaultSettingKey => SETTING_DESCRIPTORS[key].globalDefault,
);

export const PARSE_SETTING_KEYS: readonly ParseSettingKey[] = ALL_SETTING_KEYS.filter(
	(key): key is ParseSettingKey => SETTING_DESCRIPTORS[key].affectsParse,
);

export const ARCHIVE_READ_SETTING_KEYS: readonly ArchiveReadSettingKey[] = ALL_SETTING_KEYS.filter(
	(key): key is ArchiveReadSettingKey => SETTING_DESCRIPTORS[key].affectsArchiveRead,
);

export function getSectionDefaultSettingKeys(section: SettingsSectionId): readonly BoardDefaultSettingKey[] {
	return BOARD_DEFAULT_SETTING_KEYS.filter((key) => SETTING_DESCRIPTORS[key].section === section);
}
