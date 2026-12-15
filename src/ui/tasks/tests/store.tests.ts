import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get, writable, type Writable } from "svelte/store";
import { TFile } from "obsidian";
import { createTasksStore } from "../store";
import { defaultSettings, type SettingValues } from "../../settings/settings_store";
import type { ColumnDefinition, ColumnPlacementTagTable } from "../../columns/columns";
import type { Task } from "../task";

vi.mock("obsidian", () => {
	class TFile {
		path: string;
		constructor(path: string) {
			this.path = path;
		}
	}

	return {
		TFile,
	};
});

const columns: ColumnDefinition[] = [
	{ id: "todo" as never, label: "Todo", matchMode: "name", matchTags: [] },
];

const placementTags: ColumnPlacementTagTable = {
	todo: ["todo"],
} as never;

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("window", {
		setTimeout: globalThis.setTimeout,
		clearTimeout: globalThis.clearTimeout,
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("createTasksStore", () => {
	it("reinitializes from the current vault files and publishes an empty scope immediately", async () => {
		const firstFile = createFile("first.md");
		const secondFile = createFile("second.md");
		const vault = createVault(
			[firstFile],
			new Map([
				["first.md", "- [ ] First #todo"],
				["second.md", "- [ ] Second #todo"],
			]),
		);
		let includeFilter: string[] | null = null;
		const { initialise, snapshots } = createStoreHarness(vault, () => includeFilter);

		initialise();
		await settleStoreUpdates();
		expect(snapshots.at(-1)?.map((task) => task.content)).toEqual(["First"]);

		vault.files = [firstFile, secondFile];
		initialise();
		await settleStoreUpdates();
		expect(snapshots.at(-1)?.map((task) => task.content)).toEqual(["First", "Second"]);

		includeFilter = [];
		initialise();
		expect(snapshots.at(-1)).toEqual([]);
	});

	it("marks the index ready only after every initial file finishes", async () => {
		const first = createFile("first.md");
		const second = createFile("second.md");
		const vault = createVault([first, second], new Map());
		let finishSecond!: (content: string) => void;
		const pending = new Promise<string>(resolve => { finishSecond = resolve; });
		vault.read.mockImplementation(file => file === first ? Promise.resolve("- [ ] First #todo") : pending);
		const { initialise, tasksReadyStore, snapshots } = createStoreHarness(vault, () => null);
		const complete = initialise();
		await Promise.resolve();
		expect(get(tasksReadyStore)).toBe(false);
		finishSecond("- [ ] Second #todo");
		await complete;
		expect(get(tasksReadyStore)).toBe(true);
		expect(snapshots.at(-1)?.map(task => task.content)).toEqual(["First", "Second"]);
	});

	it.each([false, true])("protects readiness and cached tasks across overlapping scans (new scan first: %s)", async newFirst => {
		const file = createFile("tasks.md");
		const vault = createVault([file], new Map());
		const { initialise, tasksReadyStore, snapshots } = createStoreHarness(vault, () => null);
		let finishOld!: (content: string) => void;
		let finishNew!: (content: string) => void;
		vault.read.mockReturnValueOnce(new Promise(resolve => { finishOld = resolve; }))
			.mockReturnValueOnce(new Promise(resolve => { finishNew = resolve; }));
		const oldScan = initialise();
		const newScan = initialise();
		if (newFirst) {
			finishNew("- [ ] New #todo");
			await newScan;
			finishOld("- [ ] Old #todo");
			await oldScan;
		} else {
			finishOld("- [ ] Old #todo");
			await oldScan;
			expect(get(tasksReadyStore)).toBe(false);
			finishNew("- [ ] New #todo");
			await newScan;
		}
		expect(get(tasksReadyStore)).toBe(true);
		expect(snapshots.at(-1)?.map(task => task.content)).toEqual(["New"]);
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			vault.read.mockRejectedValueOnce(new Error("Read failed"));
			await initialise();
			expect(get(tasksReadyStore)).toBe(false);
		} finally { log.mockRestore(); }
	});

	it("publishes task removal after a tracked file is deleted", async () => {
		const file = createFile("tasks.md");
		const vault = createVault(
			[file],
			new Map([["tasks.md", "- [ ] Keep me fresh #todo"]]),
		);
		const { initialise, snapshots } = createStoreHarness(vault, () => null);

		initialise();
		await settleStoreUpdates();
		expect(snapshots.at(-1)?.map((task) => task.content)).toEqual(["Keep me fresh"]);

		vault.emit("delete", file);
		await settleStoreUpdates();
		expect(snapshots.at(-1)).toEqual([]);
	});

	it("reparses unchanged task source across file modify refreshes", async () => {
		const file = createFile("tasks.md");
		const contents = new Map([["tasks.md", "- [ ] Keep me fresh #todo"]]);
		const vault = createVault([file], contents);
		const { initialise, taskSnapshots } = createStoreHarness(vault, () => null);

		initialise();
		await settleStoreUpdates();
		const firstTask = taskSnapshots.at(-1)?.[0];
		expect(firstTask?.content).toBe("Keep me fresh");

		vault.emit("modify", file);
		await settleStoreUpdates();
		expect(taskSnapshots.at(-1)?.[0]).not.toBe(firstTask);
		expect(taskSnapshots.at(-1)?.[0]?.content).toBe("Keep me fresh");

		const secondTask = taskSnapshots.at(-1)?.[0];
		contents.set("tasks.md", "- [ ] Keep me refreshed #todo");
		vault.emit("modify", file);
		await settleStoreUpdates();
		expect(taskSnapshots.at(-1)?.[0]).not.toBe(secondTask);
		expect(taskSnapshots.at(-1)?.[0]?.content).toBe("Keep me refreshed");
	});
});

describe("known status markers (SPEC 0063)", () => {
	it("forgets a status once its last task line is edited or its file deleted", async () => {
		const first = createFile("first.md");
		const second = createFile("second.md");
		const contents = new Map([
			["first.md", "- [?] Ask #todo\n- [/] Doing #todo"],
			["second.md", "- [?] Also ask #todo\n- [>] Later #todo"],
		]);
		const vault = createVault([first, second], contents);
		const { initialise, knownStatusMarkers } = createStoreHarness(vault, () => null);

		initialise();
		await settleStoreUpdates();
		expect([...knownStatusMarkers()].sort()).toEqual(["/", ">", "?"]);

		contents.set("first.md", "- [/] Ask #todo\n- [/] Doing #todo");
		vault.emit("modify", first);
		await settleStoreUpdates();
		expect([...knownStatusMarkers()].sort()).toEqual(["/", ">", "?"]);

		vault.emit("delete", second);
		await settleStoreUpdates();
		expect([...knownStatusMarkers()].sort()).toEqual(["/"]);

		vault.files = [];
		initialise();
		expect(knownStatusMarkers().size).toBe(0);
	});
});

function createFile(path: string): TFile {
	return new (TFile as unknown as { new(path: string): TFile })(path);
}

function createStoreHarness(
	vault: ReturnType<typeof createVault>,
	getFilenameFilter: () => string[] | null,
) {
	const settingsStore: Writable<SettingValues> = writable({
		...defaultSettings,
		columns,
	});
	const { tasksStore, tasksReadyStore, initialise, knownStatusMarkers } = createTasksStore(
		vault as never,
		{} as never,
		() => undefined,
		writable(columns),
		writable({
			columnTagTable: {},
			columnColourTable: {},
			columnPlacementTagTable: placementTags,
			columnMatchTagTable: {},
			columnSubtitleTable: {},
		}),
		getFilenameFilter,
		() => null,
		() => null,
		settingsStore,
		() => undefined,
	);
	const snapshots: Array<Array<{ content: string }>> = [];
	const taskSnapshots: Task[][] = [];
	tasksStore.subscribe((tasks) => {
		taskSnapshots.push(tasks);
		snapshots.push(tasks.map((task) => ({ content: task.content })));
	});

	return { initialise, tasksReadyStore, snapshots, taskSnapshots, knownStatusMarkers };
}

function createVault(files: TFile[], contents: Map<string, string>) {
	let currentFiles = files;
	const handlers = new Map<string, Array<(file: TFile) => void>>();
	return {
		get files() {
			return currentFiles;
		},
		set files(next: TFile[]) {
			currentFiles = next;
		},
		getMarkdownFiles: vi.fn(() => currentFiles),
		read: vi.fn(async (file: TFile) => contents.get(file.path) ?? ""),
		on: vi.fn((eventName: string, handler: (file: TFile) => void) => {
			const eventHandlers = handlers.get(eventName) ?? [];
			eventHandlers.push(handler);
			handlers.set(eventName, eventHandlers);
			return {};
		}),
		emit(eventName: string, file: TFile) {
			for (const handler of handlers.get(eventName) ?? []) {
				handler(file);
			}
		},
	};
}

async function settleStoreUpdates() {
	await Promise.resolve();
	await vi.runOnlyPendingTimersAsync();
}
