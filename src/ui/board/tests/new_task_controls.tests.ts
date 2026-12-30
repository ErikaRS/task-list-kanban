// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { writable } from "svelte/store";
import type { TFile } from "obsidian";
import type { TaskActions } from "../../tasks/actions";
import { EMPTY_COLUMN_DATA, type ColumnTag, type ColumnTagTable } from "../../columns/columns";
import { BOARD_CONTEXT, createBoardContext } from "../board_context";
import NewTaskControls from "../NewTaskControls.svelte";
import { PropertySchemaOption } from "../../../parsing/properties";

vi.mock("obsidian", () => ({ setIcon: vi.fn() }));
let component: NewTaskControls;
afterEach(() => { component?.$destroy(); document.body.innerHTML = ""; vi.useRealTimers(); });

it("retains desktop text and dates after a failed write and prevents duplicate saves", async () => {
	vi.useFakeTimers();
	let rejectWrite!: (error: Error) => void;
	const createTask = vi.fn()
		.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectWrite = reject; }))
		.mockResolvedValue(undefined);
	const file = { path: "tasks.md" } as TFile;
	const host = document.createElement("div");
	document.body.append(host);
	component = new NewTaskControls({
		target: host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext({
			columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { doing: "Doing" } as ColumnTagTable },
			propertySchemaOption: PropertySchemaOption.TasksPlugin,
		}))]]),
		props: {
			taskActions: { createTask } as unknown as TaskActions,
			column: "doing" as ColumnTag, columnTitle: "Doing",
			fileGroupTargetFile: file,
		},
	});
	(host.querySelector('[aria-label="Add new task to Doing"]') as HTMLElement).click();
	await tick();
	const textarea = host.querySelector("textarea")!;
	textarea.value = "Keep my draft  \nnotes\n\nParagraph";
	const date = host.querySelector<HTMLInputElement>('input[type="date"]')!;
	date.value = "2026-10-20";
	date.dispatchEvent(new Event("change", { bubbles: true }));
	await tick();
	const input = host.querySelector(".new-task-input")!;
	input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
	input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
	expect(createTask).toHaveBeenCalledTimes(1);
	rejectWrite(new Error("Disk unavailable"));
	await vi.runAllTimersAsync();
	expect(host.querySelector('[role="alert"]')?.textContent).toBe("Disk unavailable");
	expect(textarea.value).toBe("Keep my draft  \nnotes\n\nParagraph");
	expect(date.value).toBe("2026-10-20");
	input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
	await vi.runAllTimersAsync();
	expect(host.querySelector("textarea")).toBeNull();
	expect(createTask).toHaveBeenCalledTimes(2);
	expect(createTask.mock.calls[1]).toEqual([file, "Keep my draft  \nnotes\n\nParagraph", "doing", [], expect.objectContaining({ due: "2026-10-20" }), null, []]);
});

it("hides the file picker for file columns and disables adding when the column's file is missing", async () => {
	const createTask = vi.fn();
	const pickFileForNewTask = vi.fn();
	const inboxFile = { path: "Projects/Inbox.md" } as TFile;
	const host = document.createElement("div");
	document.body.append(host);

	component = new NewTaskControls({
		target: host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext({
			columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { inbox: "Inbox" } as ColumnTagTable },
		}))]]),
		props: {
			taskActions: { createTask, pickFileForNewTask } as unknown as TaskActions,
			column: "inbox" as ColumnTag,
			columnTitle: "Inbox",
			fileGroupTargetFile: inboxFile,
			targetTaskFile: inboxFile,
			columnTargetFileFixed: true,
		},
	});

	expect(host.querySelector('[aria-label="Choose file for new task in Inbox"]')).toBeNull();
	(host.querySelector('[aria-label="Add new task to Inbox"]') as HTMLElement).click();
	await tick();
	expect(pickFileForNewTask).not.toHaveBeenCalled();
	expect(host.querySelector("textarea")).not.toBeNull();

	component.$destroy();
	host.innerHTML = "";

	component = new NewTaskControls({
		target: host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext({
			columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { inbox: "Inbox" } as ColumnTagTable },
		}))]]),
		props: {
			taskActions: { createTask, pickFileForNewTask } as unknown as TaskActions,
			column: "inbox" as ColumnTag,
			columnTitle: "Inbox",
			fileGroupTargetFile: null,
			targetTaskFile: null,
			columnTargetFileFixed: true,
			columnFileUnavailableReason: "missing",
			columnFileMissingPath: "Projects/Inbox.md",
		},
	});

	const addBtn = host.querySelector('[aria-label="Add new task to Inbox"]') as HTMLElement;
	expect(addBtn.getAttribute("aria-disabled")).toBe("true");
	addBtn.click();
	await tick();
	expect(pickFileForNewTask).not.toHaveBeenCalled();
	expect(host.querySelector("textarea")).toBeNull();
	expect(host.querySelector(".file-indicator")?.textContent).toContain("not found");
});


it("locks Header-group creation to the captured section and disables conflicting destinations", async () => {
	vi.useFakeTimers();
	const createTask = vi.fn().mockResolvedValue(undefined);
	const file = { path: "Work.md" } as TFile;
	const destination = { filePath: "Work.md", heading: { level: 2 as const, text: "Doing" } };
	const host = document.createElement("div"); document.body.append(host);
	component = new NewTaskControls({ target: host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext({ columnData: { ...EMPTY_COLUMN_DATA, columnTagTable: { doing: "Doing" } as ColumnTagTable } }))]]),
		props: { taskActions: { createTask } as unknown as TaskActions, column: "doing" as ColumnTag, columnTitle: "Doing",
			fileGroupTargetFile: file, headingDestination: destination, destinationConflict: true } });
	const add = host.querySelector<HTMLElement>('[aria-label="Add new task to Doing"]')!;
	expect(add.getAttribute("aria-disabled")).toBe("true");
	add.click(); await tick(); expect(host.querySelector("textarea")).toBeNull();
	component.$set({ destinationConflict: false }); await tick();
	expect(host.querySelector('[aria-label="Choose file for new task in Doing"]')).toBeNull();
	add.click(); await tick();
	host.querySelector("textarea")!.value = "Section task";
	host.querySelector(".new-task-input")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
	await vi.runAllTimersAsync();
	expect(createTask).toHaveBeenCalledTimes(1);
	expect(createTask.mock.calls[0]?.[0]).toBe(file);
	expect(createTask.mock.calls[0]?.[7]).toEqual(destination);
});
