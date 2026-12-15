import { describe, expect, it, vi } from "vitest";
import { getSchemaImpl, PropertySchemaOption as Schema } from "../../../parsing/properties";
import { emptyTaskColors, parseTaskColors, resolveTaskAccent, taskColorValidationError, type TaskColorSettings } from "../task_colors";
import { parseTask } from "../../tasks/tests/task_test_helpers";

const blue = "#1122AA", red = "#AA1122", green = "#11AA22", fallback = "#808080";
const task = (originalLine = "- [ ] Task", path = "Work/Project/Tasks.md") => ({ originalLine, path });
const colors = (overrides: Partial<TaskColorSettings> = {}): TaskColorSettings => ({ ...emptyTaskColors(), ...overrides });
const resolve = (line: string, config: TaskColorSettings, schema = Schema.None) => resolveTaskAccent(task(line), config, schema, red);

describe("task accents", () => {
	it("preserves column mode, and uses neutral/custom fallback without borrowing column color", () => {
		expect(resolveTaskAccent(task(), undefined, Schema.None, red)).toBe(red);
		expect(resolve("- [ ] Task", colors({ source: "tag" }))).toBeUndefined();
		expect(resolve("- [ ] Task", colors({ source: "tag", defaultColor: fallback }))).toBe(fallback);
	});

	it("selects exact files before deepest recursive folders, independent of row order", () => {
		const config = colors({ source: "file", defaultColor: fallback, files: [
			{ kind: "folder", path: "Work/Project", color: green },
			{ kind: "file", path: "Work/Project/Tasks.md", color: red },
			{ kind: "folder", path: "Work", color: blue },
		] });
		const paths = ["Work/Project/Tasks.md", "Work/Project/Deep/Other.md", "Work/Other.md", "Workshop/Tasks.md", "Root.md"];
		const expected = [red, green, blue, fallback, fallback];
		const accents = () => paths.map(path => resolveTaskAccent(task(undefined, path), config, Schema.None));
		expect(accents()).toEqual(expected);
		config.files.reverse();
		expect(accents()).toEqual(expected);
	});

	it("matches full paths with exact case and folder boundaries", () => {
		const config = colors({ source: "file", files: [{ kind: "folder", path: "Work", color: blue }] });
		for (const path of ["Workshop/Tasks.md", "work/Tasks.md", "Home/Tasks.md"]) {
			expect(resolveTaskAccent(task(undefined, path), config, Schema.None)).toBeUndefined();
		}
	});

	it("uses configured tag order, exact case, and own-header tags including placement tags", () => {
		const config = colors({ source: "tag", tags: [{ tag: "urgent", color: red }, { tag: "column", color: blue }] });
		const parsed = parseTask("- [ ] Task #column #urgent", { consolidateTags: true });
		expect(parsed.tags.has("column")).toBe(false);
		expect(resolveTaskAccent(parsed, config, Schema.None)).toBe(red);
		config.tags.reverse();
		expect(resolveTaskAccent(parsed, config, Schema.None)).toBe(blue);
		for (const line of ["- [ ] Task #Urgent", "- [ ] Task #urgent/child", "- [ ] Task\n  - [ ] Child #urgent"]) {
			// originalLine is a header, never the full multiline item.
			expect(resolve(line.split("\n")[0]!, config)).toBeUndefined();
		}
	});

	it("uses literal checkbox status including unchecked and distinct done markers", () => {
		const config = colors({ source: "status", status: { tasks: [
			{ marker: " ", color: fallback }, { marker: "x", color: green }, { marker: "X", color: red },
		], dataview: [{ marker: "x", color: blue }] } });
		expect(resolve("- [ ] Task", config, Schema.TasksPlugin)).toBe(fallback);
		expect(resolve("- [x] Task", config, Schema.TasksPlugin)).toBe(green);
		expect(resolve("- [X] Task", config, Schema.TasksPlugin)).toBe(red);
		expect(resolve("- [x] Task", config, Schema.Dataview)).toBe(blue);
		expect(resolve("- [x] Task", config, Schema.None)).toBeUndefined();
	});

	it("uses only the selected priority schema and keeps native priorities on Done cards", () => {
		const config = colors({ source: "priority", defaultColor: fallback, priority: {
			tasks: [{ value: 4, color: red }], dataview: [{ value: "high", color: blue }],
		} });
		const line = "- [x] Task ⏫ [priority:: HIGH]";
		expect(resolve(line, config, Schema.TasksPlugin)).toBe(red);
		expect(resolve(line, config, Schema.Dataview)).toBe(blue);
		expect(resolve(line, config, Schema.None)).toBe(fallback);
		expect(resolve("- [ ] Task [priority:: high]", config, Schema.TasksPlugin)).toBe(fallback);
		expect(resolve("- [ ] Task ⏫", config, Schema.Dataview)).toBe(fallback);
	});

	it("distinguishes missing priority, zero, text none, unsupported types, and unmapped values", () => {
		const config = colors({ source: "priority", defaultColor: fallback, priority: { dataview: [
			{ value: null, color: green }, { value: 0, color: blue }, { value: "none", color: red },
		] } });
		for (const line of ["- [ ] Task", "- [ ] Task [priority:: ]"]) expect(resolve(line, config, Schema.Dataview)).toBe(green);
		expect(resolve("- [ ] Task [priority:: 0.0]", config, Schema.Dataview)).toBe(blue);
		expect(resolve("- [ ] Task [priority:: none]", config, Schema.Dataview)).toBe(red);
		for (const value of ["other", "2026-12-05"]) expect(resolve(`- [ ] Task [priority:: ${value}]`, config, Schema.Dataview)).toBe(fallback);
	});

	it.each(["column", "file", "tag", "status", "priority"] as const)("never colors archived cards in %s mode", source => {
		const config = colors({ source, defaultColor: red, files: [{ kind: "folder", path: "Work", color: red }], tags: [{ tag: "urgent", color: red }], status: { tasks: [{ marker: "x", color: red }] }, priority: { tasks: [{ value: 4, color: red }] } });
		expect(resolveTaskAccent({ ...task("- [x] Task #urgent ⏫"), column: "archived" }, config, Schema.TasksPlugin, red)).toBeUndefined();
	});

	it("matches tag colors against effective note tags and respects -#tag cancellation", () => {
		const config = colors({ source: "tag", defaultColor: fallback, tags: [{ tag: "hass", color: green }] });
		expect(resolveTaskAccent({ path: "a.md", originalLine: "- [ ] Sensor", effectiveTags: new Set(["hass"]) }, config, Schema.None)).toBe(green);
		expect(resolveTaskAccent({ path: "a.md", originalLine: "- [ ] Sensor -#hass", effectiveTags: new Set() }, config, Schema.None)).toBe(fallback);
	});

	it("reuses pre-parsed task.properties when schema matches and falls back when schema differs", () => {
		const tasksSchema = getSchemaImpl(Schema.TasksPlugin);
		const parsed = parseTask("- [x] Task ⏫ [priority:: HIGH]", { propertySchema: tasksSchema });
		const priorityConfig = colors({ source: "priority", defaultColor: fallback, priority: {
			tasks: [{ value: 4, color: red }], dataview: [{ value: "high", color: blue }],
		} });
		const statusConfig = colors({ source: "status", status: { tasks: [{ marker: "x", color: green }] } });

		const spy = vi.spyOn(tasksSchema, "parseProperties");
		try {
			expect(resolveTaskAccent(parsed, priorityConfig, Schema.TasksPlugin)).toBe(red);
			expect(resolveTaskAccent(parsed, statusConfig, Schema.TasksPlugin)).toBe(green);
			expect(spy).not.toHaveBeenCalled();
			expect(resolveTaskAccent(parsed, priorityConfig, Schema.Dataview)).toBe(blue);
		} finally {
			spy.mockRestore();
		}
	});
});

describe("color settings normalization and validation", () => {
	it("normalizes paths/tags/priorities, ignores invalid rows, and keeps the first valid duplicate", () => {
		const config = parseTaskColors({ source: "file", files: [
			{ kind: "folder", path: "Work\\Project/", color: blue },
			{ kind: "folder", path: "Work/Project", color: red },
			{ kind: "file", path: "../Tasks.md", color: red },
			{ kind: "file", path: "/Tasks.md", color: red },
			{ kind: "file", path: "C:\\Tasks.md", color: red },
			{ kind: "file", path: "Tasks.md", color: "bad" },
			{ kind: "folder", path: "", color: red },
		], tags: [{ tag: " #urgent ", color: red }], priority: { dataview: [{ value: "2.0", color: blue }, { value: 2, color: red }], tasks: [null, { value: 4, color: green }, { value: "high", color: red }] } });
		expect(config.files).toEqual([{ kind: "folder", path: "Work/Project", color: blue }]);
		expect(config.tags).toEqual([{ tag: "urgent", color: red }]);
		expect(config.priority.dataview).toEqual([{ value: 2, color: blue }]);
		expect(config.priority.tasks).toEqual([{ value: 4, color: green }]);
	});

	it("reports invalid and duplicate draft rows without deleting them", () => {
		const config = colors({ tags: [{ tag: "urgent", color: red }, { tag: "#urgent", color: blue }] });
		expect(taskColorValidationError(config)).toBeTruthy();
		expect(config.tags).toHaveLength(2);
		config.tags.pop();
		expect(taskColorValidationError(config)).toBeNull();
		config.defaultColor = "#bad";
		expect(taskColorValidationError(config)).toBeTruthy();
	});
});
