import { describe, expect, it } from "vitest";
import { getTagsFromContent } from "../tags";
import {
	computeEffectiveTags,
	getNoteTagsFromContents,
	hasOptOutMarker,
	removeOptOutMarkers,
	stripActiveOptOutMarkersFromContent,
} from "../note_tags";

describe("tags", () => {
	it.each(validCases)("parses %s as %o", (input, expected) => {
		expect(getTagsFromContent(input)).toEqual(expected);
	});
});

const validCases: TestCase[] = [
	["#camelCase", new Set(["camelCase"])],
	["#has spaces", new Set(["has"])],
	["#snake_case", new Set(["snake_case"])],
	["#kebab-case", new Set(["kebab-case"])],
	["#top/nested", new Set(["top/nested"])],
	["#PL/C-重要", new Set(["PL/C-重要"])],
	["#z125081", new Set(["z125081"])],
	["asdf", new Set([])],
	["#1241251", new Set([])],
	["-#doing", new Set([])],
	["Fix sensor -#doing #backlog", new Set(["backlog"])],
	["x #doing", new Set(["doing"])],
];

type TestCase = [content: string, expected: Set<string>];

describe("note tags", () => {
	it("parses YAML list, inline list, string forms, # prefixes, legacy tag key, and nested tags", () => {
		expect(getNoteTagsFromContents("---\ntags:\n  - hass\n  - '#project/alpha'\n---\n- [ ] Task")).toEqual(
			new Set(["hass", "project/alpha"]),
		);
		expect(getNoteTagsFromContents("---\ntags: [doing, home]\n---\n")).toEqual(
			new Set(["doing", "home"]),
		);
		expect(getNoteTagsFromContents("---\ntags: hass, home  project/sub\n---\n")).toEqual(
			new Set(["hass", "home", "project/sub"]),
		);
		expect(getNoteTagsFromContents('---\ntags: "hass, #home  #project/sub"\n---\n')).toEqual(
			new Set(["hass", "home", "project/sub"]),
		);
		expect(getNoteTagsFromContents("---\ntag: legacy\n---\n")).toEqual(
			new Set(["legacy"]),
		);
		expect(getNoteTagsFromContents("---\r\ntags:\r\n  - crlf-tag\r\n---\r\n- [ ] Task")).toEqual(
			new Set(["crlf-tag"]),
		);
	});

	it("ignores invalid, numeric-only, and duplicate entries case-insensitively", () => {
		expect(
			getNoteTagsFromContents("---\ntags:\n  - Hass\n  - hass\n  - 1984\n  - 'bad tag'\n  - 'ok!'\n  - null\n  - 42\n---\n"),
		).toEqual(new Set(["Hass"]));
	});

	it("returns an empty set for missing, unclosed, or malformed frontmatter", () => {
		expect(getNoteTagsFromContents("- [ ] Plain note #body")).toEqual(new Set());
		expect(getNoteTagsFromContents("---\ntags: [hass]\n- [ ] Unclosed")).toEqual(new Set());
		expect(getNoteTagsFromContents("---\ntags: [unclosed\n---\n- [ ] Task")).toEqual(new Set());
		expect(getNoteTagsFromContents("----\ntags: [hass]\n----\n")).toEqual(new Set());
	});

	it("matches opt-out markers case-insensitively with token boundaries", () => {
		expect(hasOptOutMarker("Fix sensor -#doing", "doing")).toBe(true);
		expect(hasOptOutMarker("Fix sensor -#Doing #backlog", "doing")).toBe(true);
		expect(hasOptOutMarker("Fix sensor -#doing/sub", "doing")).toBe(false);
		expect(hasOptOutMarker("Fix sensor -#doing-now", "doing")).toBe(false);
		expect(hasOptOutMarker("foo-#doing", "doing")).toBe(false);
		expect(hasOptOutMarker("(-#doing)", "doing")).toBe(true);
	});

	it("computes effective tags and strips only active opt-out markers", () => {
		const noteTags = new Set(["doing", "hass"]);
		const { effectiveTags, cancelledNoteTags } = computeEffectiveTags(
			"Fix sensor -#Doing -#other #home",
			new Set(["home"]),
			noteTags,
		);
		expect(effectiveTags).toEqual(new Set(["home", "hass"]));
		expect(cancelledNoteTags).toEqual(new Set(["doing"]));
		expect(stripActiveOptOutMarkersFromContent("Fix sensor -#Doing -#other #home", noteTags)).toBe(
			"Fix sensor -#other #home",
		);
		expect(removeOptOutMarkers("- [ ] Fix sensor -#doing #backlog ^abc", ["doing"])).toBe(
			"- [ ] Fix sensor #backlog ^abc",
		);
	});
});
