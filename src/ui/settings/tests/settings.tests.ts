import { describe, expect, it } from "vitest";
import { type ColumnTag } from "../../columns/columns";
import {
	columnRuleSignature,
	getColumnMatchSpecificity,
	migrateColumnDefinitions,
	resolveMatchedColumnDefinition,
	usesPriorityMatching,
	usesStatusMatching,
	usesTagMatching,
} from "../../columns/definitions";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import { getColumnValidationError } from "../column_validation";

describe("getColumnValidationError", () => {
	it("rejects a name-mode column that collides with a camel-cased explicit tag", () => {
		const [nameModeColumn] = migrateColumnDefinitions(["In Progress"]);
		const [explicitTagColumn] = migrateColumnDefinitions(["Current Work"]);

		const error = getColumnValidationError([
			nameModeColumn!,
			{
				...explicitTagColumn!,
				matchMode: "tags",
				matchTags: ["InProgress"],
			},
		]);

		expect(error).toBe('Columns "In Progress" and "Current Work" match the same tag.');
	});

	it("rejects two tags-mode columns with identical match tags in different orders", () => {
		const [firstColumn] = migrateColumnDefinitions([
			{ id: "alpha" as ColumnTag, label: "Alpha", matchMode: "tags", matchTags: ["a", "b"] },
		]);
		const [secondColumn] = migrateColumnDefinitions([
			{ id: "beta" as ColumnTag, label: "Beta", matchMode: "tags", matchTags: ["b", "a"] },
		]);

		const error = getColumnValidationError([firstColumn!, secondColumn!]);

		expect(error).toBe('Columns "Alpha" and "Beta" match the same tag.');
	});

	it("allows subset relationships between tags-mode columns", () => {
		const [firstColumn] = migrateColumnDefinitions([
			{ id: "active" as ColumnTag, label: "Active", matchMode: "tags", matchTags: ["status/active"] },
		]);
		const [secondColumn] = migrateColumnDefinitions([
			{
				id: "active-high" as ColumnTag,
				label: "Active High",
				matchMode: "tags",
				matchTags: ["status/active", "high"],
			},
		]);

		const error = getColumnValidationError([firstColumn!, secondColumn!]);

		expect(error).toBeNull();
	});

	it("allows partial overlap between tags-mode columns", () => {
		const [firstColumn] = migrateColumnDefinitions([
			{ id: "ab" as ColumnTag, label: "A B", matchMode: "tags", matchTags: ["a", "b"] },
		]);
		const [secondColumn] = migrateColumnDefinitions([
			{ id: "ac" as ColumnTag, label: "A C", matchMode: "tags", matchTags: ["a", "c"] },
		]);

		const error = getColumnValidationError([firstColumn!, secondColumn!]);

		expect(error).toBeNull();
	});

	it("rejects non-hex column colors", () => {
		const [column] = migrateColumnDefinitions(["Doing"]);
		expect(getColumnValidationError([{ ...column!, color: "url(https://example.invalid/p)" }])).toBe(
			'Column "Doing" color must be #RRGGBB.',
		);
		expect(getColumnValidationError([{ ...column!, color: "#a1b2c3" }])).toBeNull();
	});

	it("rejects a status-mode column with no marker", () => {
		const [column] = migrateColumnDefinitions([
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [] },
		]);

		expect(getColumnValidationError([column!])).toBe('Column "Doing" must define a status marker.');
	});

	it("rejects status-mode columns that target done markers", () => {
		const [column] = migrateColumnDefinitions([
			{ id: "done-ish" as ColumnTag, label: "Done-ish", matchMode: "status", matchTags: [], matchStatus: "x" },
		]);

		expect(getColumnValidationError([column!], { doneStatusMarkers: "xX" })).toBe(
			'Column "Done-ish" uses done status marker "x".',
		);
	});

	it("rejects status-mode columns that target ignored markers", () => {
		const [column] = migrateColumnDefinitions([
			{ id: "ignored" as ColumnTag, label: "Ignored", matchMode: "status", matchTags: [], matchStatus: "-" },
		]);

		expect(getColumnValidationError([column!], { ignoredStatusMarkers: "-" })).toBe(
			'Column "Ignored" uses ignored status marker "-".',
		);
	});

	it("rejects duplicate status-mode markers", () => {
		const columns = migrateColumnDefinitions([
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
			{ id: "active" as ColumnTag, label: "Active", matchMode: "status", matchTags: [], matchStatus: "/" },
		]);

		expect(getColumnValidationError(columns)).toBe('Columns "Doing" and "Active" match the same status marker.');
	});

	it("allows tag and status columns to use overlapping task criteria", () => {
		const columns = migrateColumnDefinitions([
			{ id: "tagged" as ColumnTag, label: "Tagged", matchMode: "tags", matchTags: ["status/active"] },
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
		]);

		expect(getColumnValidationError(columns)).toBeNull();
	});

	it("rejects archive status markers when replacing #archived without a marker", () => {
		expect(getColumnValidationError([], { replaceArchiveTagWithStatus: true })).toBe(
			"Archive status markers cannot be empty",
		);
	});

	it("rejects archive status markers that overlap another status role", () => {
		expect(getColumnValidationError([], {
			replaceArchiveTagWithStatus: true,
			archiveStatusMarkers: "d",
			doneStatusMarkers: "dx",
		})).toBe('Archive status marker "d" is also a done status marker.');
	});

	it("rejects archive status markers that overlap status columns", () => {
		const columns = migrateColumnDefinitions([
			{ id: "archive-status" as ColumnTag, label: "Archived", matchMode: "status", matchTags: [], matchStatus: "d" },
		]);

		expect(getColumnValidationError(columns, {
			replaceArchiveTagWithStatus: true,
			archiveStatusMarkers: "d",
		})).toBe('Archive status marker "d" is also used by column "Archived".');
	});

	it("rejects priority-mode columns when task properties are disabled", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);

		expect(getColumnValidationError(columns, { propertySchema: PropertySchemaOption.None })).toBe(
			'Column "High" uses priority matching, but task properties are disabled.',
		);
	});

	it("rejects priority-mode columns with no priority", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [] },
		]);

		expect(getColumnValidationError(columns, { propertySchema: PropertySchemaOption.TasksPlugin })).toBe(
			'Column "High" must define a priority.',
		);
	});

	it("rejects duplicate priority-mode values", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
			{ id: "urgent" as ColumnTag, label: "Urgent", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);

		expect(getColumnValidationError(columns, { propertySchema: PropertySchemaOption.TasksPlugin })).toBe(
			'Columns "High" and "Urgent" match the same priority "High".',
		);
	});

	it("allows Dataview priority-mode columns with text values", () => {
		const columns = migrateColumnDefinitions([
			{
				id: "high" as ColumnTag,
				label: "High",
				matchMode: "priority",
				matchTags: [],
				matchPriority: "high",
				matchPropertySchema: PropertySchemaOption.Dataview,
			},
		]);

		expect(getColumnValidationError(columns, { propertySchema: PropertySchemaOption.Dataview })).toBeNull();
	});

	it("rejects duplicate Dataview priority-mode values case-insensitively", () => {
		const columns = migrateColumnDefinitions([
			{
				id: "high" as ColumnTag,
				label: "High",
				matchMode: "priority",
				matchTags: [],
				matchPriority: "High",
				matchPropertySchema: PropertySchemaOption.Dataview,
			},
			{
				id: "urgent" as ColumnTag,
				label: "Urgent",
				matchMode: "priority",
				matchTags: [],
				matchPriority: " high ",
				matchPropertySchema: PropertySchemaOption.Dataview,
			},
		]);

		expect(getColumnValidationError(columns, { propertySchema: PropertySchemaOption.Dataview })).toBe(
			'Columns "High" and "Urgent" match the same priority "High".',
		);
	});

	it("rejects changing a Tasks priority column while Dataview schema is active", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);
		const editedColumns = [{ ...columns[0]!, matchPriority: "low" }];

		expect(getColumnValidationError(editedColumns, {
			propertySchema: PropertySchemaOption.Dataview,
			originalColumns: columns,
		})).toBe(
			'Column "High" priority matching requires the Tasks Plugin property schema.',
		);
	});

	it("allows an unchanged existing priority column when task properties are disabled", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);
		const editedColumns = [{ ...columns[0]!, label: "Urgent" }];

		expect(getColumnValidationError(editedColumns, {
			propertySchema: PropertySchemaOption.None,
			originalColumns: columns,
		})).toBeNull();
	});

	it("rejects changing an existing priority value while task properties are disabled", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);
		const editedColumns = [{ ...columns[0]!, matchPriority: "low" }];

		expect(getColumnValidationError(editedColumns, {
			propertySchema: PropertySchemaOption.None,
			originalColumns: columns,
		})).toBe(
			'Column "High" uses priority matching, but task properties are disabled.',
		);
	});

	it("validates file column paths and rejects duplicate file rules", () => {
		const fileCol = (id: string, label: string, matchFile?: string) => ({
			id: id as ColumnTag,
			label,
			matchMode: "file" as const,
			matchTags: [],
			matchFile,
		});

		expect(getColumnValidationError([fileCol("a", "Inbox", "")])).toBe('Column "Inbox" must define a file path.');
		expect(getColumnValidationError([fileCol("a", "Inbox", "Projects/Inbox")])).toBe('Column "Inbox" file path must be a Markdown (.md) file.');
		expect(getColumnValidationError([fileCol("a", "Inbox", "../Inbox.md")])).toBe('Column "Inbox" has an invalid vault-relative file path.');
		expect(getColumnValidationError([fileCol("a", "Inbox", "/Inbox.md")])).toBe('Column "Inbox" has an invalid vault-relative file path.');
		expect(getColumnValidationError([fileCol("a", "Inbox", "Projects/Inbox.md")])).toBeNull();
		expect(
			getColumnValidationError([
				fileCol("a", "Inbox", "Projects/Inbox.md"),
				fileCol("b", "Triage", "Projects\\Inbox.md"),
			]),
		).toBe('Columns "Inbox" and "Triage" match the same file.');
	});

	it("validates relative-date columns, allows overlapping ranges, and preserves untouched rules when schema is None", () => {
		const dateCol = (
			id: string,
			label: string,
			matchDateProperty?: "due" | "scheduled" | "start",
			matchDateRule?: { minDays?: number; maxDays?: number },
		) => ({
			id: id as ColumnTag,
			label,
			matchMode: "date" as const,
			matchTags: [],
			matchDateProperty,
			matchDateRule,
		});

		const todayCol = dateCol("today", "Today", "due", { minDays: 0, maxDays: 0 });
		const weekCol = dateCol("week", "This Week", "due", { minDays: 0, maxDays: 7 });

		expect(getColumnValidationError([todayCol], { propertySchema: PropertySchemaOption.None })).toBe(
			'Column "Today" uses date matching, but task properties are disabled.',
		);
		expect(
			getColumnValidationError([todayCol], {
				propertySchema: PropertySchemaOption.None,
				originalColumns: [todayCol],
			}),
		).toBeNull();
		expect(
			getColumnValidationError([dateCol("a", "Bad", undefined, { minDays: 0, maxDays: 0 })], {
				propertySchema: PropertySchemaOption.TasksPlugin,
			}),
		).toBe('Column "Bad" must choose a date property (due, scheduled, or start).');
		expect(
			getColumnValidationError([dateCol("a", "Bad", "due", {})], {
				propertySchema: PropertySchemaOption.TasksPlugin,
			}),
		).toBe('Column "Bad" must define a relative date offset or range.');
		expect(
			getColumnValidationError([dateCol("a", "Bad", "due", { minDays: 5, maxDays: 1 })], {
				propertySchema: PropertySchemaOption.TasksPlugin,
			}),
		).toBe('Column "Bad" date range start cannot be after its end.');
		expect(
			getColumnValidationError([todayCol, weekCol], {
				propertySchema: PropertySchemaOption.TasksPlugin,
			}),
		).toBeNull();
		expect(
			getColumnValidationError([todayCol, dateCol("today-2", "Due Now", "due", { minDays: 0, maxDays: 0 })], {
				propertySchema: PropertySchemaOption.Dataview,
			}),
		).toBe('Columns "Today" and "Due Now" match the same date rule.');
	});
});

describe("columnRuleSignature", () => {
	it("does not mutate explicit tag order", () => {
		const [column] = migrateColumnDefinitions([
			{
				id: "doing" as ColumnTag,
				label: "Doing",
				matchMode: "tags",
				matchTags: ["status/now", "project/alpha"],
			},
		]);

		expect(column?.matchTags).toEqual(["status/now", "project/alpha"]);
		expect(columnRuleSignature(column!)).toBe("tags:project/alpha,status/now");
		expect(column?.matchTags).toEqual(["status/now", "project/alpha"]);
	});
});

describe("usesTagMatching", () => {
	it("returns true only for tag-matched columns", () => {
		const [nameModeColumn] = migrateColumnDefinitions(["In Progress"]);
		const [explicitTagColumn] = migrateColumnDefinitions([
			{
				id: "doing" as ColumnTag,
				label: "Doing",
				matchMode: "tags",
				matchTags: ["status/now"],
			},
		]);

		expect(usesTagMatching(nameModeColumn!)).toBe(false);
		expect(usesTagMatching(explicitTagColumn!)).toBe(true);
	});
});

describe("usesStatusMatching", () => {
	it("returns true only for status-matched columns", () => {
		const [nameModeColumn] = migrateColumnDefinitions(["In Progress"]);
		const [statusColumn] = migrateColumnDefinitions([
			{
				id: "doing" as ColumnTag,
				label: "Doing",
				matchMode: "status",
				matchTags: [],
				matchStatus: "/",
			},
		]);

		expect(usesStatusMatching(nameModeColumn!)).toBe(false);
		expect(usesStatusMatching(statusColumn!)).toBe(true);
	});
});

describe("usesPriorityMatching", () => {
	it("returns true only for priority-matched columns", () => {
		const [nameModeColumn] = migrateColumnDefinitions(["In Progress"]);
		const [priorityColumn] = migrateColumnDefinitions([
			{
				id: "high" as ColumnTag,
				label: "High",
				matchMode: "priority",
				matchTags: [],
				matchPriority: "high",
			},
		]);

		expect(usesPriorityMatching(nameModeColumn!)).toBe(false);
		expect(usesPriorityMatching(priorityColumn!)).toBe(true);
	});
});

describe("resolveMatchedColumnDefinition", () => {
	it("prefers the most specific matching column", () => {
		const columns = migrateColumnDefinitions([
			{ id: "a" as ColumnTag, label: "A", matchMode: "tags", matchTags: ["a"] },
			{ id: "ab" as ColumnTag, label: "A B", matchMode: "tags", matchTags: ["a", "b"] },
			{ id: "abc" as ColumnTag, label: "A B C", matchMode: "tags", matchTags: ["a", "b", "c"] },
		]);

		const matched = resolveMatchedColumnDefinition(columns, new Set(["a", "b", "c"]));

		expect(matched?.id).toBe("abc");
	});

	it("uses column order to break ties between equally specific matches", () => {
		const columns = migrateColumnDefinitions([
			{ id: "ab" as ColumnTag, label: "A B", matchMode: "tags", matchTags: ["a", "b"] },
			{ id: "bc" as ColumnTag, label: "B C", matchMode: "tags", matchTags: ["b", "c"] },
		]);

		const matched = resolveMatchedColumnDefinition(columns, new Set(["a", "b", "c"]));

		expect(matched?.id).toBe("ab");
	});

	it("uses column order instead of tag specificity when tag and status columns both match", () => {
		const columns = migrateColumnDefinitions([
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
			{ id: "ab" as ColumnTag, label: "A B", matchMode: "tags", matchTags: ["a", "b"] },
		]);

		const matched = resolveMatchedColumnDefinition(columns, { tags: new Set(["a", "b"]), status: "/" });

		expect(matched?.id).toBe("doing");
	});

	it("uses column order instead of tag specificity when tag and priority columns both match", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
			{ id: "ab" as ColumnTag, label: "A B", matchMode: "tags", matchTags: ["a", "b"] },
		]);

		const matched = resolveMatchedColumnDefinition(columns, {
			tags: new Set(["a", "b"]),
			priority: "high",
			prioritySchema: PropertySchemaOption.TasksPlugin,
		});

		expect(matched?.id).toBe("high");
	});

	it("matches priority columns against their configured schema", () => {
		const columns = migrateColumnDefinitions([
			{ id: "highest" as ColumnTag, label: "Highest", matchMode: "priority", matchTags: [], matchPriority: "highest" },
			{ id: "later" as ColumnTag, label: "Later", matchMode: "name", matchTags: [] },
		]);

		const matched = resolveMatchedColumnDefinition(columns, {
			tags: new Set(["later"]),
			priority: undefined,
			prioritySchema: PropertySchemaOption.Dataview,
			priorities: {
				[PropertySchemaOption.TasksPlugin]: "highest",
				[PropertySchemaOption.Dataview]: undefined,
			},
		});

		expect(matched?.id).toBe("highest");
	});

	it("matches status columns from the status context", () => {
		const columns = migrateColumnDefinitions([
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
		]);

		const matched = resolveMatchedColumnDefinition(columns, { tags: new Set(), status: "/" });

		expect(matched?.id).toBe("doing");
	});

	it("matches priority columns from the priority context", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);

		const matched = resolveMatchedColumnDefinition(columns, {
			tags: new Set(),
			priority: "high",
			prioritySchema: PropertySchemaOption.TasksPlugin,
		});

		expect(matched?.id).toBe("high");
	});

	it("does not match a priority column from a different property schema", () => {
		const columns = migrateColumnDefinitions([
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);

		const matched = resolveMatchedColumnDefinition(columns, {
			tags: new Set(),
			priority: "high",
			prioritySchema: PropertySchemaOption.Dataview,
		});

		expect(matched).toBeUndefined();
	});

	it("matches Dataview priority columns case-insensitively", () => {
		const columns = migrateColumnDefinitions([
			{
				id: "high" as ColumnTag,
				label: "High",
				matchMode: "priority",
				matchTags: [],
				matchPriority: "High",
				matchPropertySchema: PropertySchemaOption.Dataview,
			},
		]);

		const matched = resolveMatchedColumnDefinition(columns, {
			tags: new Set(),
			priority: " high ",
			prioritySchema: PropertySchemaOption.Dataview,
		});

		expect(matched?.id).toBe("high");
	});
});

describe("getColumnMatchSpecificity", () => {
	it("treats name, status, and priority modes as specificity one", () => {
		const columns = migrateColumnDefinitions([
			"In Progress",
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
			{ id: "high" as ColumnTag, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
		]);

		expect(columns.map(getColumnMatchSpecificity)).toEqual([1, 1, 1]);
	});

	it("uses match tag count for tags mode", () => {
		const [column] = migrateColumnDefinitions([
			{
				id: "active-work" as ColumnTag,
				label: "Active Work",
				matchMode: "tags",
				matchTags: ["project/alpha", "status/active"],
			},
		]);

		expect(getColumnMatchSpecificity(column!)).toBe(2);
	});
});
