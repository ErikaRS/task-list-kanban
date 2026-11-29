import { describe, expect, it } from "vitest";
import { parseEmbedBlock } from "../embed_block";

describe("parseEmbedBlock", () => {
	it("reads every parameter, with defaults for height and layout", () => {
		expect(parseEmbedBlock("board: Projects/Work Board.md").params).toEqual({
			board: "Projects/Work Board.md", height: 420, layout: "auto",
		});
		expect(parseEmbedBlock([
			"Board: [[Work Board|Work]]",
			"view: Today",
			"filter: #urgent and due < $TODAY+7d",
			"height: 600px",
			"layout: List",
		].join("\n"))).toEqual({
			params: {
				board: "Work Board",
				view: "Today",
				filter: "#urgent and due < $TODAY+7d",
				height: 600,
				layout: "list",
			},
			errors: [],
			warnings: [],
		});
	});

	it("reports errors per line and renders nothing", () => {
		const result = parseEmbedBlock("board: A.md\nheight: tall\nlayout: grid\nnot a pair\nboard: B.md");
		expect(result.params).toBeUndefined();
		expect(result.errors.map((message) => message.split(":")[0])).toEqual([
			"Line 4", "Line 5", "Line 2", "Line 3",
		]);
		expect(parseEmbedBlock("").errors).toEqual(['Add a "board:" line naming the board file.']);
	});

	it("warns, but still renders, for unknown keys and out-of-range heights", () => {
		const result = parseEmbedBlock("board: A.md\ntheme: dark\nheight: 5000");
		expect(result.params?.height).toBe(1200);
		expect(result.errors).toEqual([]);
		expect(result.warnings.map((message) => message.split(":")[0])).toEqual(["Line 2", "Line 3"]);
	});
});
