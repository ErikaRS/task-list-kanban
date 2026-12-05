// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import moment from "moment";
import { tick } from "svelte";
import { writable } from "svelte/store";
import TaskComponent from "../task.svelte";
import { updateMapsFromFile, type Metadata } from "../../tasks/tasks";
import type { Task } from "../../tasks/task";
import type { TaskActions } from "../../tasks/actions";
import { TasksPluginSchema } from "../../../parsing/properties";

vi.mock("obsidian", () => ({
	moment, Platform: { isMobile: false }, Keymap: { isModEvent: () => false }, setIcon: vi.fn(),
	Component: class { load() {} unload() {} }, Modal: class {}, Menu: class {}, Notice: class {},
	MarkdownRenderer: { render: async () => {} },
}));

beforeAll(() => {
	(HTMLElement.prototype as unknown as { empty(): void }).empty = function (this: HTMLElement) {
		this.replaceChildren();
	};
});

let component: TaskComponent | undefined;
afterEach(() => { component?.$destroy(); component = undefined; document.body.innerHTML = ""; });

async function parseRoot(contents: string, nested: boolean): Promise<Task> {
	const tasks = new Map<string, Task>();
	await updateMapsFromFile({ fileHandle: { path: "tasks.md" } as never, vault: { read: async () => contents } as never,
		tasksByTaskId: tasks, metadataByTaskId: new Map<string, Metadata>(), taskIdsByFileHandle: new Map(),
		columnDefinitionsStore: writable([]), columnPlacementTagTableStore: writable({}), consolidateTags: false,
		doneStatusMarkers: "xX", cancelledStatusMarkers: "-", ignoredStatusMarkers: "", excludedTaskTags: new Set(),
		propertySchema: new TasksPluginSchema(), treatNestedTasksAsSubtasks: nested });
	return [...tasks.values()][0]!;
}

async function mount(contents: string, { nested = true, readonly = false } = {}) {
	const host = document.createElement("div");
	document.body.append(host);
	component = new TaskComponent({ target: host, props: {
		app: {} as never,
		task: await parseRoot(contents, nested),
		taskActions: readonly ? undefined : { addSourceBlockRow: vi.fn(async () => {}) } as unknown as TaskActions,
		columnTagTableStore: writable({}),
		showFilepath: false,
		consolidateTags: false,
		displayColumn: "uncategorised",
		displaySecondaryId: "",
		treatNestedTasksAsSubtasks: nested,
	} });
	await tick();
	return host;
}

const chevron = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(".fold-chevron");
const nestedRows = (host: HTMLElement) => host.querySelectorAll(".source-row").length;

// SPEC 0059 #215: sub-bullet-only cards had no chevron because it lived in the subtask progress row.
it.each([true, false])("folds a card with only sub-bullets (nested mode %s)", async (nested) => {
	const host = await mount("- [ ] Call dentist\n  - ask about Thursday\n  - insurance card", { nested });
	expect(host.querySelector(".task-progress-bar")).toBeNull();
	expect(chevron(host)?.getAttribute("aria-expanded")).toBe("true");
	expect(nestedRows(host)).toBe(2);
	// No count: the only number on a card is subtask progress.
	expect(host.querySelector(".task-fold-summary")?.textContent?.replace(/[▼\s]/g, "")).toBe("");

	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(0);
	expect(chevron(host)?.getAttribute("aria-expanded")).toBe("false");
	expect(chevron(host)?.getAttribute("aria-label")).toBe("Unfold nested items");

	// The folded marker unfolds too, as in Obsidian's editor.
	host.querySelector<HTMLElement>(".task-fold-ellipsis")!.click();
	await tick();
	expect(nestedRows(host)).toBe(2);
	expect(host.querySelector(".task-fold-ellipsis")).toBeNull();
});

it("folds sub-bullets and subtasks together from the progress row", async () => {
	const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - venue shortlist\n  - [ ] Book venue");
	expect(host.querySelector(".task-progress-wrapper .fold-chevron")).not.toBeNull();

	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(0);
	expect(host.querySelector(".task-progress-bar")).not.toBeNull();
	expect(host.querySelector(".task-fold-summary")).toBeNull();

	// #225: Add subtask lives in the card's action row, so it stays on a folded
	// card and unfolds it to show the new row.
	host.querySelector<HTMLButtonElement>('[aria-label="Add subtask"]')!.click();
	await tick();
	expect(nestedRows(host)).toBe(3);
});

// SPEC 0060: cards and subtask rows are draggable, so each shows a grip.
it("gives the card and each subtask row a drag handle, except on read-only cards", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue\n    - [ ] Call hall");
	expect(host.querySelectorAll(".task-line-drag-handle")).toHaveLength(3);
	component?.$destroy();
	const readonlyHost = await mount("- [ ] Plan launch\n  - [ ] Book venue", { readonly: true });
	expect(readonlyHost.querySelector(".task-line-drag-handle")).toBeNull();
});

// SPEC 0061 #222: with nested tasks as their own cards, the parent doesn't repeat them.
it("leaves nested tasks out of the card when they are their own cards", async () => {
	const host = await mount("- [ ] Plan launch\n  - [ ] Book venue\n  - venue shortlist", { nested: false });
	expect(nestedRows(host)).toBe(1);
	component?.$destroy();
	expect(chevron(await mount("- [ ] Plan launch\n  - [ ] Book venue", { nested: false }))).toBeNull();
});

it("shows no chevron without nested content or on a read-only card", async () => {
	expect(chevron(await mount("- [ ] Alone"))).toBeNull();
	component?.$destroy();
	expect(chevron(await mount("- [ ] Call dentist\n  - ask about Thursday", { readonly: true }))).toBeNull();
});

const hideToggle = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(".hide-completed-toggle");
const rowStates = (host: HTMLElement) =>
	Array.from(host.querySelectorAll<HTMLElement>(".source-row"), (row) => row.classList.contains("is-fading-out") ? "fading" : "row");

// SPEC 0059 #216: Hide completed drops closed subtasks only; the chevron still folds everything.
it("hides completed subtasks but keeps notes, and folding still hides everything", async () => {
	const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - [-] Dropped idea\n  - venue shortlist\n  - [ ] Book venue");
	expect(host.querySelector(".task-progress-text")?.textContent).toBe("2/3 (67%)");
	expect(nestedRows(host)).toBe(4);

	hideToggle(host)!.click();
	await tick();
	expect(hideToggle(host)?.getAttribute("aria-label")).toBe("Show completed subtasks");
	expect(nestedRows(host)).toBe(2);

	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(0);
	chevron(host)!.click();
	await tick();
	expect(nestedRows(host)).toBe(2);
});

it("offers Hide completed only when there is a completed subtask", async () => {
	expect(hideToggle(await mount("- [ ] Plan launch\n  - [ ] Book venue\n  - note"))).toBeNull();
});

it("holds then fades a subtask closed while hiding before it leaves", async () => {
	vi.useFakeTimers();
	try {
		const host = await mount("- [ ] Plan launch\n  - [x] Draft post\n  - [ ] Book venue");
		hideToggle(host)!.click();
		await tick();
		expect(rowStates(host)).toEqual(["row"]);

		component!.$set({ task: await parseRoot("- [ ] Plan launch\n  - [x] Draft post\n  - [x] Book venue", true) });
		await tick();
		expect(rowStates(host)).toEqual(["fading"]);

		vi.advanceTimersByTime(1049); // 700ms hold + 350ms fade
		await tick();
		expect(rowStates(host)).toEqual(["fading"]);
		vi.advanceTimersByTime(1);
		await tick();
		expect(rowStates(host)).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
});
