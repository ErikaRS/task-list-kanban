import { describe, expect, it } from "vitest";
import { ColumnOrderMode } from "../../../parsing/properties/comparators";
import {
	defaultSettings,
	parseSavedViewProperties,
	FlowDirection,
	type SavedView,
	type SettingValues,
} from "../../settings/settings_store";
import {
	applySavedViewProperties,
	captureSavedViewProperties,
	mergeLocalAndGlobalSavedViews,
	savedViewHasProperties,
	savedViewIsQueryOnly,
	savedViewPropertyLabels,
} from "../saved_views";

describe("saved view helpers", () => {
	it("captures and applies empty-section collapse without changing omitted choices", () => {
		for (const collapseEmptySections of [true, false]) {
			const settings = { ...defaultSettings, collapseEmptySections };
			const view = captureSavedViewProperties(settings, { collapseEmptySections });
			expect(view).toEqual({ collapseEmptySections });
			expect(parseSavedViewProperties(view)).toEqual(view);
			expect(savedViewHasProperties(view)).toBe(true);
			expect(savedViewIsQueryOnly({ query: "work", ...view })).toBe(false);
			expect(savedViewPropertyLabels(view)).toEqual(["Collapse empty"]);
			expect(applySavedViewProperties({ ...settings, collapseEmptySections: !collapseEmptySections }, view)
				.collapseEmptySections).toBe(collapseEmptySections);
			expect(applySavedViewProperties(settings, { query: "work" }).collapseEmptySections).toBe(collapseEmptySections);
		}
	});

	it("captures and applies archive visibility including explicit false, leaving omissions unchanged", () => {
		for (const showArchivedColumn of [true, false]) {
			const settings = { ...defaultSettings, showArchivedColumn };
			const view = captureSavedViewProperties(settings, { showArchivedColumn });
			expect(view).toEqual({ showArchivedColumn });
			expect(parseSavedViewProperties(view)).toEqual(view);
			expect(applySavedViewProperties(defaultSettings, view).showArchivedColumn).toBe(showArchivedColumn);
			expect(applySavedViewProperties(settings, {}).showArchivedColumn).toBe(showArchivedColumn);
			expect(savedViewIsQueryOnly({ ...view, query: "task" })).toBe(false);
			expect(savedViewPropertyLabels(view)).toEqual(["Archive"]);
		}
	});

	it("captures and applies Columns independently of Width", () => {
		const settings: SettingValues = { ...defaultSettings, columnSizing: "fill", columnWidth: 420 };
		const view = captureSavedViewProperties(settings, { columnSizing: "fill" });

		expect(view).toEqual({ columnSizing: "fill" });
		expect(parseSavedViewProperties(view)).toEqual(view);
		expect(savedViewPropertyLabels(view)).toEqual(["Columns"]);
		expect(applySavedViewProperties(defaultSettings, view).columnSizing).toBe("fill");

		// A view without Columns (Width only, or saved before Columns existed)
		// leaves the board's Columns setting alone.
		const widthOnly = applySavedViewProperties(settings, { columnWidth: 260 });
		expect(widthOnly.columnSizing).toBe("fill");
		expect(widthOnly.columnWidth).toBe(260);
	});

	it("captures nothing when no view settings are overrides", () => {
		const captured = captureSavedViewProperties(defaultSettings, {});

		expect(captured).toEqual({});
		expect(savedViewIsQueryOnly(captured)).toBe(false);
		expect(savedViewHasProperties(captured)).toBe(false);
	});

	it("captures the applied filter query from a lastFilter override", () => {
		const settings: SettingValues = {
			...defaultSettings,
			lastFilter: "tag:work due:<$TODAY",
		};

		const captured = captureSavedViewProperties(settings, {
			lastFilter: settings.lastFilter,
		});

		expect(captured).toEqual({ query: "tag:work due:<$TODAY" });
		expect(savedViewIsQueryOnly(captured)).toBe(true);
		expect(savedViewPropertyLabels(captured)).toEqual(["Filter"]);
	});

	it("does not capture a cleared (empty) lastFilter override", () => {
		const settings: SettingValues = {
			...defaultSettings,
			lastFilter: "",
		};

		const captured = captureSavedViewProperties(settings, { lastFilter: "" });

		expect(captured).toEqual({});
		expect(savedViewHasProperties(captured)).toBe(false);
	});

	it("captures explicit sort, group, flow, and width overrides", () => {
		const settings: SettingValues = {
			...defaultSettings,
			columnOrderMode: ColumnOrderMode.Property,
			sortProperty: "due",
			sortDirection: "desc",
			groupSource: { kind: "property", key: "priority", collapsePastDates: true },
			groupDirection: "asc",
			flowDirection: FlowDirection.BottomToTop,
			layout: "list",
			columnWidth: 420,
		};

		const captured = captureSavedViewProperties(
			settings,
			{
				columnOrderMode: settings.columnOrderMode,
				sortProperty: settings.sortProperty,
				sortDirection: settings.sortDirection,
				groupSource: settings.groupSource,
				groupDirection: settings.groupDirection,
				flowDirection: settings.flowDirection,
				layout: settings.layout,
				columnWidth: settings.columnWidth,
			},
		);

		expect(captured).toEqual({
			sort: {
				orders: [
					{
						mode: ColumnOrderMode.Property,
						property: "due",
						direction: "desc",
					},
				],
			},
			group: {
				source: {
					kind: "property",
					key: "priority",
					collapsePastDates: true,
				},
				direction: "asc",
			},
			flowDirection: FlowDirection.BottomToTop,
			layout: "list",
			columnWidth: 420,
		});
		expect(savedViewPropertyLabels(captured)).toEqual(["Sort", "Group", "Flow", "Layout", "Width"]);
	});

	it("applies only the saved properties and leaves unrelated settings alone", () => {
		const settings: SettingValues = {
			...defaultSettings,
			columnOrderMode: ColumnOrderMode.TaskName,
			sortDirection: "desc",
			groupSource: { kind: "file" },
			groupDirection: "desc",
			flowDirection: FlowDirection.LeftToRight,
			columnWidth: 300,
			excludedTags: ["hidden"],
		};
		const savedView: SavedView = {
			id: "view-id",
			name: "Vertical projects",
			group: {
				source: { kind: "tag-prefix", prefix: "Project-" },
				direction: "asc",
			},
			flowDirection: FlowDirection.TopToBottom,
			layout: "list",
		};

		const applied = applySavedViewProperties(settings, savedView);

		expect(applied.columnOrderMode).toBe(ColumnOrderMode.TaskName);
		expect(applied.sortDirection).toBe("desc");
		expect(applied.groupSource).toEqual({ kind: "tag-prefix", prefix: "Project-" });
		expect(applied.groupDirection).toBe("asc");
		expect(applied.flowDirection).toBe(FlowDirection.TopToBottom);
		expect(applied.layout).toBe("list");
		expect(applied.columnWidth).toBe(300);
		expect(applied.excludedTags).toEqual(["hidden"]);
	});

	it("captures and applies multi-level sortOrders and clears legacy sort keys", () => {
		const sortOrders = [
			{ mode: ColumnOrderMode.Property, property: "status", direction: "asc" as const },
			{ mode: ColumnOrderMode.Property, property: "priority", direction: "desc" as const },
			{ mode: ColumnOrderMode.Manual, direction: "asc" as const },
		];
		const settings: SettingValues = { ...defaultSettings, sortOrders };
		const captured = captureSavedViewProperties(settings, { sortOrders });
		expect(captured).toEqual({ sort: { orders: sortOrders } });

		const applied = applySavedViewProperties(
			{ ...defaultSettings, columnOrderMode: ColumnOrderMode.TaskName, sortDirection: "desc" },
			captured,
		);
		expect(applied.sortOrders).toEqual(sortOrders);
		expect(applied.columnOrderMode).toBeUndefined();
		expect(applied.sortProperty).toBeUndefined();
		expect(applied.sortDirection).toBeUndefined();
	});

	it("merges board-local saved views before global saved views", () => {
		const local: SavedView[] = [{ id: "shared", name: "Local", query: "tag:local" }];
		const global: SavedView[] = [{ id: "shared", name: "Global", query: "tag:global" }];

		expect(mergeLocalAndGlobalSavedViews(local, global)).toEqual([
			{ id: "shared", name: "Local", query: "tag:local", isGlobal: false },
			{ id: "shared", name: "Global", query: "tag:global", isGlobal: true },
		]);
	});
});
