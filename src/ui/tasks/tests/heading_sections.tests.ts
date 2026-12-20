import { insertedTaskHeading } from "../heading_placement";
import { insertNewTask } from "../task_insertion";
import { getColumnValidationError } from "../../settings/column_validation";
import { columnRuleSignature } from "../../columns/definitions";
import { describe, expect, it } from "vitest";
import { parseHeadingSelector, sameHeading, headingDestinationKey } from "../../../parsing/headings";
import { insertIntoHeading } from "../heading_sections";
import { parseTaskForest } from "../task_tree";
import { matchesColumnDefinition, type ColumnDefinition, type ColumnTag } from "../../columns/definitions";
import { createGroupAssigner, deriveGroupBuckets } from "../task_grouping";
import type { Task } from "../task";

const doing = { level: 2 as const, text: "In Progress" };
const fileColumn: ColumnDefinition = { id: "doing" as ColumnTag, label: "Doing", matchMode: "file", matchTags: [], matchFile: "Work.md", matchHeading: doing };

describe("exact flat heading sections", () => {
	it("preserves exact level, spaces, case and Markdown while removing structural hashes", () => {
		expect(parseHeadingSelector("## In Progress ###")).toEqual(doing);
		expect(parseHeadingSelector("# In Progress")).toEqual({ ...doing, level: 1 });
		expect(parseHeadingSelector("## **In Progress**")).toEqual({ ...doing, text: "**In Progress**" });
		expect(parseHeadingSelector("In Progress")).toBeNull();
		expect(parseHeadingSelector("## A\n# B")).toBeNull();
	});

	it("assigns the nearest document heading at every level, excluding fake and task-contained headings", () => {
		const md = "---\ntitle: '# Fake'\n---\n- [ ] Preamble\n## In Progress\n- [ ] Parent\n  ### Inside task\n  - [ ] Child\n\n```md\n# Code\n```\n> # Quote\n### Next\n- [ ] Next task\n\nTitle\n=====\n- [ ] Setext";
		expect(parseTaskForest(md, "Work.md").tasks.map(t => [t.content, t.heading])).toEqual([
			["Preamble", undefined], ["Parent", doing], ["Child", doing],
			["Next task", { level: 3, text: "Next" }], ["Setext", { level: 1, text: "Title" }],
		]);
	});

	it("matches both file and exact heading and never broadens an invalid restriction", () => {
		const ctx = { tags: new Set<string>(), filePath: "Work.md", heading: doing };
		expect(matchesColumnDefinition(fileColumn, ctx)).toBe(true);
		for (const context of [{ ...ctx, filePath: "Other.md" }, { ...ctx, heading: { ...doing, level: 1 as const } },
			{ ...ctx, heading: { ...doing, text: "in progress" } }, { ...ctx, heading: undefined }]) {
			expect(matchesColumnDefinition(fileColumn, context)).toBe(false);
		}
		expect(matchesColumnDefinition({ ...fileColumn, matchHeading: null }, ctx)).toBe(false);
		expect(matchesColumnDefinition({ ...fileColumn, matchHeading: undefined }, { ...ctx, heading: undefined })).toBe(true);
	});

	it("permits different sections and whole-file overlap, while rejecting equivalent duplicate destinations", () => {
		const other = { ...fileColumn, id: "other" as ColumnTag, label: "Other", matchHeading: { level: 2 as const, text: "Other" } };
		const whole = { ...fileColumn, id: "whole" as ColumnTag, label: "Whole", matchHeading: undefined };
		expect(getColumnValidationError([fileColumn, other, whole])).toBeNull();
		const reordered = { ...other, matchHeading: { text: doing.text, level: doing.level } };
		expect(columnRuleSignature(reordered)).toBe(columnRuleSignature(fileColumn));
		expect(getColumnValidationError([fileColumn, reordered])).toMatch(/same file/);
	});

	it("inserts before deeper headings, uses the first duplicate, and respects top/bottom", () => {
		const md = "## In Progress\n- [ ] First\n### Child\n- [ ] Child\n## In Progress\n- [ ] Second\n";
		const bottom = insertIntoHeading(md, "- [ ] New", doing);
		const top = insertIntoHeading(md, "- [ ] New", doing, true);
		expect(bottom.indexOf("First")).toBeLessThan(bottom.indexOf("New"));
		expect(bottom.indexOf("New")).toBeLessThan(bottom.indexOf("### Child"));
		expect(top.indexOf("New")).toBeLessThan(top.indexOf("First"));
		expect(parseTaskForest(bottom, "Work.md").tasks.find(t => t.content === "New")?.heading).toEqual(doing);
	});

	it("creates exactly the requested heading after existing sections and preserves CRLF/BOM/YAML", () => {
		const md = "\uFEFF---\r\ntitle: Note\r\n---\r\n# Existing\r\nText\r\n";
		const result = insertIntoHeading(md, "- [ ] New\n  Note", doing);
		expect(result.startsWith(md)).toBe(true);
		expect(result).toContain("## In Progress\r\n");
		expect(result.replaceAll("\r\n", "")).not.toContain("\n");
		expect(parseTaskForest(result, "Work.md").tasks[0]?.heading).toEqual(doing);
		const preamble = insertIntoHeading(md, "- [ ] Preamble", null);
		expect(preamble.indexOf("---\r\n", 4)).toBeLessThan(preamble.indexOf("Preamble"));
		expect(preamble.indexOf("Preamble")).toBeLessThan(preamble.indexOf("# Existing"));
	});

	it("reuses Setext sections and refuses insertion hidden in malformed Markdown", () => {
		const result = insertIntoHeading("In Progress\n-----------\nOld\n# Next", "- [ ] New", doing);
		expect(result).not.toContain("## In Progress");
		expect(parseTaskForest(result, "Work.md").tasks[0]?.heading).toEqual(doing);
		expect(() => insertIntoHeading("```md\ncode", "- [ ] New", doing)).toThrow(/safely/);
		expect(() => insertIntoHeading("---\ntitle: X", "- [ ] New", null)).toThrow(/frontmatter/);
	});

	it("groups identical headings separately by file and gives each preamble a concrete destination", () => {
		const tasks = [{ path: "A.md", heading: doing }, { path: "B.md", heading: doing },
			{ path: "A.md" }, { path: "B.md" }, { path: "A.md", heading: doing }] as Task[];
		const source = { kind: "heading" as const };
		const buckets = deriveGroupBuckets(tasks, source);
		expect(buckets).toHaveLength(4);
		const assign = createGroupAssigner(buckets, source);
		expect(assign(tasks[0]!)).not.toBe(assign(tasks[1]!));
		expect(assign(tasks[0]!)).toBe(assign(tasks[4]!));
		expect(buckets.find(b => b.value === headingDestinationKey("A.md", null))?.label).toBe("A.md → No header");
		expect(sameHeading(doing, { ...doing })).toBe(true);
	});
});


it("identifies an inserted section after a previous task ending exactly at the insertion boundary", () => {
	const before = "## Old\n- [ ] Existing";
	const after = insertNewTask(before, "- [ ] New", { newTaskHeading: "New section" });
	expect(insertedTaskHeading(before, after, "Work.md")).toEqual({ level: 2, text: "New section" });
});
