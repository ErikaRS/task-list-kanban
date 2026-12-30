import { describe, expect, it } from "vitest";
import { get, writable } from "svelte/store";
import {
	createSettingsStore,
	defaultSettings,
	FlowDirection,
	parseSettingsOverrides,
	PropertyDisplayMode,
	resolveSettings,
	ScopeOption,
	toSettingsString,
	type SavedFilter,
	type SavedView,
} from "../settings_store";
import { ColumnOrderMode } from "../../../parsing/properties/comparators";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import { migrateColumnDefinitions } from "../../columns/definitions";
import { DEFAULT_GROUP_BUCKET_ID } from "../../tasks/task_grouping";
import { emptyTaskColors, parseTaskColors } from "../../board/task_colors";

function parseSettingsString(str: string) {
	return resolveSettings(parseSettingsOverrides(str));
}

function parseSettings(overrides: Record<string, unknown>) {
	return parseSettingsString(JSON.stringify(overrides));
}

function roundtripSettings(overrides: Partial<typeof defaultSettings>) {
	return parseSettingsString(toSettingsString({ ...defaultSettings, ...overrides }));
}

describe("Sparse overrides parsing (SPEC 0030)", () => {
	it("keeps absent color settings sparse and isolates malformed rows from other settings", () => {
		expect(parseSettingsOverrides("{}")).not.toHaveProperty("taskColors");
		const parsed = parseSettingsOverrides(JSON.stringify({ scope: "everywhere", columns: ["Work"], taskColors: {
			source: "priority", defaultColor: "invalid", priority: { tasks: [null], dataview: [{ value: "high", color: "#123456" }] },
		} }));
		expect(parsed.scope).toBe(ScopeOption.Everywhere);
		expect(parsed.columns?.[0]?.label).toBe("Work");
		expect(parsed.taskColors).toEqual({ ...emptyTaskColors(), source: "priority", priority: { dataview: [{ value: "high", color: "#123456" }] } });
	});

	it("round-trips inactive color collections and excludes colors from saved views", () => {
		const taskColors = parseTaskColors({ source: "tag", files: [{ kind: "folder", path: "Projects", color: "#123456" }], tags: [{ tag: "urgent", color: "#654321" }], status: { tasks: [{ marker: " ", color: "#112233" }] }, priority: { dataview: [{ value: null, color: "#223344" }] } });
		const parsed = parseSettingsOverrides(toSettingsString({ taskColors, savedViews: [{ id: "v", name: "Work", query: "tag:work", taskColors } as SavedView] }));
		expect(parsed.taskColors).toEqual(taskColors);
		expect(parsed.savedViews).toEqual([{ id: "v", name: "Work", query: "tag:work" }]);
	});
	it("parses archive-status settings without promoting absent defaults", () => {
		expect(parseSettingsOverrides(JSON.stringify({
			replaceArchiveTagWithStatus: true,
			archiveStatusMarkers: "dD",
		}))).toEqual({
			replaceArchiveTagWithStatus: true,
			archiveStatusMarkers: "dD",
		});
		expect(parseSettings({}).replaceArchiveTagWithStatus).toBe(false);
		expect(parseSettings({}).archiveStatusMarkers).toBe("");
	});
	it("parses a missing or invalid column sizing as Fixed", () => {
		expect(parseSettingsString("{}").columnSizing).toBe("fixed");
		expect(parseSettingsString(JSON.stringify({ columnSizing: "wide" })).columnSizing).toBe("fixed");
		expect(parseSettingsString(JSON.stringify({ columnSizing: "fill" })).columnSizing).toBe("fill");
	});
	it("keeps only explicitly-set fields as overrides", () => {
		expect(parseSettingsOverrides(JSON.stringify({ columnWidth: 400 }))).toEqual({
			columnWidth: 400,
		});
	});

	it("resolves every field to its default when the payload is empty", () => {
		expect(parseSettingsString("{}")).toEqual(defaultSettings);
	});

	it("parses an empty or invalid payload to no overrides", () => {
		expect(parseSettingsOverrides("{}")).toEqual({});
		expect(parseSettingsOverrides("")).toEqual({});
	});

	it("does not resurrect retired keys", () => {
		expect(
			parseSettingsOverrides(
				JSON.stringify({ filtersExpanded: true, filtersSidebarWidth: 240 }),
			),
		).toEqual({});
	});

	it("sparse settings round-trip unchanged", () => {
		const sparse = { columnWidth: 450, flowDirection: "rtl" };
		const overrides = parseSettingsOverrides(JSON.stringify(sparse));
		expect(JSON.parse(toSettingsString(overrides))).toEqual(sparse);
	});

	it("legacy fully-materialized settings round-trip with every field intact", () => {
		const full = JSON.parse(toSettingsString(defaultSettings));
		const overrides = parseSettingsOverrides(JSON.stringify(full));
		delete full.savedFilters;
		delete full.columnOrderMode;
		delete full.sortProperty;
		delete full.sortDirection;
		full.sortOrders = [{ mode: ColumnOrderMode.FileOrder, direction: "asc" }];
		expect(JSON.parse(toSettingsString(overrides))).toEqual(full);
	});

	it("persists the string-column migration without promoting other fields", () => {
		const overrides = parseSettingsOverrides(JSON.stringify({ columns: ["A", "B"] }));
		expect(Object.keys(overrides)).toEqual(["columns"]);
		expect(overrides.columns?.map((column) => column.label)).toEqual(["A", "B"]);
		expect(overrides.columns?.[0]?.matchMode).toBe("name");
	});

	it("persists the showProperties migration as a propertyDisplay override", () => {
		expect(parseSettingsOverrides(JSON.stringify({ showProperties: true }))).toEqual({
			propertyDisplay: PropertyDisplayMode.Debug,
		});
		expect(parseSettingsOverrides(JSON.stringify({ showProperties: false }))).toEqual({
			propertyDisplay: PropertyDisplayMode.None,
		});
	});

	it("migrates collapsed column labels against the overridden columns", () => {
		const overrides = parseSettingsOverrides(
			JSON.stringify({
				columns: ["Backlog", "Waiting"],
				collapsedColumns: ["backlog"],
			}),
		);
		expect(overrides.collapsedColumns).toEqual([overrides.columns?.[0]?.id]);
	});

	it("persists the flat manual-order migration in overrides", () => {
		const overrides = parseSettingsOverrides(
			JSON.stringify({ manualOrder: { "my-column": ["tasks.md::abc123"] } }),
		);
		expect(overrides).toEqual({
			manualOrder: {
				[DEFAULT_GROUP_BUCKET_ID]: { "my-column": ["tasks.md::abc123"] },
			},
		});
	});

	it("keeps source-file selector state sparse and board-local", () => {
		expect(parseSettingsOverrides(JSON.stringify({
			openSourceFileSelection: { "projects/alpha.md": false },
			openSourceFileOpenMode: "unopened",
		}))).toEqual({
			openSourceFileSelection: { "projects/alpha.md": false },
			openSourceFileOpenMode: "unopened",
		});
		expect(parseSettingsOverrides("{}").openSourceFileOpenMode).toBeUndefined();
	});
});

describe("BoardSettingsStore override tracking (SPEC 0030)", () => {
	it("starts with no overrides and resolved defaults", () => {
		const store = createSettingsStore();
		expect(store.getOverrides()).toEqual({});
		expect(get(store)).toEqual({ ...defaultSettings });
	});

	it("records only the changed field as an override on set", () => {
		const store = createSettingsStore();
		store.set({ ...get(store), columnWidth: 450 });
		expect(store.getOverrides()).toEqual({ columnWidth: 450 });
		expect(get(store).columnWidth).toBe(450);
	});

	it("records changes made by mutating the store's own object in place", () => {
		// Svelte's `$store.field = x` sugar mutates the subscribed object
		// before calling set() with that same object.
		const store = createSettingsStore();
		const value = get(store);
		value.columnWidth = 500;
		store.set(value);
		expect(store.getOverrides()).toEqual({ columnWidth: 500 });
	});

	it("accumulates overrides across updates", () => {
		const store = createSettingsStore();
		store.update((s) => ({ ...s, columnWidth: 450 }));
		store.update((s) => ({ ...s, flowDirection: FlowDirection.RightToLeft }));
		expect(store.getOverrides()).toEqual({
			columnWidth: 450,
			flowDirection: FlowDirection.RightToLeft,
		});
	});

	it("keeps an override when a later change lands back on the default", () => {
		const store = createSettingsStore();
		store.update((s) => ({ ...s, columnWidth: 450 }));
		store.update((s) => ({ ...s, columnWidth: defaultSettings.columnWidth! }));
		expect(store.getOverrides()).toEqual({ columnWidth: defaultSettings.columnWidth });
	});

	it("sheds an override when the key is deleted (writeBoardFilterState-style)", () => {
		const store = createSettingsStore();
		store.load({ lastContentFilter: "legacy", columnWidth: 450 });
		store.update((s) => {
			const next = { ...s, lastFilter: "migrated" };
			delete next.lastContentFilter;
			return next;
		});
		expect(store.getOverrides()).toEqual({ columnWidth: 450, lastFilter: "migrated" });
	});

	it("load replaces overrides wholesale and re-resolves against defaults", () => {
		const store = createSettingsStore();
		store.update((s) => ({ ...s, columnWidth: 450 }));
		store.load({ flowDirection: FlowDirection.RightToLeft });
		expect(store.getOverrides()).toEqual({ flowDirection: FlowDirection.RightToLeft });
		expect(get(store).columnWidth).toBe(defaultSettings.columnWidth);
		expect(get(store).flowDirection).toBe(FlowDirection.RightToLeft);
	});
});

describe("Override lifecycle: pin, clear, prune (SPEC 0030 Phase 4)", () => {
	it("getBaseSettings resolves defaults plus inherited without board overrides", () => {
		const inherited = writable({ columnWidth: 360 });
		const store = createSettingsStore(inherited);
		store.update((s) => ({ ...s, columnWidth: 500 }));

		expect(store.getBaseSettings().columnWidth).toBe(360);
		expect(store.getBaseSettings().flowDirection).toBe(defaultSettings.flowDirection);
		expect(get(store).columnWidth).toBe(500);
		store.destroy();
	});

	it("pinOverrides freezes a field at the inherited value", () => {
		const inherited = writable({ columnWidth: 360 });
		const store = createSettingsStore(inherited);

		// A value-preserving write records nothing…
		store.update((s) => ({ ...s, columnWidth: 360 }));
		expect(store.getOverrides()).toEqual({});

		// …but pinning does, so a later global change no longer moves it.
		store.pinOverrides(["columnWidth"]);
		expect(store.getOverrides()).toEqual({ columnWidth: 360 });
		inherited.set({ columnWidth: 420 });
		expect(get(store).columnWidth).toBe(360);
		store.destroy();
	});

	it("clearOverrides sheds a field back to live inherited values", () => {
		const inherited = writable({ columnWidth: 360 });
		const store = createSettingsStore(inherited);
		store.update((s) => ({ ...s, columnWidth: 500, flowDirection: FlowDirection.RightToLeft }));

		store.clearOverrides(["columnWidth"]);

		expect(store.getOverrides()).toEqual({ flowDirection: FlowDirection.RightToLeft });
		expect(get(store).columnWidth).toBe(360);
		inherited.set({ columnWidth: 420 });
		expect(get(store).columnWidth).toBe(420);
		store.destroy();
	});

	it("pruneOverridesMatchingDefaults sheds only overrides equal to the base", () => {
		const inherited = writable({ columnWidth: 360, scope: ScopeOption.Everywhere });
		const store = createSettingsStore(inherited);
		// A legacy fully-materialized board: some overrides match what the
		// board would inherit anyway, some genuinely differ.
		store.load({
			columnWidth: 360,
			scope: ScopeOption.Everywhere,
			flowDirection: defaultSettings.flowDirection,
			columns: migrateColumnDefinitions(["Only", "Here"]),
			doneColumnName: "Finished",
		});

		const pruned = store.pruneOverridesMatchingDefaults();

		expect([...pruned].sort()).toEqual(["columnWidth", "flowDirection", "scope"]);
		expect(Object.keys(store.getOverrides()).sort()).toEqual(["columns", "doneColumnName"]);
		// Resolved values are unchanged by the prune…
		expect(get(store).columnWidth).toBe(360);
		// …but the pruned fields follow inherited changes again.
		inherited.set({ columnWidth: 420, scope: ScopeOption.Everywhere });
		expect(get(store).columnWidth).toBe(420);
		store.destroy();
	});

	it("prune on a board with no matching overrides returns nothing", () => {
		const store = createSettingsStore();
		store.update((s) => ({ ...s, columnWidth: 500 }));
		expect(store.pruneOverridesMatchingDefaults()).toEqual([]);
		expect(store.getOverrides()).toEqual({ columnWidth: 500 });
		store.destroy();
	});
});

describe("Invalid field resilience", () => {
	it("parses saved card action modes and recovers an unrecognized mode", () => {
		for (const cardActionMode of ["advance", "select"] as const) {
			expect(parseSettingsOverrides(JSON.stringify({ cardActionMode }))).toEqual({ cardActionMode });
		}
		expect(parseSettingsOverrides('{"cardActionMode":"unknown"}')).toEqual({ cardActionMode: "done" });
		expect(parseSettingsOverrides("{}").cardActionMode).toBeUndefined();
	});

	// SPEC 0068: the intent is board-local text; a bad value drops only itself.
	it("round trips the board intent and isolates a non-string intent", () => {
		expect(parseSettingsOverrides(toSettingsString({ intent: "Get a hold of planning" })))
			.toEqual({ intent: "Get a hold of planning" });
		expect(parseSettingsOverrides("{}")).not.toHaveProperty("intent");
		expect(parseSettingsOverrides('{"intent":42,"columnWidth":450}')).toEqual({ columnWidth: 450 });
	});

	it("trims new task headings and round trips the placement settings", () => {
		const settings = parseSettingsOverrides('{"newTaskHeading":" Tasks ","newTaskPosition":"top"}');
		expect(parseSettingsOverrides(toSettingsString(settings))).toEqual({ newTaskHeading: "Tasks", newTaskPosition: "top" });
		expect(parseSettingsOverrides('{"newTaskHeading":"  "}')).toEqual({ newTaskHeading: "" });
	});

	it("rejects invalid placement fields without discarding other settings", () => {
		expect(parseSettingsOverrides(JSON.stringify({ newTaskHeading: "# Tasks", newTaskPosition: "middle", defaultTaskFile: "tasks.md" })))
			.toEqual({ newTaskHeading: "", newTaskPosition: "bottom", defaultTaskFile: "tasks.md" });
		expect(parseSettingsOverrides(JSON.stringify({ newTaskHeading: "A\nB" })).newTaskHeading).toBe("");
	});

	it("recovers from unrecognized scope value without losing columns", () => {
		const parsed = parseSettings({
			columns: ["ProjectA", "ProjectB"],
			scope: "file",
			showFilepath: false,
		});
		expect(parsed.scope).toBe(ScopeOption.Folder);
		expect(parsed.columns.map((column) => column.label)).toEqual(["ProjectA", "ProjectB"]);
		expect(parsed.showFilepath).toBe(false);
	});

	it("recovers from unrecognized scope value with structured columns", () => {
		const parsed = parseSettings({
			columns: [
				{ id: "col-a", label: "Alpha", matchMode: "name", matchTags: [] },
				{ id: "col-b", label: "Beta", color: "#FF0000", matchMode: "tags", matchTags: ["status/active"] },
			],
			scope: "nonexistent",
		});
		expect(parsed.scope).toBe(ScopeOption.Folder);
		expect(parsed.columns).toHaveLength(2);
		expect(parsed.columns[0]?.label).toBe("Alpha");
		expect(parsed.columns[1]?.color).toBe("#FF0000");
		expect(parsed.columns[1]?.matchTags).toEqual(["status/active"]);
	});

	it("parses status-mode structured columns", () => {
		const parsed = parseSettings({
			columns: [
				{ id: "col-status", label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
			],
		});

		expect(parsed.columns[0]?.matchMode).toBe("status");
		expect(parsed.columns[0]?.matchStatus).toBe("/");
	});

	it("parses priority-mode structured columns", () => {
		const parsed = parseSettings({
			columns: [
				{ id: "col-priority", label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
			],
		});

		expect(parsed.columns[0]?.matchMode).toBe("priority");
		expect(parsed.columns[0]?.matchPriority).toBe("high");
		expect(parsed.columns[0]?.matchPropertySchema).toBe("tasks");
	});

	it("preserves explicit priority column property schemas", () => {
		const parsed = parseSettings({
			columns: [
				{
					id: "col-priority",
					label: "High",
					matchMode: "priority",
					matchTags: [],
					matchPriority: "high",
					matchPropertySchema: "dataview",
				},
			],
		});

		expect(parsed.columns[0]?.matchPropertySchema).toBe("dataview");
	});

	it("recovers from invalid columnWidth without losing other settings", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			scope: "folder",
			columnWidth: 9999,
		});
		expect(parsed.columnWidth).toBe(300);
		expect(parsed.columns.map((column) => column.label)).toEqual(["MyColumn"]);
	});

	it("recovers from invalid groupSource without losing other settings", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			groupSource: { kind: "unknown", key: "priority" },
			showFilepath: false,
		});

		expect(parsed.groupSource).toEqual({ kind: "none" });
		expect(parsed.columns.map((column) => column.label)).toEqual(["MyColumn"]);
		expect(parsed.showFilepath).toBe(false);
	});

	it("parses last date filter conditions", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			lastDateFilter: [
				{ property: "scheduled", operator: "on-or-before", value: "$TODAY" },
				{ property: "due", operator: "before", value: "2026-07-01" },
			],
		});

		expect(parsed.lastDateFilter).toEqual([
			{ property: "scheduled", operator: "on-or-before", value: "$TODAY" },
			{ property: "due", operator: "before", value: "2026-07-01" },
		]);
	});

	it("recovers from an invalid date filter without losing other settings", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			lastDateFilter: [
				{ property: "scheduled", operator: "sometime-around", value: "$TODAY" },
			],
			showFilepath: false,
		});

		expect(parsed.lastDateFilter).toEqual([]);
		expect(parsed.columns.map((column) => column.label)).toEqual(["MyColumn"]);
		expect(parsed.showFilepath).toBe(false);
	});

	it("parses property groupSource", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			groupSource: { kind: "property", key: "priority" },
		});

		expect(parsed.groupSource).toEqual({ kind: "property", key: "priority" });
	});

	it("parses tag groupSource include tags", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			groupSource: {
				kind: "tag-prefix",
				prefix: "Project-",
				includeTags: ["Project-Beta", "Project-Alpha"],
			},
		});

		expect(parsed.groupSource).toEqual({
			kind: "tag-prefix",
			prefix: "Project-",
			includeTags: ["Project-Beta", "Project-Alpha"],
		});
	});

	it("migrates saved tag groupings with include tags in order", () => {
		const parsed = roundtripSettings({
			savedGroupings: [{
				id: "projects",
				name: "Projects",
				source: {
					kind: "tag-prefix",
					prefix: "Project-",
					includeTags: ["Project-Beta", "Project-Alpha"],
				},
			}],
		});

		expect(parsed.savedViews?.[0]).toEqual({
			id: "group:projects",
			name: "Projects",
			group: {
				source: {
					kind: "tag-prefix",
					prefix: "Project-",
					includeTags: ["Project-Beta", "Project-Alpha"],
				},
				direction: "asc",
			},
		});
	});

	it("parses group direction and recovers invalid values", () => {
		expect(parseSettings({ columns: ["MyColumn"], groupDirection: "desc" }).groupDirection).toBe("desc");
		expect(parseSettings({ columns: ["MyColumn"], groupDirection: "sideways" }).groupDirection).toBe("asc");
	});

	it("migrates legacy single-sort fields into sortOrders", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			columnOrderMode: "task-name",
			sortDirection: "desc",
		});

		expect(parsed.sortOrders).toEqual([
			{ mode: ColumnOrderMode.TaskName, direction: "desc" },
		]);
	});

	it("round-trips multi-sort sortOrders, salvages valid entries, and migrates legacy saved-view sorts", () => {
		const overrides = parseSettingsOverrides(
			JSON.stringify({
				columnWidth: 420,
				sortOrders: [
					{ mode: "property", property: "status", direction: "asc" },
					{ mode: "invalid-mode", direction: "asc" },
					{ mode: "property", property: "priority", direction: "desc" },
					{ mode: "manual", direction: "desc" },
				],
				savedViews: [
					{
						id: "legacy",
						name: "Legacy sort",
						sort: { mode: "property", property: "due", direction: "desc" },
					},
					{
						id: "multi",
						name: "Multi sort",
						sort: {
							orders: [
								{ mode: "manual", direction: "asc" },
								{ mode: "task-name", direction: "desc" },
							],
						},
					},
				],
			}),
		);
		expect(overrides.columnWidth).toBe(420);
		expect(overrides.sortOrders).toEqual([
			{ mode: ColumnOrderMode.Property, property: "status", direction: "asc" },
			{ mode: ColumnOrderMode.Property, property: "priority", direction: "desc" },
			{ mode: ColumnOrderMode.Manual, direction: "asc" },
		]);
		expect(overrides.savedViews).toEqual([
			{
				id: "legacy",
				name: "Legacy sort",
				sort: { orders: [{ mode: ColumnOrderMode.Property, property: "due", direction: "desc" }] },
			},
			{
				id: "multi",
				name: "Multi sort",
				sort: {
					orders: [
						{ mode: ColumnOrderMode.Manual, direction: "asc" },
						{ mode: ColumnOrderMode.TaskName, direction: "desc" },
					],
				},
			},
		]);
	});

	it("parses status marker order", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			statusMarkerOrder: "/ x",
		});

		expect(parsed.statusMarkerOrder).toBe("/ x");
	});

	it("migrates legacy flat manual order under the default group bucket", () => {
		const parsed = parseSettings({
			columns: ["MyColumn"],
			manualOrder: {
				"my-column": ["tasks.md::abc123"],
			},
		});

		expect(parsed.manualOrder).toEqual({
			[DEFAULT_GROUP_BUCKET_ID]: {
				"my-column": ["tasks.md::abc123"],
			},
		});
	});
});

describe("Saved view persistence", () => {
	const savedFilters: SavedFilter[] = [
		{ id: "test-id-1", content: { text: "frontend" } },
		{ id: "test-id-2", tag: { tags: ["bug", "urgent"] } },
	];
	const savedViews: SavedView[] = [
		{
			id: "view-id",
			name: "Planning",
			query: "tag:planning",
			flowDirection: FlowDirection.TopToBottom,
			columnWidth: 360,
		},
	];

	it("migrates legacy savedFilters to query-only savedViews", () => {
		const parsed = parseSettings({ ...defaultSettings, savedFilters });
		expect(parsed.savedFilters).toEqual([]);
		expect(parsed.savedViews).toEqual([
			{ id: "filter:test-id-1", name: "frontend", query: "frontend" },
			{ id: "filter:test-id-2", name: "tag:bug,urgent", query: "tag:bug,urgent" },
		]);
	});

	it("migrates a named date filter", () => {
		const savedFilter: SavedFilter = {
			id: "date-id",
			name: "overdue",
			date: {
				conditions: [
					{ property: "due", operator: "before", value: "$TODAY" },
					{ property: "scheduled", operator: "on-or-before", value: "2026-07-01" },
				],
			},
		};

		const parsed = parseSettings({ ...defaultSettings, savedFilters: [savedFilter] });
		expect(parsed.savedViews?.[0]).toEqual({
			id: "filter:date-id",
			name: "overdue",
			query: "due:<$TODAY scheduled:<=2026-07-01",
		});
	});

	it("migrates a date filter without a name", () => {
		const savedFilter: SavedFilter = {
			id: "date-id",
			date: {
				conditions: [{ property: "due", operator: "before", value: "$TODAY" }],
			},
		};

		const parsed = parseSettings({ ...defaultSettings, savedFilters: [savedFilter] });
		expect(parsed.savedViews?.[0]).toEqual({
			id: "filter:date-id",
			name: "due:<$TODAY",
			query: "due:<$TODAY",
		});
	});

	it("migrates a unified query-based saved filter", () => {
		const savedFilter: SavedFilter = {
			id: "query-id",
			name: "home projects",
			query: 'fix tag:home,errand file:projects due:<$TODAY',
		};

		const parsed = parseSettings({ ...defaultSettings, savedFilters: [savedFilter] });
		expect(parsed.savedViews?.[0]).toEqual({
			id: "filter:query-id",
			name: "home projects",
			query: 'fix tag:home,errand file:projects due:<$TODAY',
		});
	});

	it("migrates a filter with both content and tag", () => {
		const filter: SavedFilter = {
			id: "combo-id",
			content: { text: "search term" },
			tag: { tags: ["frontend", "bug"] },
		};
		const parsed = parseSettings({ ...defaultSettings, savedFilters: [filter] });
		expect(parsed.savedViews?.[0]).toEqual({
			id: "filter:combo-id",
			name: "\"search term\" tag:frontend,bug",
			query: "\"search term\" tag:frontend,bug",
		});
	});

	it("migrates legacy savedGroupings to group-only savedViews", () => {
		const parsed = parseSettings({
			...defaultSettings,
			savedGroupings: [
				{
					id: "projects",
					name: "Projects",
					source: { kind: "tag-prefix", prefix: "Project-" },
				},
			],
		});
		expect(parsed.savedViews?.[0]).toEqual({
			id: "group:projects",
			name: "Projects",
			group: {
				source: { kind: "tag-prefix", prefix: "Project-" },
				direction: "asc",
			},
		});
		expect(parsed.savedGroupings).toBeUndefined();
	});

	it("combines existing savedViews with migrated legacy saves without duplicates", () => {
		const overrides = parseSettingsOverrides(
			JSON.stringify({
				savedViews: [{ id: "filter:test-id-1", name: "Existing", query: "home" }],
				savedFilters,
			}),
		);
		expect(overrides.savedViews).toEqual([
			{ id: "filter:test-id-1", name: "Existing", query: "home" },
			{ id: "filter:test-id-2", name: "tag:bug,urgent", query: "tag:bug,urgent" },
		]);
	});

	it("parses settings with last filter values", () => {
		const parsed = parseSettings({
			...defaultSettings,
			lastContentFilter: "test search",
			lastTagFilter: ["frontend", "bug"],
		});
		expect(parsed.lastContentFilter).toBe("test search");
		expect(parsed.lastTagFilter).toEqual(["frontend", "bug"]);
	});

	it("leaves absent filter fields undefined so migration can detect them", () => {
		const parsed = parseSettingsString(JSON.stringify(defaultSettings));
		expect(parsed.lastFilter).toBeUndefined();
		expect(parsed.lastContentFilter).toBeUndefined();
		expect(parsed.lastTagFilter).toBeUndefined();
	});

	it("parses the unified lastFilter query string", () => {
		const parsed = parseSettings({ lastFilter: "fix tag:home due:<$TODAY" });
		expect(parsed.lastFilter).toBe("fix tag:home due:<$TODAY");
	});
});

describe("Property display configuration", () => {
	it("prefers an explicit propertyDisplay over legacy showProperties", () => {
		expect(
			parseSettings({ showProperties: true, propertyDisplay: "pretty" }).propertyDisplay
		).toBe(PropertyDisplayMode.Pretty);
	});
});

describe("Nested subtask display configuration", () => {
	it("defaults to enabled when absent and respects global and board overrides", () => {
		expect(parseSettingsOverrides("{}")).not.toHaveProperty("treatNestedTasksAsSubtasks");
		expect(parseSettings({}).treatNestedTasksAsSubtasks).toBe(true);
		expect(parseSettings({ treatNestedTasksAsSubtasks: false }).treatNestedTasksAsSubtasks).toBe(false);
		expect(resolveSettings({}, { treatNestedTasksAsSubtasks: false }).treatNestedTasksAsSubtasks).toBe(false);
		expect(
			resolveSettings({ treatNestedTasksAsSubtasks: true }, { treatNestedTasksAsSubtasks: false })
				.treatNestedTasksAsSubtasks,
		).toBe(true);
	});
});

describe("Column width configuration", () => {
	it.each([
		[{ ...defaultSettings, columnWidth: 200 }, 200],
		[{ ...defaultSettings, columnWidth: 600 }, 600],
		[{ ...defaultSettings, columnWidth: 199 }, 300],
		[{ ...defaultSettings, columnWidth: 601 }, 300],
	])("parses column width from %o", (settingsJson, expectedWidth) => {
		expect(() => parseSettingsString(JSON.stringify(settingsJson))).not.toThrow();
		expect(parseSettingsString(JSON.stringify(settingsJson)).columnWidth).toBe(expectedWidth);
	});
});

describe("Flow direction configuration", () => {
	it("parses a flow direction", () => {
		expect(parseSettings({ flowDirection: "btt" }).flowDirection).toBe(FlowDirection.BottomToTop);
	});

	it("rejects invalid flow direction values without losing other settings", () => {
		const customColumns = migrateColumnDefinitions(["Alpha", "Beta"]);
		const parsed = parseSettings({
			...defaultSettings,
			columns: customColumns,
			flowDirection: "invalid",
		});
		expect(parsed.flowDirection).toBe(FlowDirection.LeftToRight);
		expect(parsed.columns.map((column) => column.label)).toEqual(["Alpha", "Beta"]);
	});
});

describe("Board layout configuration (SPEC 0055)", () => {
	it("defaults to table and parses list", () => {
		expect(parseSettings({}).layout).toBe("table");
		expect(parseSettings({ layout: "list" }).layout).toBe("list");
	});

	it("keeps list cell folds through a parse", () => {
		const key = JSON.stringify(["home", "todo"]);
		expect(parseSettings({ collapsedCells: [key] }).collapsedCells).toEqual([key]);
	});

	it("falls back to table for an invalid layout without losing other settings", () => {
		const parsed = parseSettings({ layout: "grid", flowDirection: "btt" });
		expect(parsed.layout).toBe("table");
		expect(parsed.flowDirection).toBe(FlowDirection.BottomToTop);
	});
});

describe("Default task file configuration", () => {
	it("parses defaultTaskFile", () => {
		expect(parseSettings({ defaultTaskFile: "notes/tasks.md" }).defaultTaskFile).toBe("notes/tasks.md");
	});
});

describe("Last-used task file configuration", () => {
	it("parses lastUsedTaskFile", () => {
		expect(parseSettings({ lastUsedTaskFile: "notes/tasks.md" }).lastUsedTaskFile).toBe("notes/tasks.md");
	});
});

describe("Default column name configuration", () => {
	it("parses custom column names, keeping empty names for display fallback", () => {
		const parsed = parseSettings({ uncategorizedColumnName: "Backlog", doneColumnName: "" });
		expect(parsed.uncategorizedColumnName).toBe("Backlog");
		expect(parsed.doneColumnName).toBe("");
	});
});

describe("Collapsed columns configuration", () => {
	it("parses collapsedColumns array", () => {
		const columns = migrateColumnDefinitions(["Backlog", "Waiting"]);
		const parsed = parseSettings({
			...defaultSettings,
			columns,
			collapsedColumns: ["backlog", "waiting"],
		});
		expect(parsed.collapsedColumns).toEqual(columns.map((column) => column.id));
	});

	it("roundtrips collapsedColumns through serialization", () => {
		const collapsedColumns = defaultSettings.columns
			.filter((column) => ["Later", "Today"].includes(column.label))
			.map((column) => column.id);
		expect(roundtripSettings({ collapsedColumns }).collapsedColumns).toEqual(collapsedColumns);
	});

	it("preserves collapsed IDs for inherited global columns when board has no columns override", () => {
		const overrides = parseSettingsOverrides(JSON.stringify({
			collapsedColumns: ["column-doing", "later", "done"],
		}));
		expect(overrides.collapsedColumns).toEqual(["column-doing", "column-later", "done"]);
	});
});

describe("Per-field fault tolerance", () => {
	it("isolates malformed scalar fields and salvages valid columns and saved views", () => {
		const overrides = parseSettingsOverrides(JSON.stringify({
			showFilepath: "yes",
			doneColumnName: "Shipped",
			columns: [
				{ id: "col-good", label: "Good", matchMode: "name", matchTags: [] },
				{ id: 123, label: "Bad", matchMode: "bogus" },
			],
			savedViews: [
				{ id: "v1", name: "Valid", query: "tag:work" },
				{ id: 999, name: null },
			],
		}));
		expect(overrides).not.toHaveProperty("showFilepath");
		expect(overrides.doneColumnName).toBe("Shipped");
		expect(overrides.columns?.map((column) => column.id)).toEqual(["col-good"]);
		expect(overrides.savedViews).toEqual([{ id: "v1", name: "Valid", query: "tag:work" }]);
	});

	it("drops non-hex column colors and regenerates prototype-key column IDs", () => {
		const overrides = parseSettingsOverrides(
			'{"columns":[{"id":"__proto__","label":"Proto","color":"url(https://example.invalid/x)","matchMode":"name","matchTags":[]},{"id":"constructor","label":"Safe","color":"#12ab34","matchMode":"name","matchTags":[]}],"manualOrder":{"__proto__":["a.md::1"],"ok":["b.md::2"]}}',
		);
		expect(overrides.columns).toHaveLength(2);
		expect(overrides.columns?.[0]?.id).toBe("column-proto");
		expect(overrides.columns?.[0]?.color).toBeUndefined();
		expect(overrides.columns?.[1]?.id).toBe("column-safe");
		expect(overrides.columns?.[1]?.color).toBe("#12ab34");
		const defaultManualOrder = overrides.manualOrder?.[DEFAULT_GROUP_BUCKET_ID];
		expect(defaultManualOrder).toEqual({ ok: ["b.md::2"] });
		expect(Object.getPrototypeOf(defaultManualOrder)).toBe(Object.prototype);
	});
});

describe("Collapsed groups configuration", () => {
	it("parses stable group IDs", () => {
		const ids = ["file:projects/roadmap.md", "property:due:__overdue__"];
		expect(parseSettingsString(JSON.stringify({ collapsedGroups: ids })).collapsedGroups).toEqual(ids);
	});
});

it("roundtrips text columns and ordered text grouping in board and saved views", () => {
	const source = { kind: "text" as const, literals: ["[[Project A]]", "@office"] };
	const parsed = roundtripSettings({
		columns: migrateColumnDefinitions([{ id: "office", label: "@Office", matchMode: "text" } as never]),
		groupSource: source,
		savedViews: [{ id: "text", name: "Text lanes", group: { source, direction: "desc" } }],
	});
	expect(parsed.columns[0]?.matchMode).toBe("text");
	expect(parsed.columns[0]?.label).toBe("@Office");
	expect(parsed.groupSource).toEqual(source);
	expect(parsed.savedViews?.[0]?.group).toEqual({ source, direction: "desc" });
});

// An invalid new field must not discard unrelated existing board settings.
it("keeps empty-section collapse optional, round trips it, and isolates invalid values", () => {
	expect(parseSettingsOverrides("{}")).not.toHaveProperty("collapseEmptySections");
	expect(parseSettings({}).collapseEmptySections).toBe(false);
	expect(roundtripSettings({ collapseEmptySections: true }).collapseEmptySections).toBe(true);
	expect(parseSettingsOverrides('{"collapseEmptySections":"yes","columnWidth":450}'))
		.toEqual({ collapseEmptySections: false, columnWidth: 450 });
});

// Expanded exceptions must survive saves and reloads without becoming global defaults.
it("round trips expanded section exceptions without promoting absent state", () => {
	const expandedSections = [JSON.stringify(["cell", JSON.stringify(["home", "doing"])])];
	expect(roundtripSettings({ expandedSections }).expandedSections).toEqual(expandedSections);
	expect(parseSettingsOverrides("{}")).not.toHaveProperty("expandedSections");
});

it("round trips relative-date columns (exact, bounded, and open-ended) without dropping unrelated settings", () => {
	const parsed = roundtripSettings({
		propertySchema: PropertySchemaOption.TasksPlugin,
		columns: migrateColumnDefinitions([
			{ id: "col-overdue", label: "Overdue", matchMode: "date", matchDateProperty: "due", matchDateRule: { maxDays: -1 } } as never,
			{ id: "col-week", label: "Next 7 days", matchMode: "date", matchDateProperty: "scheduled", matchDateRule: { minDays: 1, maxDays: 7 } } as never,
			{ id: "col-later", label: "Later", matchMode: "date", matchDateProperty: "start", matchDateRule: { minDays: 8 } } as never,
		]),
	});
	expect(parsed.columns.map((column) => ({
		id: column.id,
		matchMode: column.matchMode,
		matchDateProperty: column.matchDateProperty,
		matchDateRule: column.matchDateRule,
	}))).toEqual([
		{ id: "col-overdue", matchMode: "date", matchDateProperty: "due", matchDateRule: { maxDays: -1 } },
		{ id: "col-week", matchMode: "date", matchDateProperty: "scheduled", matchDateRule: { minDays: 1, maxDays: 7 } },
		{ id: "col-later", matchMode: "date", matchDateProperty: "start", matchDateRule: { minDays: 8 } },
	]);
});


it("preserves exact File-column header restrictions and Header grouping without broadening malformed headers", () => {
	const column = { id: "section", label: "Work", matchMode: "file", matchFile: "Work.md", matchTags: [], matchHeading: { level: 2, text: "In Progress" } };
	const parsed = parseSettingsOverrides(JSON.stringify({ columns: [column], groupSource: { kind: "heading" }, columnWidth: 320 }));
	expect(parsed.columns?.[0]?.matchHeading).toEqual(column.matchHeading);
	expect(parsed.groupSource).toEqual({ kind: "heading" });
	const broken = parseSettingsOverrides(JSON.stringify({ columns: [{ ...column, matchHeading: { level: 8, text: "Bad" } }], columnWidth: 320 }));
	expect(broken.columns?.[0]?.matchHeading).toBeNull();
	expect(broken.columnWidth).toBe(320);
});
