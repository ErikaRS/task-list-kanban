import type { TFile, Vault } from "obsidian";
import { createColumnData, type ColumnDefinition, type ColumnTag } from "../columns/columns";
import type { SettingValues } from "./settings_store";
import { EMPTY_NOTE_TAGS, getNoteTagsFromContents } from "../../parsing/tags/note_tags";
import {
	getProtectedBoardFolderPath,
	resolveScopeFilter,
	shouldIncludeFilePath,
} from "../tasks/scope";
import type { PathScopeV2 } from "../tasks/path_scope";
import {
	columnRuleSignature,
	getColumnPrioritySchema,
	usesPriorityMatching,
} from "../columns/definitions";
import { changeColumnTransform } from "../tasks/column_change";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { readFileRows, writeFileRows } from "../tasks/source_line_editor";
import { buildSourceTree, getMarkerSettings, visibilityFromSourceTree } from "../tasks/tasks";
import { buildTaskForest } from "../tasks/task_tree";
import { cardPolicy } from "../tasks/task_cards";
import { effectiveTaskLineFacts, placeTaskLine, readTaskLine, subtaskStatusPlaces } from "../tasks/task_reading";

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
	const rows = await readFileRows(vault, file);
	const normalizedContents = rows.join("\n");
	const markerSettings = getMarkerSettings(settings);
	const oldPropertySchemaOption = settings.propertySchema ?? PropertySchemaOption.None;
	const noteTags = markerSettings.inheritNoteTags
		? getNoteTagsFromContents(normalizedContents)
		: EMPTY_NOTE_TAGS;
	const parseContext = {
		columnDefinitions: oldColumnDefinitions,
		columnPlacementTagTable: createColumnData(oldColumnDefinitions).columnPlacementTagTable,
		...markerSettings,
		noteTags,
	};
	const { roots, nodesByRowIndex } = buildSourceTree({
		rows,
		fileHandle: file,
		parseContext,
		excludedTaskTags: markerSettings.excludedTaskTags,
	});
	const forest = buildTaskForest(roots, file.path);
	const visibilityOf = visibilityFromSourceTree(nodesByRowIndex);
	const policy = cardPolicy(markerSettings.treatNestedTasksAsSubtasks);
	const doneStatusMarker = Array.from(markerSettings.doneStatusMarkers)[0] ?? "x";
	let changed = false;

	for (const node of forest.tasks) {
		if (visibilityOf(node) !== "visible") {
			continue;
		}
		const reading = readTaskLine(node.rawLine, node.status, markerSettings);
		// Done tasks are a record of finished work: board changes never touch them.
		if (reading.done) {
			continue;
		}
		const isNestedSubtask = policy.parentOf(node, visibilityOf) !== undefined;
		if (isNestedSubtask && reading.cancelled) {
			continue;
		}
		const placement = placeTaskLine(
			effectiveTaskLineFacts(node, noteTags),
			reading,
			oldColumnDefinitions,
			oldPropertySchemaOption,
			{ statusPlaces: !isNestedSubtask || subtaskStatusPlaces(node.status) },
		);
		const targetColumnId = placement.column;
		if (!targetColumnId || targetColumnId === "done") {
			continue;
		}
		const changedColumn = changedColumnsById.get(targetColumnId);
		if (!changedColumn) {
			continue;
		}

		const row = rows[node.rowIndex];
		if (row == null) {
			continue;
		}
		const nextRow = changeColumnTransform(row, {
			fromColumn: changedColumn.id as ColumnTag,
			toColumn: changedColumn.id as ColumnTag,
			columnDefinitions: newColumnDefinitions,
			sourceColumnDefinitions: oldColumnDefinitions,
			propertySchemaOption: getMigrationSchema(changedColumn, oldPropertySchemaOption),
			doneStatusMarker,
			noteTags,
		});
		if (nextRow !== row) {
			rows[node.rowIndex] = nextRow;
			changed = true;
		}
	}

	if (changed) {
		await writeFileRows(vault, file, rows);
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
