import { describe, expect, it } from "vitest";
import type { BoardMatrix } from "../board_matrix";
import {
	deriveListHierarchyMode,
	formatListTaskCount,
	getListCellTaskCount,
	getPrimaryBucketTasks,
	getSecondaryBucketTasks,
	hasVisibleListGroupHeaders,
	listCellKey,
	resolveListCellFold,
	shouldEmbedUseListRenderer,
	shouldUseListRenderer,
} from "../list_layout";

const task = (id: string) => ({ id }) as any;

function matrix(options: { defaultGroup?: boolean } = {}): BoardMatrix {
	const defaultGroup = options.defaultGroup ?? false;
	return {
		// This is deliberately BTT order. Mobile must not reverse it again.
		primaryAxis: [
			{ id: "done", label: "Done", kind: "column", collapsed: false },
			{ id: "todo" as any, label: "Todo", kind: "column", collapsed: false },
		],
		secondaryAxis: [
			{ id: "project-a", label: "Project A", kind: "group", collapsed: false, meta: { isDefault: defaultGroup } },
			{ id: "project-b", label: "Project B", kind: "group", collapsed: false },
		],
		cells: {
			done: {
				"project-a": { primaryId: "done", secondaryId: "project-a", tasks: [task("done-a")], isEmpty: false },
				"project-b": { primaryId: "done", secondaryId: "project-b", tasks: [], isEmpty: true },
			},
			todo: {
				"project-a": { primaryId: "todo" as any, secondaryId: "project-a", tasks: [task("todo-a"), task("todo-a-2")], isEmpty: false },
				"project-b": { primaryId: "todo" as any, secondaryId: "project-b", tasks: [task("todo-b")], isEmpty: false },
			},
		},
	};
}

describe("list renderer selection (SPEC 0055)", () => {
	it("always lists on mobile and lists on desktop only for the list layout", () => {
		expect(shouldUseListRenderer(true, "table")).toBe(true);
		expect(shouldUseListRenderer(true, undefined)).toBe(true);
		expect(shouldUseListRenderer(false, "list")).toBe(true);
		expect(shouldUseListRenderer(false, "table")).toBe(false);
		expect(shouldUseListRenderer(false, undefined)).toBe(false);
	});

	it("lets an embed force a layout, and lists automatically when narrow (SPEC 0057)", () => {
		expect(shouldEmbedUseListRenderer(true, "list", "table", 900)).toBe(false);
		expect(shouldEmbedUseListRenderer(false, "table", "list", 900)).toBe(true);
		expect(shouldEmbedUseListRenderer(false, "list", "auto", 900)).toBe(true);
		expect(shouldEmbedUseListRenderer(false, "table", "auto", 900)).toBe(false);
		expect(shouldEmbedUseListRenderer(false, "table", "auto", 400)).toBe(true);
		// Not yet measured: don't flash List on a wide pane.
		expect(shouldEmbedUseListRenderer(false, "table", "auto", 0)).toBe(false);
	});
});

describe("list cell folds (SPEC 0055)", () => {
	const folds = { columnCollapsed: true, groupCollapsed: true, cellCollapsed: false };

	it("folds the outer axis board-wide and ignores the inner axis's board-wide fold", () => {
		expect(resolveListCellFold("column-dominant", { ...folds, columnCollapsed: false }))
			.toEqual({ outerCollapsed: false, cellCollapsed: false });
		expect(resolveListCellFold("group-dominant", { ...folds, groupCollapsed: false }))
			.toEqual({ outerCollapsed: false, cellCollapsed: false });
		expect(resolveListCellFold("group-dominant", { ...folds, cellCollapsed: true }))
			.toEqual({ outerCollapsed: true, cellCollapsed: true });
	});

	it("keys cells by group and column without separator collisions", () => {
		expect(listCellKey("a::b", "c" as any)).not.toBe(listCellKey("a", "b::c" as any));
		expect(listCellKey("g", "c" as any)).not.toBe(listCellKey("c", "g" as any));
	});
});

describe("mobile board hierarchy", () => {
	it("uses group dominance only for vertical flow with a real grouping", () => {
		const grouped = matrix();
		expect(deriveListHierarchyMode(grouped, false)).toBe("column-dominant");
		expect(deriveListHierarchyMode(grouped, true)).toBe("group-dominant");
	});

	it("hides the default ungrouped bucket even in vertical flow", () => {
		const ungrouped = matrix({ defaultGroup: true });
		ungrouped.secondaryAxis.splice(1);
		delete ungrouped.cells.done!["project-b"];
		delete ungrouped.cells.todo!["project-b"];

		expect(hasVisibleListGroupHeaders(ungrouped)).toBe(false);
		expect(deriveListHierarchyMode(ungrouped, true)).toBe("column-dominant");
	});

	it("keeps a single explicit grouping bucket visible", () => {
		const grouped = matrix();
		grouped.secondaryAxis.splice(1);
		delete grouped.cells.done!["project-b"];
		delete grouped.cells.todo!["project-b"];

		expect(hasVisibleListGroupHeaders(grouped)).toBe(true);
		expect(deriveListHierarchyMode(grouped, true)).toBe("group-dominant");
	});

	it("keeps a single default bucket visible when it belongs to an active grouping", () => {
		const grouped = matrix({ defaultGroup: true });
		grouped.secondaryAxis.splice(1);
		delete grouped.cells.done!["project-b"];
		delete grouped.cells.todo!["project-b"];
		grouped.secondaryAxis[0]!.meta!.source = { kind: "property", key: "due" };

		expect(hasVisibleListGroupHeaders(grouped)).toBe(true);
		expect(deriveListHierarchyMode(grouped, true)).toBe("group-dominant");
	});

	it("derives outer and cell counts from exact visible matrix buckets", () => {
		const grouped = matrix();
		expect(getPrimaryBucketTasks(grouped, "done")).toHaveLength(1);
		expect(getPrimaryBucketTasks(grouped, "todo" as any)).toHaveLength(3);
		expect(getSecondaryBucketTasks(grouped, "project-a")).toHaveLength(3);
		expect(getSecondaryBucketTasks(grouped, "project-b")).toHaveLength(1);
		expect(getListCellTaskCount(grouped, "done", "project-a")).toBe(1);
		expect(getListCellTaskCount(grouped, "todo" as any, "project-a")).toBe(2);
		expect(getListCellTaskCount(grouped, "done", "project-b")).toBe(0);
		expect(formatListTaskCount(1)).toBe("1 task");
		expect(formatListTaskCount(3)).toBe("3 tasks");
	});
});
