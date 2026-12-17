import { describe, expect, it } from "vitest";
import { PropertySchemaOption } from "../../../parsing/properties";
import { buildNewTaskLine } from "../task_line_builder";

describe("buildNewTaskLine", () => {
	it("writes multiline Markdown with placement and date metadata only on the header", () => {
		expect(buildNewTaskLine({
			content: "Title  \nnote  \nnext\n\n- [ ] Child\n  detail\n\n```md\n- [ ] example\n```",
			column: "doing" as never, columnDefinitions: [], getPlacementTagsForColumn: () => ["doing"],
			propertySchemaOption: PropertySchemaOption.TasksPlugin, propertyValues: { due: "2026-11-24" },
		})).toBe("- [ ] Title #doing 📅 2026-11-24  \n  note  \n  next\n\n  - [ ] Child\n    detail\n\n  ```md\n  - [ ] example\n  ```");
	});
	it("creates an uncategorized task without placement tags", () => {
		expect(
			buildNewTaskLine({
				content: "Write release notes",
				column: "uncategorised",
				columnDefinitions: [],
				getPlacementTagsForColumn: () => ["should-not-write"],
				propertySchemaOption: PropertySchemaOption.None,
			}),
		).toBe("- [ ] Write release notes");
	});

	it("creates a done task with a completed checkbox marker", () => {
		expect(
			buildNewTaskLine({
				content: "Ship release",
				column: "done",
				columnDefinitions: [],
				getPlacementTagsForColumn: () => ["should-not-write"],
				propertySchemaOption: PropertySchemaOption.None,
			}),
		).toBe("- [x] Ship release");
	});

	it("writes a date lane's value so the new task stays in that lane", () => {
		expect(
			buildNewTaskLine({
				content: "Plan trip",
				column: "uncategorised",
				columnDefinitions: [],
				getPlacementTagsForColumn: () => [],
				propertySchemaOption: PropertySchemaOption.TasksPlugin,
				groupProperty: { key: "scheduled", value: new Date("2026-09-30T00:00:00.000Z") },
			}),
		).toBe("- [ ] Plan trip ⏳ 2026-09-30");
	});

	it("lets a date typed in the new-task form override the lane's date", () => {
		expect(
			buildNewTaskLine({
				content: "Plan trip",
				column: "uncategorised",
				columnDefinitions: [],
				getPlacementTagsForColumn: () => [],
				propertySchemaOption: PropertySchemaOption.Dataview,
				groupProperty: { key: "scheduled", value: "2026-09-30" },
				propertyValues: { scheduled: "2026-10-02", due: "2026-10-05" },
			}),
		).toBe("- [ ] Plan trip [scheduled:: 2026-10-02] [due:: 2026-10-05]");
	});

	it("lets a priority picked in the new-task form override the lane's priority", () => {
		expect(
			buildNewTaskLine({
				content: "Fix bug",
				column: "uncategorised",
				columnDefinitions: [],
				getPlacementTagsForColumn: () => [],
				propertySchemaOption: PropertySchemaOption.TasksPlugin,
				groupProperty: { key: "priority", value: 4 },
				propertyValues: { priority: "lowest" },
			}),
		).toBe("- [ ] Fix bug ⏬");
	});

	it("writes a priority lane's value", () => {
		expect(
			buildNewTaskLine({
				content: "Fix bug",
				column: "uncategorised",
				columnDefinitions: [],
				getPlacementTagsForColumn: () => [],
				propertySchemaOption: PropertySchemaOption.Dataview,
				groupProperty: { key: "priority", value: "high" },
			}),
		).toBe("- [ ] Fix bug [priority:: high]");
	});

	it("ignores lanes whose property cannot be written", () => {
		for (const [propertySchemaOption, key] of [
			[PropertySchemaOption.Dataview, "created"],
			[PropertySchemaOption.None, "scheduled"],
		] as const) {
			expect(
				buildNewTaskLine({
					content: "Fix bug",
					column: "uncategorised",
					columnDefinitions: [],
					getPlacementTagsForColumn: () => [],
					propertySchemaOption,
					groupProperty: { key, value: "2026-09-30" },
				}),
			).toBe("- [ ] Fix bug");
		}
	});

	it("omits tags supplied by the destination note and cancels hijacking note placement tags", () => {
		const columns = [
			{ id: "doing" as never, label: "Doing", matchMode: "name" as const, matchTags: [] },
			{ id: "backlog" as never, label: "Backlog", matchMode: "name" as const, matchTags: [] },
		];
		expect(buildNewTaskLine({
			content: "Fix sensor",
			column: "doing" as never,
			columnDefinitions: columns,
			getPlacementTagsForColumn: (col) => [col],
			propertySchemaOption: PropertySchemaOption.None,
			additionalTags: ["hass"],
			noteTags: new Set(["doing", "hass"]),
		})).toBe("- [ ] Fix sensor");

		expect(buildNewTaskLine({
			content: "Fix sensor",
			column: "uncategorised",
			columnDefinitions: columns,
			getPlacementTagsForColumn: () => [],
			propertySchemaOption: PropertySchemaOption.None,
			noteTags: new Set(["doing"]),
		})).toBe("- [ ] Fix sensor -#doing");

		expect(buildNewTaskLine({
			content: "Fix sensor",
			column: "backlog" as never,
			columnDefinitions: columns,
			getPlacementTagsForColumn: (col) => [col],
			propertySchemaOption: PropertySchemaOption.None,
			noteTags: new Set(["doing"]),
		})).toBe("- [ ] Fix sensor #backlog -#doing");
	});

	it("sets start-of-range dates for relative-date columns and lets compatible swimlanes or form dates win", () => {
		const today = new Date(Date.UTC(2026, 11, 17));
		const columns = [
			{
				id: "week" as never,
				label: "Next 7 days",
				matchMode: "date" as const,
				matchTags: [],
				matchDateProperty: "due" as const,
				matchDateRule: { minDays: 1, maxDays: 7 },
			},
		];

		// Default: writes start of range (+1d = 2026-12-18).
		expect(buildNewTaskLine({
			content: "Ship feature",
			column: "week" as never,
			columnDefinitions: columns,
			getPlacementTagsForColumn: () => [],
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			today,
		})).toBe("- [ ] Ship feature 📅 2026-12-18");

		// Compatible same-key swimlane date inside range wins over start of range.
		expect(buildNewTaskLine({
			content: "Ship feature",
			column: "week" as never,
			columnDefinitions: columns,
			getPlacementTagsForColumn: () => [],
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			groupProperty: { key: "due", value: new Date(Date.UTC(2026, 11, 21)) },
			today,
		})).toBe("- [ ] Ship feature 📅 2026-12-21");

		// Incompatible same-key swimlane date outside range does not hijack the column.
		expect(buildNewTaskLine({
			content: "Ship feature",
			column: "week" as never,
			columnDefinitions: columns,
			getPlacementTagsForColumn: () => [],
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
			groupProperty: { key: "due", value: new Date(Date.UTC(2026, 11, 30)) },
			today,
		})).toBe("- [ ] Ship feature 📅 2026-12-18");

		// Explicit date picked in the creation form always wins.
		expect(buildNewTaskLine({
			content: "Ship feature",
			column: "week" as never,
			columnDefinitions: columns,
			getPlacementTagsForColumn: () => [],
			propertySchemaOption: PropertySchemaOption.Dataview,
			propertyValues: { due: "2026-12-23" },
			today,
		})).toBe("- [ ] Ship feature [due:: 2026-12-23]");
	});
});
