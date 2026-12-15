import { describe, expect, it } from "vitest";
import { parse as load, stringify as dump } from "yaml";
import {
	parseKanbanPathScopeFromViewData,
	parseKanbanSettingsOverridesFromViewData,
	writeKanbanSettingsToViewData,
} from "../kanban_frontmatter";
import { createPathScope, setPathScopeActive } from "../tasks/path_scope";
import {
	defaultSettings,
	resolveSettings,
	ScopeOption,
	type SettingValues,
} from "../settings/settings_store";

const parseKanbanSettingsFromViewData = (data: string): SettingValues =>
	resolveSettings(parseKanbanSettingsOverridesFromViewData(data));

describe("kanban frontmatter helpers", () => {
	it("preserves unrelated structured frontmatter while updating kanban settings", () => {
		const settings: SettingValues = {
			...defaultSettings,
			scope: ScopeOption.Everywhere,
			lastContentFilter: "Bob's plan",
		};
		const input = [
			"---",
			"title: Bob's Board",
			"published: true",
			"tags:",
			"  - kanban",
			"nested:",
			"  owner: Erika",
			"kanban_plugin: '{}'",
			"---",
			"# Board",
			"",
			"- [ ] Keep body text",
			"",
		].join("\n");

		const output = writeKanbanSettingsToViewData(input, settings);
		const parsed = readFrontmatter(output);

		expect(parsed.title).toBe("Bob's Board");
		expect(parsed.published).toBe(true);
		expect(parsed.tags).toEqual(["kanban"]);
		expect(parsed.nested).toEqual({ owner: "Erika" });
		expect(typeof parsed.kanban_plugin).toBe("string");
		expect(parseKanbanSettingsFromViewData(output).scope).toBe(ScopeOption.Everywhere);
		expect(parseKanbanSettingsFromViewData(output).lastContentFilter).toBe("Bob's plan");
		expect(output).toContain("- [ ] Keep body text");
	});

	it("accepts object-shaped kanban settings from older or hand-edited files", () => {
		const input = [
			"---",
			"kanban_plugin:",
			"  scope: everywhere",
			"---",
			"",
		].join("\n");

		expect(parseKanbanSettingsFromViewData(input).scope).toBe(ScopeOption.Everywhere);
	});

	it("keeps an untouched new board's settings empty through a round trip", () => {
		const input = ["---", "kanban_plugin: '{}'", "---", "# Board", ""].join("\n");

		const overrides = parseKanbanSettingsOverridesFromViewData(input);
		expect(overrides).toEqual({});

		const output = writeKanbanSettingsToViewData(input, overrides);
		expect(readFrontmatter(output).kanban_plugin).toBe("{}");
	});

	it("writes exactly the overridden fields and nothing else", () => {
		const input = ["---", "kanban_plugin: '{}'", "---", ""].join("\n");

		const output = writeKanbanSettingsToViewData(input, { columnWidth: 400 });
		expect(JSON.parse(readFrontmatter(output).kanban_plugin as string)).toEqual({
			columnWidth: 400,
		});
	});

	it("round-trips source-file selector state through board frontmatter", () => {
		const output = writeKanbanSettingsToViewData(
			["---", "kanban_plugin: '{}'", "---", ""].join("\n"),
			{
				openSourceFileSelection: { "projects/alpha.md": false },
				openSourceFileOpenMode: "unopened",
			},
		);
		expect(parseKanbanSettingsOverridesFromViewData(output)).toEqual({
			openSourceFileSelection: { "projects/alpha.md": false },
			openSourceFileOpenMode: "unopened",
		});
	});

	it("round-trips canonical path scope with its legacy compatibility projection", () => {
		const input = ["---", "kanban_plugin: '{}'", "---", ""].join("\n");
		const pathScope = createPathScope(["daily/{{YYYY-MM-DD}}.md", "projects/alpha"])!;

		const output = writeKanbanSettingsToViewData(
			input,
			{ scope: ScopeOption.SelectedPaths },
			pathScope,
		);
		const frontmatter = readFrontmatter(output);
		expect(JSON.parse(frontmatter.kanban_plugin as string)).toEqual({
			scope: ScopeOption.SelectedFolders,
			scopeFolders: ["daily/{{YYYY-MM-DD}}.md", "projects/alpha"],
		});
		expect(parseKanbanPathScopeFromViewData(output)).toEqual(pathScope);
	});

	it("ignores a path scope when an older writer changed its compatibility projection", () => {
		const pathScope = createPathScope(["daily/today.md"]);
		const input = [
			"---",
			`kanban_plugin: '${JSON.stringify({ scope: ScopeOption.Everywhere })}'`,
			"kanban_plugin_path_scope_v2:",
			`  version: ${pathScope?.version}`,
			`  mode: ${pathScope?.mode}`,
			"  paths:",
			"    - daily/today.md",
			"  includeBoardFolder: false",
			"  compatibilityProjection:",
			"    scope: selectedFolders",
			"    scopeFolders:",
			"      - daily/today.md",
			"---",
			"",
		].join("\n");
		expect(parseKanbanPathScopeFromViewData(input)).toBeUndefined();
	});

	it("removes a stale sidecar on the next new-version write", () => {
		const pathScope = createPathScope(["daily/today.md"])!;
		const input = writeKanbanSettingsToViewData(
			["---", "kanban_plugin: '{}'", "---", ""].join("\n"),
			{ scope: ScopeOption.SelectedFolders },
			pathScope,
		).replace("selectedFolders", "everywhere");

		expect(parseKanbanPathScopeFromViewData(input)).toBeUndefined();
		const output = writeKanbanSettingsToViewData(
			input,
			parseKanbanSettingsOverridesFromViewData(input),
		);
		expect(readFrontmatter(output).kanban_plugin_path_scope_v2).toBeUndefined();
	});

	it("preserves an inactive path scope with its legacy projection", () => {
		const pathScope = setPathScopeActive(
			createPathScope(["daily/today.md"])!,
			false,
			"folder",
			[],
	)!;
		const output = writeKanbanSettingsToViewData(
			["---", "kanban_plugin: '{}'", "---", ""].join("\n"),
			{ scope: ScopeOption.Folder },
			pathScope,
		);

		expect(JSON.parse(readFrontmatter(output).kanban_plugin as string)).toEqual({
			scope: ScopeOption.Folder,
			scopeFolders: [],
		});
		expect(parseKanbanPathScopeFromViewData(output)).toEqual(pathScope);
	});

	it("preserves path scope when an older client updates an unrelated setting", () => {
		const pathScope = createPathScope(["daily/{{YYYY-MM-DD}}.md"])!;
		const outputFromNewClient = writeKanbanSettingsToViewData(
			["---", "kanban_plugin: '{}'", "---", ""].join("\n"),
			{ scope: ScopeOption.SelectedPaths },
			pathScope,
		);

		// An older client parses kanban_plugin, updates columnWidth, and rewrites the frontmatter
		// while leaving the unknown kanban_plugin_path_scope_v2 top-level key untouched.
		const parsedFrontmatter = readFrontmatter(outputFromNewClient);
		const parsedSettings = JSON.parse(parsedFrontmatter.kanban_plugin as string);
		parsedSettings.columnWidth = 450;
		parsedFrontmatter.kanban_plugin = JSON.stringify(parsedSettings);

		const updatedByOldClient = [
			"---",
			dump(parsedFrontmatter).trim(),
			"---",
			"",
		].join("\n");

		expect(parseKanbanPathScopeFromViewData(updatedByOldClient)).toEqual(pathScope);
		const newSettings = parseKanbanSettingsFromViewData(updatedByOldClient);
		expect(newSettings.columnWidth).toBe(450);
	});

	it.each([
		[ScopeOption.Folder, {}],
		[ScopeOption.Everywhere, {}],
		[ScopeOption.SelectedFolders, { scopeFolders: ["projects/alpha"] }],
	])("preserves legacy scope %s without generating a path scope sidecar", (scope, extra) => {
		const input = ["---", "kanban_plugin: '{}'", "---", ""].join("\n");
		const output = writeKanbanSettingsToViewData(input, { scope, ...extra });
		expect(readFrontmatter(output).kanban_plugin_path_scope_v2).toBeUndefined();
		expect(parseKanbanPathScopeFromViewData(output)).toBeUndefined();
		expect(parseKanbanSettingsFromViewData(output).scope).toBe(scope);
	});
});

function readFrontmatter(data: string): Record<string, unknown> {
	const closingDelimiter = data.indexOf("\n---", 4);
	if (closingDelimiter === -1) {
		return {};
	}

	const parsed = load(data.slice(4, closingDelimiter));
	if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
		return parsed as Record<string, unknown>;
	}

	return {};
}
