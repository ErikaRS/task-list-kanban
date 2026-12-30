import { getNoteTagsFromContents } from "../../../parsing/tags/note_tags";
import { describe, expect, it, vi } from "vitest";
import moment from "moment";
import { writable } from "svelte/store";
import { PropertySchemaOption } from "../../../parsing/properties";
import { DataviewSchema } from "../../../parsing/properties/dataview_schema";
import { NoneSchema } from "../../../parsing/properties/none_schema";
import { TasksPluginSchema } from "../../../parsing/properties/tasks_schema";
import { createColumnData, type ColumnDefinition, type ColumnTag } from "../../columns/columns";
import { executeDropPlan, type DropPlan } from "../../board/drop_plan";
import { createTaskActions, type TaskActions } from "../actions";
import type { DailyNoteSource } from "../daily_note";
import { collectPresentManualOrderKeys, manualOrderKey, type ManualOrderStore } from "../manual_order";
import { updateMapsFromFile, type Metadata } from "../tasks";
import {
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
	type Task,
} from "../task";
import { parseTaskForest } from "../task_tree";
import { Task as SourceTask } from "../task";
import { createTaskLine } from "../task_creation";
import { DEFAULT_GROUP_BUCKET_ID } from "../task_grouping";
import { createNameModeColumns, createPriorityModeColumns, parseTask } from "./task_test_helpers";

import { Notice, TFile } from "obsidian";
import { showFilePickerMenu } from "../../components/file_picker_menu";

vi.mock("obsidian", () => ({
	moment,
	Keymap: { isModEvent: () => false },
	MarkdownView: class MarkdownView {},
	Notice: vi.fn(),
	Menu: class Menu {
		addItem() {
			return this;
		}
		addSeparator() {
			return this;
		}
		showAtPosition() {
			return undefined;
		}
	},
	TFile: class TFile {},
}));

vi.mock("../../components/file_picker_menu", () => ({
	showFilePickerMenu: vi.fn(),
}));

describe("task actions", () => {
	describe("manual-order cleanup", () => {
		it("keeps pins saved by views with other groupings, even where lane ids are shared", () => {
			const path = "Projects/tasks.md";
			const contents = "- [ ] First @a ^first\n- [ ] Second ^second\n- [ ] New task";
			const tasks = contents.split("\n").map((line, rowIndex) => parseTask(line, { path, rowIndex }));
			// The ungrouped board, and a view grouped by [@c] whose "Unassigned" lane
			// holds First. A view grouped by [@a, @b] shares the "text-unassigned" id
			// but puts First in its @a lane, which used to get this pin deleted.
			const initialManualOrder: ManualOrderStore = {
				[DEFAULT_GROUP_BUCKET_ID]: { uncategorised: [manualOrderKey(path, "second"), manualOrderKey(path, "first")] },
				"text-unassigned": { uncategorised: [manualOrderKey(path, "first"), manualOrderKey(path, "second")] },
			};
			const { actions, getManualOrder } = setupActions(
				contents, PropertySchemaOption.None, undefined, undefined, { path }, [],
				{ initialManualOrder },
			);

			actions.pruneManualOrder(collectPresentManualOrderKeys(tasks));

			expect(getManualOrder()).toEqual(initialManualOrder);
		});

		it("removes deleted and moved cards from every group", () => {
			const path = "Projects/tasks.md";
			const contents = "- [ ] Kept ^kept\n- [ ] Moved #column ^moved";
			const tasks = contents.split("\n").map((line, rowIndex) => parseTask(line, { path, rowIndex }));
			const entries = ["kept", "deleted", "moved"].map((id) => manualOrderKey(path, id));
			const { actions, getManualOrder } = setupActions(
				contents, PropertySchemaOption.None, undefined, undefined, { path }, [],
				{ initialManualOrder: { [DEFAULT_GROUP_BUCKET_ID]: { uncategorised: entries }, "folder:Projects": { uncategorised: entries } } },
			);

			actions.pruneManualOrder(collectPresentManualOrderKeys(tasks));

			expect(getManualOrder()).toEqual({
				[DEFAULT_GROUP_BUCKET_ID]: { uncategorised: [manualOrderKey(path, "kept")] },
				"folder:Projects": { uncategorised: [manualOrderKey(path, "kept")] },
			});
		});

		it("keeps a pin when its card changes lane but not column", () => {
			const path = "Projects/tasks.md";
			const contents = "- [ ] Task @new ^moved";
			const tasks = [parseTask(contents, { path })];
			const initialManualOrder: ManualOrderStore = { "text:@old": { uncategorised: [manualOrderKey(path, "moved")] } };
			const { actions, getManualOrder } = setupActions(
				contents, PropertySchemaOption.None, undefined, undefined, { path }, [],
				{ initialManualOrder },
			);

			actions.pruneManualOrder(collectPresentManualOrderKeys(tasks));

			// Display ignores it while the card is elsewhere; if the card returns to
			// the @old lane, it gets its old position back.
			expect(getManualOrder()).toEqual(initialManualOrder);
		});
	});

	describe("manual-order reorder", () => {
		it("preserves filtered-out pins when saving a reorder of visible cards", async () => {
			const path = "tasks.md";
			const contents = "- [ ] First ^first\n- [ ] Hidden ^hidden\n- [ ] Second ^second\n- [ ] Dragged ^dragged";
			const tasks = contents.split("\n").map((line, rowIndex) => parseTask(line, { path, rowIndex }));
			const [first, , second, dragged] = tasks;
			const groupId = DEFAULT_GROUP_BUCKET_ID;
			const column = "uncategorised";
			const initialEntries = ["tasks.md::first", "tasks.md::hidden", "tasks.md::second", "tasks.md::dragged"];
			const { actions, getManualOrder } = setupActions(
				contents,
				PropertySchemaOption.None,
				new Map(tasks.map((task) => [task.id, task])),
				undefined, undefined, undefined,
				{ initialManualOrder: { [groupId]: { [column]: initialEntries } } },
			);

			await actions.reorderTask(groupId, column, [first!.id, second!.id, dragged!.id], dragged!.id, 0);

			expect(getManualOrder()[groupId]?.[column]).toEqual([
				"tasks.md::dragged", "tasks.md::first", "tasks.md::hidden", "tasks.md::second",
			]);
		});

		it("reorders within one sort bound while preserving pins in another bound of the same cell", async () => {
			const path = "tasks.md";
			const contents = "- [ ] High 1 ^h1\n- [ ] Med 1 ^m1\n- [ ] Med 2 ^m2\n- [ ] Med 3 ^m3";
			const tasks = contents.split("\n").map((line, rowIndex) => parseTask(line, { path, rowIndex }));
			const [, m1, m2, m3] = tasks;
			const groupId = DEFAULT_GROUP_BUCKET_ID;
			const column = "uncategorised";
			const { actions, getManualOrder } = setupActions(
				contents,
				PropertySchemaOption.None,
				new Map(tasks.map((task) => [task.id, task])),
				undefined, undefined, undefined,
				{ initialManualOrder: { [groupId]: { [column]: ["tasks.md::h1"] } } },
			);

			// Drag Med 3 after Med 1 inside Medium bound [m1, m2, m3] -> [m1, m3, m2].
			await actions.reorderTask(groupId, column, [m1!.id, m2!.id, m3!.id], m3!.id, 1);

			expect(getManualOrder()[groupId]?.[column]).toEqual([
				"tasks.md::h1", "tasks.md::m1", "tasks.md::m3",
			]);
		});
	});

	describe("createTaskLine", () => {
		it("adds both column placement tags and tag swimlane tags", () => {
			expect(createTaskLine("Ship it", ["status/active"], ["Project-Alpha"])).toBe(
				"- [ ] Ship it #status/active #Project-Alpha",
			);
		});

		it("does not duplicate tags appended from multiple placement sources", () => {
			expect(createTaskLine("Ship it", ["status/active"], ["#Status/Active", "Project-Alpha"])).toBe(
				"- [ ] Ship it #status/active #Project-Alpha",
			);
		});
	});

	describe("completion date write-back", () => {
		it("does not add completion metadata when property schema is none", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice #today",
				PropertySchemaOption.None,
				new NoneSchema(),
			);

			await actions.markDone(taskId);

			expect(contents()).toBe("- [x] Send invoice #today");
		});

		it("adds Tasks-plugin completion metadata when marking an open task done", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice #today ^abc123",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.markDone(taskId);

			expect(contents()).toBe("- [x] Send invoice #today ✅ 2026-06-15 ^abc123");
		});

		it("preserves an existing Tasks-plugin completion date", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice ✅ 2026-06-01",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.markDone(taskId);

			expect(contents()).toBe("- [x] Send invoice ✅ 2026-06-01");
		});

		it("adds a missing date when moving an already-done task to Done", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [X] Send invoice ^abc123",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.changeColumn(taskId, "done");

			expect(contents()).toBe("- [x] Send invoice ✅ 2026-06-15 ^abc123");
		});

		it("adds Dataview completion metadata when archiving without changing nested content", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"  * [ ] Send  invoice [due:: 2026-06-20] ^abc123\n    - [ ] Child",
				PropertySchemaOption.Dataview,
				new DataviewSchema(),
			);

			await actions.archiveTasks([taskId]);

			expect(contents()).toBe("  * [x] Send  invoice [due:: 2026-06-20] #archived [completion:: 2026-06-15] ^abc123\n    - [ ] Child");
		});

		it("adds Dataview completion metadata when toggling an open task done", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice [due:: 2026-06-20]",
				PropertySchemaOption.Dataview,
				new DataviewSchema(),
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [x] Send invoice [due:: 2026-06-20] [completion:: 2026-06-15]");
		});

		it("removes completion metadata when toggling a done task open", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [x] Send invoice [completion:: 2026-06-01]",
				PropertySchemaOption.Dataview,
				new DataviewSchema(),
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [ ] Send invoice");
		});

		it.each([
			["cancel", (actions: TaskActions, id: string) => actions.cancelTasks([id]), "-"],
			["restore", (actions: TaskActions, id: string) => actions.restoreTasks([id]), " "],
		] as const)("removes the done date through %s", async (_name, changeStatus, marker) => {
			const { actions, taskId, contents } = setupActionsForLine(
				"  * [X] Send  invoice ✅ 2026-06-01 📅 2026-06-20 ^abc",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await changeStatus(actions, taskId);

			expect(contents()).toBe(`  * [${marker}] Send  invoice 📅 2026-06-20 ^abc`);
		});

		it("cycles open tasks through the configured status marker order", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice",
				PropertySchemaOption.None,
				new NoneSchema(),
				{ statusMarkerOrder: "/!" },
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [/] Send invoice");
		});

		it("cycles to an emoji status marker from the configured status marker order", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [/] Send invoice",
				PropertySchemaOption.None,
				new NoneSchema(),
				{ statusMarkerOrder: "/🟣" },
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [🟣] Send invoice");
		});

		it("respects an explicit blank marker position in the status marker order", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [/] Send invoice",
				PropertySchemaOption.None,
				new NoneSchema(),
				{ statusMarkerOrder: "/ !" },
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [ ] Send invoice");
		});

		it("marks the last configured status marker done and adds completion metadata", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [!] Send invoice",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
				{ statusMarkerOrder: "/!" },
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [x] Send invoice ✅ 2026-06-15");
		});

		it("marks statuses outside the configured marker order done immediately", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [?] Send invoice",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
				{ statusMarkerOrder: "/!" },
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [x] Send invoice ✅ 2026-06-15");
		});

		it("marks done when the next configured status marker is a done marker", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [/] Send invoice",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
				{ statusMarkerOrder: "/x" },
			);

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [x] Send invoice ✅ 2026-06-15");
		});
	});

	describe("column changes", () => {
		it("prepares task writes before saving markdown back to the vault", async () => {
			const taskLine = "- [ ] Send invoice";
			const initialContents = "---\nkanban_plugin: old\n---\n" + taskLine;
			const fileHandle = { path: "board.md" };
			const task = parseTask(taskLine, { propertySchema: new NoneSchema() });
			const tasksByTaskId = new Map([[task.id, task]]);
			const metadataByTaskId = new Map([[task.id, { fileHandle, rowIndex: 3 }]]) as never;
			const { actions, contents } = setupActions(
				initialContents,
				PropertySchemaOption.None,
				tasksByTaskId,
				metadataByTaskId,
				fileHandle,
				[],
				{
					prepareFileContentsForWrite: (_file, nextContents) =>
						nextContents.replace("kanban_plugin: old", "kanban_plugin: current"),
				},
			);

			await actions.changeColumn(task.id, "next" as ColumnTag);

			expect(contents()).toBe("---\nkanban_plugin: current\n---\n- [ ] Send invoice #next");
		});

		it("moves a done task to uncategorised as an open task", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [x] Send invoice",
				PropertySchemaOption.None,
				new NoneSchema(),
			);

			await actions.changeColumn(taskId, "uncategorised");

			expect(contents()).toBe("- [ ] Send invoice");
		});

		it("moves a done task to a custom column as an open task", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [x] Send invoice",
				PropertySchemaOption.None,
				new NoneSchema(),
			);

			await actions.changeColumn(taskId, "next" as ColumnTag);

			expect(contents()).toBe("- [ ] Send invoice #next");
		});
	});

	describe("setting a status (SPEC 0063)", () => {
		const columns = [
			...createNameModeColumns(["Todo"]),
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status" as const, matchTags: [], matchStatus: "/" },
		];
		const markers = {
			doneStatusMarkers: "xX",
			ignoredStatusMarkers: "~",
			replaceArchiveTagWithStatus: true,
			archiveStatusMarkers: "dD",
		};

		function setupStatusActions(
			line: string,
			options: { keepColumnTagOnCompletion?: boolean; onArchiveWrite?: (path: string) => void; prepareFileContentsForWrite?: (file: unknown, contents: string) => string; getKnownStatusMarkers?: () => Iterable<string> } = {},
		) {
			const fileHandle = { path: "tasks.md" };
			const task = parseTask(line, { columns, propertySchema: new TasksPluginSchema(), ...markers });
			const { actions, contents } = setupActions(
				line,
				PropertySchemaOption.TasksPlugin,
				new Map([[task.id, task]]),
				new Map([[task.id, { fileHandle, rowIndex: 0 }]]),
				fileHandle,
				columns,
				options as never,
			);
			const reparse = () => parseTask(contents(), { columns, propertySchema: new TasksPluginSchema(), ...markers });
			return { actions, taskId: task.id, contents, reparse };
		}

		it("offers statuses used in scope next to the task's own", () => {
			const { actions, taskId } = setupStatusActions("- [!] Task #todo", { getKnownStatusMarkers: () => ["?", "x"] });
			const open = actions.getStatusChoices([taskId]).find((section) => section.kind === "open");
			// "/" is the Doing column's status; "x" stays in the closed row.
			expect(open?.choices.map((choice) => choice.marker)).toEqual([" ", "!", "?", "/"]);
		});

		it("replaces only the marker for an open status, leaving a status column for Uncategorized", async () => {
			const { actions, taskId, contents, reparse } = setupStatusActions("- [/] Write  #note 📅 2026-06-20 ^abc");
			await actions.setTaskStatus([taskId], "?");
			expect(contents()).toBe("- [?] Write  #note 📅 2026-06-20 ^abc");
			expect(reparse().column).toBeUndefined();
		});

		it.each([
			[false, "- [X] Write ✅ 2026-06-15"],
			[true, "- [X] Write #todo ✅ 2026-06-15"],
		])("moves to Done with the chosen done marker (keep column metadata: %s)", async (keepColumnTagOnCompletion, expected) => {
			const { actions, taskId, contents } = setupStatusActions("- [ ] Write #todo", { keepColumnTagOnCompletion });
			await actions.setTaskStatus([taskId], "X");
			expect(contents()).toBe(expected);
		});

		it.each([
			["an open marker, removing the completion date", "/", "- [/] Write #note"],
			["another done marker, keeping the completion date", "X", "- [X] Write #note ✅ 2026-06-01"],
			["the cancelled marker, as Cancel task does", "-", "- [-] Write #note"],
		])("changes a done task to %s", async (_name, status, expected) => {
			const { actions, taskId, contents } = setupStatusActions("- [x] Write #note ✅ 2026-06-01");
			await actions.setTaskStatus([taskId], status);
			expect(contents()).toBe(expected);
		});

		it("archives with the chosen archive marker", async () => {
			const onArchiveWrite = vi.fn();
			const { actions, taskId, contents } = setupStatusActions("- [ ] Write #todo", { onArchiveWrite });
			await actions.setTaskStatus([taskId], "D");
			expect(contents()).toBe("- [D] Write ✅ 2026-06-15");
			expect(onArchiveWrite).toHaveBeenCalledWith("tasks.md");
		});

		it("writes an ignored marker and says why the card disappears", async () => {
			vi.mocked(Notice).mockClear();
			const { actions, taskId, contents } = setupStatusActions("- [ ] Write");
			await actions.setTaskStatus([taskId], "~");
			expect(contents()).toBe("- [~] Write");
			expect(Notice).toHaveBeenCalledWith(expect.stringContaining("ignored on this board"));
		});

		it("writes nothing when the chosen status is the current one", async () => {
			const prepareFileContentsForWrite = vi.fn((_file: unknown, contents: string) => contents);
			const { actions, taskId } = setupStatusActions("- [/] Write", { prepareFileContentsForWrite });
			await actions.setTaskStatus([taskId], "/");
			expect(prepareFileContentsForWrite).not.toHaveBeenCalled();
		});
	});

	describe("keeping the column tag on completion", () => {
		const columns = [
			...createNameModeColumns(["Todo", "Doing"]),
			{ id: "office" as ColumnTag, label: "@office", matchMode: "text" as const, matchTags: [] },
			...createPriorityModeColumns([{ id: "high", label: "High", matchPriority: "high" }]),
		];

		function setupColumnActions(
			line: string,
			options: {
				keepColumnTagOnCompletion?: boolean;
				statusMarkerOrder?: string;
				replaceArchiveTagWithStatus?: boolean;
				archiveStatusMarkers?: string;
			} = {},
		) {
			const fileHandle = { path: "tasks.md" };
			const task = parseTask(line, {
				columns,
				propertySchema: new TasksPluginSchema(),
				replaceArchiveTagWithStatus: options.replaceArchiveTagWithStatus,
				archiveStatusMarkers: options.archiveStatusMarkers,
			});
			const { actions, contents } = setupActions(
				line,
				PropertySchemaOption.TasksPlugin,
				new Map([[task.id, task]]),
				new Map([[task.id, { fileHandle, rowIndex: 0 }]]),
				fileHandle,
				columns,
				options,
			);
			return { actions, taskId: task.id, contents };
		}

		it("removes the column tag by default", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [ ] Write #doing ^abc");

			await actions.markDone(taskId);

			expect(contents()).toBe("- [x] Write ✅ 2026-06-15 ^abc");
		});

		it.each([
			["markDone", (actions: TaskActions, id: string) => actions.markDone(id)],
			["toggleDone", (actions: TaskActions, id: string) => actions.toggleDone(id)],
			["moveTasksToColumn", (actions: TaskActions, id: string) => actions.moveTasksToColumn([id], "done")],
		])("keeps the column tag when the setting is on via %s", async (_name, complete) => {
			const { actions, taskId, contents } = setupColumnActions("  * [ ] Write  #note #doing ^abc", {
				keepColumnTagOnCompletion: true,
			});

			await complete(actions, taskId);

			expect(contents()).toBe("  * [x] Write  #note #doing ✅ 2026-06-15 ^abc");
		});

		it.each([
			["markDone", (actions: TaskActions, id: string) => actions.markDone(id)],
			["archiveTasks", (actions: TaskActions, id: string) => actions.archiveTasks([id])],
		])("keeps the priority of a priority-column task via %s", async (_name, complete) => {
			const { actions, taskId, contents } = setupColumnActions("- [ ] Write ⏫");

			await complete(actions, taskId);

			expect(contents()).toContain("⏫");
		});

		it("preserves inline Text column content when completing through the checkbox", async () => {
			const { actions, taskId, contents } = setupColumnActions("  * [ ] Call  Bob @office about invoices #note ^abc");
			await actions.toggleDone(taskId);
			expect(contents()).toBe("  * [x] Call  Bob @office about invoices #note ✅ 2026-06-15 ^abc");
		});

		it("reopens a completed task into its Text column using the preserved literal", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [x] Call Bob @office ✅ 2026-06-01");
			await actions.toggleDone(taskId);
			expect(contents()).toBe("- [ ] Call Bob @office");
			expect(parseTask(contents(), { columns, propertySchema: new TasksPluginSchema() }).column).toBe("office");
		});

		it("advances through the status order with only a marker change", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [ ] Write  #doing", { statusMarkerOrder: " /x" });

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [/] Write  #doing");
		});

		it("returns an unchecked task to its kept column", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [x] Write #doing ✅ 2026-06-01");

			await actions.toggleDone(taskId);

			expect(contents()).toBe("- [ ] Write #doing");
		});

		it("moves a done task out of Done by the normal rules for its kept tag's column", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [x] Write #todo ✅ 2026-06-01");

			await actions.changeColumn(taskId, "doing" as ColumnTag);

			expect(contents()).toBe("- [ ] Write #doing");
		});

		it("removes the column tag on archive by default", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [ ] Write #doing");

			await actions.archiveTasks([taskId]);

			expect(contents()).toBe("- [x] Write #archived ✅ 2026-06-15");
		});

		it("preserves an already-done task's column metadata and missing date on archive", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [X] Write  #doing @office ⏫ ^abc");

			await actions.archiveTasks([taskId]);

			expect(contents()).toBe("- [X] Write  #doing @office ⏫ #archived ^abc");
		});

		it("keeps the column tag when archiving by status with the setting on", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [ ] Write #doing", {
				keepColumnTagOnCompletion: true,
				replaceArchiveTagWithStatus: true,
				archiveStatusMarkers: "d",
			});

			await actions.archiveTasks([taskId]);

			expect(contents()).toBe("- [d] Write #doing ✅ 2026-06-15");
		});

		it("cancels and restores with only a marker change", async () => {
			const cancelled = setupColumnActions("- [ ] Write  #doing");
			await cancelled.actions.cancelTasks([cancelled.taskId]);
			expect(cancelled.contents()).toBe("- [-] Write  #doing");

			const restored = setupColumnActions("- [-] Write  #doing");
			await restored.actions.restoreTasks([restored.taskId]);
			expect(restored.contents()).toBe("- [ ] Write  #doing");
		});

		it("keeps a done task's tags when editing its text", async () => {
			const { actions, taskId, contents } = setupColumnActions("- [x] Write #doing");

			await actions.updateContent(taskId, "Rewrite #doing");

			expect(contents()).toBe("- [x] Rewrite #doing");
		});
	});

	describe("nested source block actions", () => {
		it.each(["duplicate", "delete"] as const)("%s retains complete paragraph and code boundaries", async (operation) => {
			const body = "\n  note\n\n  ```md\n  - [ ] example\n  ```\n\n  paragraph";
			const h = await setupNestedActions("* [x] Parent ^id  " + body + "\n- [ ] Sibling");
			if (operation === "duplicate") {
				await h.actions.duplicateTask(h.taskId);
				expect(h.contents()).toBe("* [x] Parent ^id  " + body + "\n* [ ] Parent  " + body + "\n- [ ] Sibling");
			} else {
				await h.actions.deleteTask(h.taskId);
				expect(h.contents()).toBe("- [ ] Sibling");
			}
		});

		it("coalesces a selected parent and child during a file move while changing both selected headers", async () => {
			const file = { path: "tasks.md" };
			const source = "* [/] Parent\n  - [ ] Child\n\n  ```md\n  - [ ] Example\n  ```\n\n- [ ] Sibling";
			const fileContents = new Map([[file.path, source], ["done.md", "# Done\n"]]);
			const tasksByTaskId = new Map<string, Task>(); const metadataByTaskId = new Map<string, Metadata>();
			await parseNestedFileIntoMaps({ fileHandle: file, fileContents, tasksByTaskId, metadataByTaskId, nested: false });
			const [parent, child] = [...tasksByTaskId.values()];
			const h = setupActionsWithFileMap({ fileContents, tasksByTaskId, metadataByTaskId });
			await h.actions.moveTasksToFile([parent!.id, child!.id], { path: "done.md" } as never, "done");
			expect(fileContents.get("done.md")).toBe("# Done\n* [x] Parent\n  - [x] Child\n\n  ```md\n  - [ ] Example\n  ```\n");
			expect(fileContents.get(file.path)).toBe("\n- [ ] Sibling");
			expect(h.writeCount()).toBe(2);
		});

		it("keeps the complete source item when the destination write fails", async () => {
			const file = { path: "tasks.md" }; const source = "- [ ] Parent\n  note\n\n  paragraph";
			const fileContents = new Map([[file.path, source], ["done.md", ""]]);
			const tasksByTaskId = new Map<string, Task>(); const metadataByTaskId = new Map<string, Metadata>();
			await parseNestedFileIntoMaps({ fileHandle: file, fileContents, tasksByTaskId, metadataByTaskId });
			const h = setupActionsWithFileMap({ fileContents, tasksByTaskId, metadataByTaskId, writeFailurePath: "done.md" });
			await expect(h.actions.moveTasksToFile([[...tasksByTaskId.keys()][0]!], { path: "done.md" } as never, "done")).rejects.toThrow("Disk full");
			expect(fileContents.get(file.path)).toBe(source);
			expect(fileContents.get("done.md")).toBe("");
		});

		it("reparents a note with a code block without changing relative indentation or blank lines", async () => {
			const h = await setupNestedActions("- [ ] Parent\n  - note\n    first\n\n    ```md\n    - [ ] example\n    ```\n  - [ ] Target\n    child note");
			await h.actions.moveSourceBlockRow(h.taskId, 1, 7, "after", 2);
			expect(h.contents()).toBe("- [ ] Parent\n  - [ ] Target\n    child note\n    - note\n      first\n\n      ```md\n      - [ ] example\n      ```");
		});
		it("saves Markdown notes, reloads them, and edits again without losing siblings or children", async () => {
			const h = await setupNestedActions("* [/] Parent  \n  old note\n\n  - [ ] Child\n\n- [ ] Sibling");
			await h.actions.updateContent(h.taskId, "Parent  \nnew note\\\nnext\n\nParagraph");
			expect(h.contents()).toBe("* [/] Parent  \n  new note\\\n  next\n\n  Paragraph\n\n  - [ ] Child\n\n- [ ] Sibling");
			const reloaded = await h.reload();
			expect(reloaded.editableContent).toBe("Parent  \nnew note\\\nnext");
			const paragraph = reloaded.sourceChildren.find(node => node.rawLine.trim() === "Paragraph")!;
			await h.actions.updateSourceBlockRow(reloaded.id, paragraph.rowIndex, "Changed");
			expect(h.contents()).toContain("\n\n  Changed\n\n  - [ ] Child\n\n- [ ] Sibling");
		});

		it("leaves legacy breaks alone during indexing and status changes, then migrates on a saved text edit", async () => {
			const h = await setupNestedActions("- [ ] Parent<br />note #project ^abc123\n- [ ] Sibling");
			expect(h.contents()).toBe("- [ ] Parent<br />note #project ^abc123\n- [ ] Sibling");
			await h.actions.toggleDone(h.taskId);
			expect(h.contents()).toContain("Parent<br />note #project ^abc123");
			const task = await h.reload();
			expect(task.editableContent).toBe("Parent #project ^abc123\nnote");
			await h.actions.updateContent(task.id, task.editableContent);
			expect(h.contents()).toBe("- [x] Parent #project ^abc123\n  note\n- [ ] Sibling");
		});

		it("grows and shrinks a nested note as one Markdown item, preserving an adjacent item", async () => {
			const h = await setupNestedActions("- [ ] Parent\n  - note\n  - [ ] Child");
			await h.actions.updateSourceBlockRow(h.taskId, 1, "- note\n  second\n\n  ```md\n  - [ ] example\n  ```");
			expect(h.contents()).toBe("- [ ] Parent\n  - note\n    second\n\n    ```md\n    - [ ] example\n    ```\n  - [ ] Child");
			const task = await h.reload();
			expect(task.sourceChildren[0]?.source?.endRowIndex).toBe(7);
			await h.actions.updateSourceBlockRow(task.id, 1, "- short");
			expect(h.contents()).toBe("- [ ] Parent\n  - short\n\n    ```md\n    - [ ] example\n    ```\n  - [ ] Child");
		});

		it("keeps a body snapshot stale after a source-only refresh and rejects the old editor", async () => {
			const h = await setupNestedActions("- [ ] Parent\n  note");
			const snapshot = h.task.source!;
			await h.actions.updateContent(h.taskId, "Parent\nexternal");
			const task = await h.reload();
			expect(task.id).toBe(h.taskId);
			await expect(h.actions.updateContent(task.id, "Parent\nstale", [], snapshot)).rejects.toThrow("Task changed");
			expect(h.contents()).toBe("- [ ] Parent\n  external");
		});

		it("does not let a stale subtask checkbox overwrite a newly inserted note before the store refreshes", async () => {
			const h = await setupNestedActions("- [ ] Parent\n  - [ ] Child");
			await h.actions.updateContent(h.taskId, "Parent\nnew note");
			await expect(h.actions.toggleSourceTaskStatus(h.taskId, 1)).rejects.toThrow("Task changed");
			expect(h.contents()).toBe("- [ ] Parent\n  new note\n  - [ ] Child");
		});

		it("saves text and dates together with metadata on the task header", async () => {
			const h = await setupNestedActions("- [ ] Parent\n  old", { propertySchemaOption: PropertySchemaOption.TasksPlugin });
			await h.actions.updateContent(h.taskId, "Changed  \nnew note", [{ key: "due", value: "2026-11-24" }]);
			expect(h.contents()).toBe("- [ ] Changed 📅 2026-11-24  \n  new note");
		});

		it("updates subtask and raw source rows without changing siblings", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] Child\n  - raw note",
			);

			await actions.updateSourceBlockRow(taskId, 1, "- [ ] Updated child #tag");
			expect(contents()).toBe("- [ ] Parent\n  - [ ] Updated child #tag\n  - raw note");

			const raw = await setupNestedActions("- [ ] Parent\n  - [ ] Child\n  - raw note");
			await raw.actions.updateSourceBlockRow(raw.taskId, 2, "- updated raw");
			expect(raw.contents()).toBe("- [ ] Parent\n  - [ ] Child\n  - updated raw");
		});

		it("preserves raw list bullets when editing raw list item text", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - raw note",
			);

			await actions.updateSourceBlockRow(taskId, 1, "- updated raw");

			expect(contents()).toBe("- [ ] Parent\n  - updated raw");
		});

		it("edits ignored task rows as task content", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [-] Ignored child",
				{ ignoredStatusMarkers: "-" },
			);

			await actions.updateSourceBlockRow(taskId, 1, "- [-] Still ignored");

			expect(contents()).toBe("- [ ] Parent\n  - [-] Still ignored");
		});

		it("cycles only the clicked subtask status", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] Child\n  - [ ] Sibling",
				{ statusMarkerOrder: "/" },
			);

			await actions.toggleSourceTaskStatus(taskId, 1);

			expect(contents()).toBe("- [ ] Parent\n  - [/] Child\n  - [ ] Sibling");
		});

		it("rejects with a reason instead of silently doing nothing when the task or row is gone", async () => {
			const { actions, taskId, contents } = await setupNestedActions("- [ ] Parent\n  - [ ] Child\n  - note");

			await expect(actions.toggleSourceTaskStatus("missing", 1)).rejects.toThrow("no longer on the board");
			await expect(actions.toggleSourceTaskStatus(taskId, 2)).rejects.toThrow("not a subtask");
			await expect(actions.moveSourceBlockRow("missing", 1, 2, "after", 1)).rejects.toThrow("no longer on the board");
			expect(contents()).toBe("- [ ] Parent\n  - [ ] Child\n  - note");
		});

		it("adds a completion date only to the subtask completing with a custom Done marker", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  + [/] Child ^child\n  - [ ] Sibling",
				{ doneStatusMarkers: "✓", propertySchemaOption: PropertySchemaOption.Dataview },
			);

			await actions.toggleSourceTaskStatus(taskId, 1);

			expect(contents()).toBe("- [ ] Parent\n  + [✓] Child [completion:: 2026-06-15] ^child\n  - [ ] Sibling");
		});

		// SPEC 0059 counts cancelled subtasks as done for display only.
		it("writes no completion date when a subtask is cancelled", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] Child",
				{ statusMarkerOrder: "-", propertySchemaOption: PropertySchemaOption.Dataview },
			);

			await actions.toggleSourceTaskStatus(taskId, 1);

			expect(contents()).toBe("- [ ] Parent\n  - [-] Child");
		});

		it("cycles a subtask into an ignored marker row-local", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [/] Child",
				{
					statusMarkerOrder: "/-",
					ignoredStatusMarkers: "-",
				},
			);

			await actions.toggleSourceTaskStatus(taskId, 1);

			expect(contents()).toBe("- [ ] Parent\n  - [-] Child");
		});

		it("reopens done subtasks without touching the parent", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [x] Child [done:: 2026-06-01] ^child",
				{ propertySchemaOption: PropertySchemaOption.Dataview },
			);

			await actions.toggleSourceTaskStatus(taskId, 1);

			expect(contents()).toBe("- [ ] Parent\n  - [ ] Child ^child");
		});

		it("keeps a nested task's completion date while its archive tag still applies", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [x] Child #archived ✅ 2026-06-01",
				{ propertySchemaOption: PropertySchemaOption.TasksPlugin },
			);

			await actions.toggleSourceTaskStatus(taskId, 1);

			expect(contents()).toBe("- [ ] Parent\n  - [ ] Child #archived ✅ 2026-06-01");
		});

		it("cycles a custom done subtask marker back to the start", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [D] Child",
				{
					doneStatusMarkers: "D",
					statusMarkerOrder: "/D",
				},
			);

			await actions.toggleSourceTaskStatus(taskId, 1);

			expect(contents()).toBe("- [ ] Parent\n  - [ ] Child");
		});

		describe("picking a subtask's status (SPEC 0063)", () => {
			it("sets an open marker in one step, skipping the cycle", async () => {
				const { actions, taskId, contents } = await setupNestedActions(
					"- [ ] Parent\n  - [ ] Child\n  - [ ] Sibling",
					{ statusMarkerOrder: "/!" },
				);
				await actions.setSourceTaskStatus(taskId, 1, "!");
				expect(contents()).toBe("- [ ] Parent\n  - [!] Child\n  - [ ] Sibling");
			});

			it("stamps a completion date for a chosen done marker and removes it when reopened", async () => {
				const { actions, taskId, contents } = await setupNestedActions(
					"- [ ] Parent\n  - [/] Child ^child",
					{ doneStatusMarkers: "xX", propertySchemaOption: PropertySchemaOption.Dataview },
				);
				await actions.setSourceTaskStatus(taskId, 1, "X");
				expect(contents()).toBe("- [ ] Parent\n  - [X] Child [completion:: 2026-06-15] ^child");

				const reopened = await setupNestedActions(contents(), { doneStatusMarkers: "xX", propertySchemaOption: PropertySchemaOption.Dataview });
				await reopened.actions.setSourceTaskStatus(reopened.taskId, 1, "?");
				expect(reopened.contents()).toBe("- [ ] Parent\n  - [?] Child ^child");
			});

			it("writes an ignored marker on the subtask only", async () => {
				const { actions, taskId, contents } = await setupNestedActions(
					"- [ ] Parent\n  - [/] Child",
					{ ignoredStatusMarkers: "~" },
				);
				await actions.setSourceTaskStatus(taskId, 1, "~");
				expect(contents()).toBe("- [ ] Parent\n  - [~] Child");
			});

			it("writes nothing for the current status, and rejects a stale row", async () => {
				const { actions, taskId, contents } = await setupNestedActions("- [ ] Parent\n  - [/] Child\n  - note");
				const before = contents();
				await actions.setSourceTaskStatus(taskId, 1, "/");
				expect(contents()).toBe(before);
				await expect(actions.setSourceTaskStatus(taskId, 2, "x")).rejects.toThrow("not a subtask");
			});
		});

		it("deletes the full owned source block for a parent card", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] Child\n- [ ] Sibling",
			);

			await actions.deleteTask(taskId);

			expect(contents()).toBe("- [ ] Sibling");
		});

		it("duplicates the full owned source block and resets only the parent copy", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [x] Parent ^abc123\n  - [x] Child\n- [ ] Sibling",
			);

			await actions.duplicateTask(taskId);

			expect(contents()).toBe(
				"- [x] Parent ^abc123\n  - [x] Child\n- [ ] Parent\n  - [x] Child\n- [ ] Sibling",
			);
		});

		it("batches multi-card delete and duplicate in one file without row-index drift", async () => {
			const file = { path: "tasks.md" };
			const fileContents = new Map([
				["tasks.md", "- [ ] First\n  - [ ] Child\n- [ ] Second\n- [ ] Third"],
			]);
			const tasksByTaskId = new Map<string, Task>();
			const metadataByTaskId = new Map<string, Metadata>();

			await parseNestedFileIntoMaps({
				fileHandle: file,
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
				nested: false,
			});
			const tasks = Array.from(tasksByTaskId.values());
			const [first, child, second] = tasks;
			const { actions } = setupActionsWithFileMap({
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
			});

			// Parent + descendant + sibling selected together: parent subsumes child.
			await actions.duplicateTasks([first!.id, child!.id, second!.id]);
			expect(fileContents.get("tasks.md")).toBe(
				"- [ ] First\n  - [ ] Child\n- [ ] First\n  - [ ] Child\n- [ ] Second\n- [ ] Second\n- [ ] Third",
			);

			// Re-index and batch-delete parent + descendant + sibling in one write.
			tasksByTaskId.clear();
			metadataByTaskId.clear();
			fileContents.set("tasks.md", "- [ ] First\n  - [ ] Child\n- [ ] Second\n- [ ] Third");
			await parseNestedFileIntoMaps({
				fileHandle: file,
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
				nested: false,
			});
			const reloaded = Array.from(tasksByTaskId.values());
			await actions.deleteTasks([reloaded[0]!.id, reloaded[1]!.id, reloaded[2]!.id]);
			expect(fileContents.get("tasks.md")).toBe("- [ ] Third");
		});

		it.each([" ", "X"])("moves a [%s] source block to Done in another file, completing only the parent row", async (marker) => {
			const sourceFile = { path: "source.md" };
			const destinationFile = { path: "done.md" };
			const fileContents = new Map([
				["source.md", `- [${marker}] Parent\n  - [ ] Child\n- [ ] Sibling`],
				["done.md", "# Done"],
			]);
			const tasksByTaskId = new Map<string, Task>();
			const metadataByTaskId = new Map<string, Metadata>();

			await parseNestedFileIntoMaps({
				fileHandle: sourceFile,
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
			});
			const task = Array.from(tasksByTaskId.values())[0]!;
			const { actions } = setupActionsWithFileMap({
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
				propertySchemaOption: PropertySchemaOption.TasksPlugin,
			});

			await actions.moveTasksToFile([task.id], destinationFile as never, "done");

			expect(fileContents.get("source.md")).toBe("- [ ] Sibling");
			expect(fileContents.get("done.md")).toBe("# Done\n- [x] Parent ✅ 2026-06-15\n  - [ ] Child");
		});
	});

	describe("subtask block operations", () => {
		it("adds a subtask or raw note as sibling or child", async () => {
			const { actions, taskId, contents, reload } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] Child",
			);

			// Add sibling task below Child (rowIndex = 1); the returned index lets the card auto-open the editor (#253)
			await expect(actions.addSourceBlockRow(taskId, 1, "sibling", "task")).resolves.toBe(2);
			expect(contents()).toBe("- [ ] Parent\n  - [ ] Child\n  - [ ] New subtask");

			// Add child raw note under Child (rowIndex = 1)
			await reload();
			await expect(actions.addSourceBlockRow(taskId, 1, "child", "raw")).resolves.toBe(2);
			expect(contents()).toBe("- [ ] Parent\n  - [ ] Child\n    - New note\n  - [ ] New subtask");
		});

		it("deletes a subtask and all of its descendants", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] A\n    - [ ] B\n  - [ ] C",
			);

			// Delete A (rowIndex = 1), which should also delete B (rowIndex = 2)
			await actions.deleteSourceBlockRow(taskId, 1);
			expect(contents()).toBe("- [ ] Parent\n  - [ ] C");
		});

		it("moves a subtask up/down and shifts indentation", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] A\n    - [ ] B\n  - [ ] C",
			);

			// Move C (rowIndex = 3) up, and shift indentation to targetDepth = 2 (become child of A/B)
			await actions.moveSourceBlockRow(taskId, 3, 2, "before", 2);
			expect(contents()).toBe("- [ ] Parent\n  - [ ] A\n    - [ ] C\n    - [ ] B");
		});

		it("restricts targetDepth to at least 1 to prevent escaping parent card", async () => {
			const { actions, taskId, contents } = await setupNestedActions(
				"- [ ] Parent\n  - [ ] A\n    - [ ] B\n  - [ ] C",
			);

			// Attempt to move C (rowIndex = 3) to targetDepth = 0 (clamped to 1, stays under Parent)
			await actions.moveSourceBlockRow(taskId, 3, 2, "before", 0);
			expect(contents()).toBe("- [ ] Parent\n  - [ ] A\n  - [ ] C\n    - [ ] B");
		});
	});

	describe("date and priority property updates", () => {
		it("sets and clears Tasks-plugin date properties", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice 📅 2026-06-01 ^abc123",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.applyPropertyEdits(taskId, [{ key: "due", value: "2026-06-15" }]);
			expect(contents()).toBe("- [ ] Send invoice 📅 2026-06-15 ^abc123");

			const refreshed = setupActionsForLine(contents(), PropertySchemaOption.TasksPlugin, new TasksPluginSchema());
			await refreshed.actions.applyPropertyEdits(refreshed.taskId, [{ key: "due", value: "" }]);
			expect(refreshed.contents()).toBe("- [ ] Send invoice ^abc123");
		});

		it("sets and clears Dataview date properties", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice [scheduled:: 2026-06-01] ^abc123",
				PropertySchemaOption.Dataview,
				new DataviewSchema(),
			);

			await actions.applyPropertyEdits(taskId, [{ key: "scheduled", value: "2026-06-15" }]);
			expect(contents()).toBe("- [ ] Send invoice [scheduled:: 2026-06-15] ^abc123");

			const refreshed = setupActionsForLine(contents(), PropertySchemaOption.Dataview, new DataviewSchema());
			await refreshed.actions.applyPropertyEdits(refreshed.taskId, [{ key: "scheduled", value: "" }]);
			expect(refreshed.contents()).toBe("- [ ] Send invoice ^abc123");
		});

		it("applies several date and priority edits in one write, treating empty values as clears", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice 📅 2026-06-01 ⏳ 2026-05-20 ^abc123",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			// A single call must handle all fields: separate per-field writes
			// would look up the task id again after the row content (and thus
			// the content-hashed id) had already changed.
			await actions.applyPropertyEdits(taskId, [
				{ key: "due", value: "2026-06-15" },
				{ key: "scheduled", value: "" },
				{ key: "start", value: "2026-06-10" },
				{ key: "priority", value: "high" },
			]);

			expect(contents()).toBe(
				"- [ ] Send invoice 📅 2026-06-15 🛫 2026-06-10 ⏫ ^abc123",
			);
		});

		it("leaves date property updates unchanged when schema is none", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice",
				PropertySchemaOption.None,
				new NoneSchema(),
			);

			await actions.applyPropertyEdits(taskId, [{ key: "start", value: "2026-06-15" }]);

			expect(contents()).toBe("- [ ] Send invoice");
		});
	});

	describe("batched multi-task updates", () => {
		async function setupMultiFileTasks(files: Record<string, string>) {
			const fileContents = new Map(Object.entries(files));
			const tasksByTaskId = new Map<string, Task>();
			const metadataByTaskId = new Map<string, Metadata>();

			for (const path of Object.keys(files)) {
				await parseNestedFileIntoMaps({
					fileHandle: { path },
					fileContents,
					tasksByTaskId,
					metadataByTaskId,
				});
			}

			return { fileContents, tasksByTaskId, metadataByTaskId };
		}

		it("writes each file once when retagging tasks across files", async () => {
			const { fileContents, tasksByTaskId, metadataByTaskId } = await setupMultiFileTasks({
				"a.md": "- [ ] One #sprint-1\n- [ ] Two #sprint-1",
				"b.md": "- [ ] Three #sprint-1",
			});
			const { actions, writeCount } = setupActionsWithFileMap({
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
			});

			await actions.updateSwimlaneTag(
				Array.from(tasksByTaskId.keys()),
				"sprint-2",
				"sprint-",
				[],
			);

			expect(fileContents.get("a.md")).toBe("- [ ] One #sprint-2\n- [ ] Two #sprint-2");
			expect(fileContents.get("b.md")).toBe("- [ ] Three #sprint-2");
			expect(writeCount()).toBe(2);
		});

		it("sets a picked status on selected cards across files, writing each file once (SPEC 0063)", async () => {
			const { fileContents, tasksByTaskId, metadataByTaskId } = await setupMultiFileTasks({
				"a.md": "- [ ] One\n- [/] Two",
				"b.md": "- [?] Three",
			});
			const { actions, writeCount } = setupActionsWithFileMap({ fileContents, tasksByTaskId, metadataByTaskId });
			const ids = Array.from(tasksByTaskId.keys());
			const [, twoId] = ids;

			expect(actions.getSharedStatus(ids)).toBeUndefined();
			expect(actions.getSharedStatus([twoId!])).toBe("/");

			await actions.setTaskStatus(ids, "!");

			expect(fileContents.get("a.md")).toBe("- [!] One\n- [!] Two");
			expect(fileContents.get("b.md")).toBe("- [!] Three");
			expect(writeCount()).toBe(2);
		});

		it("writes once when updating a swimlane property for several tasks in one file", async () => {
			const { fileContents, tasksByTaskId, metadataByTaskId } = await setupMultiFileTasks({
				"a.md": "- [ ] One 📅 2026-06-01\n- [ ] Two 📅 2026-06-02",
			});
			const { actions, writeCount } = setupActionsWithFileMap({
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
				propertySchemaOption: PropertySchemaOption.TasksPlugin,
			});

			await actions.updateSwimlaneProperty(
				Array.from(tasksByTaskId.keys()),
				"due",
				new Date(Date.UTC(2026, 5, 15)),
			);

			expect(fileContents.get("a.md")).toBe(
				"- [ ] One 📅 2026-06-15\n- [ ] Two 📅 2026-06-15",
			);
			expect(writeCount()).toBe(1);
		});

		it("moves tasks to done in one write, adding only missing completion dates", async () => {
			const { fileContents, tasksByTaskId, metadataByTaskId } = await setupMultiFileTasks({
				"a.md": "- [ ] One\n- [x] Two ✅ 2026-06-01\n- [X] Three",
			});
			const { actions, writeCount } = setupActionsWithFileMap({
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
				propertySchemaOption: PropertySchemaOption.TasksPlugin,
			});

			await actions.moveTasksToColumn(Array.from(tasksByTaskId.keys()), "done");

			expect(fileContents.get("a.md")).toBe(
				"- [x] One ✅ 2026-06-15\n- [x] Two ✅ 2026-06-01\n- [x] Three ✅ 2026-06-15",
			);
			expect(writeCount()).toBe(1);
		});

		it("skips the write entirely when nothing changes", async () => {
			const { fileContents, tasksByTaskId, metadataByTaskId } = await setupMultiFileTasks({
				"a.md": "- [x] One\n- [x] Two",
			});
			const { actions, writeCount } = setupActionsWithFileMap({
				fileContents,
				tasksByTaskId,
				metadataByTaskId,
			});

			await actions.moveTasksToColumn(Array.from(tasksByTaskId.keys()), "done");

			expect(fileContents.get("a.md")).toBe("- [x] One\n- [x] Two");
			expect(writeCount()).toBe(0);
		});
	});

	describe("swimlane property updates", () => {
		it("rewrites only the due date when moving between Tasks-plugin date lanes", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice #today 📅 2026-06-01 ^abc123",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.updateSwimlaneProperty([taskId], "due", new Date(Date.UTC(2026, 5, 15)));

			expect(contents()).toBe("- [ ] Send invoice #today 📅 2026-06-15 ^abc123");
		});

		it("adds the lane's due date to a task without one", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice ^abc123",
				PropertySchemaOption.Dataview,
				new DataviewSchema(),
			);

			await actions.updateSwimlaneProperty([taskId], "due", new Date(Date.UTC(2026, 5, 15)));

			expect(contents()).toBe("- [ ] Send invoice [due:: 2026-06-15] ^abc123");
		});

		it("removes the date when dropping into the unassigned lane", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice 📅 2026-06-01",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.updateSwimlaneProperty([taskId], "due", null);

			expect(contents()).toBe("- [ ] Send invoice");
		});

		it("maps Tasks-plugin priority lane weights back to priority emojis", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice 🔼",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.updateSwimlaneProperty([taskId], "priority", 4);

			expect(contents()).toBe("- [ ] Send invoice ⏫");
		});

		it("writes Dataview priority lane values as inline fields", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice [priority:: low]",
				PropertySchemaOption.Dataview,
				new DataviewSchema(),
			);

			await actions.updateSwimlaneProperty([taskId], "priority", "high");

			expect(contents()).toBe("- [ ] Send invoice [priority:: high]");
		});

		it("leaves tasks unchanged for non-writable property lanes", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice ➕ 2026-06-01",
				PropertySchemaOption.TasksPlugin,
				new TasksPluginSchema(),
			);

			await actions.updateSwimlaneProperty([taskId], "created", new Date(Date.UTC(2026, 5, 15)));

			expect(contents()).toBe("- [ ] Send invoice ➕ 2026-06-01");
		});

		it("does nothing when property schema is none", async () => {
			const { actions, taskId, contents } = setupActionsForLine(
				"- [ ] Send invoice",
				PropertySchemaOption.None,
				new NoneSchema(),
			);

			await actions.updateSwimlaneProperty([taskId], "due", new Date(Date.UTC(2026, 5, 15)));

			expect(contents()).toBe("- [ ] Send invoice");
		});
	});

	describe("new task insertion settings", () => {
		it("reads the current settings for each creation and preserves metadata and the write hook", async () => {
			let position: "top" | "bottom" = "top";
			const prepare = vi.fn((_file, contents: string) => contents);
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks\nOld\n# Next", PropertySchemaOption.Dataview,
				undefined, undefined, undefined, [],
				{ getTaskInsertionSettings: () => ({ newTaskHeading: "Tasks", newTaskPosition: position }), prepareFileContentsForWrite: prepare },
			);
			await actions.createTask(fileHandle as never, "First", "doing" as ColumnTag, ["home"], { due: "2026-06-15" }, { key: "scheduled", value: "2026-06-16" });
			expect(contents()).toBe("# Tasks\n- [ ] First #doing #home [scheduled:: 2026-06-16] [due:: 2026-06-15]\nOld\n# Next");
			position = "bottom";
			await actions.createTask(fileHandle as never, "Second", "doing" as ColumnTag);
			expect(contents()).toContain("Old\n- [ ] Second #doing\n# Next");
			expect(prepare).toHaveBeenCalledTimes(2);
		});
		it("does not write when the selected destination has unclosed frontmatter", async () => {
			const prepare = vi.fn((_file, contents: string) => contents);
			const { actions, fileHandle, contents } = setupActions("---\ntitle: Test", PropertySchemaOption.None, undefined, undefined, undefined, [], { prepareFileContentsForWrite: prepare });
			await expect(actions.createTask(fileHandle as never, "Task", "doing" as ColumnTag)).rejects.toThrow("frontmatter");
			expect(contents()).toBe("---\ntitle: Test");
			expect(prepare).not.toHaveBeenCalled();
		});
	});

	describe("createTask date properties", () => {
		it("writes Tasks-plugin dates when creating a task", async () => {
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks",
				PropertySchemaOption.TasksPlugin,
			);

			await actions.createTask(
				fileHandle as never,
				"New task",
				"in-progress" as never,
				["project/alpha"],
				{ due: "2026-06-15", scheduled: "2026-06-16", start: "2026-06-17" },
			);

			expect(contents()).toBe(
				"# Tasks\n- [ ] New task #in-progress #project/alpha 📅 2026-06-15 ⏳ 2026-06-16 🛫 2026-06-17",
			);
		});

		it("writes Dataview dates when creating a task", async () => {
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks",
				PropertySchemaOption.Dataview,
			);

			await actions.createTask(
				fileHandle as never,
				"New task",
				"in-progress" as never,
				[],
				{ due: "2026-06-15", start: "2026-06-17" },
			);

			expect(contents()).toBe(
				"# Tasks\n- [ ] New task #in-progress [due:: 2026-06-15] [start:: 2026-06-17]",
			);
		});

		it("ignores create-task dates when schema is none", async () => {
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks",
				PropertySchemaOption.None,
			);

			await actions.createTask(
				fileHandle as never,
				"New task",
				"in-progress" as never,
				[],
				{ due: "2026-06-15" },
			);

			expect(contents()).toBe("# Tasks\n- [ ] New task #in-progress");
		});

		it("uses the status marker when creating a task in a status column", async () => {
			const doingColumn: ColumnDefinition = {
				id: "doing" as ColumnTag,
				label: "Doing",
				matchMode: "status",
				matchTags: [],
				matchStatus: "/",
			};
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks",
				PropertySchemaOption.None,
				new Map(),
				new Map(),
				{ path: "tasks.md" },
				[doingColumn],
			);

			await actions.createTask(fileHandle as never, "New task", "doing" as ColumnTag);

			expect(contents()).toBe("# Tasks\n- [/] New task");
		});

		it("uses the priority value when creating a task in a Tasks priority column", async () => {
			const highColumn: ColumnDefinition = {
				id: "high" as ColumnTag,
				label: "High",
				matchMode: "priority",
				matchTags: [],
				matchPriority: "high",
			};
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks",
				PropertySchemaOption.TasksPlugin,
				new Map(),
				new Map(),
				{ path: "tasks.md" },
				[highColumn],
			);

			await actions.createTask(fileHandle as never, "New task", "high" as ColumnTag);

			expect(contents()).toBe("# Tasks\n- [ ] New task ⏫");
		});

		it("uses the priority value when creating a task in a Dataview priority column", async () => {
			const highColumn: ColumnDefinition = {
				id: "high" as ColumnTag,
				label: "High",
				matchMode: "priority",
				matchTags: [],
				matchPriority: "high",
				matchPropertySchema: PropertySchemaOption.Dataview,
			};
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks",
				PropertySchemaOption.Dataview,
				new Map(),
				new Map(),
				{ path: "tasks.md" },
				[highColumn],
			);

			await actions.createTask(fileHandle as never, "New task", "high" as ColumnTag);

			expect(contents()).toBe("# Tasks\n- [ ] New task [priority:: high]");
		});

		it("uses the column priority schema when creating a task", async () => {
			const highColumn: ColumnDefinition = {
				id: "high" as ColumnTag,
				label: "High",
				matchMode: "priority",
				matchTags: [],
				matchPriority: "high",
				matchPropertySchema: PropertySchemaOption.TasksPlugin,
			};
			const { actions, fileHandle, contents } = setupActions(
				"# Tasks",
				PropertySchemaOption.Dataview,
				new Map(),
				new Map(),
				{ path: "tasks.md" },
				[highColumn],
			);

			await actions.createTask(fileHandle as never, "New task", "high" as ColumnTag);

			expect(contents()).toBe("# Tasks\n- [ ] New task ⏫");
		});
	});

	describe("pickFileForNewTask with date templates and scope", () => {
		it("picks the resolved defaultTaskFile date template when it exists and is in scope", () => {
			const dailyFile = new TFile();
			(dailyFile as any).path = "daily/2026-06-15.md";
			const filesByPath = new Map<string, TFile>([["daily/2026-06-15.md", dailyFile]]);

			const actions = createTaskActions({
				tasksByTaskId: new Map() as never,
				metadataByTaskId: new Map() as never,
				vault: {
					getMarkdownFiles: () => [dailyFile],
					getAbstractFileByPath: (path: string) => filesByPath.get(path) ?? null,
				} as never,
				workspace: {} as never,
				getFilenameFilter: () => ["daily/2026-06-15.md"],
				getExcludeFilter: () => null,
				getBoardFolderPath: () => null,
				getPlacementTagsForColumn: (c) => [c],
				getColumnDefinitions: () => [],
				getDefaultTaskFile: () => "daily/{{YYYY-MM-DD}}.md",
				getLastUsedTaskFile: () => null,
				setLastUsedTaskFile: () => undefined,
				getPropertySchemaOption: () => PropertySchemaOption.None,
				getStatusMarkerOrder: () => "",
				getCurrentDate: () => new Date(2026, 5, 15, 12),
				getManualOrder: () => ({}),
				setManualOrder: () => undefined,
			});

			const onFileSelected = vi.fn();
			actions.pickFileForNewTask("uncategorised", {} as never, onFileSelected);

			expect(onFileSelected).toHaveBeenCalledWith(dailyFile);
		});

		it("falls back to lastUsedTaskFile when defaultTaskFile date template does not exist", () => {
			const projectFile = new TFile();
			(projectFile as any).path = "projects/alpha.md";
			const filesByPath = new Map<string, TFile>([["projects/alpha.md", projectFile]]);

			const actions = createTaskActions({
				tasksByTaskId: new Map() as never,
				metadataByTaskId: new Map() as never,
				vault: {
					getMarkdownFiles: () => [projectFile],
					getAbstractFileByPath: (path: string) => filesByPath.get(path) ?? null,
				} as never,
				workspace: {} as never,
				getFilenameFilter: () => ["projects"],
				getExcludeFilter: () => null,
				getBoardFolderPath: () => null,
				getPlacementTagsForColumn: (c) => [c],
				getColumnDefinitions: () => [],
				getDefaultTaskFile: () => "daily/{{YYYY-MM-DD}}.md",
				getLastUsedTaskFile: () => "projects/alpha.md",
				setLastUsedTaskFile: () => undefined,
				getPropertySchemaOption: () => PropertySchemaOption.None,
				getStatusMarkerOrder: () => "",
				getCurrentDate: () => new Date(2026, 5, 15, 12),
				getManualOrder: () => ({}),
				setManualOrder: () => undefined,
			});

			const onFileSelected = vi.fn();
			actions.pickFileForNewTask("uncategorised", {} as never, onFileSelected);

			expect(onFileSelected).toHaveBeenCalledWith(projectFile);
		});

		it("shows file picker menu with resolved missing path error when default file is not found", () => {
			const actions = createTaskActions({
				tasksByTaskId: new Map() as never,
				metadataByTaskId: new Map() as never,
				vault: {
					getMarkdownFiles: () => [],
					getAbstractFileByPath: () => null,
				} as never,
				workspace: {} as never,
				getFilenameFilter: () => null,
				getExcludeFilter: () => null,
				getBoardFolderPath: () => null,
				getPlacementTagsForColumn: (c) => [c],
				getColumnDefinitions: () => [],
				getDefaultTaskFile: () => "daily/{{YYYY-MM-DD}}.md",
				getLastUsedTaskFile: () => null,
				setLastUsedTaskFile: () => undefined,
				getPropertySchemaOption: () => PropertySchemaOption.None,
				getStatusMarkerOrder: () => "",
				getCurrentDate: () => new Date(2026, 5, 15, 12),
				getManualOrder: () => ({}),
				setManualOrder: () => undefined,
			});

			const onFileSelected = vi.fn();
			const mockEvent = {
				target: {
					getBoundingClientRect: () => ({ top: 10, height: 20, left: 10, width: 20 }),
				},
			};
			actions.pickFileForNewTask("uncategorised", mockEvent as never, onFileSelected);

			expect(showFilePickerMenu).toHaveBeenCalledWith(
				expect.objectContaining({
					pinnedEntries: [{ title: "★ daily/2026-06-15.md (not found)" }],
				}),
			);
		});

		it("shows file picker menu with outside-scope error when default file is excluded", () => {
			const dailyFile = new TFile();
			(dailyFile as any).path = "daily/2026-06-15.md";
			const filesByPath = new Map<string, TFile>([["daily/2026-06-15.md", dailyFile]]);

			const actions = createTaskActions({
				tasksByTaskId: new Map() as never,
				metadataByTaskId: new Map() as never,
				vault: {
					getMarkdownFiles: () => [dailyFile],
					getAbstractFileByPath: (path: string) => filesByPath.get(path) ?? null,
				} as never,
				workspace: {} as never,
				getFilenameFilter: () => ["daily"],
				getExcludeFilter: () => ["daily/2026-06-15.md"],
				getBoardFolderPath: () => null,
				getPlacementTagsForColumn: (c) => [c],
				getColumnDefinitions: () => [],
				getDefaultTaskFile: () => "daily/{{YYYY-MM-DD}}.md",
				getLastUsedTaskFile: () => null,
				setLastUsedTaskFile: () => undefined,
				getPropertySchemaOption: () => PropertySchemaOption.None,
				getStatusMarkerOrder: () => "",
				getCurrentDate: () => new Date(2026, 5, 15, 12),
				getManualOrder: () => ({}),
				setManualOrder: () => undefined,
			});

			const onFileSelected = vi.fn();
			const mockEvent = {
				target: {
					getBoundingClientRect: () => ({ top: 10, height: 20, left: 10, width: 20 }),
				},
			};
			actions.pickFileForNewTask("uncategorised", mockEvent as never, onFileSelected);

			expect(showFilePickerMenu).toHaveBeenCalledWith(
				expect.objectContaining({
					pinnedEntries: [{ title: "★ daily/2026-06-15.md (outside scope)" }],
				}),
			);
		});
	});

	describe("Today's daily note destination", () => {
		const mockEvent = {
			target: {
				getBoundingClientRect: () => ({ top: 10, height: 20, left: 10, width: 20 }),
			},
		};

		/** A target captured when the draft started; createTask re-resolves it. */
		const dailyNoteDraft = (path: string) => ({
			kind: "dailyNote" as const,
			path,
			file: null,
			source: { kind: "unconfigured" as const },
		});

		function setup({
			existing = [] as string[],
			now = new Date(2026, 10, 1, 12),
			filenameFilter = null as string[] | null,
			defaultTaskFile = null as string | null,
			lastUsedTaskFile = null as string | null,
			source = { kind: "override", pattern: "daily/{{YYYY-MM-DD}}", dateFormat: "YYYY-MM-DD", templatePath: null } as DailyNoteSource,
			contents = {} as Record<string, string>,
			newTaskHeading = "",
			create = undefined as ((path: string, data: string) => Promise<TFile>) | undefined,
		} = {}) {
			const makeFile = (path: string) => {
				const file = new TFile();
				(file as any).path = path;
				return file;
			};
			const filesByPath = new Map<string, TFile>(
				[...existing, ...Object.keys(contents)].map((path) => [path, makeFile(path)]),
			);
			const folders = new Set<string>();
			const fileContents = new Map(Object.entries(contents));
			const defaultCreate = async (path: string, data: string) => {
				const file = makeFile(path);
				filesByPath.set(path, file);
				fileContents.set(path, data);
				return file;
			};
			let currentDate = now;
			let lastUsed = lastUsedTaskFile;
			const actions = createTaskActions({
				tasksByTaskId: new Map() as never,
				metadataByTaskId: new Map() as never,
				vault: {
					getMarkdownFiles: () => [...filesByPath.values()],
					getAbstractFileByPath: (path: string) =>
						filesByPath.get(path) ?? (folders.has(path) ? { path } : null),
					createFolder: async (path: string) => {
						folders.add(path);
					},
					create: (path: string, data: string) => (create ?? defaultCreate)(path, data),
					read: async (file: TFile) => fileContents.get(file.path) ?? "",
					modify: async (file: TFile, data: string) => {
						fileContents.set(file.path, data);
					},
				} as never,
				workspace: {} as never,
				getTaskInsertionSettings: () => ({ newTaskHeading }),
				getFilenameFilter: () => filenameFilter,
				getExcludeFilter: () => null,
				getBoardFolderPath: () => null,
				getPlacementTagsForColumn: (c) => [c],
				getColumnDefinitions: () => [],
				getDefaultTaskFile: () => defaultTaskFile,
				getLastUsedTaskFile: () => lastUsed,
				setLastUsedTaskFile: (path) => {
					lastUsed = path;
				},
				getDailyNoteSource: () => source,
				getPropertySchemaOption: () => PropertySchemaOption.None,
				getStatusMarkerOrder: () => "",
				getCurrentDate: () => currentDate,
				getManualOrder: () => ({}),
				setManualOrder: () => undefined,
			});
			const pinnedEntries = (onFileSelected = vi.fn()) => {
				vi.mocked(showFilePickerMenu).mockClear();
				actions.pickFileForNewTask("uncategorised", mockEvent as never, onFileSelected, true);
				return vi.mocked(showFilePickerMenu).mock.calls[0]![0].pinnedEntries;
			};
			return {
				actions,
				filesByPath,
				folders,
				fileContents,
				pinnedEntries,
				getLastUsed: () => lastUsed,
				setDate: (date: Date) => {
					currentDate = date;
				},
			};
		}

		it("offers today's existing note and saves the destination, not the dated path", () => {
			const { pinnedEntries, filesByPath, getLastUsed } = setup({ existing: ["daily/2026-11-01.md"] });
			const onFileSelected = vi.fn();
			const entries = pinnedEntries(onFileSelected);
			expect(entries).toEqual([
				expect.objectContaining({ title: "📅 Today's daily note — daily/2026-11-01.md" }),
			]);
			entries[0]!.onSelect!();
			expect(onFileSelected).toHaveBeenCalledWith(expect.objectContaining({
				kind: "dailyNote",
				path: "daily/2026-11-01.md",
				file: filesByPath.get("daily/2026-11-01.md"),
			}));
			expect(getLastUsed()).toBe("$DAILY_NOTE");
		});

		it("offers a missing note as new and shows an out-of-scope note as unavailable", () => {
			expect(setup().pinnedEntries()).toEqual([
				{ title: "📅 Today's daily note — daily/2026-11-01.md (new)", onSelect: expect.any(Function) },
			]);
			expect(
				setup({ existing: ["daily/2026-11-01.md"], filenameFilter: ["projects"] }).pinnedEntries(),
			).toEqual([{ title: "📅 Today's daily note (outside scope)" }]);
		});

		it("shows the daily note as the starred default instead of a separate row", () => {
			const { pinnedEntries } = setup({
				existing: ["daily/2026-11-01.md", "projects/alpha.md"],
				defaultTaskFile: "$DAILY_NOTE",
			});
			expect(pinnedEntries()).toEqual([
				expect.objectContaining({ title: "★ Today's daily note — daily/2026-11-01.md" }),
			]);
		});

		it("resolves a last-used daily note to each day's note as the date changes", () => {
			const { actions, setDate } = setup({
				existing: ["daily/2026-11-01.md", "daily/2026-11-02.md"],
				lastUsedTaskFile: "$DAILY_NOTE",
			});
			expect(actions.getTargetDestination()?.target.path).toBe("daily/2026-11-01.md");
			setDate(new Date(2026, 10, 2, 0, 1));
			expect(actions.getTargetDestination()?.target.path).toBe("daily/2026-11-02.md");
			setDate(new Date(2026, 10, 3, 9));
			expect(actions.getTargetDestination()).toEqual({
				target: expect.objectContaining({ kind: "dailyNote", path: "daily/2026-11-03.md", file: null }),
				isDefault: false,
			});
		});

		it("labels templated and daily-note defaults as the default, and last-used as not", () => {
			expect(setup({
				existing: ["notes/2026-11-01.md"],
				defaultTaskFile: "notes/{{YYYY-MM-DD}}.md",
			}).actions.getTargetDestination()).toEqual({
				target: expect.objectContaining({ path: "notes/2026-11-01.md" }),
				isDefault: true,
			});
			expect(setup({ defaultTaskFile: "$DAILY_NOTE" }).actions.getTargetDestination()?.isDefault).toBe(true);
			expect(setup({
				existing: ["projects/a.md"],
				defaultTaskFile: "$DAILY_NOTE",
				filenameFilter: ["projects"],
				lastUsedTaskFile: "projects/a.md",
			}).actions.getTargetDestination()).toEqual({
				target: expect.objectContaining({ path: "projects/a.md" }),
				isDefault: false,
			});
		});

		it("applies the core template to a note at an overridden location", async () => {
			const { actions, fileContents } = setup({
				source: { kind: "override", pattern: "daily/{{YYYY-MM-DD}}", dateFormat: "YYYY-MM-DD", templatePath: "templates/Day.md" },
				contents: { "templates/Day.md": "# {{date}}\n" },
			});
			await actions.createTask(dailyNoteDraft("daily/2026-11-01.md"), "Task", "uncategorised");
			expect(fileContents.get("daily/2026-11-01.md")).toBe("# 2026-11-01\n- [ ] Task\n");
		});

		it("creates a missing note with its folders, applying the core template and heading in one write", async () => {
			const { actions, folders, fileContents, filesByPath } = setup({
				source: { kind: "core", pattern: "Journal/{{YYYY/MM/YYYY-MM-DD}}.md", dateFormat: "YYYY/MM/YYYY-MM-DD", templatePath: "Templates/Daily.md" },
				contents: { "Templates/Daily.md": "# {{title}}\n\n## Tasks\n\n## Notes\n" },
				newTaskHeading: "Tasks",
			});
			await actions.createTask(dailyNoteDraft("Journal/2026/11/2026-11-01.md"), "Call Sam", "uncategorised");
			expect([...folders]).toEqual(["Journal", "Journal/2026", "Journal/2026/11"]);
			expect(filesByPath.has("Journal/2026/11/2026-11-01.md")).toBe(true);
			expect(fileContents.get("Journal/2026/11/2026-11-01.md")).toBe(
				"# 2026-11-01\n\n## Tasks\n- [ ] Call Sam\n\n## Notes\n",
			);
		});

		it("re-resolves a daily note draft at write time, so it lands in the new day's note", async () => {
			const { actions, setDate, fileContents } = setup({ contents: { "daily/2026-11-02.md": "" } });
			const draftTarget = dailyNoteDraft("daily/2026-11-01.md");
			setDate(new Date(2026, 10, 2, 0, 5));
			await actions.createTask(draftTarget, "Late task", "uncategorised");
			expect(fileContents.get("daily/2026-11-02.md")).toBe("- [ ] Late task");
			expect(fileContents.has("daily/2026-11-01.md")).toBe(false);
		});

		it("inserts into the note when another writer created it first", async () => {
			const { actions, fileContents, filesByPath } = setup({
				create: async (path) => {
					const file = new TFile();
					(file as any).path = path;
					filesByPath.set(path, file);
					fileContents.set(path, "Other board's note");
					throw new Error("File already exists.");
				},
			});
			await actions.createTask(dailyNoteDraft("daily/2026-11-01.md"), "Mine", "uncategorised");
			expect(fileContents.get("daily/2026-11-01.md")).toBe("Other board's note\n- [ ] Mine");
		});

		it("rejects with the path when creation fails, and never creates out-of-scope notes", async () => {
			const failing = setup({ create: async () => { throw new Error("Disk full"); } });
			await expect(
				failing.actions.createTask(dailyNoteDraft("daily/2026-11-01.md"), "Task", "uncategorised"),
			).rejects.toThrow("Could not create daily/2026-11-01.md: Disk full");

			const outside = setup({ filenameFilter: ["projects"] });
			await expect(outside.actions.createTask(dailyNoteDraft("daily/2026-11-01.md"), "Task", "uncategorised"))
				.rejects.toThrow("outside the board's scope");
			expect(outside.filesByPath.size).toBe(0);
		});
	});
});

function setupActionsForLine(
	line: string,
	propertySchemaOption: PropertySchemaOption,
	propertySchema: NoneSchema | TasksPluginSchema | DataviewSchema,
	options: { statusMarkerOrder?: string } = {},
) {
	const fileHandle = { path: "tasks.md" };
	const task = parseTask(line, { propertySchema });
	const tasksByTaskId = new Map([[task.id, task]]);
	const metadataByTaskId = new Map([[task.id, { fileHandle, rowIndex: 0 }]]) as never;
	const { actions, contents } = setupActions(
		line,
		propertySchemaOption,
		tasksByTaskId,
		metadataByTaskId,
		fileHandle,
		[],
		options,
	);

	return {
		actions,
		taskId: task.id,
		contents,
	};
}

async function setupNestedActions(
	initialContents: string,
	options: { statusMarkerOrder?: string; doneStatusMarkers?: string; ignoredStatusMarkers?: string; propertySchemaOption?: PropertySchemaOption } = {},
) {
	const fileHandle = { path: "tasks.md" };
	const fileContents = new Map([[fileHandle.path, initialContents]]);
	const tasksByTaskId = new Map<string, Task>();
	const metadataByTaskId = new Map<string, Metadata>();

	await parseNestedFileIntoMaps({
		fileHandle,
		fileContents,
		tasksByTaskId,
		metadataByTaskId,
		doneStatusMarkers: options.doneStatusMarkers,
		ignoredStatusMarkers: options.ignoredStatusMarkers,
	});
	const task = Array.from(tasksByTaskId.values())[0]!;
	const { actions, contents } = setupActions(
		initialContents,
		options.propertySchemaOption ?? PropertySchemaOption.None,
		tasksByTaskId,
		metadataByTaskId as never,
		fileHandle,
		[],
		{ statusMarkerOrder: options.statusMarkerOrder },
	);

	return {
		actions,
		taskId: task.id,
		contents,
		task,
		reload: async () => {
			fileContents.set(fileHandle.path, contents());
			tasksByTaskId.clear();
			metadataByTaskId.clear();
			await parseNestedFileIntoMaps({ fileHandle, fileContents, tasksByTaskId, metadataByTaskId,
				doneStatusMarkers: options.doneStatusMarkers, ignoredStatusMarkers: options.ignoredStatusMarkers });
			return Array.from(tasksByTaskId.values())[0]!;
		},
	};
}

function setupActions(
	initialContents: string,
	propertySchemaOption: PropertySchemaOption,
	tasksByTaskId = new Map(),
	metadataByTaskId = new Map(),
	fileHandle = { path: "tasks.md" },
	columnDefinitions: ColumnDefinition[] = [],
	options: {
		statusMarkerOrder?: string;
		keepColumnTagOnCompletion?: boolean;
		inheritNoteTags?: boolean;
		getTaskInsertionSettings?: Parameters<typeof createTaskActions>[0]["getTaskInsertionSettings"];
		prepareFileContentsForWrite?: Parameters<typeof createTaskActions>[0]["prepareFileContentsForWrite"];
		initialManualOrder?: ManualOrderStore;
		onArchiveWrite?: (path: string) => void;
		getKnownStatusMarkers?: () => Iterable<string>;
	} = {},
) {
	let fileContents = initialContents;
	let manualOrder = options.initialManualOrder ?? {};
	const getManualOrder = () => manualOrder;
	const placementTags = createColumnData(columnDefinitions).columnPlacementTagTable;
	const actions = createTaskActions({
		tasksByTaskId: tasksByTaskId as never,
		metadataByTaskId: metadataByTaskId as never,
		vault: {
			read: async () => fileContents,
			modify: async (_file: unknown, nextContents: string) => {
				fileContents = nextContents;
			},
		} as never,
		workspace: {} as never,
		getFilenameFilter: () => null,
		getExcludeFilter: () => null,
		getBoardFolderPath: () => null,
		getPlacementTagsForColumn: (column) => placementTags[column] ?? [column],
		getColumnDefinitions: () => columnDefinitions,
		getDefaultTaskFile: () => null,
		getLastUsedTaskFile: () => null,
		setLastUsedTaskFile: () => undefined,
		getPropertySchemaOption: () => propertySchemaOption,
		getStatusMarkerOrder: () => options.statusMarkerOrder ?? "",
		getKeepColumnTagOnCompletion: () => options.keepColumnTagOnCompletion ?? false,
		getInheritNoteTags: () => options.inheritNoteTags ?? false,
		getCurrentDate: () => new Date(2026, 5, 15, 12),
		getManualOrder,
		setManualOrder: (next) => { manualOrder = next; },
		getTaskInsertionSettings: options.getTaskInsertionSettings,
		prepareFileContentsForWrite: options.prepareFileContentsForWrite,
		onArchiveWrite: options.onArchiveWrite,
		getKnownStatusMarkers: options.getKnownStatusMarkers,
	});

	return {
		actions,
		fileHandle,
		contents: () => fileContents,
		getManualOrder,
	};
}

async function parseNestedFileIntoMaps({
	fileHandle,
	fileContents,
	tasksByTaskId,
	metadataByTaskId,
	doneStatusMarkers,
	ignoredStatusMarkers,
	nested = true,
}: {
	fileHandle: { path: string };
	fileContents: Map<string, string>;
	tasksByTaskId: Map<string, Task>;
	metadataByTaskId: Map<string, Metadata>;
	doneStatusMarkers?: string;
	ignoredStatusMarkers?: string;
	nested?: boolean;
}) {
	await updateMapsFromFile({
		fileHandle: fileHandle as never,
		tasksByTaskId,
		metadataByTaskId,
		taskIdsByFileHandle: new Map(),
		vault: {
			read: vi.fn(async (file: { path: string }) => fileContents.get(file.path) ?? ""),
		} as never,
		columnDefinitionsStore: writable([]),
		consolidateTags: false,
		doneStatusMarkers: doneStatusMarkers ?? DEFAULT_DONE_STATUS_MARKERS,
		cancelledStatusMarkers: DEFAULT_CANCELLED_STATUS_MARKERS,
		ignoredStatusMarkers: ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
		excludedTaskTags: new Set(),
		propertySchema: new NoneSchema(),
		treatNestedTasksAsSubtasks: nested,
	});
}

function setupActionsWithFileMap({
	fileContents,
	tasksByTaskId,
	metadataByTaskId,
	statusMarkerOrder = "",
	propertySchemaOption = PropertySchemaOption.None,
	writeFailurePath,
}: {
	fileContents: Map<string, string>;
	tasksByTaskId: Map<string, Task>;
	metadataByTaskId: Map<string, Metadata>;
	statusMarkerOrder?: string;
	propertySchemaOption?: PropertySchemaOption;
	writeFailurePath?: string;
}) {
	let writeCount = 0;
	const actions = createTaskActions({
		tasksByTaskId,
		metadataByTaskId: metadataByTaskId as never,
		vault: {
			read: async (file: { path: string }) => fileContents.get(file.path) ?? "",
			modify: async (file: { path: string }, nextContents: string) => {
				if (file.path === writeFailurePath) throw new Error("Disk full");
				writeCount += 1;
				fileContents.set(file.path, nextContents);
			},
		} as never,
		workspace: {} as never,
		getFilenameFilter: () => null,
		getExcludeFilter: () => null,
		getBoardFolderPath: () => null,
		getPlacementTagsForColumn: (column) => [column],
		getColumnDefinitions: () => [],
		getDefaultTaskFile: () => null,
		getLastUsedTaskFile: () => null,
		setLastUsedTaskFile: () => undefined,
		getPropertySchemaOption: () => propertySchemaOption,
		getStatusMarkerOrder: () => statusMarkerOrder,
		getCurrentDate: () => new Date(2026, 5, 15, 12),
		getManualOrder: () => ({}),
		setManualOrder: () => undefined,
	});

	return { actions, writeCount: () => writeCount };
}

describe("surgical text swimlane actions", () => {
	it.each([
		["- [ ] Draft plan [[Project A]]", "[[Project B]]", "- [ ] Draft plan [[Project B]]"],
		["- [ ] Buy milk", "[[Project A]]", "- [ ] Buy milk [[Project A]]"],
		["- [ ] Draft plan [[Project A]]", null, "- [ ] Draft plan"],
		["* [x] Draft [[Project A]]  📅 2026-11-01 ^abc123", "[[Project B]]", "* [x] Draft [[Project B]]  📅 2026-11-01 ^abc123"],
		["- [ ] Draft [[Project A]] [[Project B]]", null, "- [ ] Draft [[Project B]]"],
	])("moves %s to %s", async (line, literal, expected) => {
		const file = { path: "tasks.md" };
		const task = parseTask(line);
		const { actions, contents } = setupActions(line, PropertySchemaOption.None, new Map([[task.id, task]]), new Map([[task.id, { fileHandle: file, rowIndex: 0 }]]), file);
		await actions.updateSwimlaneText([task.id], literal, ["[[Project A]]", "[[Project B]]"]);
		expect(contents()).toBe(expected);
	});
});

describe("note tags in tag swimlanes and new tasks (SPEC 0067)", () => {
	it("moves a task between note-tag, line-tag, and Unassigned lanes using the write rule", async () => {
		const noteTags = new Set(["hass"]);
		const file = { path: "hass.md" };
		const run = async (line: string, target: string | null, includeTags?: string[]) => {
			const task = parseTask(line, { noteTags, path: file.path });
			const { actions, contents } = setupActions(
				line,
				PropertySchemaOption.None,
				new Map([[task.id, task]]),
				new Map([[task.id, { fileHandle: file, rowIndex: 0 }]]),
				file,
				[],
				{ inheritNoteTags: true },
			);
			await actions.updateSwimlaneTag([task.id], target, "", [], includeTags);
			return contents();
		};

		const toHome = await run("- [ ] Fix sensor", "home");
		expect(toHome).toBe("- [ ] Fix sensor -#hass #home");
		expect(await run(toHome, "hass")).toBe("- [ ] Fix sensor");
		expect(await run("- [ ] Fix sensor", null)).toBe("- [ ] Fix sensor -#hass");

		// Include list ranks note tag first; dragging to line tag's lane cancels note tag without duplicating #beta.
		const alphaNote = new Set(["alpha"]);
		const line = "- [ ] Fix sensor #beta";
		const task = parseTask(line, { noteTags: alphaNote, path: file.path });
		const { actions, contents } = setupActions(
			line,
			PropertySchemaOption.None,
			new Map([[task.id, task]]),
			new Map([[task.id, { fileHandle: file, rowIndex: 0 }]]),
			file,
			[],
			{ inheritNoteTags: true },
		);
		await actions.updateSwimlaneTag([task.id], "beta", "", [], ["alpha", "beta"]);
		expect(contents()).toBe("- [ ] Fix sensor #beta -#alpha");
	});

	it("omits destination note tags when creating a new task in a tagged note", async () => {
		const file = { path: "hass.md" };
		const { actions, contents } = setupActions(
			"---\ntags: [hass]\n---\n",
			PropertySchemaOption.None,
			new Map(),
			new Map(),
			file,
			[],
			{ inheritNoteTags: true },
		);
		await actions.createTask(file as never, "Check thermostat", "uncategorised", ["hass"]);
		expect(contents()).toBe("---\ntags: [hass]\n---\n- [ ] Check thermostat\n");
	});

	it("commits cross-lane and cross-column drops atomically in a single write", async () => {
		const columns: ColumnDefinition[] = [
			...createNameModeColumns(["Doing"]),
			{ id: "home" as ColumnTag, label: "@home", matchMode: "text", matchTags: [] },
		];
		const runDrop = async (
			line: string,
			plan: DropPlan,
			options: { noteTags?: ReadonlySet<string>; schemaOption?: PropertySchemaOption } = {},
		) => {
			const file = { path: "daily.md" };
			const schemaOption = options.schemaOption ?? PropertySchemaOption.None;
			const propertySchema = schemaOption === PropertySchemaOption.TasksPlugin ? new TasksPluginSchema() : new NoneSchema();
			const task = parseTask(line, { columns, noteTags: options.noteTags, propertySchema, path: file.path });
			const { actions, contents } = setupActions(
				line,
				schemaOption,
				new Map([[task.id, task]]),
				new Map([[task.id, { fileHandle: file, rowIndex: 0 }]]),
				file,
				columns,
				{ inheritNoteTags: true },
			);
			await executeDropPlan({
				plan,
				taskActions: actions,
				taskIds: [task.id],
				taskSecondaryIds: {},
				targetFile: null,
				column: "home" as ColumnTag,
				excludedTags: [],
			});
			return contents();
		};

		// Text lane + note-tag column (to another lane and to Unassigned)
		expect(await runDrop(
			"- [ ] Check thermostat [[Project A]]",
			{ kind: "set-text", literal: "[[Project B]]", literals: ["[[Project A]]", "[[Project B]]"], changeColumn: true },
			{ noteTags: new Set(["doing"]) },
		)).toBe("- [ ] Check thermostat [[Project B]] @home -#doing");

		expect(await runDrop(
			"- [ ] Check thermostat [[Project A]]",
			{ kind: "set-text", literal: null, literals: ["[[Project A]]", "[[Project B]]"], changeColumn: true },
			{ noteTags: new Set(["doing"]) },
		)).toBe("- [ ] Check thermostat @home -#doing");

		// Tag lane (note tag) + note-tag column
		expect(await runDrop(
			"- [ ] Check thermostat",
			{ kind: "set-tag", tag: "project/b", prefix: "project/", changeColumn: true },
			{ noteTags: new Set(["doing", "project/a"]) },
		)).toBe("- [ ] Check thermostat -#project/a #project/b @home -#doing");

		// Property lane + note-tag column
		expect(await runDrop(
			"- [ ] Check thermostat",
			{ kind: "set-property", key: "priority", value: "high", changeColumn: true },
			{ noteTags: new Set(["doing"]), schemaOption: PropertySchemaOption.TasksPlugin },
		)).toBe("- [ ] Check thermostat ⏫ @home -#doing");
	});
});

describe("file column moves (SPEC 0073)", () => {
	function setupMultiFileBoard(
		initialFiles: Record<string, string>,
		columns: ColumnDefinition[],
		options: { filenameFilter?: string[] | null; schemaOption?: PropertySchemaOption; inheritNoteTags?: boolean } = {},
	) {
		const contentsByPath = new Map(Object.entries(initialFiles));
		const filesByPath = new Map<string, TFile>();
		for (const path of contentsByPath.keys()) {
			const file = Object.assign(new TFile(), { path });
			filesByPath.set(path, file);
		}
		const vault = {
			getAbstractFileByPath: (path: string) => filesByPath.get(path) ?? null,
			read: async (file: TFile) => contentsByPath.get(file.path) ?? "",
			modify: async (file: TFile, next: string) => {
				contentsByPath.set(file.path, next);
			},
			process: async (file: TFile, fn: (data: string) => string) => {
				const next = fn(contentsByPath.get(file.path) ?? "");
				contentsByPath.set(file.path, next);
				return next;
			},
		};

		const schemaOption = options.schemaOption ?? PropertySchemaOption.None;
		const propertySchema = schemaOption === PropertySchemaOption.TasksPlugin ? new TasksPluginSchema() : new NoneSchema();
		const tasksByTaskId = new Map<string, Task>();
		const metadataByTaskId = new Map<string, Metadata>();

		for (const [path, file] of filesByPath) {
			const rows = (contentsByPath.get(path) ?? "").split("\n");
			rows.forEach((line, rowIndex) => {
				if (!line.startsWith("- [")) return;
				const task = parseTask(line, {
					columns,
					propertySchema,
					path,
					rowIndex,
				});
				tasksByTaskId.set(task.id, task);
				metadataByTaskId.set(task.id, { fileHandle: file, rowIndex });
			});
		}

		if (columns.some(c => c.matchHeading !== undefined)) {
			tasksByTaskId.clear(); metadataByTaskId.clear();
			for (const [path, file] of filesByPath) {
				for (const node of parseTaskForest(contentsByPath.get(path)!, path).tasks) {
					const task = new SourceTask(node.rawLine, file, node.rowIndex, { columnDefinitions: columns, consolidateTags: false,
						doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "", propertySchema, inheritNoteTags: options.inheritNoteTags,
						noteTags: options.inheritNoteTags ? getNoteTagsFromContents(contentsByPath.get(path)!) : undefined }, node.items, node.source, undefined, node);
					tasksByTaskId.set(task.id, task); metadataByTaskId.set(task.id, { fileHandle: file, rowIndex: node.rowIndex });
				}
			}
		}

		const actions = createTaskActions({
			tasksByTaskId,
			metadataByTaskId,
			vault: vault as never,
			workspace: {} as never,
			getFilenameFilter: () => options.filenameFilter ?? null,
			getExcludeFilter: () => null,
			getBoardFolderPath: () => null,
			getPlacementTagsForColumn: (col) => columns.find((c) => c.id === col)?.matchTags ?? [],
			getColumnDefinitions: () => columns,
			getDefaultTaskFile: () => null,
			getLastUsedTaskFile: () => null,
			setLastUsedTaskFile: () => undefined,
			getPropertySchemaOption: () => schemaOption,
			getInheritNoteTags: () => options.inheritNoteTags ?? false,
			getStatusMarkerOrder: () => "",
			getCurrentDate: () => new Date(2026, 6, 1, 12),
			getManualOrder: () => ({}),
			setManualOrder: () => undefined,
		});

		const taskAt = (path: string, rowIndex: number) =>
			[...tasksByTaskId.values()].find((task) => task.path === path && task.rowIndex === rowIndex)!;

		return { actions, taskAt, vault, filesByPath, contentsByPath, contents: (path: string) => contentsByPath.get(path) ?? "" };
	}

	const inboxCol: ColumnDefinition = { id: "col-inbox" as ColumnTag, label: "Inbox", matchMode: "file", matchTags: [], matchFile: "Inbox.md" };
	const nextCol: ColumnDefinition = { id: "col-next" as ColumnTag, label: "Next", matchMode: "file", matchTags: [], matchFile: "Next.md" };
	const doingCol: ColumnDefinition = { id: "col-doing" as ColumnTag, label: "Doing", matchMode: "name", matchTags: [] };

	const sectionCol: ColumnDefinition = { ...nextCol, matchHeading: { level: 2, text: "Doing" } };

	it("moves complete blocks atomically within a file and inserts before subheaders", async () => {
		const md = "## Todo\n- [ ] Move\n  - [ ] Child\n\n## Doing\n- [ ] Existing\n### Deeper\n- [ ] Stay\n";
		const board = setupMultiFileBoard({ "Next.md": md }, [sectionCol]);
		const process = vi.spyOn(board.vault, "process");
		await board.actions.moveTasksToColumn([board.taskAt("Next.md", 1).id], sectionCol.id);
		expect(process).toHaveBeenCalledTimes(1);
		const result = board.contents("Next.md");
		expect(result).toContain("## Todo");
		expect(result.indexOf("Existing")).toBeLessThan(result.indexOf("Move"));
		expect(result.indexOf("Child")).toBeLessThan(result.indexOf("### Deeper"));
		expect(parseTaskForest(result, "Next.md").tasks.find(t => t.content === "Move")?.heading).toEqual(sectionCol.matchHeading);
	});

	it("retains a matching duplicate occurrence without writing", async () => {
		const md = "## Doing\n- [ ] First\n## Doing\n- [ ] Second\n";
		const board = setupMultiFileBoard({ "Next.md": md }, [sectionCol]);
		const process = vi.spyOn(board.vault, "process");
		await board.actions.moveTasksToColumn([board.taskAt("Next.md", 3).id], sectionCol.id);
		expect(board.contents("Next.md")).toBe(md);
		expect(process).not.toHaveBeenCalled();
	});

	it("creates a missing exact heading in the fixed destination and leaves other source content intact", async () => {
		const board = setupMultiFileBoard({ "Inbox.md": "- [ ] Move\n  Note\n\n- [ ] Stay\n", "Next.md": "# Doing\nDifferent level\n" }, [sectionCol]);
		await board.actions.moveTasksToColumn([board.taskAt("Inbox.md", 0).id], sectionCol.id);
		expect(board.contents("Inbox.md")).toContain("Stay");
		expect(board.contents("Inbox.md")).not.toContain("Move");
		expect(board.contents("Next.md")).toContain("## Doing");
		expect(parseTaskForest(board.contents("Next.md"), "Next.md").tasks[0]?.heading).toEqual(sectionCol.matchHeading);
	});

	it("leaves the source untouched on destination failure and refuses hidden column destinations before writing", async () => {
		const initial = { "Inbox.md": "- [ ] Move\n", "Next.md": "# Note\n" };
		const board = setupMultiFileBoard(initial, [sectionCol]);
		vi.spyOn(board.vault, "process").mockRejectedValue(new Error("Disk full"));
		await expect(board.actions.moveTasksToColumn([board.taskAt("Inbox.md", 0).id], sectionCol.id)).rejects.toThrow("Disk full");
		expect(board.contents("Inbox.md")).toBe(initial["Inbox.md"]);
		expect(board.contents("Next.md")).toBe(initial["Next.md"]);
		const overlap = setupMultiFileBoard(initial, [{ ...nextCol, id: "whole" as ColumnTag }, sectionCol]);
		await expect(overlap.actions.moveTasksToColumn([overlap.taskAt("Inbox.md", 0).id], sectionCol.id)).rejects.toThrow(/earlier column/);
		expect(overlap.contents("Next.md")).toBe(initial["Next.md"]);
	});

	it("moves from a section to a whole-file column through the preamble", async () => {
		const whole = { ...nextCol, id: "whole" as ColumnTag };
		const board = setupMultiFileBoard({ "Next.md": "## Doing\n- [ ] Move\n" }, [sectionCol, whole]);
		await board.actions.moveTasksToColumn([board.taskAt("Next.md", 1).id], whole.id);
		expect(board.contents("Next.md").indexOf("Move")).toBeLessThan(board.contents("Next.md").indexOf("## Doing"));
		expect(parseTaskForest(board.contents("Next.md"), "Next.md").tasks[0]?.heading).toBeUndefined();
	});

	it("creates directly in a fixed header and resolves a Header group to its file", async () => {
		const board = setupMultiFileBoard({ "Next.md": "# Intro\n", "Inbox.md": "- [ ] Move\n" }, [sectionCol]);
		await board.actions.createTask(board.filesByPath.get("Next.md")!, "New card", sectionCol.id);
		expect(parseTaskForest(board.contents("Next.md"), "Next.md").tasks[0]?.heading).toEqual(sectionCol.matchHeading);
		await executeDropPlan({ plan: { kind: "move-to-heading", destination: { filePath: "Next.md", heading: sectionCol.matchHeading! }, changeColumn: false },
			taskActions: board.actions, taskIds: [board.taskAt("Inbox.md", 0).id], taskSecondaryIds: {}, targetFile: board.filesByPath.get("Next.md")!, column: sectionCol.id, excludedTags: [] });
		expect(board.contents("Inbox.md")).not.toContain("Move");
		expect(board.contents("Next.md")).toContain("Move");
	});

	it("preserves mixed line endings outside relocated spans", async () => {
		const md = "## Todo\r\n- [ ] Move\r\n\r\n## Doing\nKeep this LF\n### Other\r\nUnrelated\n";
		const board = setupMultiFileBoard({ "Next.md": md }, [sectionCol]);
		await board.actions.moveTasksToColumn([board.taskAt("Next.md", 1).id], sectionCol.id);
		expect(board.contents("Next.md")).toContain("## Doing\nKeep this LF\n");
		expect(board.contents("Next.md")).toContain("### Other\r\nUnrelated\n");
	});

	it("rejects a stale heading before writing and retains the source after a cross-file source race", async () => {
		const stale = setupMultiFileBoard({ "Next.md": "## Todo\n- [ ] Move\n" }, [sectionCol]);
		stale.contentsByPath.set("Next.md", "## Renamed\n- [ ] Move\n");
		await expect(stale.actions.moveTasksToColumn([stale.taskAt("Next.md", 1).id], sectionCol.id)).rejects.toThrow(/header changed/);
		expect(stale.contents("Next.md")).not.toContain("## Doing");
		const board = setupMultiFileBoard({ "Inbox.md": "- [ ] Move\n", "Next.md": "" }, [sectionCol]);
		const original = board.vault.process;
		vi.spyOn(board.vault, "process").mockImplementation(async (file, fn) => {
			const result = await original(file, fn);
			if (file.path === "Next.md") board.contentsByPath.set("Inbox.md", "- [ ] Move\nConcurrent body\n");
			return result;
		});
		await expect(board.actions.moveTasksToColumn([board.taskAt("Inbox.md", 0).id], sectionCol.id)).rejects.toThrow(/destination copy was kept/);
		expect(board.contents("Inbox.md")).toContain("Concurrent body");
		expect(board.contents("Next.md")).toContain("Move");
	});

	it("uses destination note-tag opt-outs when moving from a tag column into a section", async () => {
		const board = setupMultiFileBoard({ "Inbox.md": "- [ ] Move #doing\n", "Next.md": "---\ntags: [doing]\n---\n" }, [doingCol, sectionCol], { inheritNoteTags: true });
		await board.actions.moveTasksToColumn([board.taskAt("Inbox.md", 0).id], sectionCol.id);
		expect(board.contents("Next.md")).toContain("- [ ] Move -#doing");
		expect(board.contents("Next.md")).toContain("tags: [doing]");
		expect(board.contents("Inbox.md")).not.toContain("Move");
	});

	it("moves a task block and its nested subtasks when moving into a file column", async () => {
		const board = setupMultiFileBoard(
			{
				"Inbox.md": "- [ ] Ship release\n  - [ ] Write notes\n- [ ] Keep me",
				"Next.md": "# Next",
			},
			[inboxCol, nextCol],
		);

		await board.actions.moveTasksToColumn([board.taskAt("Inbox.md", 0).id], nextCol.id);

		expect(board.contents("Inbox.md")).toBe("- [ ] Keep me");
		expect(board.contents("Next.md")).toBe("# Next\n- [ ] Ship release\n  - [ ] Write notes");
	});

	it("clears source column metadata when moving from a tag column into a file column", async () => {
		const board = setupMultiFileBoard(
			{
				"Work.md": "- [ ] Draft spec #doing",
				"Next.md": "",
			},
			[doingCol, nextCol],
		);

		await board.actions.changeColumn(board.taskAt("Work.md", 0).id, nextCol.id);

		expect(board.contents("Work.md")).toBe("");
		expect(board.contents("Next.md")).toBe("- [ ] Draft spec");
	});

	it("reopens a Done task in place when moving back to its own file column", async () => {
		const board = setupMultiFileBoard(
			{
				"Next.md": "- [x] Already in Next",
			},
			[nextCol],
		);

		await board.actions.moveTasksToColumn([board.taskAt("Next.md", 0).id], nextCol.id);

		expect(board.contents("Next.md")).toBe("- [ ] Already in Next");
	});

	it("applies swimlane metadata and moves the block on diagonal drops into a file column", async () => {
		const board = setupMultiFileBoard(
			{
				"Inbox.md": "- [ ] Buy milk #project/a",
				"Next.md": "",
			},
			[inboxCol, nextCol],
		);

		await board.actions.updateSwimlaneTag(
			[board.taskAt("Inbox.md", 0).id],
			"project/b",
			"project/",
			[],
			undefined,
			nextCol.id,
		);

		expect(board.contents("Inbox.md")).toBe("");
		expect(board.contents("Next.md")).toBe("- [ ] Buy milk #project/b");
	});

	it("does not modify files when a file column's target file is missing or out of scope", async () => {
		const board = setupMultiFileBoard(
			{
				"Inbox.md": "- [ ] Stay put",
			},
			[inboxCol, nextCol],
		);

		await board.actions.moveTasksToColumn([board.taskAt("Inbox.md", 0).id], nextCol.id);
		expect(board.contents("Inbox.md")).toBe("- [ ] Stay put");

		const outOfScopeBoard = setupMultiFileBoard(
			{
				"Inbox.md": "- [ ] Stay put",
				"Next.md": "",
			},
			[inboxCol, nextCol],
			{ filenameFilter: ["Inbox.md"] },
		);

		await outOfScopeBoard.actions.moveTasksToColumn([outOfScopeBoard.taskAt("Inbox.md", 0).id], nextCol.id);
		expect(outOfScopeBoard.contents("Inbox.md")).toBe("- [ ] Stay put");
		expect(outOfScopeBoard.contents("Next.md")).toBe("");
	});

	it("writes the compatible swimlane date on date × date diagonal drops and refuses date columns when schema is None (SPEC 0074)", async () => {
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
		const dec21 = new Date(Date.UTC(2026, 11, 21));

		const board = setupMultiFileBoard(
			{ "Tasks.md": "- [ ] Pay rent 📅 2026-12-17" },
			[todayCol, weekCol],
			{ schemaOption: PropertySchemaOption.TasksPlugin },
		);
		await board.actions.updateSwimlaneProperty(
			[board.taskAt("Tasks.md", 0).id],
			"due",
			dec21,
			weekCol.id,
		);
		// Compatible lane date (Dec 21) wins over range start (Dec 18).
		expect(board.contents("Tasks.md")).toBe("- [ ] Pay rent 📅 2026-12-21");

		// When schema is None, moving into a date column does not modify the file.
		const noSchemaBoard = setupMultiFileBoard(
			{ "Tasks.md": "- [ ] Pay rent" },
			[weekCol],
			{ schemaOption: PropertySchemaOption.None },
		);
		await noSchemaBoard.actions.moveTasksToColumn([noSchemaBoard.taskAt("Tasks.md", 0).id], weekCol.id);
		expect(noSchemaBoard.contents("Tasks.md")).toBe("- [ ] Pay rent");
	});
});
