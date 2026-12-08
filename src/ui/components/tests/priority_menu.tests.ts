import { describe, expect, it, vi } from "vitest";
import { getPriorityChoices } from "../priority_menu";

vi.mock("obsidian", () => ({ Menu: class {} }));

describe("getPriorityChoices (#244)", () => {
	it("prefixes Tasks-plugin levels with the emoji they write", () => {
		expect(getPriorityChoices({ icons: true, current: "high" }).map((choice) => choice.label))
			.toEqual(["None", "🔺 Highest", "⏫ High", "🔼 Medium", "🔽 Low", "⏬ Lowest"]);
	});

	it("offers an unlisted Dataview priority last, as written", () => {
		const choices = getPriorityChoices({ icons: false, current: "2" });
		expect(choices.map((choice) => choice.label)).toEqual(["None", "Highest", "High", "Medium", "Low", "Lowest", "2"]);
		expect(choices.at(-1)!.value).toBe("2");
	});
});
