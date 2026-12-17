// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { writable } from "svelte/store";

// The real child, controller, snapshot cache, and vault-backed host run
// against these Obsidian doubles; only rendering and the app are faked.
vi.mock("obsidian", () => {
	class TFile {
		path = ""; basename = ""; extension = "md";
		stat = { ctime: 1, mtime: 1, size: 0 };
		parent: { path: string } | null = null;
	}
	class Component {
		private cleanups: Array<() => void> = [];
		load() { (this as unknown as { onload?: () => void }).onload?.(); }
		unload() { this.cleanups.forEach((cleanup) => cleanup()); (this as unknown as { onunload?: () => void }).onunload?.(); }
		register(cleanup: () => void) { this.cleanups.push(cleanup); }
		registerEvent() {}
	}
	class MarkdownRenderChild extends Component {
		constructor(public containerEl: HTMLElement) { super(); }
	}
	return {
		TFile, Component, MarkdownRenderChild, Modal: class {}, Notice: class {},
		Platform: { isMobile: false },
		Keymap: { isModEvent: (e: MouseEvent) => (e.metaKey ? "tab" : false) },
		setIcon: () => {},
		MarkdownRenderer: {
			render: async (_app: unknown, markdown: string, container: HTMLElement) => {
				// Enough Markdown for the test: the first line's text, plus a link.
				const text = markdown.split("\n")[0]!.replace(/^- \[.\] /, "");
				container.innerHTML = `<p>${text.replace(/\[\[(.+?)\]\]/, '<a class="internal-link" data-href="$1">$1</a>')}</p>`;
			},
		},
	};
});

import { TFile, type App } from "obsidian";
import { EmbeddedBoardChild, createEmbedHost } from "../embedded_board_child";
import { createBoardSnapshotCache } from "../../boards/board_snapshot";
import { createVaultSnapshotHost } from "../../boards/vault_snapshot_host";
import { defaultGlobalSettings } from "../../settings/global_settings";

beforeAll(() => {
	(HTMLElement.prototype as unknown as { empty(): void }).empty = function (this: HTMLElement) {
		this.replaceChildren();
	};
	(HTMLElement.prototype as unknown as { addClass(c: string): void }).addClass = function (this: HTMLElement, c: string) {
		this.classList.add(c);
	};
	(HTMLElement.prototype as unknown as {
		createDiv(o?: { cls?: string; text?: string; attr?: Record<string, string> }): HTMLDivElement;
	}).createDiv = function (this: HTMLElement, options) {
		const div = document.createElement("div");
		if (options?.cls) div.className = options.cls;
		if (options?.text) div.textContent = options.text;
		if (options?.attr) {
			for (const [key, value] of Object.entries(options.attr)) div.setAttribute(key, value);
		}
		this.append(div);
		return div;
	};
	// Start immediately instead of waiting for the viewport.
	(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = undefined;
});

let child: EmbeddedBoardChild | undefined;
afterEach(() => { child?.unload(); child = undefined; document.body.innerHTML = ""; });

function file(path: string): TFile {
	const f = new TFile();
	f.path = path;
	f.basename = path.split("/").pop()!.replace(/\.md$/, "");
	f.parent = { path: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "/" } as TFile["parent"];
	return f;
}

function mountEmbed(source: string, boardSettingsOverrides: Record<string, unknown> = {}) {
	const contents = new Map<string, string>([
		["boards/Work.md", "---\nkanban_plugin: ...\n---\n"],
		["boards/alpha.md", "- [ ] Write spec #todo\n- [ ] Read [[Notes]] #todo"],
		["boards/beta.md", "- [ ] Hidden in folded column #doing\n- [ ] Review #todo"],
	]);
	const files = new Map([...contents.keys()].map((path) => [path, file(path)]));
	const boardSettings = {
		taskColors: { source: "file", files: [{ kind: "folder", path: "boards", color: "#123456" }] },
		columns: ["Todo", "Doing"],
		collapsedColumns: ["column-doing"],
		groupSource: { kind: "file" },
		doneVisibility: "never",
		collapsedCells: [JSON.stringify(["file:boards/beta.md", "column-todo"])],
		...boardSettingsOverrides,
	};
	const writes: string[] = [];
	const refuse = (name: string) => () => { writes.push(name); throw new Error(`embed wrote via ${name}`); };
	const openLinkText = vi.fn();
	const app = {
		vault: {
			getMarkdownFiles: () => [...files.values()],
			getAbstractFileByPath: (path: string) => files.get(path) ?? null,
			cachedRead: async (f: TFile) => contents.get(f.path) ?? "",
			on: () => ({}),
			modify: refuse("modify"), process: refuse("process"), create: refuse("create"),
			append: refuse("append"), delete: refuse("delete"), trash: refuse("trash"), rename: refuse("rename"),
		},
		metadataCache: {
			getFileCache: (f: TFile) => (f.path === "boards/Work.md"
				? { frontmatter: { kanban_plugin: JSON.stringify(boardSettings) } }
				: { frontmatter: {} }),
			getFirstLinkpathDest: (link: string) =>
				[...files.values()].find((f) => f.basename === link || f.path === link) ?? null,
			on: () => ({}),
		},
		fileManager: { processFrontMatter: refuse("processFrontMatter") },
		workspace: { openLinkText, trigger: () => {} },
	} as unknown as App;
	const getGlobalSettings = () => defaultGlobalSettings;
	const openBoard = vi.fn();
	const el = document.createElement("div");
	document.body.append(el);
	child = new EmbeddedBoardChild(el, app, source, "notes/Plan.md", {
		host: createEmbedHost(app, createBoardSnapshotCache(createVaultSnapshotHost(app, getGlobalSettings)), getGlobalSettings),
		globalSettingsStore: writable(defaultGlobalSettings),
		openBoard,
	});
	child.load();
	return { el, openBoard, openLinkText, writes };
}

async function settle() {
	for (let i = 0; i < 5; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
		await tick();
	}
}

it("renders the board's Table components read-only and opens the board from a card", async () => {
	const { el, openBoard, openLinkText, writes } = mountEmbed("board: Work");
	await settle();

	// The board's own Table components, in read-only mode.
	const headers = Array.from(el.querySelectorAll(".axis-column-header")).map((h) => ({
		title: h.querySelector("h2")?.textContent?.trim(),
		count: h.querySelector(".task-count")?.textContent?.trim(),
		folded: h.querySelector(".column-header")?.classList.contains("folded"),
	}));
	expect(headers).toEqual([
		{ title: "Todo", count: "3 tasks", folded: false },
		{ title: "Doing", count: "1", folded: true },
	]);
	const lanes = Array.from(el.querySelectorAll(".axis-row-band h2")).map((h) => h.textContent?.trim());
	expect(lanes).toEqual(["boards/alpha.md", "boards/beta.md"]);
	// The folded column's cells are empty stubs; its card does not render.
	expect(el.querySelectorAll(".cell-wrapper.collapsed")).toHaveLength(2);
	const cards = Array.from(el.querySelectorAll(".task.is-readonly")).map((card) => card.querySelector(".content-preview")?.textContent);
	expect(cards).toEqual(["Write spec", "Read Notes", "Review"]);
	expect(el.querySelector(".matrix-summary")?.textContent).toContain("Total: 4 tasks");

	// Read-only: no creation controls, no buttons beyond the board name.
	expect(el.querySelector(".new-task-controls, [aria-label^='Add']")).toBeNull();
	expect(Array.from(el.querySelectorAll("button")).map((b) => b.textContent?.trim())).toEqual(["Work"]);
	expect(el.querySelector("[draggable='true']")).toBeNull();

	const link = el.querySelector<HTMLAnchorElement>(".task.is-readonly a.internal-link")!;
	link.click();
	expect(openLinkText).toHaveBeenCalledWith("Notes", "boards/alpha.md", false);
	expect(openBoard).not.toHaveBeenCalled();

	el.querySelector<HTMLElement>(".task.is-readonly .content-preview")!
		.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
	expect(openBoard).toHaveBeenCalledWith("boards/Work.md", "tab");
	expect(writes).toEqual([]);
	expect(el.querySelector<HTMLElement>(".task")!.style.getPropertyValue("--task-accent-color")).toBe("#123456");
});

it("renders the board's List read-only with its saved cell folds", async () => {
	const { el, openBoard, writes } = mountEmbed("board: Work\nlayout: list");
	await settle();

	expect(el.querySelector(".mobile-board-list")).not.toBeNull();
	expect(el.querySelector(".matrix-desktop")).toBeNull();
	// The beta/Todo cell is folded on the board, so "Review" stays hidden;
	// the folded Doing column hides its card too.
	const cards = Array.from(el.querySelectorAll(".task.is-readonly")).map((card) => card.querySelector(".content-preview")?.textContent);
	expect(cards).toEqual(["Write spec", "Read Notes"]);
	expect(Array.from(el.querySelectorAll("button")).map((b) => b.textContent?.trim())).toEqual(["Work"]);

	el.querySelector<HTMLElement>(".task.is-readonly")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	expect(openBoard).toHaveBeenCalledWith("boards/Work.md", false);
	expect(writes).toEqual([]);
});

it("refuses to mount nested embeds inside a live board or embedded board container", async () => {
	const load = vi.fn();
	const app = {
		vault: { on: () => ({}) },
		metadataCache: { on: () => ({}) },
	} as unknown as App;
	for (const ancestorClass of ["task-list-kanban-embed", "task-list-kanban-view"]) {
		const ancestor = document.createElement("div");
		ancestor.className = ancestorClass;
		const el = document.createElement("div");
		ancestor.append(el);
		document.body.append(ancestor);
		const nested = new EmbeddedBoardChild(el, app, "board: Work", "boards/alpha.md", {
			host: {
				snapshots: { load, clear: () => {} },
				resolveBoardFile: () => ({ path: "boards/Work.md", basename: "Work" }),
				isBoardFile: () => true,
				getGlobalViews: () => [],
				now: () => new Date(),
			},
			globalSettingsStore: writable(defaultGlobalSettings),
			openBoard: vi.fn(),
		});
		nested.load();
		await settle();
		expect(el.querySelector("[role='alert']")?.textContent).toContain("Nested kanban boards aren't supported.");
		nested.unload();
		ancestor.remove();
	}
	expect(load).not.toHaveBeenCalled();
});

it("renders file-matched columns and their header subtitle read-only in embedded boards", async () => {
	const { el, writes } = mountEmbed("board: Work", {
		columns: [{ id: "col-alpha", label: "Alpha", matchMode: "file", matchTags: [], matchFile: "boards/alpha.md" }],
		collapsedColumns: [],
		collapsedCells: [],
		groupSource: { kind: "none" },
		uncategorizedVisibility: "never",
	});
	await settle();

	const subtitle = el.querySelector(".column-match-tags");
	expect(subtitle?.textContent?.trim()).toBe("File: alpha.md");
	expect(subtitle?.getAttribute("title")).toBe("boards/alpha.md");
	const cards = Array.from(el.querySelectorAll(".task.is-readonly")).map((card) => card.querySelector(".content-preview")?.textContent);
	expect(cards).toEqual(["Write spec #todo", "Read Notes #todo"]);
	expect(el.querySelector(".add-new-controls")).toBeNull();
	expect(writes).toEqual([]);
});
