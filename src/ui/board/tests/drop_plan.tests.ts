import { describe, expect, it, vi } from "vitest";
import { deriveCollapsedGroupDropPlan, deriveDropPlan, executeDropPlan } from "../drop_plan";
import type { DraggingData } from "../../dnd/store";
import type { AxisBucket, PrimaryBucketId, SecondaryBucketId } from "../board_matrix";
import type { GroupSource } from "../../tasks/task_grouping";

const COLUMN = "in-progress" as PrimaryBucketId;
const OTHER_COLUMN = "review" as PrimaryBucketId;

function dragging(overrides: Partial<DraggingData> = {}): DraggingData {
	return {
		fromColumn: COLUMN,
		fromSecondaryId: "lane-a",
		draggedTaskIds: ["task-1"],
		taskSecondaryIds: { "task-1": "lane-a" },
		...overrides,
	};
}

function derive({
	drag = dragging(),
	column = COLUMN,
	secondaryId = "lane-b",
	bucketMeta = undefined,
	fileGroupTargetFilePath = null,
	canWriteProperties = true,
}: {
	drag?: DraggingData | null;
	column?: PrimaryBucketId;
	secondaryId?: SecondaryBucketId;
	bucketMeta?: AxisBucket<SecondaryBucketId>["meta"];
	fileGroupTargetFilePath?: string | null;
	canWriteProperties?: boolean;
} = {}) {
	return deriveDropPlan({
		dragging: drag,
		column,
		secondaryId,
		bucketMeta,
		fileGroupTargetFilePath,
		canWriteProperties,
	});
}

describe("deriveDropPlan", () => {
	it("returns null when nothing is being dragged", () => {
		expect(derive({ drag: null })).toBeNull();
	});

	it("returns null for a column the dragged card refuses (SPEC 0070)", () => {
		const drag = dragging({ refusedColumns: [OTHER_COLUMN] });
		expect(derive({ drag, column: OTHER_COLUMN, secondaryId: "lane-a" })).toBeNull();
		expect(derive({ drag: dragging({ refusedColumns: ["todo"] }), column: OTHER_COLUMN, secondaryId: "lane-a" })).not.toBeNull();
	});

	it("returns null for a drop on the task's own cell", () => {
		expect(derive({ column: COLUMN, secondaryId: "lane-a" })).toBeNull();
	});

	it("plans a column change for a same-lane drop on another column", () => {
		expect(derive({ column: OTHER_COLUMN, secondaryId: "lane-a" })).toEqual({
			kind: "column-only",
			changeColumn: true,
		});
	});

	describe("file lanes", () => {
		const meta = { source: { kind: "file" } as const, value: "b.md" };

		it("plans a file move for a cross-lane drop", () => {
			expect(
				derive({ bucketMeta: meta, fileGroupTargetFilePath: "b.md" }),
			).toEqual({ kind: "move-to-file", targetFilePath: "b.md", changeColumn: false });
		});

		it("plans a file move for a same-lane drop when the selection spans files", () => {
			const drag = dragging({
				fromSecondaryId: "lane-b",
				draggedTaskIds: ["task-1", "task-2"],
				taskSecondaryIds: { "task-1": "b.md", "task-2": "a.md" },
			});
			expect(
				derive({ drag, secondaryId: "lane-b", bucketMeta: meta, fileGroupTargetFilePath: "b.md" }),
			).toEqual({ kind: "move-to-file", targetFilePath: "b.md", changeColumn: false });
		});

		it("rejects a cross-lane drop when the lane's file is unresolved", () => {
			expect(
				derive({ bucketMeta: meta, fileGroupTargetFilePath: null }),
			).toBeNull();
		});

		it("still plans a column change within the lane when the file is unresolved", () => {
			expect(
				derive({
					column: OTHER_COLUMN,
					secondaryId: "lane-a",
					bucketMeta: meta,
					fileGroupTargetFilePath: null,
				}),
			).toEqual({ kind: "column-only", changeColumn: true });
		});
	});

	describe("folder lanes", () => {
		const meta = { source: { kind: "folder" } as const, value: "Projects/Alpha" };

		it("plans a column-only change for a cross-lane drop, never moving files", () => {
			expect(
				derive({ column: OTHER_COLUMN, bucketMeta: meta }),
			).toEqual({ kind: "column-only", changeColumn: true });
		});

		it("rejects a cross-lane, same-column drop since there is nothing to change", () => {
			expect(derive({ bucketMeta: meta })).toBeNull();
		});

		it("still plans a column change for a same-lane drop", () => {
			expect(
				derive({ column: OTHER_COLUMN, secondaryId: "lane-a", bucketMeta: meta }),
			).toEqual({ kind: "column-only", changeColumn: true });
		});
	});

	describe("tag lanes", () => {
		const source: GroupSource = {
			kind: "tag-prefix",
			prefix: "sprint-",
			includeTags: ["sprint-1"],
		};

		it("plans a tag swap for a cross-lane drop, without a column change", () => {
			expect(
				derive({ bucketMeta: { source, value: "sprint-1" } }),
			).toEqual({
				kind: "set-tag",
				tag: "sprint-1",
				prefix: "sprint-",
				includeTags: ["sprint-1"],
				changeColumn: false,
			});
		});

		it("plans a tag removal for a drop on the unassigned lane", () => {
			expect(
				derive({ bucketMeta: { source, value: null } }),
			).toMatchObject({ kind: "set-tag", tag: null });
		});

		it("includes the column change for a diagonal drop", () => {
			expect(
				derive({ column: OTHER_COLUMN, bucketMeta: { source, value: "sprint-1" } }),
			).toMatchObject({ kind: "set-tag", changeColumn: true });
		});
	});

	describe("property lanes", () => {
		const dueSource = { kind: "property", key: "due" } as const;
		const dueDate = new Date(Date.UTC(2026, 6, 3));

		it("plans a property write when grouped by due date (issue #157)", () => {
			expect(
				derive({ bucketMeta: { source: dueSource, value: dueDate } }),
			).toEqual({
				kind: "set-property",
				key: "due",
				value: dueDate,
				changeColumn: false,
			});
		});

		it("plans a property removal for a drop on the unassigned lane", () => {
			expect(
				derive({ bucketMeta: { source: dueSource, value: null } }),
			).toMatchObject({ kind: "set-property", key: "due", value: null });
		});

		it("rejects lanes for properties without a writer, even across columns", () => {
			expect(
				derive({
					column: OTHER_COLUMN,
					bucketMeta: { source: { kind: "property", key: "created" }, value: dueDate },
				}),
			).toBeNull();
		});

		it("rejects property lanes when the schema has no write adapter", () => {
			expect(
				derive({
					bucketMeta: { source: dueSource, value: dueDate },
					canWriteProperties: false,
				}),
			).toBeNull();
		});

		it("still plans a column change within the lane for unwritable properties", () => {
			expect(
				derive({
					column: OTHER_COLUMN,
					secondaryId: "lane-a",
					bucketMeta: { source: { kind: "property", key: "created" }, value: dueDate },
				}),
			).toEqual({ kind: "column-only", changeColumn: true });
		});
	});
});

describe("deriveCollapsedGroupDropPlan", () => {
	it("preserves the source column while changing a collapsed tag lane", () => {
		const source: GroupSource = { kind: "tag-prefix", prefix: "project/" };
		expect(deriveCollapsedGroupDropPlan({
			dragging: dragging(),
			secondaryId: "tag-prefix:project/:alpha",
			bucketMeta: { source, value: "project/alpha" },
			fileGroupTargetFilePath: null,
			canWriteProperties: true,
		})).toMatchObject({ kind: "set-tag", tag: "project/alpha", changeColumn: false });
	});

	it("rejects the synthetic overdue aggregate", () => {
		const source = { kind: "property", key: "due", collapsePastDates: true } as const;
		expect(deriveCollapsedGroupDropPlan({
			dragging: dragging(),
			secondaryId: "property:due:__overdue__",
			bucketMeta: { source, value: null },
			fileGroupTargetFilePath: null,
			canWriteProperties: true,
		})).toBeNull();
	});

	it("executes a group-only plan without moving the task's column", async () => {
		const taskActions = {
			updateSwimlaneTag: vi.fn(),
			moveTasksToColumn: vi.fn(),
		} as any;
		await executeDropPlan({
			plan: {
				kind: "set-tag", tag: "project/alpha", prefix: "project/", changeColumn: false,
			},
			taskActions,
			taskIds: ["task-1"],
			taskSecondaryIds: { "task-1": "tag-prefix:project/:beta" },
			targetFile: null,
			column: COLUMN,
			excludedTags: [],
		});
		expect(taskActions.updateSwimlaneTag).toHaveBeenCalledWith(
			["task-1"], "project/alpha", "project/", [], undefined, undefined,
		);
		expect(taskActions.moveTasksToColumn).not.toHaveBeenCalled();
	});

	it("targets the enclosing column for a collapsed inner cell header", () => {
		const source: GroupSource = { kind: "text", literals: ["[[Project A]]", "[[Project B]]"] };
		// Same lane in another column changes only the column.
		expect(deriveCollapsedGroupDropPlan({
			dragging: dragging({ fromColumn: COLUMN, fromSecondaryId: "lane-a" }),
			column: OTHER_COLUMN,
			secondaryId: "lane-a",
			bucketMeta: { source, value: "[[Project A]]" },
			fileGroupTargetFilePath: null,
			canWriteProperties: false,
		})).toEqual({ kind: "column-only", changeColumn: true });

		// Cross lane in another column changes both lane and column.
		expect(deriveCollapsedGroupDropPlan({
			dragging: dragging({ fromColumn: COLUMN, fromSecondaryId: "lane-a" }),
			column: OTHER_COLUMN,
			secondaryId: "unassigned",
			bucketMeta: { source, value: null },
			fileGroupTargetFilePath: null,
			canWriteProperties: false,
		})).toEqual({ kind: "set-text", literal: null, literals: source.literals, changeColumn: true });

		// Cross-lane drop onto Overdue is still rejected.
		const overdueSource = { kind: "property", key: "due", collapsePastDates: true } as const;
		expect(deriveCollapsedGroupDropPlan({
			dragging: dragging({ fromColumn: COLUMN, fromSecondaryId: "property:due:today" }),
			column: OTHER_COLUMN,
			secondaryId: "property:due:__overdue__",
			bucketMeta: { source: overdueSource, value: null },
			fileGroupTargetFilePath: null,
			canWriteProperties: true,
		})).toBeNull();
	});
});

describe("text lane drops", () => {
	const source = { kind: "text" as const, literals: ["[[Project A]]", "[[Project B]]"] };
	it("plans lane replacements, unassignment, and collapsed header drops", () => {
		const meta = { source, value: "[[Project B]]" };
		expect(derive({ bucketMeta: meta })).toEqual({ kind: "set-text", literal: "[[Project B]]", literals: source.literals, changeColumn: false });
		expect(derive({ column: OTHER_COLUMN, bucketMeta: { source, value: null } })).toEqual({ kind: "set-text", literal: null, literals: source.literals, changeColumn: true });
		expect(deriveCollapsedGroupDropPlan({ dragging: dragging(), secondaryId: "lane-b", bucketMeta: meta, fileGroupTargetFilePath: null, canWriteProperties: false })?.kind).toBe("set-text");
	});
	it("passes target column into the single swimlane write when changing columns, and omits it on lane-only moves", async () => {
		const updateSwimlaneText = vi.fn(async () => {});
		const moveTasksToColumn = vi.fn(async () => {});
		const args = { taskActions: { updateSwimlaneText, moveTasksToColumn } as never, taskIds: ["task-1"], taskSecondaryIds: {}, targetFile: null, column: COLUMN, excludedTags: [] };
		await executeDropPlan({ ...args, plan: { kind: "set-text", literal: "[[Project B]]", literals: source.literals, changeColumn: true } });
		expect(updateSwimlaneText).toHaveBeenCalledWith(["task-1"], "[[Project B]]", source.literals, COLUMN);
		expect(moveTasksToColumn).not.toHaveBeenCalled();
		updateSwimlaneText.mockClear();
		await executeDropPlan({ ...args, plan: { kind: "set-text", literal: null, literals: source.literals, changeColumn: false } });
		expect(updateSwimlaneText).toHaveBeenCalledWith(["task-1"], null, source.literals, undefined);
		expect(moveTasksToColumn).not.toHaveBeenCalled();
	});
});
