import { get } from "svelte/store";
import { describe, expect, it, vi } from "vitest";
import type { TFile } from "obsidian";
import { createBoardStatsService } from "../board_stats";
import {
	defaultGlobalSettings,
	type GlobalSettings,
} from "../../settings/global_settings";
import { ScopeOption, type SettingValues } from "../../settings/settings_store";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import { createPathScope, type PathScopeV2 } from "../../tasks/path_scope";

interface HarnessFileSpec {
	path: string;
	content?: string;
	mtime?: number;
	/**
	 * Marks the file as a board; serialized as its `kanban_plugin` payload.
	 * A raw string stands in for hand-mangled frontmatter.
	 */
	boardSettings?: Partial<SettingValues> | string;
	pathScope?: PathScopeV2;
}

function makeFile(path: string, mtime: number): TFile {
	const lastSlash = path.lastIndexOf("/");
	return {
		path,
		basename: path.slice(lastSlash + 1).replace(/\.md$/, ""),
		stat: { ctime: mtime, mtime, size: 0 },
		// Obsidian reports the vault root's folder path as "/".
		parent: { path: lastSlash === -1 ? "/" : path.slice(0, lastSlash) },
	} as unknown as TFile;
}

// The pump is a pure microtask chain (the fake read resolves immediately),
// so one macrotask hop drains every queued board completely.
async function settle() {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

function createHarness(
	specs: HarnessFileSpec[],
	globalSettings: GlobalSettings = defaultGlobalSettings,
) {
	const filesByPath = new Map<
		string,
		{ file: TFile; content: string; payload: string | undefined; pathScope?: PathScopeV2 }
	>();
	let currentGlobalSettings = globalSettings;
	let now = new Date(2026, 1, 1, 9);

	function addFile(spec: HarnessFileSpec) {
		filesByPath.set(spec.path, {
			file: makeFile(spec.path, spec.mtime ?? 1_000),
			content: spec.content ?? "",
			payload:
				spec.boardSettings === undefined
					? undefined
					: typeof spec.boardSettings === "string"
						? spec.boardSettings
						: JSON.stringify(spec.boardSettings),
			pathScope: spec.pathScope,
		});
	}

	for (const spec of specs) {
		addFile(spec);
	}

	const cachedRead = vi.fn(
		async (file: TFile) => filesByPath.get(file.path)?.content ?? "",
	);

	const service = createBoardStatsService(
		{
			getMarkdownFiles: () => [...filesByPath.values()].map((entry) => entry.file),
			cachedRead,
			getBoardSettingsPayload: (file) => filesByPath.get(file.path)?.payload ?? "",
			getBoardPathScope: (file) => filesByPath.get(file.path)?.pathScope,
			getGlobalSettings: () => currentGlobalSettings,
		},
		{ now: () => now },
	);

	return {
		service,
		cachedRead,
		counts: (path: string) => get(service.countsStore).get(path),
		async request(...paths: string[]) {
			service.requestCounts(paths);
			await settle();
		},
		setContent(path: string, content: string) {
			const entry = filesByPath.get(path);
			if (!entry) {
				throw new Error(`no such file: ${path}`);
			}
			entry.content = content;
			entry.file = makeFile(path, entry.file.stat.mtime + 1);
		},
		addFile,
		removeFile(path: string) {
			filesByPath.delete(path);
		},
		setGlobalSettings(next: GlobalSettings) {
			currentGlobalSettings = next;
		},
		setNow(next: Date) {
			now = next;
		},
	};
}

describe("createBoardStatsService", () => {
	it("uses canonical selected paths for dashboard counts", async () => {
		const pathScope = createPathScope(["daily/today.md"])!;
		const harness = createHarness([
			{
				path: "boards/Board.md",
				boardSettings: {
					scope: ScopeOption.SelectedFolders,
					scopeFolders: ["daily/today.md"],
				},
				pathScope,
			},
			{ path: "daily/today.md", content: "- [ ] Today" },
			{ path: "boards/other.md", content: "- [ ] Board neighbour" },
		]);

		await harness.request("boards/Board.md");
		expect(harness.counts("boards/Board.md")?.open).toBe(1);
	});

	it("re-resolves a date-template path when the dashboard day changes", async () => {
		const pathScope = createPathScope(["daily/{{YYYY-MM-DD}}.md"])!;
		const harness = createHarness([
			{
				path: "boards/Board.md",
				boardSettings: {
					scope: ScopeOption.SelectedFolders,
					scopeFolders: ["daily/{{YYYY-MM-DD}}.md"],
				},
				pathScope,
			},
			{ path: "daily/2026-02-01.md", content: "- [ ] First day" },
			{ path: "daily/2026-02-02.md", content: "- [ ] Second day\n- [ ] Another" },
		]);

		await harness.request("boards/Board.md");
		expect(harness.counts("boards/Board.md")?.open).toBe(1);

		harness.setNow(new Date(2026, 1, 2, 9));
		await harness.request("boards/Board.md");
		expect(harness.counts("boards/Board.md")?.open).toBe(2);
	});

	it("counts Selected paths with exact files, folders, and exclusions", async () => {
		const pathScope = createPathScope(["projects", "daily/specific.md"])!;
		const harness = createHarness([
			{
				path: "boards/Board.md",
				boardSettings: {
					scope: ScopeOption.SelectedFolders,
					scopeFolders: pathScope.compatibilityProjection.scopeFolders,
					excludePaths: ["projects/archive"],
				},
				pathScope,
			},
			{ path: "daily/specific.md", content: "- [ ] Specific task" },
			{ path: "daily/other.md", content: "- [ ] Other task" },
			{ path: "projects/active.md", content: "- [ ] Active project" },
			{ path: "projects/archive/old.md", content: "- [ ] Old project" },
			{ path: "boards/local.md", content: "- [ ] Local board task" },
		]);

		await harness.request("boards/Board.md");
		expect(harness.counts("boards/Board.md")?.open).toBe(2);
	});

	it("counts open and done with the board's own bucket rules", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {},
				content: [
					"- [ ] open task",
					"- [x] done by marker",
					"- [ ] done by tag #done",
					"- [-] cancelled stays open",
					"- [ ] archived counts in neither #archived",
				].join("\n"),
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")).toMatchObject({ open: 2, done: 2 });
	});

	it("does not track excluded task tags or ignored status markers", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {
					excludedTaskTags: ["secret"],
					ignoredStatusMarkers: "~",
				},
				content: [
					"- [ ] tracked",
					"- [ ] untracked by tag #secret",
					"- [~] untracked by marker",
				].join("\n"),
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")).toMatchObject({ open: 1, done: 0 });
	});

	it("counts only root tasks in nested-subtasks mode by default, and all tasks when disabled", async () => {
		const nested = "- [ ] parent\n  - [ ] child";
		const flat = createHarness([
			{
				path: "Board.md",
				boardSettings: { treatNestedTasksAsSubtasks: false },
				content: nested,
			},
		]);
		const subtasks = createHarness([
			{ path: "Board.md", boardSettings: {}, content: nested },
		]);

		await flat.request("Board.md");
		await subtasks.request("Board.md");

		expect(flat.counts("Board.md")).toMatchObject({ open: 2, done: 0 });
		expect(subtasks.counts("Board.md")).toMatchObject({ open: 1, done: 0 });
	});

	it("applies global defaults to untouched boards and lets board overrides win", async () => {
		const harness = createHarness(
			[
				{
					path: "a/Untouched.md",
					boardSettings: {},
					content: "- [y] done via inherited marker\n- [ ] open",
				},
				{
					path: "b/Override.md",
					boardSettings: { doneStatusMarkers: "x" },
					content: "- [y] open here despite the global default",
				},
			],
			{ ...defaultGlobalSettings, boardDefaults: { doneStatusMarkers: "y" } },
		);

		await harness.request("a/Untouched.md", "b/Override.md");

		expect(harness.counts("a/Untouched.md")).toMatchObject({ open: 1, done: 1 });
		expect(harness.counts("b/Override.md")).toMatchObject({ open: 1, done: 0 });
	});

	it("falls back to defaults when the board's settings payload is malformed", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: "{not json",
				content: "- [x] still counted as done",
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")).toMatchObject({ open: 0, done: 1 });
	});

	it("selects in-scope files via the board's scope and excludes", async () => {
		const harness = createHarness([
			{
				path: "boards/Board.md",
				boardSettings: { excludePaths: ["boards/junk"] },
				content: "- [ ] board task",
			},
			{ path: "boards/notes.md", content: "- [ ] in-scope note task" },
			{ path: "boards/junk/skip.md", content: "- [ ] excluded task" },
			{ path: "elsewhere/other.md", content: "- [ ] out of scope" },
		]);

		await harness.request("boards/Board.md");

		expect(harness.counts("boards/Board.md")).toMatchObject({ open: 2, done: 0 });
	});

	it("skips all reads on an unchanged board and recomputes on any invalidator", async () => {
		const harness = createHarness([
			{ path: "Board.md", boardSettings: {}, content: "- [ ] one" },
			{ path: "notes.md", content: "- [ ] two" },
		]);

		await harness.request("Board.md");
		expect(harness.cachedRead).toHaveBeenCalledTimes(2);

		// Unchanged: the cache key matches, no reads.
		await harness.request("Board.md");
		expect(harness.cachedRead).toHaveBeenCalledTimes(2);

		// File edit (mtime bump) invalidates.
		harness.setContent("notes.md", "- [ ] two\n- [x] three");
		await harness.request("Board.md");
		expect(harness.cachedRead).toHaveBeenCalledTimes(4);
		expect(harness.counts("Board.md")).toMatchObject({ open: 2, done: 1 });

		// Count-relevant global settings invalidate.
		harness.setGlobalSettings({
			...defaultGlobalSettings,
			boardDefaults: { doneStatusMarkers: "xy" },
		});
		await harness.request("Board.md");
		expect(harness.cachedRead).toHaveBeenCalledTimes(6);

		// A file appearing in scope invalidates…
		harness.addFile({ path: "new.md", content: "- [ ] four" });
		await harness.request("Board.md");
		expect(harness.cachedRead).toHaveBeenCalledTimes(9);
		expect(harness.counts("Board.md")).toMatchObject({ open: 3, done: 1 });

		// …and so does one disappearing.
		harness.removeFile("new.md");
		await harness.request("Board.md");
		expect(harness.cachedRead).toHaveBeenCalledTimes(11);
		expect(harness.counts("Board.md")).toMatchObject({ open: 2, done: 1 });
	});

	it("counts a shared file per board with each board's own settings", async () => {
		const harness = createHarness([
			{
				path: "A.md",
				boardSettings: { scope: ScopeOption.Everywhere, doneStatusMarkers: "x" },
			},
			{
				path: "B.md",
				boardSettings: { scope: ScopeOption.Everywhere, doneStatusMarkers: "xy" },
			},
			{ path: "notes.md", content: "- [y] maybe done\n- [ ] open" },
		]);

		await harness.request("A.md", "B.md");

		expect(harness.counts("A.md")).toMatchObject({ open: 2, done: 0 });
		expect(harness.counts("B.md")).toMatchObject({ open: 1, done: 1 });
	});

	it("drops the published entry when the board file disappears", async () => {
		const harness = createHarness([
			{ path: "Board.md", boardSettings: {}, content: "- [ ] task" },
		]);

		await harness.request("Board.md");
		expect(harness.counts("Board.md")).toMatchObject({ open: 1, done: 0 });

		harness.removeFile("Board.md");
		await harness.request("Board.md");
		expect(harness.counts("Board.md")).toBeUndefined();
	});

	it("publishes counts progressively, one board at a time", async () => {
		const harness = createHarness([
			{ path: "a/A.md", boardSettings: {}, content: "- [ ] a" },
			{ path: "b/B.md", boardSettings: {}, content: "- [x] b" },
		]);
		const emissions: Array<[boolean, boolean]> = [];
		const unsubscribe = harness.service.countsStore.subscribe((map) => {
			emissions.push([map.has("a/A.md"), map.has("b/B.md")]);
		});

		await harness.request("a/A.md", "b/B.md");
		unsubscribe();

		// The first board's counts land before the second computes.
		expect(emissions).toContainEqual([true, false]);
		expect(emissions.at(-1)).toEqual([true, true]);
	});

	it("breaks counts down by column in the board's layout order", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {
					columns: ["Todo", "Doing"] as never,
					uncategorizedColumnName: "Inbox",
					doneColumnName: "Shipped",
				},
				content: [
					"- [ ] first #todo",
					"- [ ] second #todo",
					"- [ ] untagged lands in uncategorized",
					"- [x] finished",
				].join("\n"),
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")).toEqual({
			open: 3,
			done: 1,
			columns: [
				{ label: "Inbox", count: 1 },
				{ label: "Todo", count: 2 },
				{ label: "Doing", count: 0 },
				{ label: "Shipped", count: 1 },
			],
		});
	});

	it("omits an empty uncategorized bucket from the breakdown", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: { columns: ["Todo"] as never },
				content: "- [ ] categorized #todo",
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")?.columns).toEqual([
			{ label: "Todo", count: 1 },
			{ label: "Done", count: 0 },
		]);
	});

	it("counts overdue and due-today open tasks from the selected Tasks Plugin schema", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: { propertySchema: PropertySchemaOption.TasksPlugin },
				content: [
					"- [ ] overdue 📅 2026-01-31",
					"- [ ] today 📅 2026-02-01",
					"- [ ] future 📅 2026-02-02",
					"- [ ] undated",
				].join("\n"),
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")?.attention).toEqual({
			overdue: 1,
			dueToday: 1,
		});
	});

	it("counts Dataview datetimes on today's local calendar day as due today", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: { propertySchema: PropertySchemaOption.Dataview },
				content: [
					"- [ ] today [due:: 2026-02-01T18:30:00]",
					"- [ ] yesterday [due:: 2026-01-31T18:30:00]",
				].join("\n"),
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")?.attention).toEqual({
			overdue: 1,
			dueToday: 1,
		});
	});

	it("excludes done, archived, ignored, and invalid-date tasks from attention counts", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {
					propertySchema: PropertySchemaOption.Dataview,
					ignoredStatusMarkers: "~",
				},
				content: [
					"- [ ] tracked [due:: 2026-01-31]",
					"- [x] done [due:: 2026-01-31]",
					"- [ ] archived [due:: 2026-01-31] #archived",
					"- [~] ignored [due:: 2026-01-31]",
					"- [ ] invalid [due:: someday]",
				].join("\n"),
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")?.attention).toEqual({
			overdue: 1,
			dueToday: 0,
		});
	});

	it("omits attention for boards without a due-capable selected schema", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {},
				content: "- [ ] text that looks due-ish 📅 2026-01-31 [due:: 2026-01-31]",
			},
		]);

		await harness.request("Board.md");

		expect(harness.counts("Board.md")?.attention).toBeUndefined();
	});

	it("counts shared files independently for boards with different selected schemas", async () => {
		const harness = createHarness([
			{
				path: "Tasks.md",
				boardSettings: {
					scope: ScopeOption.Everywhere,
					propertySchema: PropertySchemaOption.TasksPlugin,
				},
			},
			{
				path: "Dataview.md",
				boardSettings: {
					scope: ScopeOption.Everywhere,
					propertySchema: PropertySchemaOption.Dataview,
				},
			},
			{
				path: "notes.md",
				content: [
					"- [ ] tasks only 📅 2026-01-31",
					"- [ ] dataview only [due:: 2026-02-01]",
				].join("\n"),
			},
		]);

		await harness.request("Tasks.md", "Dataview.md");

		expect(harness.counts("Tasks.md")?.attention).toEqual({
			overdue: 1,
			dueToday: 0,
		});
		expect(harness.counts("Dataview.md")?.attention).toEqual({
			overdue: 0,
			dueToday: 1,
		});
	});

	it("invalidates the attention cache when the local day changes without an mtime change", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: { propertySchema: PropertySchemaOption.TasksPlugin },
				content: "- [ ] today becomes overdue 📅 2026-02-01",
			},
		]);

		await harness.request("Board.md");
		expect(harness.cachedRead).toHaveBeenCalledTimes(1);
		expect(harness.counts("Board.md")?.attention).toEqual({
			overdue: 0,
			dueToday: 1,
		});

		harness.setNow(new Date(2026, 1, 2, 9));
		await harness.request("Board.md");

		expect(harness.cachedRead).toHaveBeenCalledTimes(2);
		expect(harness.counts("Board.md")?.attention).toEqual({
			overdue: 1,
			dueToday: 0,
		});
	});

	it("refreshes breakdown labels when a global default column name changes", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {},
				content: "- [x] finished",
			},
		]);

		await harness.request("Board.md");
		expect(harness.counts("Board.md")?.columns.at(-1)).toEqual({
			label: "Done",
			count: 1,
		});

		harness.setGlobalSettings({
			...defaultGlobalSettings,
			boardDefaults: { doneColumnName: "Shipped" },
		});
		await harness.request("Board.md");
		expect(harness.counts("Board.md")?.columns.at(-1)).toEqual({
			label: "Shipped",
			count: 1,
		});
	});

	it("recomputes counts when archive-status settings change", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {},
				content: "- [d] archived by status\n- [ ] active task",
			},
		]);

		await harness.request("Board.md");
		expect(harness.counts("Board.md")).toMatchObject({ open: 2, done: 0 });

		harness.setGlobalSettings({
			...defaultGlobalSettings,
			boardDefaults: { replaceArchiveTagWithStatus: true, archiveStatusMarkers: "d" },
		});
		await harness.request("Board.md");
		expect(harness.counts("Board.md")).toMatchObject({ open: 1, done: 0 });
	});

	it("re-buckets relative-date column counts using local calendar days across midnight (SPEC 0074)", async () => {
		const harness = createHarness([
			{
				path: "Board.md",
				boardSettings: {
					propertySchema: PropertySchemaOption.TasksPlugin,
					columns: [
						{ id: "col-overdue" as never, label: "Overdue", matchMode: "date", matchTags: [], matchDateProperty: "due", matchDateRule: { maxDays: -1 } },
						{ id: "col-today" as never, label: "Today", matchMode: "date", matchTags: [], matchDateProperty: "due", matchDateRule: { minDays: 0, maxDays: 0 } },
						{ id: "col-next" as never, label: "Next 7 days", matchMode: "date", matchTags: [], matchDateProperty: "due", matchDateRule: { minDays: 1, maxDays: 7 } },
					],
				},
				content: [
					"- [ ] First 📅 2026-02-01",
					"- [ ] Second 📅 2026-02-02",
				].join("\n"),
			},
		]);

		// Late evening local time on Feb 1 still counts Feb 1 as Today (not UTC Feb 2).
		harness.setNow(new Date(2026, 1, 1, 23, 45, 0));
		await harness.request("Board.md");
		expect(harness.counts("Board.md")?.columns).toEqual([
			{ label: "Overdue", count: 0 },
			{ label: "Today", count: 1 },
			{ label: "Next 7 days", count: 1 },
			{ label: "Done", count: 0 },
		]);

		// Next local day (Feb 2): Feb 1 moves to Overdue, Feb 2 moves to Today.
		harness.setNow(new Date(2026, 1, 2, 0, 5, 0));
		await harness.request("Board.md");
		expect(harness.counts("Board.md")?.columns).toEqual([
			{ label: "Overdue", count: 1 },
			{ label: "Today", count: 1 },
			{ label: "Next 7 days", count: 0 },
			{ label: "Done", count: 0 },
		]);
		harness.service.destroy();
	});

	it("stops computing after destroy", async () => {
		const harness = createHarness([
			{ path: "Board.md", boardSettings: {}, content: "- [ ] task" },
		]);

		harness.service.destroy();
		await harness.request("Board.md");

		expect(harness.cachedRead).not.toHaveBeenCalled();
		expect(harness.counts("Board.md")).toBeUndefined();
	});
});
