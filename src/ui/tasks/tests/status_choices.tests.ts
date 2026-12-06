import { describe, expect, it } from "vitest";
import type { ColumnDefinition, ColumnTag } from "../../columns/columns";
import { getStatusChoices, type StatusChoiceSettings } from "../status_choices";

const settings: StatusChoiceSettings = {
	statusMarkerOrder: "/!",
	doneStatusMarkers: "xX",
	cancelledStatusMarkers: "-",
	ignoredStatusMarkers: "",
	replaceArchiveTagWithStatus: false,
	archiveStatusMarkers: "",
	columnDefinitions: [],
};

function rows(overrides: Partial<StatusChoiceSettings> = {}, known: string[] = []) {
	return getStatusChoices({ ...settings, ...overrides }, known)
		.map((section) => [section.kind, section.choices.map((choice) => choice.marker).join("")]);
}

describe("getStatusChoices", () => {
	it("orders open statuses by Status marker order, then other markers as status grouping sorts them", () => {
		expect(rows({}, ["?", ">", "!"])).toEqual([
			["open", " /!?>"],
			["closed", "xX-"],
		]);
	});

	it("puts a marker with several roles in its hidden, then closed, row and lists it once", () => {
		expect(rows({
			statusMarkerOrder: "/x~",
			ignoredStatusMarkers: "~",
			cancelledStatusMarkers: "-x",
			replaceArchiveTagWithStatus: true,
			archiveStatusMarkers: "d",
		}, ["/", "d", "~"])).toEqual([
			["open", " /"],
			["closed", "xX-"],
			["hidden", "d~"],
		]);
	});

	it("offers archive markers only when the board archives by status", () => {
		expect(rows({ archiveStatusMarkers: "d" })).toEqual([["open", " /!"], ["closed", "xX-"]]);
		expect(rows({ archiveStatusMarkers: "d", replaceArchiveTagWithStatus: true }))
			.toContainEqual(["hidden", "d"]);
	});

	it("names configured statuses after their status column, and Done after the Done column", () => {
		const columnDefinitions: ColumnDefinition[] = [
			{ id: "todo" as ColumnTag, label: "To do", matchMode: "status", matchTags: [], matchStatus: " " },
			{ id: "doing" as ColumnTag, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
			{ id: "waiting" as ColumnTag, label: "Waiting", matchMode: "status", matchTags: [], matchStatus: ">" },
			{ id: "later" as ColumnTag, label: "Later", matchMode: "tags", matchTags: ["later"] },
		];
		const sections = getStatusChoices({ ...settings, columnDefinitions, doneColumnName: "Shipped" }, ["?"]);
		const names = Object.fromEntries(sections.flatMap((section) => section.choices).map((choice) => [choice.marker, choice.name]));
		expect(names).toEqual({
			" ": "To do", "/": "Doing", "!": undefined, ">": "Waiting", "?": undefined,
			x: "Shipped", X: "Shipped", "-": "Cancelled",
		});
		expect(getStatusChoices(settings)[0]!.choices[0]).toEqual({ marker: " ", name: "Unchecked", role: "open" });
	});
});
