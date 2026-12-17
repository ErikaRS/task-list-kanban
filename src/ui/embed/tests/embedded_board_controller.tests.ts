import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TFile } from "obsidian";
import { createBoardSnapshotCache, type BoardSnapshotHost } from "../../boards/board_snapshot";
import { defaultGlobalSettings } from "../../settings/global_settings";
import type { SettingValues } from "../../settings/settings_store";
import {
	createEmbeddedBoardController,
	EMBED_REFRESH_DEBOUNCE_MS,
	type EmbedState,
} from "../embedded_board_controller";

function makeFile(path: string, mtime: number): TFile {
	const lastSlash = path.lastIndexOf("/");
	return {
		path,
		basename: path.slice(lastSlash + 1).replace(/\.md$/, ""),
		stat: { ctime: mtime, mtime, size: 0 },
		parent: { path: lastSlash === -1 ? "/" : path.slice(0, lastSlash) },
	} as unknown as TFile;
}

function harness(
	specs: Array<{ path: string; content?: string; board?: Partial<SettingValues> }>,
	initialNow: Date = new Date(2026, 10, 23, 9),
) {
	let currentNow = initialNow;
	const files = new Map(specs.map((spec) => [spec.path, {
		file: makeFile(spec.path, 1),
		content: spec.content ?? "",
		payload: spec.board ? JSON.stringify(spec.board) : undefined,
	}]));
	const cachedRead = vi.fn(async (file: TFile) => files.get(file.path)?.content ?? "");
	const snapshotHost: BoardSnapshotHost = {
		getMarkdownFiles: () => [...files.values()].map((entry) => entry.file),
		cachedRead,
		getBoardSettingsPayload: (file) => files.get(file.path)?.payload ?? "",
		getGlobalSettings: () => defaultGlobalSettings,
	};
	const states: EmbedState[] = [];
	function mount(source: string, sourcePath = "notes/Embed.md") {
		const controller = createEmbeddedBoardController({
			source,
			sourcePath,
			host: {
				snapshots: createBoardSnapshotCache(snapshotHost),
				resolveBoardFile: (reference) => files.get(reference)?.file
					?? [...files.values()].find((entry) => entry.file.basename === reference)?.file
					?? null,
				isBoardFile: (path) => files.get(path)?.payload !== undefined,
				getGlobalViews: () => [],
				now: () => currentNow,
			},
			timers: {
				setTimeout: (callback, delay) => setTimeout(callback, delay) as unknown as number,
				clearTimeout: (id) => clearTimeout(id),
			},
			onState: (state) => states.push(state),
		});
		controller.start();
		return controller;
	}
	return {
		mount,
		states,
		cachedRead,
		last: () => states.at(-1)!,
		setNow(next: Date) {
			currentNow = next;
		},
		edit(path: string, content: string) {
			const entry = files.get(path)!;
			entry.content = content;
			entry.file = makeFile(path, entry.file.stat.mtime + 1);
		},
	};
}

function cellTasks(state: EmbedState, columnId: string): string[] {
	if (state.kind !== "ready") throw new Error(`expected ready, got ${state.kind}`);
	return Object.values(state.presentation.matrix.cells[columnId] ?? {})
		.flatMap((cell) => cell.tasks.map((task) => task.content.trim()));
}

// Settles the async load without firing the debounce or midnight timers.
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const board = {
	path: "boards/Work.md",
	board: { columns: ["Todo", "Doing"] as never, lastFilter: "#urgent" },
};

describe("createEmbeddedBoardController", () => {
	it("applies a saved view's empty-section collapse only to the embed", async () => {
		const h = harness([{ path: "boards/Work.md", board: {
			columns: ["Todo", "Doing"] as never,
			collapseEmptySections: false,
			savedViews: [{ id: "compact", name: "Compact", collapseEmptySections: true }],
		} }]);
		h.mount("board: Work\nview: Compact");
		await flush();
		const compact = h.last();
		if (compact.kind !== "ready") throw new Error("expected ready");
		expect(compact.presentation.matrix.primaryAxis.find(b => b.id === "column-todo")?.collapsed).toBe(true);
		h.mount("board: Work");
		await flush();
		const original = h.last();
		if (original.kind !== "ready") throw new Error("expected ready");
		expect(original.presentation.matrix.primaryAxis.find(b => b.id === "column-todo")?.collapsed).toBe(false);
	});

	it("renders the board's persisted filter, or the block's filter instead", async () => {
		const h = harness([
			board,
			{ path: "boards/tasks.md", content: "- [ ] Ship #todo #urgent\n- [ ] Plan #doing #later" },
		]);
		h.mount("board: Work");
		await flush();
		expect(cellTasks(h.last(), "column-todo")).toEqual(["Ship #urgent"]);
		expect(cellTasks(h.last(), "column-doing")).toEqual([]);
		expect(h.last()).toMatchObject({ kind: "ready", boardName: "Work" });

		h.mount("board: boards/Work.md\nfilter: #later");
		await flush();
		expect(cellTasks(h.last(), "column-doing")).toEqual(["Plan #later"]);
		expect(h.last()).toMatchObject({ overrideLabel: "Filter: #later" });
	});

	it("refreshes for changes in the board's scope and ignores the rest", async () => {
		const h = harness([
			board,
			{ path: "boards/tasks.md", content: "- [ ] Ship #todo #urgent" },
			{ path: "elsewhere/other.md", content: "- [ ] Not in scope #urgent" },
		]);
		const controller = h.mount("board: Work");
		await flush();
		const readyStates = () => h.states.filter((state) => state.kind === "ready").length;
		expect(readyStates()).toBe(1);

		h.edit("elsewhere/other.md", "- [ ] Still not in scope #urgent");
		controller.notifyFileChanged("elsewhere/other.md");
		await vi.advanceTimersByTimeAsync(EMBED_REFRESH_DEBOUNCE_MS);
		expect(readyStates()).toBe(1);

		h.edit("boards/tasks.md", "- [ ] Ship #todo #urgent\n- [ ] Fix #todo #urgent");
		controller.notifyFileChanged("boards/tasks.md");
		controller.notifyFileChanged("boards/tasks.md");
		await vi.advanceTimersByTimeAsync(EMBED_REFRESH_DEBOUNCE_MS);
		expect(readyStates()).toBe(2);
		expect(cellTasks(h.last(), "column-todo")).toEqual(["Ship #urgent", "Fix #urgent"]);
	});

	it("explains blocks it can't render", async () => {
		const h = harness([board, { path: "notes/Plain.md" }]);
		const titles: Record<string, string> = {};
		for (const [source, sourcePath] of [
			["board: Missing", undefined],
			["board: notes/Plain.md", undefined],
			["board: Work", "boards/Work.md"],
			["board: Work\nview: Nope", undefined],
			["board: Work\nfilter: (a OR", undefined],
			["height: 10", undefined],
		] as const) {
			const controller = h.mount(source, sourcePath);
			await flush();
			controller.stop();
			const state = h.last();
			titles[source] = state.kind === "error" ? state.title : state.kind;
		}
		expect(titles).toEqual({
			"board: Missing": "Board not found: Missing",
			"board: notes/Plain.md": "Not a kanban board: notes/Plain.md",
			"board: Work": "A board can't embed itself.",
			"board: Work\nview: Nope": 'No saved view named "Nope" on this board or in global views.',
			"board: Work\nfilter: (a OR": "Filter: Close the OR group with ).",
			"height: 10": "This task-list-kanban block has errors.",
		});
	});

	it("applies inheritNoteTags through board snapshots for filters and column placement", async () => {
		const h = harness([
			{
				path: "boards/Hass.md",
				board: { columns: ["Todo" as never], inheritNoteTags: true },
			},
			{
				path: "boards/sensors.md",
				content: "---\ntags: [hass, todo]\n---\n- [ ] Check sensor\n- [ ] Ignored -#hass",
			},
		]);
		const controller = h.mount("board: Hass\nfilter: tag:hass");
		await flush();
		expect(cellTasks(h.last(), "column-todo")).toEqual(["Check sensor"]);
		controller.stop();
	});

	it("re-buckets relative-date columns at local midnight without a file change (SPEC 0074)", async () => {
		// 23:30 local time (already next day in UTC west of Greenwich) must still evaluate on Dec 17 local.
		const lateEvening = new Date(2026, 11, 17, 23, 30, 0);
		vi.setSystemTime(lateEvening);
		const h = harness([
			{
				path: "boards/Dates.md",
				board: {
					propertySchema: "tasks" as never,
					columns: [
						{ id: "col-overdue" as never, label: "Overdue", matchMode: "date", matchTags: [], matchDateProperty: "due", matchDateRule: { maxDays: -1 } },
						{ id: "col-today" as never, label: "Today", matchMode: "date", matchTags: [], matchDateProperty: "due", matchDateRule: { minDays: 0, maxDays: 0 } },
						{ id: "col-tomorrow" as never, label: "Tomorrow", matchMode: "date", matchTags: [], matchDateProperty: "due", matchDateRule: { minDays: 1, maxDays: 1 } },
					],
				},
			},
			{
				path: "boards/tasks.md",
				content: "- [ ] Dec 17 task 📅 2026-12-17\n- [ ] Dec 18 task 📅 2026-12-18",
			},
		], lateEvening);

		const controller = h.mount("board: Dates");
		await flush();
		expect(cellTasks(h.last(), "col-overdue")).toEqual([]);
		expect(cellTasks(h.last(), "col-today")).toEqual(["Dec 17 task 📅 2026-12-17"]);
		expect(cellTasks(h.last(), "col-tomorrow")).toEqual(["Dec 18 task 📅 2026-12-18"]);

		// Cross local midnight into Dec 18: Dec 17 becomes Overdue and Dec 18 becomes Today.
		const afterMidnight = new Date(2026, 11, 18, 0, 0, 2);
		h.setNow(afterMidnight);
		vi.setSystemTime(afterMidnight);
		await vi.advanceTimersByTimeAsync(31 * 60 * 1_000);
		expect(cellTasks(h.last(), "col-overdue")).toEqual(["Dec 17 task 📅 2026-12-17"]);
		expect(cellTasks(h.last(), "col-today")).toEqual(["Dec 18 task 📅 2026-12-18"]);
		expect(cellTasks(h.last(), "col-tomorrow")).toEqual([]);
		controller.stop();
	});
});
