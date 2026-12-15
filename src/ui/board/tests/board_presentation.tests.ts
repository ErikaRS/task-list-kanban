import { describe, expect, it } from "vitest";
import {
	boardPresentationSettingsKey,
	boardTaskCountLabel,
	boardSectionKey,
	toggleBoardSectionCollapse,
	presentBoard,
	resolveBoardFilter,
} from "../board_presentation";
import { defaultSettings, VisibilityOption, type SettingValues } from "../../settings/settings_store";
import { createNameModeColumns, parseTask } from "../../tasks/tests/task_test_helpers";
import { listCellKey } from "../list_layout";
import type { Task } from "../../tasks/task";

const today = new Date(Date.UTC(2026, 10, 23));
const columns = createNameModeColumns(["Doing"]);

function task(line: string, rowIndex: number): Task {
	return parseTask(line, { columns, rowIndex, path: "tasks.md" });
}

function settings(overrides: Partial<SettingValues> = {}): SettingValues {
	return { ...defaultSettings, columns, ...overrides };
}

function primaryIds(tasks: Task[], overrides: Partial<SettingValues>, queryText = "") {
	return presentBoard({
		tasks,
		settings: settings(overrides),
		filter: resolveBoardFilter(queryText, []),
		today,
	}).matrix.primaryAxis.map((bucket) => bucket.id);
}

describe("presentBoard", () => {
	const doing = task("- [ ] Write #doing #urgent", 0);
	const loose = task("- [ ] Loose idea", 1);
	const shipped = task("- [x] Shipped #doing", 2);
	const all = [doing, loose, shipped];

	it("shows nothing for a query that fails to parse", () => {
		const filter = resolveBoardFilter("(foo OR", []);
		expect(filter.error).toBeTruthy();
		expect(filter.isFiltered).toBe(true);

		const presentation = presentBoard({ tasks: all, settings: settings(), filter, today });
		expect(presentation.filteredTasks).toEqual([]);
	});

	it("decides auto column visibility from the filtered tasks", () => {
		const auto = { uncategorizedVisibility: VisibilityOption.Auto, doneVisibility: VisibilityOption.Auto };

		expect(primaryIds(all, auto)).toEqual(["uncategorised", "doing", "done"]);
		// The filter hides the only uncategorized and done cards, so their
		// auto-visible columns go with them.
		expect(primaryIds(all, auto, "#urgent")).toEqual(["doing"]);
	});

	it("uses the saved collapsed columns unless the caller supplies its own", () => {
		const collapsed = settings({ collapsedColumns: ["doing"] });
		const filter = resolveBoardFilter("", []);
		const collapsedIds = (collapsedColumns?: string[]) =>
			presentBoard({ tasks: all, settings: collapsed, filter, collapsedColumns, today })
				.matrix.primaryAxis.filter((bucket) => bucket.collapsed)
				.map((bucket) => bucket.id);

		expect(collapsedIds()).toEqual(["doing"]);
		expect(collapsedIds(["done"])).toEqual(["done"]);
	});
});

describe("boardTaskCountLabel", () => {
	const open = task("- [ ] Open #doing", 0);
	const done = task("- [x] Done", 1);

	it("counts only open tasks against the unfiltered total", () => {
		expect(boardTaskCountLabel([open, done], [open, done], false, false)).toBe("Total: 1 tasks");
		expect(boardTaskCountLabel([open, done], [], true, false)).toBe("0 of 1 tasks");
	});

	it("marks the count as active-only when the archive column shows", () => {
		expect(boardTaskCountLabel([open], [open], false, true)).toBe("Total: 1 tasks (active)");
	});
});

// SPEC 0065: these cases own automatic fold decisions. Renderer tests only
// need to cover consuming a cell fold and dispatching the expansion action.
describe("empty section collapse", () => {
	const work = task("- [ ] Write #doing #project/work", 0);
	const groupSource = { kind: "tag-prefix" as const, prefix: "project/", includeTags: ["project/work", "project/home"] };
	const workId = "tag-prefix:project/:project/work";
	const homeId = "tag-prefix:project/:project/home";
	const config = settings({ collapseEmptySections: true, groupSource });
	const render = (tasks: Task[], overrides: Partial<SettingValues> = {}, query = "", foldsReady = true) =>
		presentBoard({ tasks, settings: { ...config, ...overrides }, filter: resolveBoardFilter(query, []), foldsReady, today });

	it("folds empty axes and cells after filtering, then opens them when tasks return", () => {
		const populated = render([work]);
		expect(populated.matrix.primaryAxis.find(b => b.id === "doing")?.collapsed).toBe(false);
		expect(populated.matrix.secondaryAxis.find(b => b.id === workId)?.collapsed).toBe(false);
		expect(populated.matrix.secondaryAxis.find(b => b.id === homeId)?.collapsed).toBe(true);
		expect(populated.matrix.cells.doing?.[homeId]?.collapsed).toBe(true);
		expect(populated.matrix.cells.doing?.[workId]?.collapsed).toBe(false);
		const filtered = render([work], {}, "#missing");
		expect(filtered.matrix.primaryAxis.every(b => b.collapsed)).toBe(true);
		expect(filtered.matrix.secondaryAxis.every(b => b.collapsed)).toBe(true);
		expect(render([work]).matrix.primaryAxis.find(b => b.id === "doing")?.collapsed).toBe(false);
	});

	it("leaves old boards and the synthetic ungrouped lane expanded", () => {
		expect(render([], { collapseEmptySections: undefined }).matrix.primaryAxis.every(b => !b.collapsed)).toBe(true);
		const ungrouped = render([], { groupSource: { kind: "none" } });
		expect(ungrouped.matrix.secondaryAxis[0]?.collapsed).toBe(false);
		// Special-column visibility still decides whether the header exists.
		expect(ungrouped.matrix.primaryAxis.map(b => b.id)).toEqual(["doing", "done"]);
	});

	it("counts tasks in manually folded groups and preserves explicit column folds", () => {
		const folded = render([work], { collapsedGroups: [workId] });
		expect(folded.matrix.primaryAxis.find(b => b.id === "doing")?.collapsed).toBe(false);
		expect(folded.matrix.cells.doing?.[workId]?.tasks).toEqual([work]);
		const manual = render([work], { collapsedColumns: ["doing"] });
		expect(manual.matrix.primaryAxis.find(b => b.id === "doing")?.collapsed).toBe(true);
	});

	it.each([
		["column", "doing", "collapsedColumns"],
		["group", workId, "collapsedGroups"],
		["cell", listCellKey(workId, columns[0]!.id), "collapsedCells"],
	] as const)("persists only exceptions and expires them on matching defaults (%s)", (kind, id, field) => {
		const folded = (result: ReturnType<typeof render>) => kind === "column"
			? result.matrix.primaryAxis.find(b => b.id === id)?.collapsed
			: kind === "group" ? result.matrix.secondaryAxis.find(b => b.id === id)?.collapsed
			: result.matrix.cells.doing?.[workId]?.collapsed;

		// Expanded + empty is an exception, so reopening preserves it.
		const expanded = toggleBoardSectionCollapse(config, kind, id, true, true);
		expect(expanded.expandedSections).toEqual([boardSectionKey(kind, id)]);
		expect(expanded[field]).toEqual([]);
		expect(folded(render([], expanded))).toBe(false);
		// Task arrival makes the exception redundant. It must not come back
		// after the area empties again, including after settings are reloaded.
		const populated = render([work], expanded);
		expect(populated.foldState.expandedSections).toEqual([]);
		expect(folded(populated)).toBe(false);
		expect(folded(render([], populated.foldState))).toBe(true);

		// Folded + populated survives task additions and reopening.
		const manual = toggleBoardSectionCollapse(config, kind, id, false, false);
		expect(manual[field]).toEqual([id]);
		expect(folded(render([work, task("- [ ] More #doing #project/work", 1)], manual))).toBe(true);
		// Becoming empty resets that exception; the next task unfolds it.
		const empty = render([], manual);
		expect(empty.foldState[field]).toEqual([]);
		expect(folded(empty)).toBe(true);
		expect(folded(render([work], empty.foldState))).toBe(false);

		// Clicking back to either default removes the exception immediately.
		const normalEmpty = toggleBoardSectionCollapse({ ...config, ...expanded }, kind, id, false, true);
		expect(normalEmpty.expandedSections).toEqual([]);
		expect(normalEmpty[field]).toEqual([]);
		const normalPopulated = toggleBoardSectionCollapse({ ...config, ...manual }, kind, id, true, false);
		expect(normalPopulated.expandedSections).toEqual([]);
		expect(normalPopulated[field]).toEqual([]);
	});

	it("does not discard exceptions while indexing or when a filter fails to parse", () => {
		const overrides = { collapsedColumns: ["doing"], expandedSections: [boardSectionKey("group", homeId)] };
		const loading = render([], overrides, "", false);
		expect(loading.foldState.collapsedColumns).toEqual(["doing"]);
		expect(render([work], overrides, "(foo OR").foldState.collapsedColumns).toEqual(["doing"]);
		expect(render([work], overrides).foldState.collapsedColumns).toEqual(["doing"]);
		expect(render([], overrides).foldState.collapsedColumns).toEqual([]);
	});

	it("expires exceptions on valid filter transitions and retains absent sections", () => {
		const filtered = render([work], { collapsedColumns: ["doing"], collapsedGroups: ["absent-group"] }, "#missing");
		expect(filtered.foldState.collapsedColumns).toEqual([]);
		expect(filtered.foldState.collapsedGroups).toEqual(["absent-group"]);
		expect(render([work], filtered.foldState).matrix.primaryAxis.find(b => b.id === "doing")?.collapsed).toBe(false);
	});

	it("expires folds when dynamic groups disappear and when an empty bookend hides itself", () => {
		const cell = listCellKey("file:tasks.md", columns[0]!.id);
		const result = render([], { groupSource: { kind: "file" }, collapsedGroups: ["file:tasks.md"], collapsedCells: [cell, listCellKey("file:tasks.md", "uncategorised")],
			collapsedColumns: ["uncategorised"], uncategorizedVisibility: VisibilityOption.Auto });
		expect(result.foldState.collapsedGroups).toEqual([]);
		expect(result.foldState.collapsedCells).toEqual([]);
		expect(result.foldState.collapsedColumns).toEqual([]);
	});

	it("keeps manual folding with automatic collapse off and drops redundant expansions", () => {
		const result = render([], { collapseEmptySections: false, collapsedColumns: ["doing"], expandedSections: [boardSectionKey("column", "done")] });
		expect(result.matrix.primaryAxis.find(b => b.id === "doing")?.collapsed).toBe(true);
		expect(result.foldState.collapsedColumns).toEqual(["doing"]);
		expect(result.foldState.expandedSections).toEqual([]);
	});

	it("presentation key ignores display-only settings and tracks presentation settings", () => {
		const baseKey = boardPresentationSettingsKey(defaultSettings);
		const displayChanged: SettingValues = {
			...defaultSettings,
			columnWidth: 480,
			columnSizing: "fill",
			intent: "Focus on Q4",
			showFilepath: false,
			cardActionMode: "select",
		};
		expect(boardPresentationSettingsKey(displayChanged)).toBe(baseKey);

		expect(boardPresentationSettingsKey({ ...defaultSettings, sortDirection: "desc" })).not.toBe(baseKey);
		expect(boardPresentationSettingsKey(defaultSettings, ["doing"])).not.toBe(baseKey);
	});
});
