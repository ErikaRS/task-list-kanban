import { afterEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { NoneSchema } from "../../../parsing/properties/none_schema";
import { updateMapsFromFile } from "../tasks";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
} from "../task";
import {
	filterCompletedSourceNodes,
	flattenSourceBlockNodes,
	getVisibleSourceTaskDescendants,
	withoutDetachedSubtreeNodes,
} from "../source_block";
import type { ColumnDefinition, ColumnPlacementTagTable } from "../../columns/columns";

const columns: ColumnDefinition[] = [
	{ id: "todo" as never, label: "Todo", matchMode: "name", matchTags: [] },
];

const placementTags: ColumnPlacementTagTable = {
	todo: ["todo"],
} as never;

describe("updateMapsFromFile", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("does not promote children owned by an archived root into active cards", async () => {
		const { tasks } = await parseFileTasks("- [x] Archived #archived\n  note\n    - [ ] Child\n- [ ] Active\n  - [x] Nested #archived", { treatNestedTasksAsSubtasks: true });
		expect(tasks.map(task => task.content)).toEqual(["Active"]);
		expect(tasks[0]?.sourceBlockLineCount).toBe(2);
	});

	it("counts the status of every task line, card or not, and nothing that only looks like one (SPEC 0063)", async () => {
		const source = [
			"- [?] Question",
			"- [~] Ignored",
			"- [d] Archived by status",
			"- [x] Archived by tag #archived",
			"- [>] Excluded #private",
			"- [ ] Parent",
			"  - [?] Nested question",
			"",
			"```md",
			"- [;] In a code block",
			"```",
			"> - [@] In a blockquote",
			"[q] Not a list item",
		].join("\n");
		const { statusMarkers } = await parseFileTasks(source, {
			treatNestedTasksAsSubtasks: true,
			ignoredStatusMarkers: "~",
			replaceArchiveTagWithStatus: false,
			archiveStatusMarkers: "d",
			excludedTaskTags: new Set(["private"]),
		});
		expect(Object.fromEntries(statusMarkers ?? [])).toEqual({ "?": 2, "~": 1, d: 1, x: 1, ">": 1, " ": 1 });
	});

	it("logs file-specific read or parse failures", async () => {
		const error = new Error("read failed");
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const fileHandle = { path: "bad.md" };

		await updateMapsFromFile({
			fileHandle: fileHandle as never,
			tasksByTaskId: new Map(),
			metadataByTaskId: new Map(),
			taskIdsByFileHandle: new Map(),
			vault: {
				read: vi.fn(async () => {
					throw error;
				}),
			} as never,
			columnDefinitionsStore: writable(columns),
			columnPlacementTagTableStore: writable(placementTags),
			consolidateTags: false,
			doneStatusMarkers: DEFAULT_DONE_STATUS_MARKERS,
			cancelledStatusMarkers: DEFAULT_CANCELLED_STATUS_MARKERS,
			ignoredStatusMarkers: DEFAULT_IGNORED_STATUS_MARKERS,
			excludedTaskTags: new Set(),
			propertySchema: new NoneSchema(),
		});

		expect(consoleError).toHaveBeenCalledWith("Failed to update task cache for bad.md", error);
	});

	it("keeps nested tasks as independent cards when nested subtask parsing is off", async () => {
		const { tasks } = await parseFileTasks("- [ ] Parent #todo\n  - [ ] Child #todo");

		expect(tasks.map((task) => task.content)).toEqual(["Parent", "Child"]);
		expect(tasks.map(task => task.sourceBlockLineCount)).toEqual([2, 1]);
	});

	it.each([false, true])("retains real Markdown notes and excludes code examples with nested mode %s", async (nested) => {
		const source = "- [ ] Parent\n  note<br />literal\n\n  ```md\n  - [ ] Example\n  ```\n\n  - [🟢] Child\n\nOutside";
		const { tasks } = await parseFileTasks(source, { treatNestedTasksAsSubtasks: nested });
		expect(tasks.map(task => task.content)).toEqual(nested ? ["Parent"] : ["Parent", "Child"]);
		expect(tasks[0]?.previewContinuation).toBe("note<br />literal");
		expect(tasks[0]?.source?.raw).toBe(source.slice(0, source.indexOf("\n\nOutside")));
		expect(tasks[0]?.sourceChildren[0]?.rawLine).toBe("  ```md");
	});

	it("uses archive statuses instead of legacy archive tags when configured", async () => {
		const { tasks } = await parseFileTasks(
			"- [ ] Legacy #archived\n- [d] Status archive\n- [ ] Active #todo",
			{ replaceArchiveTagWithStatus: true, archiveStatusMarkers: "dD" },
		);

		expect(tasks.map((task) => task.content)).toEqual(["Legacy #archived", "Active"]);
	});

	it("creates only root-most visible task cards with source children when nested subtask parsing is on", async () => {
		const { tasks } = await parseFileTasks(
			[
				"- [ ] A #todo",
				"  - B",
				"    - [ ] C #todo",
				"  - [x] D #todo",
			].join("\n"),
			{ treatNestedTasksAsSubtasks: true },
		);

		expect(tasks.map((task) => task.content)).toEqual(["A"]);
		expect(tasks[0]?.sourceBlockLineCount).toBe(4);
		expect(tasks[0]?.sourceChildren).toMatchObject([
			{
				kind: "raw",
				rowIndex: 1,
				rawLine: "  - B",
				sourceChildren: [
					{
						kind: "task",
						taskVisibility: "visible",
						rowIndex: 2,
						content: "C #todo",
					},
				],
			},
			{
				kind: "task",
				taskVisibility: "visible",
				rowIndex: 3,
				content: "D #todo",
			},
		]);
	});

	it("does not count raw or ignored task rows as visible task ancestors", async () => {
		const { tasks } = await parseFileTasks(
			[
				"- raw parent",
				"  - [ ] From raw #todo",
				"- [-] Ignored parent #todo",
				"  - [ ] From ignored #todo",
			].join("\n"),
			{
				treatNestedTasksAsSubtasks: true,
				ignoredStatusMarkers: "-",
			},
		);

		expect(tasks.map((task) => task.content)).toEqual(["From raw", "From ignored"]);
	});

	it("lets visible descendants of excluded tasks become board roots", async () => {
		const { tasks } = await parseFileTasks(
			"- [ ] Hidden #skip\n  - [ ] Child #todo",
			{
				treatNestedTasksAsSubtasks: true,
				excludedTaskTags: new Set(["skip"]),
			},
		);

		expect(tasks.map((task) => task.content)).toEqual(["Child"]);
	});

	it("keeps Markdown list ownership across blank lines", async () => {
		const { tasks } = await parseFileTasks(
			"- [ ] Parent #todo\n  - [ ] Child #todo\n\n  - [ ] After blank #todo",
			{ treatNestedTasksAsSubtasks: true },
		);

		expect(tasks.map((task) => task.content)).toEqual(["Parent"]);
		expect(tasks[0]?.sourceBlockLineCount).toBe(4);
	});

	it("uses Markdown indentation columns for mixed tabs and spaces", async () => {
		const { tasks } = await parseFileTasks(
			"  - [ ] Space parent #todo\n \t- [ ] Mixed child #todo",
			{ treatNestedTasksAsSubtasks: true },
		);

		expect(tasks.map((task) => task.content)).toEqual(["Space parent"]);
		expect(tasks[0]?.sourceChildren[0]).toMatchObject({ content: "Mixed child #todo" });
	});

	it("correctly identifies visible source task descendants for completion percentage", async () => {
		const { tasks } = await parseFileTasks(
			[
				"- [ ] A #todo",
				"  - B", // raw
				"    - [ ] C #todo", // visible task
				"      - [-] D #todo", // ignored task (not visible)
				"    - [x] E #todo", // visible task (completed)
				"  - F", // raw
				"    - [ ] G #todo", // visible task
			].join("\n"),
			{ treatNestedTasksAsSubtasks: true, ignoredStatusMarkers: "-" },
		);

		expect(tasks).toHaveLength(1);
		const parentTask = tasks[0];
		const descendants = getVisibleSourceTaskDescendants(parentTask.sourceChildren);

		// Descendants should only contain C, E, and G. Not B, D, F.
		expect(descendants.map((d) => d.content)).toEqual(["C #todo", "E #todo", "G #todo"]);

		expect(parentTask.subtaskProgress).toEqual({ closed: 1, total: 3, percentage: 33 }); // E is completed
	});

	// SPEC 0059: cancelled subtasks count as done; archived ones are not counted.
	it("counts cancelled subtasks as closed in progress and leaves archived ones out", async () => {
		const { tasks } = await parseFileTasks(
			"- [ ] A #todo\n  - [x] Done\n  - [-] Cancelled\n  - [ ] Open\n  - [x] Old #archived",
			{ treatNestedTasksAsSubtasks: true },
		);

		expect(tasks[0]?.subtaskProgress).toEqual({ closed: 2, total: 3, percentage: 67 });
	});
});

// SPEC 0059: Hide completed keeps notes and open work, and drops closed subtasks.
describe("filterCompletedSourceNodes", () => {
	async function hideCompleted(lines: string[], options: { ignoredStatusMarkers?: string } = {}) {
		const { tasks } = await parseFileTasks(lines.join("\n"), { treatNestedTasksAsSubtasks: true, ...options });
		const task = tasks[0]!;
		const before = flattenSourceBlockNodes(task.sourceChildren).length;
		const kept = filterCompletedSourceNodes(task.sourceChildren, (node) => task.isSourceTaskClosed(node));
		expect(flattenSourceBlockNodes(task.sourceChildren)).toHaveLength(before); // input not mutated
		return flattenSourceBlockNodes(kept).map((node) => node.rawLine.trim());
	}

	it("drops closed subtasks with their notes but keeps closed ancestors of open work", async () => {
		expect(await hideCompleted([
			"- [ ] Plan launch",
			"  - [x] Draft post",
			"    - link to draft",
			"  - [x] Pick date",
			"    - [ ] Confirm with venue",
			"  - notes from kickoff",
			"    - [x] Send invite",
			"  - [ ] Book venue",
		])).toEqual([
			"- [x] Pick date",
			"- [ ] Confirm with venue",
			"- notes from kickoff",
			"- [ ] Book venue",
		]);
	});

	it("drops cancelled and archived subtasks and keeps ignored-status rows", async () => {
		expect(await hideCompleted([
			"- [ ] Parent",
			"  - [-] Cancelled",
			"  - [x] Old #archived",
			"  - [?] Question",
			"    - [x] Answered",
		], { ignoredStatusMarkers: "?" })).toEqual(["- [?] Question"]);
	});
});

// SPEC 0061 #222: a nested task with its own card is not also shown inside its parent.
describe("previewSourceChildren", () => {
	const source = [
		"- [ ] Plan launch",
		"  - [ ] Book venue",
		"    - ask about parking",
		"  - notes from kickoff",
		"    - [ ] Send invite",
		"  - [x] Old draft #archived",
		"  - [?] Question",
		"    - [ ] Follow up",
	].join("\n");

	it("leaves out nested tasks that are their own cards and keeps other nested content", async () => {
		const { tasks } = await parseFileTasks(source, { ignoredStatusMarkers: "?" });
		const parent = tasks.find(task => task.content === "Plan launch")!;
		expect(flattenSourceBlockNodes(parent.previewSourceChildren).map(node => node.rawLine.trim())).toEqual([
			"- notes from kickoff",
			"- [?] Question",
		]);
		expect(flattenSourceBlockNodes(parent.sourceChildren)).toHaveLength(7); // writes still see everything
	});

	it("previews every nested row when nested tasks are subtasks", async () => {
		const { tasks } = await parseFileTasks(source, { ignoredStatusMarkers: "?", treatNestedTasksAsSubtasks: true });
		expect(tasks[0]!.previewSourceChildren).toBe(tasks[0]!.sourceChildren);
	});
});

// SPEC 0069 #222: with nested tasks as subtasks, a subtask carrying its own
// column tag becomes a movable card in that column and its parent keeps a
// hint row for it — so every subtask is shown exactly once.
describe("movable subtask cards", () => {
	const testColumns: ColumnDefinition[] = [
		{ id: "todo" as never, label: "Todo", matchMode: "name", matchTags: [] },
		{ id: "planning" as never, label: "Planning", matchMode: "name", matchTags: [] },
	];
	const testPlacementTags: ColumnPlacementTagTable = {
		todo: ["todo"],
		planning: ["planning"],
	} as never;

	const source = [
		"- [ ] Plan launch #todo",
		"  - [ ] Book venue #planning",
		"    - ask about parking",
		"  - [ ] Make schedule",
		"  - notes from kickoff",
	].join("\n");

	it("turns a subtask with its own column tag into a card of that column", async () => {
		const { tasks } = await parseFileTasks(source, {
			treatNestedTasksAsSubtasks: true,
			movableSubtaskCards: true,
			columns: testColumns,
			placementTags: testPlacementTags,
		});
		expect(tasks.map(task => task.content)).toEqual(["Plan launch", "Book venue"]);
		const parent = tasks[0]!;
		const detached = tasks[1]!;
		expect(detached.column).toBe("planning");
		expect(detached.parentTask).toBe(parent);
		expect(Object.fromEntries(parent.detachedSubtaskRows)).toEqual({ 1: "planning" });
		// The parent card keeps its hint row with the moved card's subtree:
		expect(flattenSourceBlockNodes(
			withoutDetachedSubtreeNodes(parent.previewSourceChildren, new Set(parent.detachedSubtaskRows.keys()), false),
		).map(node => node.rawLine.trim())).toEqual([
			"- [ ] Book venue #planning",
			"- [ ] Make schedule",
			"- notes from kickoff",
		]);
		// Hiding moved rows drops the row and its subtree:
		expect(flattenSourceBlockNodes(
			withoutDetachedSubtreeNodes(parent.previewSourceChildren, new Set(parent.detachedSubtaskRows.keys()), true),
		).map(node => node.rawLine.trim())).toEqual([
			"- [ ] Make schedule",
			"- notes from kickoff",
		]);
		// Progress still sees the moved subtask:
		expect(parent.subtaskProgress).toEqual({ closed: 0, total: 2, percentage: 0 });
		// The detached card previews its own notes but never nested tasks:
		expect(flattenSourceBlockNodes(detached.previewSourceChildren).map(node => node.rawLine.trim()))
			.toEqual(["- ask about parking"]);
	});

	it("keeps an untagged or same-column subtask inside the parent card", async () => {
		const { tasks } = await parseFileTasks("- [ ] Parent #todo\n  - [ ] Same column #todo\n  - [ ] Untagged", {
			treatNestedTasksAsSubtasks: true,
			movableSubtaskCards: true,
			columns: testColumns,
			placementTags: testPlacementTags,
		});
		expect(tasks.map(task => task.content)).toEqual(["Parent"]);
		expect(tasks[0]!.detachedSubtaskRows.size).toBe(0);
	});

	it("reattaches a moved subtask that returns to the parent's column", async () => {
		const moved = await parseFileTasks("- [ ] Parent #todo\n  - [ ] Child #planning", {
			treatNestedTasksAsSubtasks: true,
			movableSubtaskCards: true,
			columns: testColumns,
			placementTags: testPlacementTags,
		});
		expect(moved.tasks).toHaveLength(2);
		const back = await parseFileTasks("- [ ] Parent #todo\n  - [ ] Child #todo", {
			treatNestedTasksAsSubtasks: true,
			movableSubtaskCards: true,
			columns: testColumns,
			placementTags: testPlacementTags,
		});
		expect(back.tasks.map(task => task.content)).toEqual(["Parent"]);
	});

	it("detaches against the nearest owning card, skipping attached rows", async () => {
		const { tasks } = await parseFileTasks(
			"- [ ] Root #todo\n  - [ ] Attached\n    - [ ] Deeper #planning", {
				treatNestedTasksAsSubtasks: true,
				movableSubtaskCards: true,
				columns: testColumns,
				placementTags: testPlacementTags,
			});
		expect(tasks.map(task => task.content)).toEqual(["Root", "Deeper"]);
		const root = tasks[0]!;
		const deeper = tasks[1]!;
		expect(deeper.parentTask).toBe(root);
		expect(Object.fromEntries(root.detachedSubtaskRows)).toEqual({ 2: "planning" });
	});

	it("stays off without the setting or without nested-tasks-as-subtasks", async () => {
		const withNestedOff = await parseFileTasks(source, { movableSubtaskCards: true, columns: testColumns, placementTags: testPlacementTags });
		expect(withNestedOff.tasks.map(task => task.content)).toEqual(["Plan launch", "Book venue", "Make schedule"]);
		expect(withNestedOff.tasks[0]!.detachedSubtaskRows.size).toBe(0);
		const withMovableOff = await parseFileTasks(source, { treatNestedTasksAsSubtasks: true, columns: testColumns, placementTags: testPlacementTags });
		expect(withMovableOff.tasks.map(task => task.content)).toEqual(["Plan launch"]);
		expect(withMovableOff.tasks[0]!.detachedSubtaskRows.size).toBe(0);
	});
});

async function parseFileTasks(
	contents: string,
	options: {
		treatNestedTasksAsSubtasks?: boolean;
		movableSubtaskCards?: boolean;
		ignoredStatusMarkers?: string;
		replaceArchiveTagWithStatus?: boolean;
		archiveStatusMarkers?: string;
		excludedTaskTags?: Set<string>;
		columns?: ColumnDefinition[];
		placementTags?: ColumnPlacementTagTable;
	} = {},
) {
	const fileHandle = { path: "tasks.md" };
	const tasksByTaskId = new Map();
	const metadataByTaskId = new Map();
	const taskIdsByFileHandle = new Map();
	const statusMarkersByFileHandle = new Map<unknown, Map<string, number>>();

	await updateMapsFromFile({
		fileHandle: fileHandle as never,
		tasksByTaskId,
		metadataByTaskId,
		taskIdsByFileHandle,
		statusMarkersByFileHandle: statusMarkersByFileHandle as never,
		vault: {
			read: vi.fn(async () => contents),
		} as never,
		columnDefinitionsStore: writable(options.columns ?? columns),
		columnPlacementTagTableStore: writable(options.placementTags ?? placementTags),
		consolidateTags: false,
		doneStatusMarkers: DEFAULT_DONE_STATUS_MARKERS,
		cancelledStatusMarkers: DEFAULT_CANCELLED_STATUS_MARKERS,
		ignoredStatusMarkers: options.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
		replaceArchiveTagWithStatus: options.replaceArchiveTagWithStatus ?? false,
		archiveStatusMarkers: options.archiveStatusMarkers ?? "",
		excludedTaskTags: options.excludedTaskTags ?? new Set(),
		propertySchema: new NoneSchema(),
		treatNestedTasksAsSubtasks: options.treatNestedTasksAsSubtasks ?? false,
		movableSubtaskCards: options.movableSubtaskCards ?? false,
	});

	return {
		tasks: Array.from(tasksByTaskId.values()).sort((a, b) => a.rowIndex - b.rowIndex),
		metadataByTaskId,
		taskIdsByFileHandle,
		statusMarkers: statusMarkersByFileHandle.get(fileHandle),
	};
}
