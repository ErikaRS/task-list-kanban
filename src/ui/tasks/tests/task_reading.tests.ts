import { describe, expect, it, vi } from "vitest";
import { readable } from "svelte/store";
import { getTagsFromContent } from "../../../parsing/tags/tags";
import { getSchemaImpl } from "../../../parsing/properties";
import { PropertySchemaOption } from "../../../parsing/properties/property_schema";
import type { ColumnDefinition, ColumnTag } from "../../columns/columns";
import { updateMapsFromFile } from "../tasks";
import { parseTaskForest } from "../task_tree";
import { Task } from "../task";
import { isStatusMatch, placeTaskLine, readTaskLine, resolveBoardColumn, taskVisibility, type TaskLineFacts } from "../task_reading";

const column = (definition: Omit<ColumnDefinition, "id" | "matchTags"> & { id: string; matchTags?: string[] }) =>
	({ matchTags: [], ...definition, id: definition.id as ColumnTag }) as ColumnDefinition;

const todo = column({ id: "todo", label: "Todo", matchMode: "name" });
const later = column({ id: "later", label: "Later", matchMode: "tags", matchTags: ["later"] });
const started = column({ id: "started", label: "Started", matchMode: "status", matchStatus: "/" });
const open = column({ id: "open", label: "Open", matchMode: "status", matchStatus: " " });
const high = column({ id: "high", label: "High", matchMode: "priority", matchPriority: "high" });
const office = column({ id: "office", label: "@office", matchMode: "text" });
const inboxFile = column({ id: "inbox-file", label: "Inbox", matchMode: "file", matchFile: "Inbox.md" });

const tasksSchema = getSchemaImpl(PropertySchemaOption.TasksPlugin);
const settings = { doneStatusMarkers: "xX", propertySchema: tasksSchema };

function facts(line: string, path?: string): TaskLineFacts {
	const match = line.match(/^\s*[-*+] \[(.)\] (.*)$/)!;
	const content = match[2]!;
	return { rawLine: line, status: match[1]!, content, tags: getTagsFromContent(content), path };
}

function place(line: string, columns: ColumnDefinition[], path?: string) {
	const lineFacts = facts(line, path);
	const reading = readTaskLine(line, lineFacts.status, settings);
	const placement = placeTaskLine(lineFacts, reading, columns, PropertySchemaOption.TasksPlugin);
	return { done: reading.done, column: placement.column, tagged: placement.taggedColumn, matched: placement.matched?.id };
}

describe("placeTaskLine (SPEC 0069)", () => {
	it("places by a name or tags column's tag", () => {
		expect(place("- [ ] Book #todo", [todo, later]).column).toBe("todo");
		expect(place("- [ ] Book #later", [todo, later]).column).toBe("later");
	});

	it("places by status, priority, and text", () => {
		expect(place("- [/] Book", [todo, started]).column).toBe("started");
		expect(place("- [ ] Book ⏫", [todo, high]).column).toBe("high");
		expect(place("- [ ] Call from @office", [todo, office]).column).toBe("office");
	});

	it("places nothing without a signal", () => {
		expect(place("- [ ] Book", [todo, later, started])).toMatchObject({ column: undefined, matched: undefined });
	});

	it("sends a #done tag to Done", () => {
		expect(place("- [ ] Book #done", [todo]).column).toBe("done");
	});

	it("gives a done line no column but keeps the column its tags name", () => {
		expect(place("- [x] Book #later", [todo, later])).toMatchObject({ done: true, column: undefined, tagged: "later" });
	});

	it("matches columns in board order, so a status column listed first beats a tag", () => {
		expect(place("- [ ] Book #later", [open, later]).column).toBe("open");
		expect(place("- [ ] Book #later", [later, open]).column).toBe("later");
	});

	it("names a tagged column only for tags and text, not status", () => {
		expect(place("- [/] Book", [started]).tagged).toBeUndefined();
		expect(place("- [ ] Book #later", [later]).tagged).toBe("later");
	});

	it("places by exact file path in board order, lets Done win, and does not place subtasks by file", () => {
		expect(place("- [ ] Book", [todo, inboxFile], "Inbox.md")).toMatchObject({ column: "inbox-file", tagged: undefined });
		expect(place("- [ ] Book", [todo, inboxFile], "Other.md").column).toBeUndefined();
		expect(place("- [x] Book", [inboxFile], "Inbox.md")).toMatchObject({ done: true, column: undefined, tagged: undefined });
		expect(place("- [ ] Book #later", [inboxFile, later], "Inbox.md").column).toBe("inbox-file");
		expect(place("- [ ] Book #later", [later, inboxFile], "Inbox.md").column).toBe("later");

		// A subtask inherits its parent's column rather than splitting onto a file column (SPEC 0073).
		const lineFacts = facts("- [ ] Subtask", "Inbox.md");
		const reading = readTaskLine(lineFacts.rawLine, lineFacts.status, settings);
		expect(placeTaskLine(lineFacts, reading, [later, inboxFile], PropertySchemaOption.TasksPlugin, { filePlaces: false }).column).toBeUndefined();
	});

	it("places by relative date rules across Tasks and Dataview schemas, resolving overlaps in board order", () => {
		const today = new Date(Date.UTC(2026, 11, 17));
		const overdueCol = column({ id: "overdue", label: "Overdue", matchMode: "date", matchDateProperty: "due", matchDateRule: { maxDays: -1 } });
		const todayCol = column({ id: "today", label: "Today", matchMode: "date", matchDateProperty: "due", matchDateRule: { minDays: 0, maxDays: 0 } });
		const weekCol = column({ id: "week", label: "This Week", matchMode: "date", matchDateProperty: "due", matchDateRule: { minDays: 0, maxDays: 7 } });
		const laterCol = column({ id: "later-date", label: "Later", matchMode: "date", matchDateProperty: "due", matchDateRule: { minDays: 8 } });
		const cols = [overdueCol, todayCol, weekCol, laterCol];

		const placeWith = (line: string, schemaOption: PropertySchemaOption) => {
			const lineFacts = facts(line);
			const reading = readTaskLine(line, lineFacts.status, {
				doneStatusMarkers: "xX",
				propertySchema: getSchemaImpl(schemaOption),
			});
			return placeTaskLine(lineFacts, reading, cols, schemaOption, { today });
		};

		expect(placeWith("- [ ] Past 📅 2026-12-16", PropertySchemaOption.TasksPlugin).column).toBe("overdue");
		// Today overlaps with This Week (0..7); board order puts it in Today.
		expect(placeWith("- [ ] Now 📅 2026-12-17", PropertySchemaOption.TasksPlugin).column).toBe("today");
		expect(placeWith("- [ ] Soon 📅 2026-12-20", PropertySchemaOption.TasksPlugin).column).toBe("week");
		expect(placeWith("- [ ] Far 📅 2026-12-30", PropertySchemaOption.TasksPlugin).column).toBe("later-date");
		expect(placeWith("- [ ] Undated", PropertySchemaOption.TasksPlugin).column).toBeUndefined();
		expect(placeWith("- [x] Done today 📅 2026-12-17", PropertySchemaOption.TasksPlugin).column).toBeUndefined();
		// Same rule works seamlessly under Dataview, and matches nothing when schema is None.
		expect(placeWith("- [ ] DV [due:: 2026-12-20]", PropertySchemaOption.Dataview).column).toBe("week");
		expect(placeWith("- [ ] DV [due:: 2026-12-20]", PropertySchemaOption.None).column).toBeUndefined();
	});
});

describe("taskVisibility (SPEC 0069)", () => {
	const visibility = (line: string, options: { ignored?: string; excluded?: string[]; archiveStatus?: string } = {}) =>
		taskVisibility(
			facts(line),
			{
				ignoredStatusMarkers: options.ignored ?? "",
				replaceArchiveTagWithStatus: options.archiveStatus !== undefined,
				archiveStatusMarkers: options.archiveStatus ?? "",
			},
			new Set(options.excluded ?? []),
		);

	it("ignores ignored markers and excluded tags", () => {
		expect(visibility("- [~] Book", { ignored: "~" })).toBe("ignored");
		expect(visibility("- [ ] Book #Private", { excluded: ["private"] })).toBe("ignored");
	});

	it("archives by tag, or by status when the board archives by status", () => {
		expect(visibility("- [x] Book #archived")).toBe("archived");
		expect(visibility("- [d] Book", { archiveStatus: "d" })).toBe("archived");
		expect(visibility("- [x] Book #archived", { archiveStatus: "d" })).toBe("visible");
	});

	it("shows everything else", () => {
		expect(visibility("- [ ] Book")).toBe("visible");
	});
});

describe("reading a node matches its card (SPEC 0069)", () => {
	it("gives every node the card's done-ness and column", () => {
		const contents = [
			"- [ ] Plan #todo",
			"  - [/] Draft",
			"  - [x] Sent #later",
			"  - [ ] Call ⏫ from @office",
			"- [ ] Loose #done ^link",
		].join("\n");
		const columns = [todo, later, started, high, office];
		const context = {
			columnDefinitions: columns,
			consolidateTags: false,
			doneStatusMarkers: "xX",
			cancelledStatusMarkers: "-",
			ignoredStatusMarkers: "",
			propertySchema: tasksSchema,
		};
		const forest = parseTaskForest(contents, "plan.md");
		for (const node of forest.tasks) {
			const card = new Task(node.rawLine as never, { path: "plan.md" }, node.rowIndex, context);
			const reading = readTaskLine(node.rawLine, node.status, context);
			const placement = placeTaskLine(node, reading, columns, PropertySchemaOption.TasksPlugin);
			expect({ done: reading.done, column: placement.column, tagged: placement.taggedColumn })
				.toEqual({ done: card.done, column: card.column, tagged: card.taggedColumn });
		}
		expect(forest.tasks.map((node) => placeTaskLine(node, readTaskLine(node.rawLine, node.status, context), columns, PropertySchemaOption.TasksPlugin).column))
			.toEqual(["todo", "started", undefined, "high", "done"]);
	});

	it("parses properties once per task in updateMapsFromFile and preserves done taggedColumn", async () => {
		const dvHigh = column({
			id: "dv-high",
			label: "DV High",
			matchMode: "priority",
			matchPriority: "high",
			matchPropertySchema: PropertySchemaOption.Dataview,
		});
		const parseSpy = vi.spyOn(tasksSchema, "parseProperties");
		const tasksByTaskId = new Map<string, Task>();
		const fileHandle = { path: "plan.md" } as never;
		try {
			await updateMapsFromFile({
				fileHandle,
				tasksByTaskId,
				metadataByTaskId: new Map(),
				taskIdsByFileHandle: new Map(),
				vault: {
					read: async () => [
						"- [ ] Open task #later 📅 2026-06-15",
						"- [ ] Cross-schema [priority:: high]",
						"- [x] Done with kept tag #later",
					].join("\n"),
				},
				columnDefinitionsStore: readable([todo, later, dvHigh]),
				consolidateTags: false,
				doneStatusMarkers: "xX",
				cancelledStatusMarkers: "-",
				ignoredStatusMarkers: "",
				excludedTaskTags: new Set(),
				propertySchema: tasksSchema,
				treatNestedTasksAsSubtasks: false,
			});
			// 3 task lines → 3 calls total (never re-parsed inside `new Task`).
			expect(parseSpy).toHaveBeenCalledTimes(3);
			const parsed = Array.from(tasksByTaskId.values());
			expect(parsed.map((t) => [t.column, t.taggedColumn])).toEqual([
				["later", "later"],
				["dv-high", undefined],
				[undefined, "later"],
			]);
		} finally {
			parseSpy.mockRestore();
		}
	});
});

describe("resolveBoardColumn", () => {
	it("buckets done, archived, placed, and uncategorised tasks consistently", () => {
		expect(resolveBoardColumn({ done: true, column: "todo" })).toBe("done");
		expect(resolveBoardColumn({ done: false, column: "done" })).toBe("done");
		expect(resolveBoardColumn({ done: false, column: "archived" })).toBeNull();
		expect(resolveBoardColumn({ done: false, column: "todo" })).toBe("todo");
		expect(resolveBoardColumn({ done: false, column: undefined })).toBe("uncategorised");
	});
});

describe("isStatusMatch", () => {
	it("matches single BMP and astral Unicode markers while rejecting multi-codepoint inputs", () => {
		expect(isStatusMatch("x", "xX✓")).toBe(true);
		expect(isStatusMatch("✓", "xX✓")).toBe(true);
		expect(isStatusMatch("🔥", "x🔥✓")).toBe(true);
		expect(isStatusMatch("🚀", "x🔥✓")).toBe(false);
		expect(isStatusMatch("xx", "xX")).toBe(false);
		expect(isStatusMatch("🔥🔥", "🔥")).toBe(false);
		expect(isStatusMatch("", "xX")).toBe(false);
		expect(isStatusMatch("x", "")).toBe(false);
	});
});
