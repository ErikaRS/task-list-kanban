import type { TFile, Vault } from "obsidian";
import type { ColumnDefinition, ColumnTag } from "../columns/columns";
import type { SettingValues } from "./settings_store";
import { getTagsFromContent } from "src/parsing/tags/tags";
import { computeEffectiveTags, EMPTY_NOTE_TAGS, getNoteTagsFromContents } from "src/parsing/tags/note_tags";
import {
	getProtectedBoardFolderPath,
	resolveScopeFilter,
	shouldIncludeFilePath,
} from "../tasks/scope";
import type { PathScopeV2 } from "../tasks/path_scope";
import {
	columnRuleSignature,
	getColumnPrioritySchema,
	resolveMatchedColumnDefinition,
	usesPriorityMatching,
} from "../columns/definitions";
import {
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
	isStatusMatch,
	isTrackedTaskString,
} from "../tasks/task";
import { changeColumnTransform } from "../tasks/column_change";
import { getSchemaImpl } from "../../parsing/properties";
import { PropertySchemaOption, type TaskPropertyMap } from "../../parsing/properties/property_schema";
import { getTasksPriorityValueFromWeight } from "../../parsing/properties/tasks_schema";

export interface ChangedColumnMatchRule {
	id: string;
	oldColumn: ColumnDefinition;
	newColumn: ColumnDefinition;
}

export function getChangedColumnMatchRules(
	oldSettings: SettingValues,
	newSettings: SettingValues,
): ChangedColumnMatchRule[] {
	const oldColumnsById = new Map(oldSettings.columns.map((column) => [column.id, column]));

	return newSettings.columns.flatMap((newColumn) => {
		const oldColumn = oldColumnsById.get(newColumn.id);
		if (!oldColumn) return [];
		if (columnRuleSignature(oldColumn) === columnRuleSignature(newColumn)) return [];

		return [{ id: newColumn.id, oldColumn, newColumn }];
	});
}

export async function applyChangedColumnTagUpdates({
	vault,
	oldSettings,
	newSettings,
	boardFolderPath,
	pathScope,
	updateChoices,
}: {
	vault: Vault;
	oldSettings: SettingValues;
	newSettings: SettingValues;
	boardFolderPath: string | null;
	pathScope?: PathScopeV2;
	updateChoices: Record<string, boolean>;
}): Promise<void> {
	const changedColumns = getChangedColumnMatchRules(oldSettings, newSettings).filter(
		({ id }) => updateChoices[id] !== false,
	);

	if (changedColumns.length === 0) {
		return;
	}

	const oldSettingsScope = resolveScopeSettings(oldSettings, boardFolderPath, pathScope);
	const changedColumnsById = new Map(changedColumns.map((column) => [column.id, column]));
	const files = vault
		.getMarkdownFiles()
		.filter((file) =>
			shouldIncludeFilePath(
				file.path,
				oldSettingsScope.filenameFilter,
				oldSettingsScope.excludeFilter,
				getProtectedBoardFolderPath(oldSettings.scope, boardFolderPath),
			),
		);

	for (const file of files) {
		await updateFileForChangedColumns(
			vault,
			file,
			changedColumnsById,
			oldSettings.columns,
			newSettings.columns,
			oldSettings,
		);
	}
}

async function updateFileForChangedColumns(
	vault: Vault,
	file: TFile,
	changedColumnsById: Map<string, ChangedColumnMatchRule>,
	oldColumnDefinitions: ColumnDefinition[],
	newColumnDefinitions: ColumnDefinition[],
	settings: SettingValues,
) {
	const contents = await vault.read(file);
	const rows = contents.split("\n");
	const noteTags = settings.inheritNoteTags ? getNoteTagsFromContents(contents) : EMPTY_NOTE_TAGS;
	const oldPropertySchemaOption = settings.propertySchema ?? PropertySchemaOption.None;
	const oldPropertySchema = getSchemaImpl(oldPropertySchemaOption);
	const doneStatusMarkers = settings.doneStatusMarkers ?? DEFAULT_DONE_STATUS_MARKERS;
	let changed = false;

	for (let i = 0; i < rows.length; i += 1) {
		const row = rows[i];
		if (!row || !isTrackedTaskString(
			row,
			settings.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
			settings.replaceArchiveTagWithStatus ?? false,
			settings.archiveStatusMarkers ?? "",
			noteTags,
		)) {
			continue;
		}

		const status = row.match(/^\s*[-*+]\s\[([^[\]]*)\]\s/)?.[1] || " ";
		// Done tasks are a record of finished work: board changes never touch them.
		if (isStatusMatch(status, doneStatusMarkers)) {
			continue;
		}
		const rowContent = row.replace(/^\s*[-*+]\s+\[[^[\]]*\]\s/u, "");
		const { effectiveTags } = computeEffectiveTags(rowContent, getTagsFromContent(rowContent), noteTags);
		const oldProperties = oldPropertySchema.parseProperties(row);
		const matchedColumn = resolveMatchedColumnDefinition(oldColumnDefinitions, {
			tags: effectiveTags,
			content: rowContent,
			status,
			priority: getPriorityMatchValue(oldPropertySchemaOption, oldProperties),
			prioritySchema: getPriorityColumnContextSchema(oldPropertySchemaOption),
			priorities: getPriorityMatchValues(row),
		});
		const targetColumnId = matchedColumn?.id;
		const changedColumn = targetColumnId ? changedColumnsById.get(targetColumnId) : undefined;

		if (!targetColumnId || targetColumnId === "archived" || !changedColumn) {
			continue;
		}

		const nextRow = changeColumnTransform(row, {
			fromColumn: changedColumn.id as ColumnTag,
			toColumn: changedColumn.id as ColumnTag,
			columnDefinitions: newColumnDefinitions,
			sourceColumnDefinitions: oldColumnDefinitions,
			propertySchemaOption: getMigrationSchema(changedColumn, oldPropertySchemaOption),
			doneStatusMarker: Array.from(doneStatusMarkers)[0] ?? "x",
			noteTags,
		});
		if (nextRow !== row) {
			rows[i] = nextRow;
			changed = true;
		}
	}

	if (changed) {
		await vault.modify(file, rows.join("\n"));
	}
}

function getMigrationSchema(
	changedColumn: ChangedColumnMatchRule,
	fallbackSchema: PropertySchemaOption,
): PropertySchemaOption {
	if (usesPriorityMatching(changedColumn.newColumn)) {
		return getColumnPrioritySchema(changedColumn.newColumn) ?? fallbackSchema;
	}
	if (usesPriorityMatching(changedColumn.oldColumn)) {
		return getColumnPrioritySchema(changedColumn.oldColumn) ?? fallbackSchema;
	}
	return fallbackSchema;
}

function getPriorityColumnContextSchema(
	propertySchemaOption: PropertySchemaOption,
): PropertySchemaOption.TasksPlugin | PropertySchemaOption.Dataview | undefined {
	return propertySchemaOption === PropertySchemaOption.TasksPlugin || propertySchemaOption === PropertySchemaOption.Dataview
		? propertySchemaOption
		: undefined;
}

function getPriorityMatchValue(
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

function getPriorityMatchValues(rawLine: string): Partial<Record<PropertySchemaOption.TasksPlugin | PropertySchemaOption.Dataview, string | undefined>> {
	return {
		[PropertySchemaOption.TasksPlugin]: getPriorityMatchValue(
			PropertySchemaOption.TasksPlugin,
			getSchemaImpl(PropertySchemaOption.TasksPlugin).parseProperties(rawLine),
		),
		[PropertySchemaOption.Dataview]: getPriorityMatchValue(
			PropertySchemaOption.Dataview,
			getSchemaImpl(PropertySchemaOption.Dataview).parseProperties(rawLine),
		),
	};
}

function resolveScopeSettings(
	settings: SettingValues,
	boardFolderPath: string | null,
	pathScope?: PathScopeV2,
): {
	filenameFilter: string[] | null;
	excludeFilter: string[] | null;
} {
	const filenameFilter = resolveScopeFilter(
		settings.scope,
		settings.scopeFolders,
		boardFolderPath,
		pathScope,
	);

	const excludePaths = settings.excludePaths ?? [];
	return {
		filenameFilter,
		excludeFilter: excludePaths.length > 0 ? excludePaths : null,
	};
}
