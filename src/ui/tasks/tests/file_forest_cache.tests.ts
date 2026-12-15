import { describe, expect, it, vi } from "vitest";
import type { TFile } from "obsidian";
import { createFileTaskForestCache } from "../file_forest_cache";
import * as markdownSource from "../markdown_source";
import { parseBoardTasks } from "../../boards/board_snapshot";
import { defaultSettings, type SettingValues } from "../../settings/settings_store";
import type { ColumnDefinition, ColumnTag } from "../../columns/columns";

describe("FileTaskForestCache", () => {
	it("reuses the parsed TaskForest for unchanged contents and reparses on edit", () => {
		const parseSpy = vi.spyOn(markdownSource, "parseMarkdownSource");
		try {
			const cache = createFileTaskForestCache();
			const v1 = "---\ntags: [work]\n---\n- [ ] Ship feature #todo\n  - [ ] Write docs";

			const first = cache.get("notes/plan.md", v1);
			const second = cache.get("notes/plan.md", v1);

			expect(second).toBe(first);
			expect(first.forest.tasks).toHaveLength(2);
			expect(first.noteTags).toEqual(new Set(["work"]));
			expect(parseSpy).toHaveBeenCalledTimes(1);

			const v2 = "---\ntags: [work]\n---\n- [x] Ship feature #todo\n  - [ ] Write docs";
			const updated = cache.get("notes/plan.md", v2);

			expect(updated).not.toBe(first);
			expect(updated.forest.tasks[0]?.status).toBe("x");
			expect(parseSpy).toHaveBeenCalledTimes(2);
		} finally {
			parseSpy.mockRestore();
		}
	});

	it("keeps distinct entries per path so renamed or copied files get accurate ids", () => {
		const cache = createFileTaskForestCache();
		const contents = "- [ ] Same task";

		const a = cache.get("a.md", contents);
		const b = cache.get("b.md", contents);

		expect(a.forest.path).toBe("a.md");
		expect(b.forest.path).toBe("b.md");
		expect(a.forest.tasks[0]?.id).not.toBe(b.forest.tasks[0]?.id);
	});

	it("skips Markdown AST parsing for files with zero task-like lines", () => {
		const parseSpy = vi.spyOn(markdownSource, "parseMarkdownSource");
		try {
			const cache = createFileTaskForestCache();
			const entry = cache.get("prose.md", "# Title\n\nJust prose and - plain bullets.\n");

			expect(entry.forest.tasks).toEqual([]);
			expect(entry.forest.roots).toEqual([]);
			expect(parseSpy).not.toHaveBeenCalled();
		} finally {
			parseSpy.mockRestore();
		}
	});

	it("supports invalidation, clear, and LRU eviction", () => {
		const cache = createFileTaskForestCache(2);
		const a = cache.get("a.md", "- [ ] A");
		cache.get("b.md", "- [ ] B");
		expect(cache.size).toBe(2);

		// Touch a.md so b.md becomes least-recently-used.
		expect(cache.get("a.md", "- [ ] A")).toBe(a);
		cache.get("c.md", "- [ ] C");
		expect(cache.size).toBe(2);

		// a.md survived; b.md was evicted and reparsed.
		expect(cache.get("a.md", "- [ ] A")).toBe(a);
		cache.invalidate("a.md");
		expect(cache.get("a.md", "- [ ] A")).not.toBe(a);

		cache.clear();
		expect(cache.size).toBe(0);
	});

	it("shares one Markdown AST parse across boards with different column and marker settings", async () => {
		const parseSpy = vi.spyOn(markdownSource, "parseMarkdownSource");
		try {
			const forestCache = createFileTaskForestCache();
			const file = { path: "shared.md", stat: { mtime: 1 } } as TFile;
			const contents = "- [ ] Build #alpha\n- [~] Maybe #beta\n- [ ] Hidden #skip";
			const host = {
				cachedRead: async () => contents,
				forestCache,
			};

			const boardA: SettingValues = {
				...defaultSettings,
				columns: [{ id: "alpha" as ColumnTag, label: "Alpha", matchMode: "name", matchTags: [] } as ColumnDefinition],
				ignoredStatusMarkers: "~",
				excludedTaskTags: ["skip"],
			};
			const boardB: SettingValues = {
				...defaultSettings,
				columns: [{ id: "beta" as ColumnTag, label: "Beta", matchMode: "name", matchTags: [] } as ColumnDefinition],
				ignoredStatusMarkers: "",
				excludedTaskTags: [],
			};

			const tasksA = await parseBoardTasks(host, boardA, [file]);
			const tasksB = await parseBoardTasks(host, boardB, [file]);

			expect(parseSpy).toHaveBeenCalledTimes(1);
			expect(tasksA.map((t) => [t.content, t.column])).toEqual([["Build", "alpha"]]);
			expect(tasksB.map((t) => [t.content, t.column])).toEqual([
				["Build #alpha", undefined],
				["Maybe", "beta"],
				["Hidden #skip", undefined],
			]);
		} finally {
			parseSpy.mockRestore();
		}
	});
});
