import { describe, expect, it } from "vitest";
import { PropertySchemaOption } from "../../../parsing/properties";
import type { ColumnDefinition, ColumnTag } from "../../columns/columns";
import { archiveTransform, changeColumnTransform, replacePlacementTags, replaceStatusMarker } from "../column_change";

const columns: ColumnDefinition[] = [
	{ id: "backlog" as ColumnTag, label: "Backlog", matchMode: "name", matchTags: [] },
	{ id: "active" as ColumnTag, label: "Active", matchMode: "tags", matchTags: ["status/active", "project"] },
	{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
	{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
];

function transform(
	rawLine: string,
	fromColumn: ColumnTag | undefined,
	toColumn: ColumnTag | "uncategorised" | "done",
	overrides: Partial<Parameters<typeof changeColumnTransform>[1]> = {},
) {
	return changeColumnTransform(rawLine, {
		fromColumn,
		toColumn,
		columnDefinitions: columns,
		propertySchemaOption: PropertySchemaOption.None,
		doneStatusMarker: "x",
		...overrides,
	});
}

describe("changeColumnTransform", () => {
	it("replaces a name-column tag in place without reformatting the task", () => {
		expect(transform("  * [ ] Ship #project #backlog  ^abc", "backlog" as ColumnTag, "active" as ColumnTag))
			.toBe("  * [ ] Ship #project #status/active  ^abc");
	});

	it("preserves tags that are shared by source and destination columns", () => {
		const source: ColumnDefinition = { id: "old" as ColumnTag, label: "Old", matchMode: "tags", matchTags: ["project", "old"] };
		const destination: ColumnDefinition = { id: "new" as ColumnTag, label: "New", matchMode: "tags", matchTags: ["project", "new"] };
		expect(changeColumnTransform("- [ ] Ship #project #old #note", {
			fromColumn: source.id,
			toColumn: destination.id,
			columnDefinitions: [source, destination],
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
		})).toBe("- [ ] Ship #project #new #note");
	});

	it("appends a destination tag before a block link when no source tag exists", () => {
		expect(transform("+ [ ] Ship #note ^abc", undefined, "backlog" as ColumnTag))
			.toBe("+ [ ] Ship #note #backlog ^abc");
	});

	it("clears a status-column marker when moving to a tag column", () => {
		expect(transform("- [/] Ship #note", "doing" as ColumnTag, "backlog" as ColumnTag))
			.toBe("- [ ] Ship #note #backlog");
	});

	it("sets the target status marker without adding a tag", () => {
		expect(transform("- [ ] Ship #backlog #note", "backlog" as ColumnTag, "doing" as ColumnTag))
			.toBe("- [/] Ship #note");
	});

	it("changes priority through the Tasks writer without rebuilding the line", () => {
		expect(transform("- [ ] Ship #note ⏬ ^abc", undefined, "high" as ColumnTag, {
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
		})).toBe("- [ ] Ship #note ⏫ ^abc");
	});

	it("marks a task done and adds completion metadata before its block link", () => {
		expect(transform("- [ ] Ship #note ^abc", undefined, "done", {
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			addCompletionDate: "2026-09-07",
		})).toBe("- [x] Ship #note ✅ 2026-09-07 ^abc");
	});

	it("removes every recognised placement tag when moving to uncategorised", () => {
		expect(transform("- [ ] Ship #backlog #status/active #project #note", "backlog" as ColumnTag, "uncategorised"))
			.toBe("- [ ] Ship #note");
	});

	it("covers every custom-column mode transition without rebuilding preserved text", () => {
		const sourceRows: Record<string, string> = {
			backlog: "  + [ ] Preserve  #backlog #note ^block",
			active: "  + [ ] Preserve  #status/active #project #note ^block",
			doing: "  + [/] Preserve  #note ^block",
			high: "  + [ ] Preserve  #note ⏫ ^block",
		};

		for (const [fromColumn, rawLine] of Object.entries(sourceRows)) {
			for (const toColumn of ["backlog", "active", "doing", "high"] as const) {
				const next = transform(rawLine, fromColumn as ColumnTag, toColumn as ColumnTag, {
					propertySchemaOption: PropertySchemaOption.TasksPlugin,
				});

				// The task body, its deliberately repeated space, unrelated tag, list
				// marker, indentation, and block link are all outside column encoding.
				expect(next).toContain("  + [");
				expect(next).toContain("Preserve  ");
				expect(next).toContain("#note");
				expect(next).toContain("^block");

				if (toColumn === "backlog") {
					expect(next).toContain("[ ]");
					expect(next).toContain("#backlog");
					expect(next).not.toContain("#status/active");
					expect(next).not.toContain("⏫");
				} else if (toColumn === "active") {
					expect(next).toContain("[ ]");
					expect(next).toContain("#status/active #project");
					expect(next).not.toContain("#backlog");
					expect(next).not.toContain("⏫");
				} else if (toColumn === "doing") {
					expect(next).toContain("[/]");
					expect(next).not.toContain("#backlog");
					expect(next).not.toContain("#status/active");
					expect(next).not.toContain("⏫");
				} else {
					expect(next).toContain("[ ]");
					expect(next).toContain("⏫");
					expect(next).not.toContain("#backlog");
					expect(next).not.toContain("#status/active");
				}
			}
		}
	});

	it("uses the Dataview writer for priority moves and clears completion when leaving Done", () => {
		const dataviewPriority: ColumnDefinition = {
			id: "urgent" as ColumnTag,
			label: "Urgent",
			matchMode: "priority",
			matchTags: [],
			matchPriority: "urgent",
			matchPropertySchema: PropertySchemaOption.Dataview,
		};
		expect(changeColumnTransform("- [x] Keep  #note [completion:: 2026-06-01] ^block", {
			fromColumn: undefined,
			toColumn: dataviewPriority.id,
			columnDefinitions: [...columns, dataviewPriority],
			propertySchemaOption: PropertySchemaOption.Dataview,
			doneStatusMarker: "x",
			wasDone: true,
		})).toBe("- [ ] Keep  #note [priority:: urgent] ^block");
	});

	it("fails safely for legacy priority columns without a writable schema", () => {
		const legacyPriority: ColumnDefinition = {
			id: "legacy" as ColumnTag,
			label: "Legacy",
			matchMode: "priority",
			matchTags: [],
			matchPriority: "high",
			// Persisted settings can predate the priority-schema validation.
			matchPropertySchema: "legacy" as never,
		};
		expect(changeColumnTransform("- [ ] Keep  #note ⏫ ^block", {
			fromColumn: legacyPriority.id,
			toColumn: "backlog" as ColumnTag,
			columnDefinitions: [...columns, legacyPriority],
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
		})).toBe("- [ ] Keep  #note ⏫ #backlog ^block");
	});

	it("is idempotent when a row already encodes the destination column", () => {
		const rawLine = "- [ ] Keep  #status/active #project #note ^block";
		expect(transform(rawLine, "active" as ColumnTag, "active" as ColumnTag)).toBe(rawLine);
	});
});

describe("changeColumnTransform status and priority rules", () => {
	const statusColumns: ColumnDefinition[] = [
		{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
		{ id: "blocked" as ColumnTag, label: "Blocked", matchMode: "status", matchTags: [], matchStatus: "!" },
		...columns,
	];

	it("replaces the marker when moving between status columns", () => {
		expect(transform("- [/] Ship #note", "doing" as ColumnTag, "blocked" as ColumnTag, { columnDefinitions: statusColumns }))
			.toBe("- [!] Ship #note");
	});

	it("preserves an unrelated custom status marker when moving between tag columns", () => {
		expect(transform("- [?] Ship #note #backlog", "backlog" as ColumnTag, "active" as ColumnTag))
			.toBe("- [?] Ship #note #status/active #project");
	});

	it("preserves an unrelated custom status marker when moving to uncategorised", () => {
		expect(transform("- [?] Ship #note #backlog", "backlog" as ColumnTag, "uncategorised"))
			.toBe("- [?] Ship #note");
	});

	it("clears status placement when moving from a status column to uncategorised", () => {
		expect(transform("- [/] Ship #note", "doing" as ColumnTag, "uncategorised"))
			.toBe("- [ ] Ship #note");
	});

	it("preserves an unrelated priority when moving between tag columns", () => {
		expect(transform("- [ ] Ship ⏫ #backlog", "backlog" as ColumnTag, "active" as ColumnTag, {
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
		})).toBe("- [ ] Ship ⏫ #status/active #project");
	});

	it("replaces and removes Dataview priorities for Dataview priority columns", () => {
		const dataviewColumns: ColumnDefinition[] = [
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high", matchPropertySchema: PropertySchemaOption.Dataview },
			{ id: "low" as ColumnTag, label: "Low", matchMode: "priority", matchTags: [], matchPriority: "low", matchPropertySchema: PropertySchemaOption.Dataview },
			...columns.filter((column) => column.id === "backlog"),
		];
		const options = { columnDefinitions: dataviewColumns, propertySchemaOption: PropertySchemaOption.Dataview };
		expect(transform("- [ ] Ship #note [priority:: high]", "high" as ColumnTag, "low" as ColumnTag, options))
			.toBe("- [ ] Ship #note [priority:: low]");
		expect(transform("- [ ] Ship #note [priority:: high]", "high" as ColumnTag, "backlog" as ColumnTag, options))
			.toBe("- [ ] Ship #note #backlog");
	});

	it("uses the source definitions to clear a column whose rule changed", () => {
		const oldBacklog: ColumnDefinition = { id: "backlog" as ColumnTag, label: "Backlog", matchMode: "name", matchTags: [] };
		const newBacklog: ColumnDefinition = { ...oldBacklog, label: "Later" };
		expect(changeColumnTransform("- [ ] Ship #backlog #note", {
			fromColumn: oldBacklog.id,
			toColumn: newBacklog.id,
			columnDefinitions: [newBacklog],
			sourceColumnDefinitions: [oldBacklog],
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
		})).toBe("- [ ] Ship #later #note");
	});
});

describe("completing a task", () => {
	it("keeps a priority-column priority when moving to done", () => {
		expect(transform("- [ ] Ship #note ⏫ ^abc", "high" as ColumnTag, "done", {
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			addCompletionDate: "2026-09-30",
		})).toBe("- [x] Ship #note ⏫ ✅ 2026-09-30 ^abc");
	});

	it("keeps a Dataview priority when moving to done", () => {
		const dataviewHigh: ColumnDefinition = {
			id: "urgent" as ColumnTag,
			label: "Urgent",
			matchMode: "priority",
			matchTags: [],
			matchPriority: "high",
			matchPropertySchema: PropertySchemaOption.Dataview,
		};
		expect(changeColumnTransform("- [ ] Ship [priority:: high]", {
			fromColumn: dataviewHigh.id,
			toColumn: "done",
			columnDefinitions: [dataviewHigh],
			propertySchemaOption: PropertySchemaOption.Dataview,
			doneStatusMarker: "x",
		})).toBe("- [x] Ship [priority:: high]");
	});

	it("removes the column tag by default", () => {
		expect(transform("- [ ] Ship #status/active #project #note", "active" as ColumnTag, "done"))
			.toBe("- [x] Ship #note");
	});

	it("keeps every column tag when keepColumnTag is set", () => {
		expect(transform("- [ ] Ship #status/active #project #note ^abc", "active" as ColumnTag, "done", {
			keepColumnTag: true,
		})).toBe("- [x] Ship #status/active #project #note ^abc");
	});

	it("still overwrites a status-column marker when keepColumnTag is set", () => {
		expect(transform("- [/] Ship #note", "doing" as ColumnTag, "done", { keepColumnTag: true }))
			.toBe("- [x] Ship #note");
	});

	it("writes start-of-range dates, removes dates when leaving, swaps date properties, and preserves dates on Done/Archive", () => {
		const today = new Date(Date.UTC(2026, 11, 17));
		const overdueCol: ColumnDefinition = {
			id: "overdue" as ColumnTag,
			label: "Overdue",
			matchMode: "date",
			matchTags: [],
			matchDateProperty: "due",
			matchDateRule: { maxDays: -1 },
		};
		const todayCol: ColumnDefinition = {
			id: "today" as ColumnTag,
			label: "Today",
			matchMode: "date",
			matchTags: [],
			matchDateProperty: "due",
			matchDateRule: { minDays: 0, maxDays: 0 },
		};
		const weekCol: ColumnDefinition = {
			id: "week" as ColumnTag,
			label: "Next 7 days",
			matchMode: "date",
			matchTags: [],
			matchDateProperty: "due",
			matchDateRule: { minDays: 2, maxDays: 7 },
		};
		const schedCol: ColumnDefinition = {
			id: "sched-tomorrow" as ColumnTag,
			label: "Scheduled Tomorrow",
			matchMode: "date",
			matchTags: [],
			matchDateProperty: "scheduled",
			matchDateRule: { minDays: 1, maxDays: 1 },
		};
		const dateCols = [overdueCol, todayCol, weekCol, schedCol];

		const move = (
			rawLine: string,
			fromColumn: ColumnTag | undefined,
			toColumn: ColumnTag | "done" | "uncategorised",
			schema = PropertySchemaOption.TasksPlugin,
		) => changeColumnTransform(rawLine, {
			fromColumn,
			toColumn,
			columnDefinitions: dateCols,
			propertySchemaOption: schema,
			doneStatusMarker: "x",
			addCompletionDate: toColumn === "done" ? "2026-12-17" : undefined,
			today,
		});

		// Range column writes the start of the range (+2d = 2026-12-19).
		expect(move("- [ ] Pay rent 📅 2026-12-17 ^abc", todayCol.id, weekCol.id))
			.toBe("- [ ] Pay rent 📅 2026-12-19 ^abc");
		// Open-past range (Overdue <= -1) backdates to upper bound (yesterday = 2026-12-16).
		expect(move("- [ ] Pay rent 📅 2026-12-17", todayCol.id, overdueCol.id))
			.toBe("- [ ] Pay rent 📅 2026-12-16");
		// Different date property removes source property and upserts destination property.
		expect(move("- [ ] Pay rent 📅 2026-12-17", todayCol.id, schedCol.id))
			.toBe("- [ ] Pay rent ⏳ 2026-12-18");
		// Uncategorized removes source date property.
		expect(move("- [ ] Pay rent 📅 2026-12-17 ^abc", todayCol.id, "uncategorised"))
			.toBe("- [ ] Pay rent ^abc");
		// Done and Archive always preserve the date.
		expect(move("- [ ] Pay rent 📅 2026-12-17", todayCol.id, "done"))
			.toBe("- [x] Pay rent 📅 2026-12-17 ✅ 2026-12-17");
		expect(archiveTransform("- [ ] Pay rent 📅 2026-12-17", {
			fromColumn: todayCol.id,
			columnDefinitions: dateCols,
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			doneStatusMarker: "x",
			wasDone: false,
			addCompletionDate: "2026-12-17",
		})).toBe("- [x] Pay rent 📅 2026-12-17 #archived ✅ 2026-12-17");
		// Works identically under Dataview syntax.
		expect(move("- [ ] Pay rent [due:: 2026-12-17]", todayCol.id, weekCol.id, PropertySchemaOption.Dataview))
			.toBe("- [ ] Pay rent [due:: 2026-12-19]");
	});

});

describe("archiveTransform", () => {
	function archive(rawLine: string, overrides: Partial<Parameters<typeof archiveTransform>[1]> = {}) {
		return archiveTransform(rawLine, {
			fromColumn: undefined,
			columnDefinitions: columns,
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
			wasDone: false,
			...overrides,
		});
	}

	it.each([
		{ schema: PropertySchemaOption.TasksPlugin, marker: undefined, expected: "  + [x] Ship  #note #archived ✅ 2026-09-07 ^abc" },
		{ schema: PropertySchemaOption.Dataview, marker: "d", expected: "  + [d] Ship  #note [completion:: 2026-09-07] ^abc" },
		{ schema: PropertySchemaOption.None, marker: undefined, expected: "  + [x] Ship  #note #archived ^abc" },
	])("adds archive completion metadata for $schema with marker $marker", ({ schema, marker, expected }) => {
		expect(archive("  + [ ] Ship  #note ^abc", {
			propertySchemaOption: schema,
			archiveStatusMarker: marker,
			addCompletionDate: "2026-09-07",
		})).toBe(expected);
	});

	it("preserves an existing completion date when archiving an already-done task", () => {
		expect(archive("- [X] Ship ✅ 2026-06-01 ^abc", {
			wasDone: true,
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			addCompletionDate: "2026-09-07",
		})).toBe("- [X] Ship ✅ 2026-06-01 #archived ^abc");
	});

	it.each([
		{ schema: PropertySchemaOption.TasksPlugin, marker: undefined, rawLine: "  * [X] Ship  #backlog ⏫  ^abc  ", archived: "  * [X] Ship  #backlog ⏫ #archived  ^abc  " },
		{ schema: PropertySchemaOption.Dataview, marker: "d", rawLine: "  * [X] Ship  #backlog [priority:: high] ^abc", archived: "  * [d] Ship  #backlog [priority:: high] ^abc" },
	])("changes only archive metadata on an already-done $schema task", ({ schema, marker, rawLine, archived }) => {
		expect(archive(rawLine, {
			fromColumn: "backlog" as ColumnTag,
			wasDone: true,
			propertySchemaOption: schema,
			archiveStatusMarker: marker,
			addCompletionDate: "2026-09-07",
		})).toBe(archived);
	});

	it.each([
		["- [X] Already done #note", true, "- [X] Already done #note #archived"],
		["- [ ] Incomplete #note", false, "- [x] Incomplete #note #archived"],
	])("archives %s, completing it only when open", (rawLine, wasDone, expected) => {
		expect(archive(rawLine, { wasDone })).toBe(expected);
	});

	it("removes every placement tag of a multi-tag column by default", () => {
		expect(archive("- [ ] Ship #status/active #project #note ^abc", { fromColumn: "active" as ColumnTag }))
			.toBe("- [x] Ship #note #archived ^abc");
	});

	it("keeps the column tags when keepColumnTag is set", () => {
		expect(archive("- [ ] Ship #status/active #project #note", { fromColumn: "active" as ColumnTag, keepColumnTag: true }))
			.toBe("- [x] Ship #status/active #project #note #archived");
	});

	it("writes the archive status without adding #archived", () => {
		expect(archive("- [/] Ship #backlog", { fromColumn: "backlog" as ColumnTag, archiveStatusMarker: "d" }))
			.toBe("- [d] Ship");
		expect(archive("- [/] Ship #backlog", { fromColumn: "backlog" as ColumnTag, archiveStatusMarker: "d", keepColumnTag: true }))
			.toBe("- [d] Ship #backlog");
	});

	it("preserves an existing #archived tag in archive-status mode", () => {
		expect(archive("- [ ] Legacy #archived", { archiveStatusMarker: "d" })).toBe("- [d] Legacy #archived");
	});

	it("does not add a second #archived tag", () => {
		expect(archive("- [ ] Legacy #archived")).toBe("- [x] Legacy #archived");
	});

	it("never removes a priority", () => {
		expect(archive("- [ ] Ship ⏫", { fromColumn: "high" as ColumnTag })).toBe("- [x] Ship ⏫ #archived");
		expect(archive("- [ ] Ship ⏫", { fromColumn: "high" as ColumnTag, archiveStatusMarker: "d" })).toBe("- [d] Ship ⏫");
	});
});

describe("replaceStatusMarker", () => {
	it("replaces only the checkbox marker", () => {
		expect(replaceStatusMarker("  * [ ] Ship [x] #note", "/")).toBe("  * [/] Ship [x] #note");
	});
});

describe("note tags write rule (SPEC 0067)", () => {
	const noteTags = new Set(["doing"]);
	const specColumns: ColumnDefinition[] = [
		{ id: "backlog" as ColumnTag, label: "Backlog", matchMode: "name", matchTags: [] },
		{ id: "doing" as ColumnTag, label: "Doing", matchMode: "name", matchTags: [] },
		{ id: "review" as ColumnTag, label: "Review", matchMode: "status", matchTags: [], matchStatus: "/" },
	];

	it("covers every cell of the write-rule table including a tag on both line and note", () => {
		expect(replacePlacementTags("- [ ] Fix #home", ["home"], [], noteTags)).toBe("- [ ] Fix");
		expect(replacePlacementTags("- [ ] Fix", [], ["home"], noteTags)).toBe("- [ ] Fix #home");
		expect(replacePlacementTags("- [ ] Fix", ["doing"], [], noteTags)).toBe("- [ ] Fix -#doing");
		expect(replacePlacementTags("- [ ] Fix #doing", ["doing"], [], noteTags)).toBe("- [ ] Fix -#doing");
		expect(replacePlacementTags("- [ ] Fix -#doing", [], ["doing"], noteTags)).toBe("- [ ] Fix");
		expect(replacePlacementTags("- [ ] Fix", [], ["doing"], noteTags)).toBe("- [ ] Fix");
	});

	it("matches every transition of the SPEC 0067 column example", () => {
		const move = (line: string, fromColumn: ColumnTag | undefined, toColumn: ColumnTag | "uncategorised" | "done") =>
			changeColumnTransform(line, {
				fromColumn,
				toColumn,
				columnDefinitions: specColumns,
				propertySchemaOption: PropertySchemaOption.None,
				doneStatusMarker: "x",
				noteTags,
			});

		const toBacklog = move("- [ ] Fix sensor", "doing" as ColumnTag, "backlog" as ColumnTag);
		expect(toBacklog).toBe("- [ ] Fix sensor -#doing #backlog");
		expect(move(toBacklog, "backlog" as ColumnTag, "doing" as ColumnTag)).toBe("- [ ] Fix sensor");
		const toUncat = move("- [ ] Fix sensor", "doing" as ColumnTag, "uncategorised");
		expect(toUncat).toBe("- [ ] Fix sensor -#doing");
		expect(move(toUncat, undefined, "doing" as ColumnTag)).toBe("- [ ] Fix sensor");
		expect(move("- [ ] Fix sensor", "doing" as ColumnTag, "review" as ColumnTag)).toBe("- [/] Fix sensor -#doing");
	});

	it("handles name-matched camelCase note tags, done note tag, and archived note tag", () => {
		const inProgressColumns: ColumnDefinition[] = [
			{ id: "in-progress" as ColumnTag, label: "In Progress", matchMode: "name", matchTags: [] },
			{ id: "backlog" as ColumnTag, label: "Backlog", matchMode: "name", matchTags: [] },
		];
		const camelNote = new Set(["InProgress"]);
		const movedOut = changeColumnTransform("- [ ] Build", {
			fromColumn: "in-progress" as ColumnTag,
			toColumn: "backlog" as ColumnTag,
			columnDefinitions: inProgressColumns,
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
			noteTags: camelNote,
		});
		expect(movedOut).toBe("- [ ] Build -#InProgress #backlog");
		expect(changeColumnTransform(movedOut, {
			fromColumn: "backlog" as ColumnTag,
			toColumn: "in-progress" as ColumnTag,
			columnDefinitions: inProgressColumns,
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
			noteTags: camelNote,
		})).toBe("- [ ] Build");

		expect(changeColumnTransform("- [ ] Finished", {
			fromColumn: undefined,
			toColumn: "backlog" as ColumnTag,
			columnDefinitions: specColumns,
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
			fromDoneTag: true,
			noteTags: new Set(["done"]),
		})).toBe("- [ ] Finished -#done #backlog");

		expect(archiveTransform("- [ ] Reopened -#archived", {
			fromColumn: undefined,
			columnDefinitions: specColumns,
			propertySchemaOption: PropertySchemaOption.None,
			doneStatusMarker: "x",
			wasDone: false,
			noteTags: new Set(["archived"]),
		})).toBe("- [x] Reopened");
	});
});
