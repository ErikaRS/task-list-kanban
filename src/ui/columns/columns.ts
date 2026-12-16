import { derived, type Readable, type Writable } from "svelte/store";
import type { SettingValues } from "../settings/settings_store";
import {
	type ColumnDefinition,
	type ColumnHeaderSubtitle,
	type ColumnTag,
	FORBIDDEN_COLUMN_IDS,
	getColumnHeaderSubtitle,
	getColumnHeaderTags,
	getColumnWriteTags,
	RESERVED_COLUMN_KEYS,
	sanitizeColumnColor,
} from "./definitions";

export type DefaultColumns = "uncategorised" | "done";
export type ColumnTagTable = Record<ColumnTag, string>;
export type ColumnColourTable = Record<ColumnTag, string>;
export type ColumnPlacementTagTable = Record<ColumnTag, string[]>;
export type ColumnMatchTagTable = Record<ColumnTag, string[]>;
export type ColumnSubtitleTable = Record<ColumnTag, ColumnHeaderSubtitle>;

export {
	type ColumnDefinition,
	type ColumnTag,
	getColumnWriteTags,
	RESERVED_COLUMN_KEYS,
	parseColumnSpec,
} from "./definitions";

export interface ColumnData {
	columnTagTable: ColumnTagTable;
	columnColourTable: ColumnColourTable;
	columnPlacementTagTable: ColumnPlacementTagTable;
	columnMatchTagTable: ColumnMatchTagTable;
	columnSubtitleTable: ColumnSubtitleTable;
}

export const EMPTY_COLUMN_DATA: ColumnData = {
	columnTagTable: {},
	columnColourTable: {},
	columnPlacementTagTable: {},
	columnMatchTagTable: {},
	columnSubtitleTable: {},
};

export const createColumnStores = (
	settingsStore: Writable<SettingValues>,
): {
	columnDefinitions: Readable<ColumnDefinition[]>;
	columnData: Readable<ColumnData>;
} => {
	const columnDefinitions = derived([settingsStore], ([settings]) => settings.columns ?? []);
	const columnData = derived([columnDefinitions], ([columns]) => createColumnData(columns));

	return {
		columnDefinitions,
		columnData,
	};
};

export function isColumnTag(
	input: ColumnTag | DefaultColumns,
	columnTagTable: ColumnTagTable,
): input is ColumnTag {
	return Object.prototype.hasOwnProperty.call(columnTagTable, input);
}

const DEFAULT_UNCATEGORIZED_LABEL = "Uncategorized";
const DEFAULT_DONE_LABEL = "Done";

export function resolveDefaultColumnName(
	column: DefaultColumns,
	uncategorizedColumnName: string | undefined,
	doneColumnName: string | undefined,
): string {
	switch (column) {
		case "uncategorised":
			return uncategorizedColumnName || DEFAULT_UNCATEGORIZED_LABEL;
		case "done":
			return doneColumnName || DEFAULT_DONE_LABEL;
	}
}

export const createCollapsedColumnsStore = (
	settingsStore: Writable<SettingValues>,
): Readable<Set<string>> => {
	return derived([settingsStore], ([settings]) => {
		return new Set<string>(settings.collapsedColumns ?? []);
	});
};

export function createColumnData(columns: ColumnDefinition[]): ColumnData {
	const columnTagTable: ColumnTagTable = {};
	const columnColourTable: ColumnColourTable = {};
	const columnPlacementTagTable: ColumnPlacementTagTable = {};
	const columnMatchTagTable: ColumnMatchTagTable = {};
	const columnSubtitleTable: ColumnSubtitleTable = {};

	for (const column of columns) {
		if (RESERVED_COLUMN_KEYS.has(column.id) || FORBIDDEN_COLUMN_IDS.has(column.id)) continue;
		columnTagTable[column.id] = column.label;
		const color = sanitizeColumnColor(column.color);
		if (color) {
			columnColourTable[column.id] = color;
		}
		columnPlacementTagTable[column.id] = getColumnWriteTags(column);
		columnMatchTagTable[column.id] = getColumnHeaderTags(column);
		const subtitle = getColumnHeaderSubtitle(column);
		if (subtitle) {
			columnSubtitleTable[column.id] = subtitle;
		}
	}

	return {
		columnTagTable,
		columnColourTable,
		columnPlacementTagTable,
		columnMatchTagTable,
		columnSubtitleTable,
	};
}
