import {
	normalizeSortOrders,
	type ColumnOrderMode,
	type SortDirection,
	type SortOrderCriterion,
} from "../../parsing/properties/comparators";
import type { GroupSource } from "../tasks/task_grouping";
import { isFlowDirection, type ColumnSizing, type SavedViewProperties } from "./settings_store";

/**
 * Builds a global saved view from the "Save global view" form in plugin
 * settings. Empty or "Leave unchanged" fields, and rows whose include toggle
 * is off (passed as undefined), add no property.
 */
export function buildSavedViewProperties(input: {
	query: string;
	sortOrders?: readonly SortOrderCriterion[];
	sortMode?: string;
	sortDirection?: SortDirection;
	groupKind: string;
	groupDirection: SortDirection;
	tagPrefix: string;
	flowDirection: string;
	layout?: string;
	columnWidth?: number;
	columnSizing?: ColumnSizing;
	collapseEmptySections?: boolean;
}): SavedViewProperties {
	const properties: SavedViewProperties = {};
	const query = input.query.trim();
	if (query !== "") {
		properties.query = query;
	}
	if (input.sortOrders && input.sortOrders.length > 0) {
		properties.sort = {
			orders: normalizeSortOrders(input.sortOrders),
		};
	} else if (input.sortMode && input.sortMode !== "") {
		properties.sort = {
			orders: normalizeSortOrders([
				{
					mode: input.sortMode as ColumnOrderMode,
					property: null,
					direction: input.sortDirection ?? "asc",
				},
			]),
		};
	}
	const groupSource = groupSourceFromDraft(input.groupKind, input.tagPrefix);
	if (groupSource) {
		properties.group = {
			source: groupSource,
			direction: input.groupDirection,
		};
	}
	if (isFlowDirection(input.flowDirection)) {
		properties.flowDirection = input.flowDirection;
	}
	if (input.layout === "table" || input.layout === "list") {
		properties.layout = input.layout;
	}
	if (input.columnWidth !== undefined) {
		properties.columnWidth = input.columnWidth;
	}
	if (input.columnSizing !== undefined) {
		properties.columnSizing = input.columnSizing;
	}
	if (input.collapseEmptySections !== undefined) {
		properties.collapseEmptySections = input.collapseEmptySections;
	}
	return properties;
}

function groupSourceFromDraft(kind: string, tagPrefix: string): GroupSource | undefined {
	if (kind === "none") {
		return { kind: "none" };
	}
	if (kind === "heading") return { kind: "heading" };
	if (kind === "file") {
		return { kind: "file" };
	}
	if (kind === "folder") {
		return { kind: "folder" };
	}
	if (kind === "tag-prefix") {
		return { kind: "tag-prefix", prefix: tagPrefix.trim() };
	}
	return undefined;
}
