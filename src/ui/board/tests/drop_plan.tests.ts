import { headingDestinationKey } from "../../../parsing/headings";
import { describe, expect, it, vi } from "vitest";
import { deriveCollapsedGroupDropPlan, deriveDropPlan, executeDropPlan } from "../drop_plan";
import type { DraggingData } from "../../dnd/store";
import type { AxisBucket, PrimaryBucketId, SecondaryBucketId } from "../board_matrix";
import type { GroupSource } from "../../tasks/task_grouping";
import type { ColumnDefinition, ColumnTag } from "../../columns/columns";
import { PropertySchemaOption } from "../../../parsing/properties";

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
	columnDefinitions = [],
	columnTargetFilePath = undefined,
}: {
	drag?: DraggingData | null;
	column?: PrimaryBucketId;
	secondaryId?: SecondaryBucketId;
	bucketMeta?: AxisBucket<SecondaryBucketId>["meta"];
	fileGroupTargetFilePath?: string | null;
	canWriteProperties?: boolean;
	columnDefinitions?: readonly ColumnDefinition[];
	columnTargetFilePath?: string | null;
} = {}) {
	return deriveDropPlan({
		dragging: drag,
		column,
		secondaryId,
		bucketMeta,
		fileGroupTargetFilePath,
		canWriteProperties,
		columnDefinitions,
		columnTargetFilePath,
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

describe("file columns and same-axis conflict rules (SPEC 0073)", () => {
	const inboxCol: ColumnDefinition = { id: "col-inbox" as ColumnTag, label: "Inbox", matchMode: "file", matchTags: [], matchFile: "Inbox.md" };
	const nextCol: ColumnDefinition = { id: "col-next" as ColumnTag, label: "Next", matchMode: "file", matchTags: [], matchFile: "Next.md" };
	const doingCol: ColumnDefinition = { id: "col-doing" as ColumnTag, label: "Doing", matchMode: "name", matchTags: [] };
	const fileColumns = [inboxCol, nextCol, doingCol];
	const fileSource: GroupSource = { kind: "file" };

	it("refuses drops onto a file column whose target file is missing or out of scope", () => {
		expect(
			derive({
				drag: dragging({ fromColumn: inboxCol.id, fromSecondaryId: "__default__" }),
				column: nextCol.id,
				secondaryId: "__default__",
				columnDefinitions: fileColumns,
				columnTargetFilePath: null,
			}),
		).toBeNull();
		expect(
			derive({
				drag: dragging({ fromColumn: inboxCol.id, fromSecondaryId: "__default__" }),
				column: nextCol.id,
				secondaryId: "__default__",
				columnDefinitions: fileColumns,
				columnTargetFilePath: "Next.md",
			}),
		).toEqual({ kind: "column-only", changeColumn: true });
	});

	it("refuses dropping from a file column onto Uncategorized unless moving to an unclaimed file lane", () => {
		expect(
			derive({
				drag: dragging({ fromColumn: inboxCol.id, fromSecondaryId: "__default__" }),
				column: "uncategorised",
				secondaryId: "__default__",
				columnDefinitions: fileColumns,
			}),
		).toBeNull();

		// Moving to an unclaimed file lane while targeting Uncategorized succeeds.
		expect(
			derive({
				drag: dragging({ fromColumn: inboxCol.id, fromSecondaryId: "file:Inbox.md" }),
				column: "uncategorised",
				secondaryId: "file:Other.md",
				bucketMeta: { source: fileSource, value: "Other.md" },
				fileGroupTargetFilePath: "Other.md",
				columnDefinitions: fileColumns,
			}),
		).toEqual({ kind: "move-to-file", targetFilePath: "Other.md", changeColumn: true });

		// Moving to a file lane claimed by another file column while targeting Uncategorized is refused.
		expect(
			derive({
				drag: dragging({ fromColumn: inboxCol.id, fromSecondaryId: "file:Inbox.md" }),
				column: "uncategorised",
				secondaryId: "file:Next.md",
				bucketMeta: { source: fileSource, value: "Next.md" },
				fileGroupTargetFilePath: "Next.md",
				columnDefinitions: fileColumns,
			}),
		).toBeNull();
	});

	it("enforces column-wins and refuses conflicting cross-lane drops for file × file", () => {
		const dragFromInbox = dragging({
			fromColumn: inboxCol.id,
			fromSecondaryId: "file:Inbox.md",
			taskSecondaryIds: { "task-1": "Inbox.md" },
		});

		// Cross-lane drop within the same file column → refused.
		expect(
			derive({
				drag: dragFromInbox,
				column: inboxCol.id,
				secondaryId: "file:Next.md",
				bucketMeta: { source: fileSource, value: "Next.md" },
				fileGroupTargetFilePath: "Next.md",
				columnDefinitions: fileColumns,
			}),
		).toBeNull();

		// Cross-lane drop onto another file column with disagreeing lane → refused.
		expect(
			derive({
				drag: dragFromInbox,
				column: nextCol.id,
				secondaryId: "file:Other.md",
				bucketMeta: { source: fileSource, value: "Other.md" },
				fileGroupTargetFilePath: "Other.md",
				columnDefinitions: fileColumns,
			}),
		).toBeNull();

		// Collapsed outer group header for a disagreeing file lane → refused.
		expect(
			deriveCollapsedGroupDropPlan({
				dragging: dragFromInbox,
				secondaryId: "file:Next.md",
				bucketMeta: { source: fileSource, value: "Next.md" },
				fileGroupTargetFilePath: "Next.md",
				canWriteProperties: false,
				columnDefinitions: fileColumns,
			}),
		).toBeNull();

		// Matching cross-lane drop onto (Next col, Next.md lane) → accepted.
		expect(
			derive({
				drag: dragFromInbox,
				column: nextCol.id,
				secondaryId: "file:Next.md",
				bucketMeta: { source: fileSource, value: "Next.md" },
				fileGroupTargetFilePath: "Next.md",
				columnDefinitions: fileColumns,
			}),
		).toEqual({ kind: "move-to-file", targetFilePath: "Next.md", changeColumn: true });

		// Same-lane drop into another file column (e.g. when Next.md is empty) → column wins.
		expect(
			derive({
				drag: dragFromInbox,
				column: nextCol.id,
				secondaryId: "file:Inbox.md",
				bucketMeta: { source: fileSource, value: "Inbox.md" },
				fileGroupTargetFilePath: "Inbox.md",
				columnDefinitions: fileColumns,
			}),
		).toEqual({ kind: "column-only", changeColumn: true });

		// Cross-lane drop onto Done still works.
		expect(
			derive({
				drag: dragFromInbox,
				column: "done",
				secondaryId: "file:Other.md",
				bucketMeta: { source: fileSource, value: "Other.md" },
				fileGroupTargetFilePath: "Other.md",
				columnDefinitions: fileColumns,
			}),
		).toEqual({ kind: "move-to-file", targetFilePath: "Other.md", changeColumn: true });
	});

	it("enforces column-wins and refuses conflicting cross-lane drops for priority × priority", () => {
		const highCol: ColumnDefinition = {
			id: "col-high" as ColumnTag,
			label: "High",
			matchMode: "priority",
			matchTags: [],
			matchPriority: "high",
			matchPropertySchema: PropertySchemaOption.TasksPlugin,
		};
		const lowCol: ColumnDefinition = {
			id: "col-low" as ColumnTag,
			label: "Low",
			matchMode: "priority",
			matchTags: [],
			matchPriority: "low",
			matchPropertySchema: PropertySchemaOption.TasksPlugin,
		};
		const priorityCols = [highCol, lowCol];
		const prioritySource: GroupSource = { kind: "property", key: "priority" };
		const dragFromHigh = dragging({ fromColumn: highCol.id, fromSecondaryId: "property:priority:number:4" });

		// Cross-lane within same column → refused.
		expect(
			derive({
				drag: dragFromHigh,
				column: highCol.id,
				secondaryId: "property:priority:number:2",
				bucketMeta: { source: prioritySource, value: 2 },
				columnDefinitions: priorityCols,
			}),
		).toBeNull();

		// Cross-lane into different column with disagreeing lane (medium vs low) → refused.
		expect(
			derive({
				drag: dragFromHigh,
				column: lowCol.id,
				secondaryId: "property:priority:number:3",
				bucketMeta: { source: prioritySource, value: 3 },
				columnDefinitions: priorityCols,
			}),
		).toBeNull();

		// Collapsed outer group header for disagreeing priority lane → refused.
		expect(
			deriveCollapsedGroupDropPlan({
				dragging: dragFromHigh,
				secondaryId: "property:priority:number:2",
				bucketMeta: { source: prioritySource, value: 2 },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: priorityCols,
			}),
		).toBeNull();

		// Matching cross-lane drop onto (Low col, Low lane) → accepted.
		expect(
			derive({
				drag: dragFromHigh,
				column: lowCol.id,
				secondaryId: "property:priority:number:2",
				bucketMeta: { source: prioritySource, value: 2 },
				columnDefinitions: priorityCols,
			}),
		).toEqual({ kind: "column-only", changeColumn: true });

		// Same-lane drop into another priority column → column wins.
		expect(
			derive({
				drag: dragFromHigh,
				column: lowCol.id,
				secondaryId: "property:priority:number:4",
				bucketMeta: { source: prioritySource, value: 4 },
				columnDefinitions: priorityCols,
			}),
		).toEqual({ kind: "column-only", changeColumn: true });
	});

	it("enforces column-wins and refuses conflicting cross-lane drops for status × status", () => {
		const todoCol: ColumnDefinition = { id: "col-todo" as ColumnTag, label: "Todo", matchMode: "status", matchTags: [], matchStatus: " " };
		const doingStatusCol: ColumnDefinition = { id: "col-started" as ColumnTag, label: "Started", matchMode: "status", matchTags: [], matchStatus: "/" };
		const statusCols = [todoCol, doingStatusCol];
		const statusSource: GroupSource = { kind: "property", key: "status" };
		const dragFromTodo = dragging({ fromColumn: todoCol.id, fromSecondaryId: "property:status:string: " });

		// Cross-lane within same status column → refused.
		expect(
			derive({
				drag: dragFromTodo,
				column: todoCol.id,
				secondaryId: "property:status:string:/",
				bucketMeta: { source: statusSource, value: "/" },
				columnDefinitions: statusCols,
			}),
		).toBeNull();

		// Cross-lane into different status column with disagreeing status lane → refused.
		expect(
			derive({
				drag: dragFromTodo,
				column: doingStatusCol.id,
				secondaryId: "property:status:string:?",
				bucketMeta: { source: statusSource, value: "?" },
				columnDefinitions: statusCols,
			}),
		).toBeNull();

		// Matching cross-lane drop onto (Started col, [/] lane) → accepted.
		expect(
			derive({
				drag: dragFromTodo,
				column: doingStatusCol.id,
				secondaryId: "property:status:string:/",
				bucketMeta: { source: statusSource, value: "/" },
				columnDefinitions: statusCols,
			}),
		).toEqual({ kind: "column-only", changeColumn: true });

		// Same-lane drop into another status column → column wins.
		expect(
			derive({
				drag: dragFromTodo,
				column: doingStatusCol.id,
				secondaryId: "property:status:string: ",
				bucketMeta: { source: statusSource, value: " " },
				columnDefinitions: statusCols,
			}),
		).toEqual({ kind: "column-only", changeColumn: true });
	});

	it("enforces schema guard and date × date drop rules for relative-date columns (SPEC 0074)", () => {
		const today = new Date(Date.UTC(2026, 11, 17));
		const overdueCol: ColumnDefinition = {
			id: "col-overdue" as ColumnTag,
			label: "Overdue",
			matchMode: "date",
			matchTags: [],
			matchDateProperty: "due",
			matchDateRule: { maxDays: -1 },
		};
		const todayCol: ColumnDefinition = {
			id: "col-today" as ColumnTag,
			label: "Today",
			matchMode: "date",
			matchTags: [],
			matchDateProperty: "due",
			matchDateRule: { minDays: 0, maxDays: 0 },
		};
		const weekCol: ColumnDefinition = {
			id: "col-week" as ColumnTag,
			label: "Next 7 days",
			matchMode: "date",
			matchTags: [],
			matchDateProperty: "due",
			matchDateRule: { minDays: 1, maxDays: 7 },
		};
		const dateCols = [overdueCol, todayCol, weekCol];
		const dueSource: GroupSource = { kind: "property", key: "due" };
		const dragFromToday = dragging({
			fromColumn: todayCol.id,
			fromSecondaryId: `property:due:date:${today.getTime()}`,
		});

		// Without a property schema, dropping into a date column is refused.
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: weekCol.id,
				secondaryId: "__default__",
				bucketMeta: undefined,
				fileGroupTargetFilePath: null,
				canWriteProperties: false,
				columnDefinitions: dateCols,
				today,
			}),
		).toBeNull();

		// Same-lane drop into another due column → column wins.
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: weekCol.id,
				secondaryId: `property:due:date:${today.getTime()}`,
				bucketMeta: { source: dueSource, value: today },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: dateCols,
				today,
			}),
		).toEqual({ kind: "column-only", changeColumn: true });

		// Cross-lane drop into a date inside Next 7 days (+3d = Dec 20) → accepted with exact lane date.
		const dec20 = new Date(Date.UTC(2026, 11, 20));
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: weekCol.id,
				secondaryId: `property:due:date:${dec20.getTime()}`,
				bucketMeta: { source: dueSource, value: dec20 },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: dateCols,
				today,
			}),
		).toEqual({ kind: "set-property", key: "due", value: dec20, changeColumn: true });

		// Cross-lane drop into a date outside Next 7 days (+10d = Dec 27) → refused.
		const dec27 = new Date(Date.UTC(2026, 11, 27));
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: weekCol.id,
				secondaryId: `property:due:date:${dec27.getTime()}`,
				bucketMeta: { source: dueSource, value: dec27 },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: dateCols,
				today,
			}),
		).toBeNull();

		// Cross-lane drop into Overdue synthetic lane: accepted for Overdue column (writes yesterday), refused for Today.
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: overdueCol.id,
				secondaryId: "property:due:__overdue__",
				bucketMeta: { source: dueSource, value: null },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: dateCols,
				today,
			}),
		).toEqual({ kind: "column-only", changeColumn: true });
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: todayCol.id,
				secondaryId: "property:due:__overdue__",
				bucketMeta: { source: dueSource, value: null },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: dateCols,
				today,
			}),
		).toBeNull();

		// Cross-lane drop onto Uncategorized: refused for claimed date (Dec 20), allowed for unclaimed date (Dec 27).
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: "uncategorised",
				secondaryId: `property:due:date:${dec20.getTime()}`,
				bucketMeta: { source: dueSource, value: dec20 },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: dateCols,
				today,
			}),
		).toBeNull();
		expect(
			deriveDropPlan({
				dragging: dragFromToday,
				column: "uncategorised",
				secondaryId: `property:due:date:${dec27.getTime()}`,
				bucketMeta: { source: dueSource, value: dec27 },
				fileGroupTargetFilePath: null,
				canWriteProperties: true,
				columnDefinitions: dateCols,
				today,
			}),
		).toEqual({ kind: "set-property", key: "due", value: dec27, changeColumn: true });
	});
});


describe("file-qualified Header drops", () => {
	const heading = { level: 2 as const, text: "Doing" };
	const section: ColumnDefinition = { id: COLUMN as ColumnTag, label: "Doing", matchMode: "file", matchFile: "Work.md", matchHeading: heading, matchTags: [] };
	const meta = { source: { kind: "heading" as const }, value: headingDestinationKey("Work.md", heading) };
	it("uses a concrete section destination for compatible drops and refuses file/header conflicts", () => {
		const base = { bucketMeta: meta, fileGroupTargetFilePath: "Work.md", columnDefinitions: [section] };
		expect(derive(base)).toMatchObject({ kind: "move-to-heading", destination: { filePath: "Work.md", heading } });
		expect(derive({ ...base, bucketMeta: { ...meta, value: headingDestinationKey("Other.md", heading) } })).toBeNull();
		expect(derive({ ...base, bucketMeta: { ...meta, value: headingDestinationKey("Work.md", null) } })).toBeNull();
		expect(derive({ ...base, drag: dragging({ hasNestedTasks: true }) })).toBeNull();
		expect(derive({ ...base, fileGroupTargetFilePath: null })).toBeNull();
	});
	it("lets whole-file columns accept the group's section and preserves column authority for same-lane moves", () => {
		const base = { bucketMeta: meta, fileGroupTargetFilePath: "Work.md", columnDefinitions: [{ ...section, matchHeading: undefined }] };
		expect(derive(base)?.kind).toBe("move-to-heading");
		expect(derive({ ...base, secondaryId: "lane-a", column: OTHER_COLUMN })).toEqual({ kind: "column-only", changeColumn: true });
	});
	it("keeps section constraints on collapsed group headers", () => {
		expect(deriveCollapsedGroupDropPlan({ dragging: dragging(), secondaryId: "lane-b", bucketMeta: { ...meta, value: headingDestinationKey("Work.md", null) },
			fileGroupTargetFilePath: "Work.md", canWriteProperties: true, columnDefinitions: [section] })).toBeNull();
	});
});


it("moves a multi-selection to the Header group even when the dragged card already belongs there", () => {
	const heading = { level: 2 as const, text: "Doing" };
	const value = headingDestinationKey("Work.md", heading);
	const plan = derive({ drag: dragging({ draggedTaskIds: ["task-1", "task-2"], taskHeadingDestinations: { "task-1": value, "task-2": headingDestinationKey("Work.md", null) } }),
		secondaryId: "lane-a", bucketMeta: { source: { kind: "heading" }, value }, fileGroupTargetFilePath: "Work.md" });
	expect(plan).toMatchObject({ kind: "move-to-heading", destination: { filePath: "Work.md", heading } });
});
