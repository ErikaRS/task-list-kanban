// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import moment from "moment";
import { tick } from "svelte";
import { writable } from "svelte/store";
import { MarkdownRenderer } from "obsidian";
import TaskComponent from "../task.svelte";
import { BOARD_CONTEXT, createBoardContext } from "../../board/board_context";
import TaskSourceRow from "../TaskSourceRow.svelte";
import TaskSourceRows from "../TaskSourceRows.svelte";
import MobileTaskEditor from "../MobileTaskEditor.svelte";
import { createTaskActions } from "../../tasks/actions";
import { updateMapsFromFile, type Metadata } from "../../tasks/tasks";
import type { Task } from "../../tasks/task";
import { TasksPluginSchema, PropertySchemaOption } from "../../../parsing/properties";
import { createGlobalSettingsStore } from "../../settings/global_settings";
import { createSubtaskDeleteConfirmation, SUBTASK_DELETE_CONFIRMATION, type SubtaskDeleteConfirmation } from "../../settings/subtask_delete_confirmation";

const platform = vi.hoisted(() => ({ isMobile: false }));
const dialogs = vi.hoisted(() => ({ current: null as { contentEl: HTMLElement; close(): void } | null, notices: [] as string[] }));
vi.mock("obsidian", () => ({
	moment, Platform: platform, Keymap: { isModEvent: () => false }, setIcon: vi.fn(),
	Component: class { unload() {} },
	Modal: class {
		contentEl = document.createElement("div");
		open() { dialogs.current = this; document.body.append(this.contentEl); this.onOpen(); }
		close() { this.onClose(); this.contentEl.remove(); dialogs.current = null; }
		onOpen() {}
		onClose() {}
	},
	Menu: class {}, Notice: class { constructor(message: string) { dialogs.notices.push(message); } }, TFile: class {}, MarkdownView: class {},
	MarkdownRenderer: { render: vi.fn(async (_app, _source, container: HTMLElement) => { container.textContent = "Preview"; }) },
}));

let component: { $destroy(): void } | undefined;
beforeEach(() => {
	Object.defineProperty(HTMLElement.prototype, "empty", { configurable: true, value() { this.replaceChildren(); } });
	Object.defineProperty(HTMLElement.prototype, "addClass", { configurable: true, value(...classes: string[]) { this.classList.add(...classes); } });
	Object.defineProperty(HTMLElement.prototype, "createEl", { configurable: true, value(tag: string, options: { text?: string; cls?: string; type?: string } = {}) {
		const element = document.createElement(tag);
		if (options.text) element.textContent = options.text;
		if (options.cls) element.className = options.cls;
		if (options.type) element.setAttribute("type", options.type);
		this.append(element);
		return element;
	} });
	Object.defineProperty(HTMLElement.prototype, "createDiv", { configurable: true, value(options: object) { return this.createEl("div", options); } });
	Object.defineProperty(HTMLElement.prototype, "createSpan", { configurable: true, value(options: object) { return this.createEl("span", options); } });
});
afterEach(() => { component?.$destroy(); component = undefined; dialogs.current?.close(); dialogs.notices.length = 0; platform.isMobile = false; document.body.innerHTML = ""; vi.restoreAllMocks(); });

async function fixture(initial: string, nested = true) {
	let contents = initial;
	const file = { path: "tasks.md" };
	const tasks = new Map<string, Task>();
	const metadata = new Map<string, Metadata>();
	const vault = { read: vi.fn(async () => contents), modify: vi.fn(async (_file, next: string) => { contents = next; }) };
	async function reload() {
		tasks.clear(); metadata.clear();
		await updateMapsFromFile({ fileHandle: file as never, vault: vault as never, tasksByTaskId: tasks, metadataByTaskId: metadata,
			taskIdsByFileHandle: new Map(), columnDefinitionsStore: writable([]),
			consolidateTags: false, doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "",
			excludedTaskTags: new Set(), propertySchema: new TasksPluginSchema(), treatNestedTasksAsSubtasks: nested });
		return [...tasks.values()][0]!;
	}
	const task = await reload();
	const actions = createTaskActions({ tasksByTaskId: tasks, metadataByTaskId: metadata, vault: vault as never, workspace: {} as never,
		getFilenameFilter: () => null, getExcludeFilter: () => null, getBoardFolderPath: () => null,
		getPlacementTagsForColumn: () => [], getColumnDefinitions: () => [], getDefaultTaskFile: () => null,
		getLastUsedTaskFile: () => null, setLastUsedTaskFile() {}, getPropertySchemaOption: () => PropertySchemaOption.TasksPlugin,
		getStatusMarkerOrder: () => "", getCurrentDate: () => new Date(2026, 10, 22, 12), getManualOrder: () => ({}), setManualOrder() {} });
	const host = document.createElement("div"); document.body.append(host);
	return { actions, task, reload, host, vault, nested, contents: () => contents, external: (text: string) => { contents = text; } };
}

async function mountTask(h: Awaited<ReturnType<typeof fixture>>, task = h.task) {
	component?.$destroy();
	h.host.replaceChildren();
	component = new TaskComponent({
		target: h.host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext({
			taskActions: h.actions,
			treatNestedTasksAsSubtasks: h.nested,
		}))]]),
		props: { task, displayColumn: "uncategorised", displaySecondaryId: "" },
	});
	await tick();
}
async function openDesktop(h: Awaited<ReturnType<typeof fixture>>, task = h.task) {
	await mountTask(h, task);
	h.host.querySelector(".content-preview")!.dispatchEvent(new KeyboardEvent("keypress", { key: "Enter", bubbles: true }));
	await tick();
	return h.host.querySelector("textarea")!;
}
function enter(textarea: HTMLTextAreaElement, value: string) {
	textarea.value = value; textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

async function mountDeleteRow(preference: SubtaskDeleteConfirmation | (() => SubtaskDeleteConfirmation | undefined)) {
	const h = await fixture("- [ ] Parent\n  - [ ] Child");
	let deleted!: () => void;
	const completed = new Promise<void>(resolve => { deleted = resolve; });
	const remove = vi.spyOn(h.actions, "deleteSourceBlockRow").mockImplementation(async () => { deleted(); });
	component = new TaskSourceRow({ target: h.host, context: new Map([[SUBTASK_DELETE_CONFIRMATION, typeof preference === "function" ? preference : () => preference]]),
		props: { app: {} as never, task: h.task, taskActions: h.actions, node: h.task.sourceChildren[0]! } });
	await tick();
	h.host.querySelector<HTMLButtonElement>('[aria-label="Delete subtask"]')!.click();
	return { ...h, remove, completed };
}

it.each([false, true])("only remembers the subtask delete choice on confirmation (skip: %s)", async skip => {
	const store = createGlobalSettingsStore();
	const save = vi.fn().mockResolvedValue(undefined);
	const preference = createSubtaskDeleteConfirmation(store, save)("Board.md")!;
	const h = await mountDeleteRow(preference);
	const checkbox = dialogs.current!.contentEl.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
	expect(checkbox.checked).toBe(false);
	expect(h.remove).not.toHaveBeenCalled();
	checkbox.checked = skip;
	dialogs.current!.contentEl.querySelector<HTMLButtonElement>(".mod-warning")!.click();
	await h.completed;
	await tick();
	expect(h.remove).toHaveBeenCalledExactlyOnceWith(h.task.id, 1);
	expect(preference.isRequired()).toBe(!skip);
	expect(save).toHaveBeenCalledTimes(skip ? 1 : 0);
	expect(dialogs.current).toBeNull();
});

it.each(["cancel", "close"])("does not remember a checked opt-out when the delete dialog is dismissed by %s", async method => {
	const save = vi.fn();
	const h = await mountDeleteRow(createSubtaskDeleteConfirmation(createGlobalSettingsStore(), save)("Board.md")!);
	dialogs.current!.contentEl.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true;
	if (method === "cancel") dialogs.current!.contentEl.querySelector<HTMLButtonElement>("button")!.click();
	else dialogs.current!.close(); // Obsidian routes Escape and backdrop dismissal through close().
	expect(save).not.toHaveBeenCalled();
	expect(h.remove).not.toHaveBeenCalled();
});

it("bypasses the dialog using the live preference, and reports failed deletion", async () => {
	const store = createGlobalSettingsStore({ version: 1, boardDefaults: {}, skipSubtaskDeleteConfirmationFor: ["Board.md"] });
	const forBoard = createSubtaskDeleteConfirmation(store, vi.fn());
	let boardPath = "Board.md";
	const h = await mountDeleteRow(() => forBoard(boardPath));
	await h.completed;
	expect(dialogs.current).toBeNull();
	expect(h.remove).toHaveBeenCalledExactlyOnceWith(h.task.id, 1);
	h.remove.mockRejectedValueOnce(new Error("Source changed"));
	h.host.querySelector<HTMLButtonElement>('[aria-label="Delete subtask"]')!.click();
	await h.remove.mock.results[1]!.value.catch(() => {});
	expect(dialogs.notices).toEqual(["Could not delete subtask: Source changed"]);
	boardPath = "Other board.md"; // Switching boards leaves the new board's prompt enabled.
	h.host.querySelector<HTMLButtonElement>('[aria-label="Delete subtask"]')!.click();
	expect(dialogs.current).not.toBeNull();
	expect(h.remove).toHaveBeenCalledTimes(2);
});

it("keeps prompts and the row when saving the opt-out fails", async () => {
	const save = vi.fn().mockRejectedValue(new Error("Disk full"));
	const preference = createSubtaskDeleteConfirmation(createGlobalSettingsStore(), save)("Board.md")!;
	const h = await mountDeleteRow(preference);
	dialogs.current!.contentEl.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true;
	const button = dialogs.current!.contentEl.querySelector<HTMLButtonElement>(".mod-warning")!;
	button.click();
	button.click(); // A pending confirmation cannot submit a second save/delete.
	await save.mock.results[0]!.value.catch(() => {});
	await tick();
	expect(save).toHaveBeenCalledOnce();
	expect(preference.isRequired()).toBe(true);
	expect(h.remove).not.toHaveBeenCalled();
	expect(button.disabled).toBe(false);
	expect(dialogs.notices).toEqual(["Could not save subtask delete confirmation preference. Nothing was deleted. Please try again."]);
});

it.each([false, true])("keeps nested rows through parent edits with nested mode %s", async (nested) => {
	const h = await fixture("- [ ] Parent\n  - Note\n  - [ ] Child", nested);
	const textarea = await openDesktop(h);
	expect(textarea.value).toBe("Parent");
	// SPEC 0061: with nested mode off, Child is its own card and not repeated here.
	expect(h.host.querySelectorAll(".source-row-preview")).toHaveLength(nested ? 2 : 1);
	if (nested) {
		let toggled!: Promise<void>;
		const toggle = h.actions.toggleSourceTaskStatus;
		vi.spyOn(h.actions, "toggleSourceTaskStatus").mockImplementation((...args) => toggled = toggle(...args));
		h.host.querySelector<HTMLButtonElement>('[aria-label="Advance subtask status"]')!.click();
		await toggled;
	}
	enter(textarea, "Changed");
	let saved!: Promise<void>;
	const actual = h.actions.updateContent;
	vi.spyOn(h.actions, "updateContent").mockImplementation((...args) => saved = actual(...args));
	textarea.blur(); await saved; await tick();
	expect(h.contents()).toBe(`- [ ] Changed\n  - Note\n  - [${nested ? "x" : " "}] Child${nested ? " ✅ 2026-11-22" : ""}`);
});

it("keeps quoted Markdown checkboxes visible and inert without attaching task actions", async () => {
	const h = await fixture("- [ ] Parent\n\n  > - [ ] Quoted example");
	vi.mocked(MarkdownRenderer.render).mockImplementationOnce(async (_app, _source, container) => {
		container.innerHTML = '<blockquote><ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox"></li></ul></blockquote>';
	});
	component = new TaskSourceRow({ target: h.host, props: { app: {} as never, task: h.task, taskActions: h.actions, node: h.task.sourceChildren[0]! } });
	await tick();
	const checkbox = h.host.querySelector<HTMLInputElement>('input[type="checkbox"]');
	expect(checkbox).not.toBeNull();
	expect(checkbox?.disabled).toBe(true);
	expect(h.host.querySelector('[aria-label="Advance subtask status"]')).toBeNull();
});

it("saves and reopens a desktop Markdown body through the actual task and action components", async () => {
	const h = await fixture("- [/] Title<br />note #project ^id\n- [ ] Sibling");
	const textarea = await openDesktop(h);
	expect(textarea.value).toBe("Title #project ^id\nnote");
	expect(h.vault.modify).not.toHaveBeenCalled();
	enter(textarea, textarea.value + "  \nnext\n\nParagraph\n\n```md\n- [ ] example\n```");
	let saved!: Promise<void>;
	const actual = h.actions.updateContent;
	vi.spyOn(h.actions, "updateContent").mockImplementation((...args) => saved = actual(...args));
	textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
	await saved; await tick();
	expect(h.contents()).toBe("- [/] Title #project ^id\n  note  \n  next\n\n  Paragraph\n\n  ```md\n  - [ ] example\n  ```\n- [ ] Sibling");
	const reloaded = await h.reload();
	const reopened = await openDesktop(h, reloaded);
	expect(reopened.value).toBe("Title #project ^id\nnote  \nnext");
	expect(reloaded.sourceChildren.map(node => node.rawLine.trim())).toEqual(["Paragraph", "```md"]);
});

it("keeps a failed desktop draft, prevents duplicate saves, and rejects a stale body after a refresh", async () => {
	const h = await fixture("- [ ] Title\n  note");
	const textarea = await openDesktop(h);
	enter(textarea, "Title\nmy draft");
	let reject!: (error: Error) => void;
	let reachedWrite!: () => void;
	const writing = new Promise<void>(resolve => { reachedWrite = resolve; });
	h.vault.modify.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; reachedWrite(); }));
	let saved!: Promise<void>;
	const actual = h.actions.updateContent;
	const save = vi.spyOn(h.actions, "updateContent").mockImplementation((...args) => saved = actual(...args));
	textarea.dispatchEvent(new FocusEvent("blur")); textarea.dispatchEvent(new FocusEvent("blur"));
	expect(save).toHaveBeenCalledOnce();
	await writing;
	reject(new Error("Disk full")); await expect(saved).rejects.toThrow("Disk full"); await tick();
	expect(textarea.value).toBe("Title\nmy draft");
	expect(h.host.querySelector('[role="alert"]')?.textContent).toBe("Disk full");
	h.external("- [ ] Title\n  external edit"); await h.reload();
	textarea.dispatchEvent(new FocusEvent("blur"));
	await expect(saved).rejects.toThrow("Task changed"); await tick();
	expect(textarea.value).toBe("Title\nmy draft");
	expect(h.contents()).toBe("- [ ] Title\n  external edit");
});

it("edits a nested marker without exposing or overwriting its sibling and descendant items", async () => {
	const h = await fixture("- [ ] Title\n  - Section\n    - Note<br />second\n      - [ ] Grandchild\n    - [ ] Child");
	await mountTask(h);
	h.host.querySelectorAll(".source-row-preview")[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	await tick();
	const textarea = h.host.querySelector("textarea")!;
	expect(textarea.value).toBe("- Note\n  second");
	expect(h.host.querySelector(".content-preview")).not.toBeNull();
	expect(h.host.querySelectorAll('[aria-label="Advance subtask status"]')).toHaveLength(2);
	enter(textarea, "- [ ] Note\n  second");
	let saved!: Promise<void>;
	const actual = h.actions.updateSourceBlockRow;
	vi.spyOn(h.actions, "updateSourceBlockRow").mockImplementation((...args) => saved = actual(...args));
	textarea.blur(); await saved; await tick();
	expect(h.contents()).toBe("- [ ] Title\n  - Section\n    - [ ] Note\n      second\n      - [ ] Grandchild\n    - [ ] Child");
	const reloaded = await h.reload();
	await mountTask(h, reloaded);
	expect(h.host.querySelectorAll('[aria-label="Advance subtask status"]')).toHaveLength(3);
	h.host.querySelectorAll(".source-row-preview")[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	await tick();
	const reopened = h.host.querySelector("textarea")!;
	// #253: converted to a task, the row now edits as its body; the checkbox is reattached on save.
	expect(reopened.value).toBe("Note\nsecond");
	enter(reopened, "Note\nsecond\ndritter");
	reopened.blur(); await saved; await tick();
	expect(h.contents()).toBe("- [ ] Title\n  - Section\n    - [ ] Note\n      second\n      dritter\n      - [ ] Grandchild\n    - [ ] Child");
});

// #253: subtask rows edit their checkbox body; the marker is re-attached on save,
// and a fresh subtask pre-selects its default text so typing replaces it.
it("opens a subtask row as its body, pre-selects a fresh default, and reattaches the checkbox on save", async () => {
	const h = await fixture("- [ ] Title\n  - [ ] New subtask");
	await mountTask(h);
	h.host.querySelectorAll(".source-row-preview")[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	await tick();
	const textarea = h.host.querySelector("textarea")!;
	expect(textarea.value).toBe("New subtask");
	expect(textarea.selectionStart).toBe(0);
	expect(textarea.selectionEnd).toBe("New subtask".length);
	const actual = h.actions.updateSourceBlockRow;
	let first!: Promise<void>;
	const saveAll = vi.spyOn(h.actions, "updateSourceBlockRow").mockImplementation((...args) => { first = actual(...args); return first; });
	// closing without typing keeps the placeholder row without writing it
	textarea.blur(); await first; await tick(); await tick();
	expect(h.vault.modify).not.toHaveBeenCalled();
	expect(h.contents()).toBe("- [ ] Title\n  - [ ] New subtask");
	// typing replaces the pre-selected default and the checkbox is kept on the saved row
	h.host.querySelectorAll(".source-row-preview")[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	await tick();
	const reopened = h.host.querySelector("textarea")!;
	enter(reopened, "Echte Aufgabe");
	let saved!: Promise<void>;
	saveAll.mockImplementation((...args) => saved = actual(...args));
	reopened.blur(); await saved; await tick();
	expect(h.contents()).toBe("- [ ] Title\n  - [ ] Echte Aufgabe");
});

it("keeps a subtask's marker and multi-line body continuity when editing its body", async () => {
	const h = await fixture("- [/] Title\n  - [/] Child");
	await mountTask(h);
	h.host.querySelectorAll(".source-row-preview")[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	await tick();
	const textarea = h.host.querySelector("textarea")!;
	// the checkbox marker is not exposed as raw text, non-task rows keep it (#253)
	expect(textarea.value).toBe("Child");
	enter(textarea, "Child\nsecond line");
	let saved!: Promise<void>;
	const actual = h.actions.updateSourceBlockRow;
	vi.spyOn(h.actions, "updateSourceBlockRow").mockImplementation((...args) => saved = actual(...args));
	textarea.blur(); await saved; await tick();
	expect(h.contents()).toBe("- [/] Title\n  - [/] Child\n    second line");
	const reloaded = await h.reload();
	await mountTask(h, reloaded);
	expect(h.host.querySelectorAll(".source-row-preview")).toHaveLength(1);
	const reopened = h.host.querySelector("textarea");
	expect(reopened).toBeNull();
	h.host.querySelectorAll(".source-row-preview")[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	await tick();
	expect(h.host.querySelector("textarea")!.value).toBe("Child\nsecond line");
});

it("pre-selects a fresh subtask's default text in the mobile sheet too", async () => {
	platform.isMobile = true;
	const h = await fixture("- [ ] Title\n  - [ ] New subtask");
	await mountTask(h);
	h.host.querySelector(".source-row-preview")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	await tick();
	const textarea = document.querySelector("textarea")!;
	expect(textarea.value).toBe("New subtask");
	expect(textarea.selectionEnd).toBe("New subtask".length);
});

// #253: a freshly inserted subtask opens its editor immediately, so the title
// can be typed without clicking the placeholder preview first.
it("opens the editor right away for the auto-edit row", async () => {
	const h = await fixture("- [ ] Title\n  - [ ] New subtask");
	let handled = 0;
	component = new TaskSourceRow({ target: h.host, props: { app: {} as never, task: h.task, taskActions: h.actions,
		node: h.task.sourceChildren[0]!, autoEdit: true, onAutoEditHandled: () => { handled += 1; } } });
	await tick();
	const textarea = h.host.querySelector("textarea")!;
	expect(textarea.value).toBe("New subtask");
	expect(textarea.selectionStart).toBe(0);
	expect(textarea.selectionEnd).toBe("New subtask".length);
	expect(handled).toBe(1);
	enter(textarea, "Direkt getippt");
	let saved!: Promise<void>;
	const actual = h.actions.updateSourceBlockRow;
	const spy = vi.spyOn(h.actions, "updateSourceBlockRow").mockImplementation((...args) => saved = actual(...args));
	textarea.blur(); await saved; await tick();
	expect(spy).toHaveBeenCalledOnce();
	expect(handled).toBe(1);
	expect(h.contents()).toBe("- [ ] Title\n  - [ ] Direkt getippt");
});

it("opens the auto-edit editor only for the matching row index", async () => {
	const h = await fixture("- [ ] Title\n  - note\n  - [ ] New subtask");
	let handled = false;
	component = new TaskSourceRows({ target: h.host, props: { app: {} as never, task: h.task, taskActions: h.actions,
		nodes: h.task.sourceChildren, autoEditRowIndex: 2, onAutoEditHandled: () => { handled = true; } } });
	await tick();
	const textareas = h.host.querySelectorAll("textarea");
	expect(textareas).toHaveLength(1);
	expect(textareas[0]!.value).toBe("New subtask");
	expect(handled).toBe(true);
});

it("cancels a mobile item draft without migration, then saves an editable marker without changing its sibling", async () => {
	platform.isMobile = true;
	const initial = "- [ ] Title\n  - Note<br />second\n  - [ ] Child";
	const h = await fixture(initial, false);
	await mountTask(h);
	h.host.querySelector(".source-row-preview")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	await tick();
	expect(document.querySelectorAll("textarea")).toHaveLength(1);
	expect(document.querySelector("textarea")!.value).toBe("- Note\n  second");
	Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Cancel")!.click();
	await tick();
	expect(document.querySelector("textarea")).toBeNull();
	expect(h.contents()).toBe(initial);
	expect(h.vault.modify).not.toHaveBeenCalled();
	h.host.querySelector(".source-row-preview")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	await tick();
	enter(document.querySelector("textarea")!, "- [ ] Note\n  second");
	let saved!: Promise<void>;
	const actual = h.actions.updateSourceBlockRow;
	vi.spyOn(h.actions, "updateSourceBlockRow").mockImplementation((...args) => saved = actual(...args));
	Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Save")!.click();
	await saved; await tick();
	expect(h.contents()).toBe("- [ ] Title\n  - [ ] Note\n    second\n  - [ ] Child");
	await mountTask(h, await h.reload());
	// Note is now a task, so with nested mode off it is its own card (SPEC 0061).
	expect(h.host.querySelectorAll(".source-row")).toHaveLength(0);
});

it("keeps subtask checkboxes independent of the text editor", async () => {
	const h = await fixture("- [ ] Title\n  - Section\n    - [ ] Child");
	const toggle = vi.spyOn(h.actions, "toggleSourceTaskStatus").mockResolvedValue(undefined);
	await mountTask(h);
	h.host.querySelector<HTMLButtonElement>('[aria-label="Advance subtask status"]')!.click();
	await tick();
	expect(toggle).toHaveBeenCalledExactlyOnceWith(h.task.id, 2);
	expect(h.host.querySelector("textarea")).toBeNull();
});

it("unwraps only the generated list wrapper and preserves link interaction in source rows", async () => {
	const h = await fixture("- [ ] Title\n  - Note");
	vi.mocked(MarkdownRenderer.render).mockImplementationOnce(async (_app, _source, container) => {
		container.innerHTML = '<ul style="padding-left:40px"><li style="padding-left:30px"><p>Note <a href="https://example.com/">link</a></p></li></ul>';
	});
	component = new TaskSourceRow({ target: h.host, props: { app: {} as never, task: h.task, taskActions: h.actions, node: h.task.sourceChildren[0]! } });
	await tick();
	const preview = h.host.querySelector(".source-row-preview")!;
	expect(preview.firstElementChild?.tagName).toBe("P");
	expect(preview.textContent).toBe("Note link");
	preview.querySelector("a")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	expect(h.host.querySelector("textarea")).toBeNull();
	preview.querySelector("p")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	await tick();
	expect(h.host.querySelector("textarea")!.value).toBe("- Note");
});

it("commits mobile text and date changes together in one write", async () => {
	const h = await fixture("- [ ] Title\n  note");
	component = new MobileTaskEditor({ target: h.host, props: { task: h.task, taskActions: h.actions, propertySchemaOption: PropertySchemaOption.TasksPlugin } });
	await tick();
	const textarea = document.querySelector("textarea")!;
	enter(textarea, "Changed  \nnew note");
	const due = document.querySelector<HTMLInputElement>('input[type="date"]')!;
	due.value = "2026-11-24"; due.dispatchEvent(new Event("change", { bubbles: true })); await tick();
	let saved!: Promise<void>;
	const actual = h.actions.updateContent;
	vi.spyOn(h.actions, "updateContent").mockImplementation((...args) => saved = actual(...args));
	Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Save")!.click();
	await saved; await tick();
	expect(h.contents()).toBe("- [ ] Changed 📅 2026-11-24  \n  new note");
	expect(h.vault.modify).toHaveBeenCalledOnce();
});

// SPEC 0057: embedded boards render source rows without task actions.
it("renders a source row read-only when it has no task actions", async () => {
	const h = await fixture("- [ ] Parent\n  - [x] Child");
	component = new TaskSourceRow({ target: h.host, props: { app: {} as never, task: h.task, node: h.task.sourceChildren[0]! } });
	await tick();
	expect(h.host.querySelector(".source-row-static-status")).not.toBeNull();
	expect(h.host.querySelector("button")).toBeNull();
	expect(h.host.querySelector("[draggable='true']")).toBeNull();
	h.host.querySelector(".source-row-preview")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	await tick();
	expect(h.host.querySelector("textarea")).toBeNull();
});

// SPEC 0070: a moved subtask dragged back to its parent's column stops being
// a pointer in the same row component, which swaps its preview element.
it("renders a pointer row's text again when it becomes an ordinary row", async () => {
	const h = await fixture("- [ ] Parent\n  - [ ] Child #later");
	const pointer = h.task.sourceChildren[0]!;
	component = new TaskSourceRow({ target: h.host, props: { app: {} as never, task: h.task, node: pointer, pointerLabel: "Later" } });
	await tick(); await Promise.resolve(); await tick();
	expect(h.host.querySelector(".source-row-pointer .source-row-preview")?.textContent).toBe("Preview");
	expect(h.host.querySelector(".source-row-pointer-chip")?.textContent).toBe("→ Later");

	const back = { ...pointer, rawLine: "  - [ ] Child #todo", content: "Child #todo" };
	(component as unknown as { $set(props: object): void }).$set({ node: back, taskActions: h.actions, pointerLabel: undefined });
	await tick(); await Promise.resolve(); await tick();
	expect(h.host.querySelector(".source-row-pointer")).toBeNull();
	expect(h.host.querySelector(".source-row-preview")?.textContent).toBe("Preview");
});

// SPEC 0067: note tags display like ordinary tags (inline or consolidated footer,
// respecting excludedTags) and never leak into the edited task line.
it("displays note tags like line tags and never writes them back when editing", async () => {
	let contents = "---\ntags: [hass, doing]\n---\n- [ ] Fix sensor -#doing";
	const file = { path: "hass.md" };
	const tasks = new Map<string, Task>();
	const metadata = new Map<string, Metadata>();
	const vault = { read: vi.fn(async () => contents), modify: vi.fn(async (_file, next: string) => { contents = next; }) };
	const parse = async (consolidateTags: boolean) => {
		tasks.clear(); metadata.clear();
		await updateMapsFromFile({
			fileHandle: file as never, vault: vault as never, tasksByTaskId: tasks, metadataByTaskId: metadata,
			taskIdsByFileHandle: new Map(), columnDefinitionsStore: writable([{ id: "doing" as never, label: "Doing", matchMode: "name", matchTags: [] }]),
			consolidateTags, inheritNoteTags: true, doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "",
			excludedTaskTags: new Set(), propertySchema: new TasksPluginSchema(), treatNestedTasksAsSubtasks: false,
		});
		return [...tasks.values()][0]!;
	};
	const actions = createTaskActions({
		tasksByTaskId: tasks, metadataByTaskId: metadata, vault: vault as never, workspace: {} as never,
		getFilenameFilter: () => null, getExcludeFilter: () => null, getBoardFolderPath: () => null,
		getPlacementTagsForColumn: () => [], getColumnDefinitions: () => [], getDefaultTaskFile: () => null,
		getLastUsedTaskFile: () => null, setLastUsedTaskFile() {}, getPropertySchemaOption: () => PropertySchemaOption.TasksPlugin,
		getStatusMarkerOrder: () => "", getInheritNoteTags: () => true, getManualOrder: () => ({}), setManualOrder() {},
	});
	const host = document.createElement("div"); document.body.append(host);

	// Inline (consolidateTags: false): #hass renders inline, -#doing is hidden in preview.
	const inlineTask = await parse(false);
	const inlineContext = writable(createBoardContext({ taskActions: actions, consolidateTags: false, excludedTags: [] }));
	component = new TaskComponent({
		target: host,
		context: new Map([[BOARD_CONTEXT, inlineContext]]),
		props: {
			task: inlineTask,
			displayColumn: "uncategorised", displaySecondaryId: "",
		},
	});
	await tick();
	const lastInlineSource = vi.mocked(MarkdownRenderer.render).mock.calls.at(-1)?.[1];
	expect(lastInlineSource).toBe("- [ ] Fix sensor #hass");
	expect(host.querySelector(".task-tags")).toBeNull();

	// Excluded display tags hide note tags inline too.
	inlineContext.update((c) => ({ ...c, excludedTags: ["hass"] }));
	await tick();
	expect(vi.mocked(MarkdownRenderer.render).mock.calls.at(-1)?.[1]).toBe("- [ ] Fix sensor");

	// Consolidated footer (consolidateTags: true): #hass shows in .task-tags like any tag,
	// and saving an edit keeps -#doing without writing #hass.
	component.$destroy();
	host.replaceChildren();
	const consolidatedTask = await parse(true);
	component = new TaskComponent({
		target: host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext({ taskActions: actions, consolidateTags: true, excludedTags: [] }))]]),
		props: {
			task: consolidatedTask,
			displayColumn: "uncategorised", displaySecondaryId: "",
		},
	});
	await tick();
	expect(host.querySelector(".task-tags")?.textContent?.replace(/\s+/g, "")).toBe("#hass");
	host.querySelector(".content-preview")!.dispatchEvent(new KeyboardEvent("keypress", { key: "Enter", bubbles: true }));
	await tick();
	const textarea = host.querySelector("textarea")!;
	expect(textarea.value).toBe("Fix sensor -#doing");
	enter(textarea, "Fix kitchen sensor -#doing");
	let saved!: Promise<void>;
	const actual = actions.updateContent;
	vi.spyOn(actions, "updateContent").mockImplementation((...args) => saved = actual(...args));
	textarea.blur(); await saved; await tick();
	expect(contents).toBe("---\ntags: [hass, doing]\n---\n- [ ] Fix kitchen sensor -#doing");
});

it("updates primary checkbox mode without re-rendering markdown when cardActionMode changes", async () => {
	const h = await fixture("- [ ] Ship release");
	vi.mocked(MarkdownRenderer.render).mockImplementationOnce(async (_app, _source, container: HTMLElement) => {
		const ul = document.createElement("ul");
		const li = document.createElement("li");
		li.className = "task-list-item";
		const input = document.createElement("input");
		input.type = "checkbox";
		input.className = "task-list-item-checkbox";
		li.append(input, " Ship release");
		ul.append(li);
		container.append(ul);
	});
	const boardContext = writable(createBoardContext({ taskActions: h.actions, cardActionMode: "done" }));
	vi.mocked(MarkdownRenderer.render).mockClear();
	component = new TaskComponent({
		target: h.host,
		context: new Map([[BOARD_CONTEXT, boardContext]]),
		props: { task: h.task, displayColumn: "uncategorised", displaySecondaryId: "" },
	});
	await tick(); await Promise.resolve(); await tick();

	const checkbox = h.host.querySelector<HTMLInputElement>("input.task-primary-checkbox")!;
	expect(checkbox).not.toBeNull();
	expect(vi.mocked(MarkdownRenderer.render)).toHaveBeenCalledTimes(1);
	expect(checkbox.disabled).toBe(false);
	expect(checkbox.getAttribute("aria-hidden")).toBeNull();
	expect(checkbox.getAttribute("aria-label")).toBe("Advance status");

	boardContext.update((c) => ({ ...c, cardActionMode: "select" }));
	await tick();
	expect(vi.mocked(MarkdownRenderer.render)).toHaveBeenCalledTimes(1);
	expect(checkbox.disabled).toBe(true);
	expect(checkbox.tabIndex).toBe(-1);
	expect(checkbox.getAttribute("aria-hidden")).toBe("true");
	expect(checkbox.style.visibility).toBe("hidden");

	boardContext.update((c) => ({ ...c, cardActionMode: "done" }));
	await tick();
	expect(vi.mocked(MarkdownRenderer.render)).toHaveBeenCalledTimes(1);
	expect(checkbox.disabled).toBe(false);
	expect(checkbox.hasAttribute("tabindex")).toBe(false);
	expect(checkbox.getAttribute("aria-hidden")).toBeNull();
	expect(checkbox.getAttribute("aria-label")).toBe("Advance status");
});
