import { describe, expect, it, vi } from "vitest";
import { get, writable } from "svelte/store";
import { ColumnOrderMode } from "../../../parsing/properties/comparators";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import { migrateColumnDefinitions } from "../../columns/definitions";
import { parseTaskColors } from "../../board/task_colors";
import {
	FlowDirection,
	ScopeOption,
	createSettingsStore,
	defaultSettings,
} from "../settings_store";
import {
	ARCHIVE_READ_SETTING_KEYS,
	BOARD_DEFAULT_SETTING_KEYS,
	getSectionDefaultSettingKeys,
	PARSE_SETTING_KEYS,
	SETTING_DESCRIPTORS,
	type SettingsSectionId,
} from "../setting_descriptors";
import {
	createInheritedSettingsStore,
	createGlobalSettingsStore,
	type GlobalSettings,
	inheritedSettingsFromGlobalSettings,
	mergeChangedBoardDefaults,
	parseGlobalSettings,
	pickBoardDefaultSettings,
	removeBoardPathFromGlobalSettings,
	serializeGlobalSettings,
} from "../global_settings";
import { buildSavedViewProperties } from "../global_view_draft";
import { createSubtaskDeleteConfirmation } from "../subtask_delete_confirmation";

describe("global settings parsing", () => {
	it("migrates legacy collapse defaults to Default view and preserves them through save/reload", () => {
		const parsed = parseGlobalSettings({ boardDefaults: { collapseEmptySections: true, showFilepath: false } });
		expect(parsed.boardDefaults).toEqual({ showFilepath: false });
		expect(parsed.defaultView).toEqual({ collapseEmptySections: true });
		expect(parseGlobalSettings(serializeGlobalSettings(parsed))).toEqual(parsed);
		expect(BOARD_DEFAULT_SETTING_KEYS).not.toContain("collapseEmptySections");
	});

	it("prefers the new collapse default over legacy values, including explicit off", () => {
		const parsed = parseGlobalSettings({
			boardDefaults: { collapseEmptySections: true },
			defaultView: { collapseEmptySections: false, columnSizing: "fill" },
		});
		expect(parsed.boardDefaults).toEqual({});
		expect(parsed.defaultView).toEqual({ columnSizing: "fill" });
		expect(inheritedSettingsFromGlobalSettings(parsed)).not.toHaveProperty("collapseEmptySections");
		expect(parseGlobalSettings({ boardDefaults: { collapseEmptySections: "yes" } }).defaultView).toBeUndefined();
	});

	it("includes collapse in global saved views only when selected", () => {
		const form = { query: "", sortMode: "", sortDirection: "asc" as const,
			groupKind: "", groupDirection: "asc" as const, tagPrefix: "", flowDirection: "" };
		expect(buildSavedViewProperties(form)).toEqual({});
		for (const collapseEmptySections of [true, false]) {
			const properties = buildSavedViewProperties({ ...form, collapseEmptySections });
			const view = { id: "collapse", name: "Collapse", ...properties };
			expect(properties).toEqual({ collapseEmptySections });
			expect(parseGlobalSettings({ globalViews: [view] }).globalViews).toEqual([view]);
		}
	});

	it("remembers subtask delete dismissal only for the chosen board after reload", async () => {
		const store = createGlobalSettingsStore();
		const save = vi.fn().mockResolvedValue(undefined);
		const forBoard = createSubtaskDeleteConfirmation(store, save);
		expect(forBoard(null)).toBeUndefined();
		expect(forBoard("Work.md")!.isRequired()).toBe(true);
		await forBoard("Work.md")!.skip();
		expect(forBoard("Work.md")!.isRequired()).toBe(false);
		expect(forBoard("Home.md")!.isRequired()).toBe(true);
		expect(save).toHaveBeenCalledWith({ version: 1, boardDefaults: {}, skipSubtaskDeleteConfirmationFor: ["Work.md"] });
		const reloaded = createGlobalSettingsStore(parseGlobalSettings(serializeGlobalSettings(store.get())));
		const reopened = createSubtaskDeleteConfirmation(reloaded, save);
		expect(reopened("Work.md")!.isRequired()).toBe(false);
		expect(reopened("Home.md")!.isRequired()).toBe(true);
		expect(inheritedSettingsFromGlobalSettings(reloaded.get())).toEqual({});
	});

	it("serializes concurrent board dismissals so both choices are saved", async () => {
		const store = createGlobalSettingsStore();
		let completeSave!: () => void;
		const save = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { completeSave = resolve; })).mockResolvedValue(undefined);
		const forBoard = createSubtaskDeleteConfirmation(store, save);
		const work = forBoard("Work.md")!;
		const pending = work.skip();
		const next = forBoard("Home.md")!.skip();
		expect(work.isRequired()).toBe(true);
		expect(save).toHaveBeenCalledOnce();
		completeSave();
		await Promise.all([pending, next]);
		expect(save.mock.calls[1]![0].skipSubtaskDeleteConfirmationFor).toEqual(["Work.md", "Home.md"]);
		expect(store.get().skipSubtaskDeleteConfirmationFor).toEqual(["Work.md", "Home.md"]);
	});

	it("keeps asking when saving a dismissal fails", async () => {
		const store = createGlobalSettingsStore();
		const preference = createSubtaskDeleteConfirmation(store, vi.fn().mockRejectedValue(new Error("Disk full")))("Work.md")!;
		await expect(preference.skip()).rejects.toThrow("Disk full");
		expect(preference.isRequired()).toBe(true);
	});

	it("normalizes board dismissals and ignores the retired vault-wide preference", () => {
		const settings = parseGlobalSettings({ confirmBeforeDeletingSubtasks: false,
			skipSubtaskDeleteConfirmationFor: [" Work.md ", "", 7, "Work.md"] });
		expect(settings.skipSubtaskDeleteConfirmationFor).toEqual(["Work.md"]);
		expect(settings).not.toHaveProperty("confirmBeforeDeletingSubtasks");
		expect(parseGlobalSettings({ skipSubtaskDeleteConfirmationFor: "Work.md" }).skipSubtaskDeleteConfirmationFor).toBeUndefined();
		expect(createSubtaskDeleteConfirmation(createGlobalSettingsStore(parseGlobalSettings({ confirmBeforeDeletingSubtasks: false })), vi.fn())("Work.md")!.isRequired()).toBe(true);
	});
	it("inherits color collections as one object, with pin/reset and explicit empty board overrides", () => {
		const taskColors = parseTaskColors({ source: "tag", tags: [{ tag: "urgent", color: "#123456" }] });
		const globals = writable(parseGlobalSettings({ boardDefaults: { taskColors } }));
		const inherited = createInheritedSettingsStore(globals);
		const board = createSettingsStore(inherited);
		expect(get(board).taskColors).toEqual(taskColors);
		expect(board.getOverrides()).not.toHaveProperty("taskColors");
		board.pinOverrides(["taskColors"]);
		const changed = { ...taskColors, tags: [] };
		globals.set(parseGlobalSettings({ boardDefaults: { taskColors: changed } }));
		expect(get(board).taskColors).toEqual(taskColors);
		board.clearOverrides(["taskColors"]);
		expect(get(board).taskColors).toEqual(changed);
		board.load({ taskColors: changed });
		globals.set(parseGlobalSettings({ boardDefaults: { taskColors } }));
		expect(get(board).taskColors).toEqual(changed);
		board.destroy();
	});
	it("treats an absent default view as no layout defaults", () => {
		const parsed = parseGlobalSettings({});

		expect(parsed.defaultView).toBeUndefined();
		expect(inheritedSettingsFromGlobalSettings(parsed)).toEqual({});
	});

	it("keeps non-builtin layout defaults and drops an emptied default view", () => {
		const withFlow = parseGlobalSettings({
			version: 1,
			defaultView: { flowDirection: FlowDirection.TopToBottom },
		});
		expect(withFlow.defaultView).toEqual({
			flowDirection: FlowDirection.TopToBottom,
		});

		// "No default view" is representable (the previous parser force-set
		// flow back to left-to-right).
		const cleared = parseGlobalSettings({ version: 1, defaultView: {} });
		expect(cleared.defaultView).toBeUndefined();
		expect(inheritedSettingsFromGlobalSettings(cleared)).toEqual({});
	});

	it("normalizes layout defaults equal to the builtins to no default", () => {
		// An explicit LTR flow or 300px width is indistinguishable from the
		// builtin defaults, so neither is stored (also sheds the LTR that
		// earlier builds pinned into data.json).
		const parsed = parseGlobalSettings({
			version: 1,
			defaultView: {
				flowDirection: FlowDirection.LeftToRight,
				layout: "table",
				columnWidth: defaultSettings.columnWidth,
			},
		});
		expect(parsed.defaultView).toBeUndefined();

		// An unknown layout falls back to Table, which is then not stored.
		expect(parseGlobalSettings({ version: 1, defaultView: { layout: "grid" } }).defaultView)
			.toBeUndefined();

		const mixed = parseGlobalSettings({
			version: 1,
			defaultView: {
				flowDirection: FlowDirection.LeftToRight,
				columnWidth: 420,
			},
		});
		expect(mixed.defaultView).toEqual({ columnWidth: 420 });
	});

	it("stores a Fill columns default and normalizes Fixed to no default", () => {
		const fill = parseGlobalSettings({ version: 1, defaultView: { columnSizing: "fill" } });
		expect(fill.defaultView).toEqual({ columnSizing: "fill" });
		expect(inheritedSettingsFromGlobalSettings(fill)).toEqual({ columnSizing: "fill" });

		expect(parseGlobalSettings({ version: 1, defaultView: { columnSizing: "fixed" } }).defaultView)
			.toBeUndefined();
	});

	it("saves Columns in a global view only when its row is included", () => {
		const form = {
			query: "",
			sortMode: "",
			sortDirection: "asc" as const,
			groupKind: "",
			groupDirection: "asc" as const,
			tagPrefix: "",
			flowDirection: "",
		};

		expect(buildSavedViewProperties({ ...form, columnSizing: undefined })).toEqual({});
		// An included Fixed is saved: applying it resets a Fill board.
		expect(buildSavedViewProperties({ ...form, columnSizing: "fixed" })).toEqual({ columnSizing: "fixed" });
		expect(buildSavedViewProperties({ ...form, columnSizing: "fill" })).toEqual({ columnSizing: "fill" });
	});

	it("saves multi-sort orders in a global view only when non-empty", () => {
		const base = {
			query: "",
			groupKind: "",
			groupDirection: "asc" as const,
			tagPrefix: "",
			flowDirection: "",
		};
		expect(buildSavedViewProperties({ ...base, sortOrders: [] })).toEqual({});
		const properties = buildSavedViewProperties({
			...base,
			sortOrders: [
				{ mode: ColumnOrderMode.Manual, direction: "asc" },
				{ mode: ColumnOrderMode.TaskName, direction: "desc" },
			],
		});
		expect(properties).toEqual({
			sort: {
				orders: [
					{ mode: ColumnOrderMode.Manual, direction: "asc" },
					{ mode: ColumnOrderMode.TaskName, direction: "desc" },
				],
			},
		});
		const view = { id: "multi-sort", name: "Pinned then Z-A", ...properties };
		expect(parseGlobalSettings({ globalViews: [view] }).globalViews).toEqual([view]);
	});

	it("keeps only Tier 1 board defaults", () => {
		const columns = migrateColumnDefinitions(["Inbox", "Doing"]);
		const parsed = parseGlobalSettings({
			version: 1,
			boardDefaults: {
				columns,
				scope: ScopeOption.Everywhere,
				propertySchema: PropertySchemaOption.TasksPlugin,
				newTaskHeading: "Tasks",
				newTaskPosition: "top",
				dailyNotePath: "journal/{{YYYY-MM-DD}}.md",
				defaultTaskFile: "board-local.md",
				lastUsedTaskFile: "$DAILY_NOTE",
				columnWidth: 480,
				lastFilter: "tag:work",
				savedViews: [{ id: "local", name: "Local", query: "x" }],
			},
		});

		expect(parsed.boardDefaults).toEqual({
			columns,
			scope: ScopeOption.Everywhere,
			propertySchema: PropertySchemaOption.TasksPlugin,
			newTaskHeading: "Tasks",
			newTaskPosition: "top",
			dailyNotePath: "journal/{{YYYY-MM-DD}}.md",
		});
	});

	it("maps only layout default view properties into inherited board settings", () => {
		const parsed = parseGlobalSettings({
			version: 1,
			boardDefaults: {
				scope: ScopeOption.Everywhere,
			},
			defaultView: {
				query: "due:<$TODAY",
				sort: {
					mode: ColumnOrderMode.TaskName,
					property: null,
					direction: "desc",
				},
				group: {
					source: { kind: "file" },
					direction: "asc",
				},
				flowDirection: FlowDirection.TopToBottom,
				layout: "list",
				columnWidth: 420,
			},
		});
		const inherited = inheritedSettingsFromGlobalSettings(parsed);

		expect(parsed.defaultView).toEqual({
			flowDirection: FlowDirection.TopToBottom,
			layout: "list",
			columnWidth: 420,
		});
		expect(inherited).toEqual({
			scope: ScopeOption.Everywhere,
			flowDirection: FlowDirection.TopToBottom,
			layout: "list",
			columnWidth: 420,
		});
	});

	it("copies only inheritable board settings from a resolved board", () => {
		const columns = migrateColumnDefinitions(["Backlog", "Now"]);
		const picked = pickBoardDefaultSettings({
			...defaultSettings,
			columns,
			scope: ScopeOption.Everywhere,
			columnWidth: 500,
			lastFilter: "tag:home",
			scopeFolders: ["projects"],
		});

		expect(picked.columns).toEqual(columns);
		expect(picked.scope).toBe(ScopeOption.Everywhere);
		expect(picked).not.toHaveProperty("columnWidth");
		expect(picked).not.toHaveProperty("lastFilter");
		expect(picked).not.toHaveProperty("scopeFolders");
	});

	it("parses global saved views without promoting board-local saved views", () => {
		const parsed = parseGlobalSettings({
			version: 1,
			boardDefaults: {
				savedViews: [{ id: "local", name: "Local", query: "tag:local" }],
			},
			globalViews: [
				{ id: "global", name: "Global", query: "due:<$TODAY" },
				{ id: "empty", name: "Empty" },
			],
		});

		expect(parsed.boardDefaults).not.toHaveProperty("savedViews");
		expect(parsed.globalViews).toEqual([
			{ id: "global", name: "Global", query: "due:<$TODAY" },
		]);
	});

	it("round-trips the board list and drops the empty default", () => {
		expect(
			parseGlobalSettings({
				version: 1,
				boardList: { boardPaths: ["Home.md"], unpinnedPaths: ["archive/Old.md"] },
			}).boardList,
		).toEqual({ boardPaths: ["Home.md"], unpinnedPaths: ["archive/Old.md"] });
		expect(parseGlobalSettings({ version: 1, boardList: {} }).boardList).toBeUndefined();
		expect(parseGlobalSettings({ version: 1, boardList: "yes" }).boardList).toBeUndefined();
		expect(parseGlobalSettings({ version: 1 }).boardList).toBeUndefined();
	});

	it("normalizes board order and unpinned paths", () => {
		const parsed = parseGlobalSettings({
			version: 1,
			boardList: {
				boardPaths: [" projects/Work.md ", "", "Home.md", "projects/Work.md", 7],
				unpinnedPaths: ["archive/Old.md", "archive/Old.md", " "],
			},
		});
		expect(parsed.boardList).toEqual({
			boardPaths: ["projects/Work.md", "Home.md"],
			unpinnedPaths: ["archive/Old.md"],
		});
	});

	it("removes a deleted board from curation, last-opened state, and dialog dismissals", () => {
		const settings = parseGlobalSettings({
			version: 1,
			boardList: {
				boardPaths: ["Home.md", "projects/Work.md"],
				unpinnedPaths: ["archive/Old.md", "projects/Work.md"],
			},
			skipSubtaskDeleteConfirmationFor: ["Home.md", "projects/Work.md"],
			lastOpenedByPath: {
				"Home.md": 100,
				"projects/Work.md": 200,
			},
		});

		expect(removeBoardPathFromGlobalSettings(settings, "projects/Work.md")).toEqual({
			version: 1,
			boardDefaults: {},
			skipSubtaskDeleteConfirmationFor: ["Home.md"],
			boardList: {
				boardPaths: ["Home.md"],
				unpinnedPaths: ["archive/Old.md"],
			},
			lastOpenedByPath: {
				"Home.md": 100,
			},
		});
	});

	it("drops empty board curation and last-opened state after deletion", () => {
		const settings = parseGlobalSettings({
			version: 1,
			skipSubtaskDeleteConfirmationFor: ["Home.md"],
			boardList: {
				boardPaths: ["Home.md"],
				unpinnedPaths: ["Home.md"],
			},
			lastOpenedByPath: {
				"Home.md": 100,
			},
		});

		expect(removeBoardPathFromGlobalSettings(settings, "Home.md")).toEqual({
			version: 1,
			boardDefaults: {},
		});
	});

	it("round-trips last-opened stamps and drops junk entries", () => {
		const parsed = parseGlobalSettings({
			version: 1,
			lastOpenedByPath: {
				"projects/Work.md": 1_750_000_000_000,
				" Home.md ": 1_760_000_000_000,
				"": 1,
				"junk/NaN.md": Number.NaN,
				"junk/Negative.md": -5,
				"junk/String.md": "yesterday",
			},
		});
		expect(parsed.lastOpenedByPath).toEqual({
			"projects/Work.md": 1_750_000_000_000,
			"Home.md": 1_760_000_000_000,
		});

		expect(
			parseGlobalSettings({ version: 1, lastOpenedByPath: {} }).lastOpenedByPath,
		).toBeUndefined();
		expect(parseGlobalSettings({ version: 1 }).lastOpenedByPath).toBeUndefined();
	});

	it("round-trips a non-default rail width and clamps out-of-range values", () => {
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: 180 } }).boardRail,
		).toEqual({ width: 180 });
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: 9999 } }).boardRail,
		).toEqual({ width: 320 });
	});

	it("drops the rail key at the default width and on junk", () => {
		// The default (minimum) width needs no key — including a width that
		// clamps down to it.
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: 44 } }).boardRail,
		).toBeUndefined();
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: 10 } }).boardRail,
		).toBeUndefined();
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: "wide" } }).boardRail,
		).toBeUndefined();
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: Number.NaN } }).boardRail,
		).toBeUndefined();
		expect(parseGlobalSettings({ version: 1, boardRail: {} }).boardRail).toBeUndefined();
		expect(
			parseGlobalSettings({ version: 1, boardRail: "wide" }).boardRail,
		).toBeUndefined();
		expect(parseGlobalSettings({ version: 1 }).boardRail).toBeUndefined();
	});

	it("round-trips the top dock and drops the default or junk dock", () => {
		expect(
			parseGlobalSettings({ version: 1, boardRail: { dock: "top" } }).boardRail,
		).toEqual({ dock: "top" });
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: 180, dock: "top" } })
				.boardRail,
		).toEqual({ width: 180, dock: "top" });

		// "left" is the default dock, so it (and junk) sheds the field; each
		// field survives the other going back to its default.
		expect(
			parseGlobalSettings({ version: 1, boardRail: { dock: "left" } }).boardRail,
		).toBeUndefined();
		expect(
			parseGlobalSettings({ version: 1, boardRail: { dock: "sideways" } }).boardRail,
		).toBeUndefined();
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: 44, dock: "top" } })
				.boardRail,
		).toEqual({ dock: "top" });
		expect(
			parseGlobalSettings({ version: 1, boardRail: { width: 180, dock: "left" } })
				.boardRail,
		).toEqual({ width: 180 });
	});

	it("ignores a stray legacy tabs key", () => {
		// The tab strip (SPEC 0032) never shipped in a release, so its `tabs`
		// key is dropped rather than migrated (SPEC 0033 Phase 2).
		const parsed = parseGlobalSettings({
			version: 1,
			tabs: { enabled: true, boardPaths: ["Home.md"] },
		});
		expect(parsed.boardList).toBeUndefined();
		expect(parsed).not.toHaveProperty("tabs");
	});
});

describe("global settings inheritance", () => {
	it("updates board stores live without recording local overrides", () => {
		const globalSettings = writable<GlobalSettings>({
			version: 1 as const,
			boardDefaults: {
				scope: ScopeOption.Everywhere,
			},
			defaultView: {
				flowDirection: FlowDirection.RightToLeft,
				columnWidth: 360,
			},
		});
		const inheritedSettings = createInheritedSettingsStore(globalSettings);
		const boardStore = createSettingsStore(inheritedSettings);

		expect(get(boardStore).scope).toBe(ScopeOption.Everywhere);
		expect(get(boardStore).flowDirection).toBe(FlowDirection.RightToLeft);
		expect(get(boardStore).columnWidth).toBe(360);
		expect(boardStore.getOverrides()).toEqual({});

		globalSettings.update((settings) => ({
			...settings,
			boardDefaults: {
				...settings.boardDefaults,
				scope: ScopeOption.Folder,
			},
			defaultView: {
				...settings.defaultView,
				columnWidth: 420,
			},
		}));

		expect(get(boardStore).scope).toBe(ScopeOption.Folder);
		expect(get(boardStore).columnWidth).toBe(420);
		expect(boardStore.getOverrides()).toEqual({});
		boardStore.destroy();
	});

	it("lets board overrides win over later global changes", () => {
		const inheritedSettings = writable({ columnWidth: 360 });
		const boardStore = createSettingsStore(inheritedSettings);

		boardStore.update((settings) => ({ ...settings, columnWidth: 500 }));
		inheritedSettings.set({ columnWidth: 420 });

		expect(get(boardStore).columnWidth).toBe(500);
		expect(boardStore.getOverrides()).toEqual({ columnWidth: 500 });
		boardStore.destroy();
	});
});

it("inherits empty-section collapse from Default view with a board-local off override and reset", () => {
	const globals = writable(parseGlobalSettings({ defaultView: { collapseEmptySections: true } }));
	const board = createSettingsStore(createInheritedSettingsStore(globals));
	expect(get(board).collapseEmptySections).toBe(true);
	board.update(s => ({ ...s, collapseEmptySections: false }));
	expect(get(board).collapseEmptySections).toBe(false);
	expect(board.getOverrides().collapseEmptySections).toBe(false);
	board.clearOverrides(["collapseEmptySections"]);
	expect(get(board).collapseEmptySections).toBe(true);
	board.destroy();
});

it("persists and inherits archive-status board defaults", () => {
	const parsed = parseGlobalSettings({
		version: 1,
		boardDefaults: {
			replaceArchiveTagWithStatus: true,
			archiveStatusMarkers: "dD",
		},
	});
	expect(parsed.boardDefaults).toEqual({
		replaceArchiveTagWithStatus: true,
		archiveStatusMarkers: "dD",
	});
	expect(inheritedSettingsFromGlobalSettings(parsed)).toEqual({
		replaceArchiveTagWithStatus: true,
		archiveStatusMarkers: "dD",
	});
});

it("drops a cleared global quickAction default without throwing", () => {
	const initialDefaults = { quickAction: { name: "Snooze", status: "s" } };
	const initialResolved = { ...defaultSettings, ...initialDefaults };
	const merged = mergeChangedBoardDefaults(initialDefaults, initialResolved, {
		...initialResolved,
		quickAction: undefined,
	});
	expect(merged).not.toHaveProperty("quickAction");
});

it("persists disabling treatNestedTasksAsSubtasks as a global board default", () => {
	const merged = mergeChangedBoardDefaults({}, defaultSettings, {
		...defaultSettings,
		treatNestedTasksAsSubtasks: false,
	});
	expect(merged).toEqual({ treatNestedTasksAsSubtasks: false });
	const parsed = parseGlobalSettings({ version: 1, boardDefaults: merged });
	expect(inheritedSettingsFromGlobalSettings(parsed)).toEqual({
		treatNestedTasksAsSubtasks: false,
	});
});

describe("SETTING_DESCRIPTORS registry invariants", () => {
	const sections: SettingsSectionId[] = [
		"columns",
		"task-properties",
		"task-colors",
		"new-tasks",
		"scope",
		"display",
		"status-markers",
		"quick-action",
	];

	it("partitions every globalDefault setting into exactly one SettingsModal section", () => {
		const fromSections = sections.flatMap((section) => getSectionDefaultSettingKeys(section));
		expect(new Set(fromSections)).toEqual(new Set(BOARD_DEFAULT_SETTING_KEYS));
		expect(fromSections).toHaveLength(BOARD_DEFAULT_SETTING_KEYS.length);
	});

	it("keeps parse and archive-read keys aligned with descriptor flags", () => {
		for (const key of ARCHIVE_READ_SETTING_KEYS) {
			expect(SETTING_DESCRIPTORS[key].affectsArchiveRead).toBe(true);
		}
		for (const key of PARSE_SETTING_KEYS) {
			expect(SETTING_DESCRIPTORS[key].affectsParse).toBe(true);
		}
		expect(PARSE_SETTING_KEYS).toContain("replaceArchiveTagWithStatus");
		expect(PARSE_SETTING_KEYS).toContain("archiveStatusMarkers");
		expect(ARCHIVE_READ_SETTING_KEYS).toContain("scope");
	});
});
