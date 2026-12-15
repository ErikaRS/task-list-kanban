// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { tick } from "svelte";
import FilterEditor from "../filter_editor.svelte";
import BoardFilterBar from "../BoardFilterBar.svelte";
import { parseFilterQuery } from "../filter_query";

vi.mock("obsidian", () => ({ setIcon: vi.fn() }));

let component: FilterEditor | undefined;
afterEach(() => {
	component?.$destroy();
	component = undefined;
	document.body.innerHTML = "";
});

async function mount(draftText: string) {
	const onChange = vi.fn();
	const onSearch = vi.fn();
	component = new FilterEditor({
		target: document.body,
		props: {
			query: parseFilterQuery(draftText, ["due"]),
			draftText,
			dateKeys: [{ key: "due", label: "Due" }],
			tagSuggestionItems: ["this-week", "travel"],
			fileSuggestionItems: ["projects/notes.md"],
			onChange,
			onSearch,
			onInvalidSearch: vi.fn(),
			onClear: vi.fn(),
			onApplySavedFilter: vi.fn(),
			onDeleteSavedFilter: vi.fn(),
			onSaveFilter: vi.fn(),
			onToggleSavedList: vi.fn(),
		},
	});
	await tick();
	return { onChange, onSearch };
}

function click(selector: string) {
	const node = document.querySelector<HTMLButtonElement>(selector)!;
	expect(node).toBeTruthy();
	node.click();
}

function input(selector: string, value: string) {
	const node = document.querySelector<HTMLInputElement>(selector)!;
	expect(node).toBeTruthy();
	node.value = value;
	node.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("clause editor", () => {
	it("edits a property atom as key and value", async () => {
		const { onChange } = await mount("-project::website tag:home");
		const key = document.querySelector<HTMLInputElement>('input[aria-label="Property name"]')!;
		const value = document.querySelector<HTMLInputElement>('input[aria-label="Property value"]')!;
		expect(key.value).toBe("project");
		expect(value.value).toBe("website");
		expect(document.querySelector<HTMLButtonElement>(".exclude-toggle")?.getAttribute("aria-checked")).toBe("true");
		input('input[aria-label="Property value"]', "blog");
		expect(onChange).toHaveBeenLastCalledWith("-project::blog tag:home");
		input('input[aria-label="Property name"]', "owner");
		expect(onChange).toHaveBeenLastCalledWith("-owner::blog tag:home");
	});

	it("switches an atom to a property row", async () => {
		const { onChange } = await mount("tag:home");
		const select = document.querySelector<HTMLSelectElement>(".atom-kind")!;
		select.value = "property";
		select.dispatchEvent(new Event("change", { bubbles: true }));
		await tick();
		input('input[aria-label="Property name"]', "priority");
		input('input[aria-label="Property value"]', ">=high");
		expect(onChange).toHaveBeenLastCalledWith("priority::>=high");
	});

	it("shows mixed OR atoms in one row and a negated atom in another", async () => {
		await mount("(tag:reading OR file:essays) -Keynes");
		const clauses = document.querySelectorAll(".clause-row");
		expect(clauses).toHaveLength(2);
		expect(clauses[0]!.querySelectorAll(".atom-row")).toHaveLength(2);
		expect(clauses[0]!.textContent).toContain("OR");
		expect(clauses[1]!.querySelector<HTMLButtonElement>(".exclude-toggle")?.getAttribute("aria-checked")).toBe("true");
	});

	it("retains comma OR when editing an existing tag or file clause", async () => {
		const { onChange } = await mount("tag:home,errand file:projects,notes");
		input('input[aria-label="Tag"]', "work");
		await tick();
		expect(onChange).toHaveBeenLastCalledWith("tag:work,errand file:projects,notes");
		input('input[aria-label="File path"]', "archive");
		expect(onChange).toHaveBeenLastCalledWith("tag:work,errand file:archive,notes");
	});

	it("does not offer a second standalone positive file clause as AND", async () => {
		await mount("file:projects");
		click(".section-rows > .add-row-btn");
		await tick();
		const clauses = document.querySelectorAll(".clause-row");
		expect(clauses).toHaveLength(2);
		expect(clauses[1]!.querySelector<HTMLOptionElement>('option[value="file"]')?.disabled).toBe(true);
	});

	it("keeps a negative file atom from silently joining the positive file OR clause", async () => {
		await mount("file:projects -file:archive");
		const clauses = document.querySelectorAll(".clause-row");
		expect(clauses).toHaveLength(2);
		expect(clauses[1]!.querySelector<HTMLButtonElement>(".exclude-toggle")?.disabled).toBe(true);
	});

	it("keeps a group alternative from becoming a second standalone file choice", async () => {
		await mount("(file:essays OR tag:reading) file:projects");
		const first = document.querySelector(".clause-row")!;
		const removeReading = first.querySelectorAll<HTMLButtonElement>('button[aria-label="Remove condition"]')[1]!;
		expect(removeReading.disabled).toBe(true);
	});

	it("keeps malformed bar drafts editable without showing an error", async () => {
		const { onSearch } = await mount("(foo OR )");
		expect(document.querySelectorAll(".clause-row")).toHaveLength(0);
		expect(document.querySelector<HTMLInputElement>('input[aria-label="Filter expression"]')?.value).toBe("(foo OR )");
		expect(document.querySelector('[role="alert"]')).toBeNull();
		expect(document.querySelector<HTMLButtonElement>(".save-filter-btn")?.disabled).toBe(true);
		click(".editor-search-btn");
		expect(onSearch).toHaveBeenCalledTimes(1);
	});

	it("keeps dates positive-only", async () => {
		await mount("due:<$TODAY");
		expect(document.querySelector(".clause-row .exclude-toggle")).toBeNull();
		expect(document.querySelector<HTMLSelectElement>('select[aria-label="Date comparison"]')?.value).toBe("before");
	});

	it("uses the styled suggestion list and accepts a tag without searching", async () => {
		const { onChange, onSearch } = await mount("tag:t");
		const tag = document.querySelector<HTMLInputElement>('input[aria-label="Tag"]')!;
		tag.focus();
		await tick();
		expect(document.querySelector("datalist")).toBeNull();
		expect(Array.from(document.querySelectorAll(".suggestion-label"), (node) => node.textContent)).toEqual(["this-week", "travel"]);
		tag.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
		tag.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		await tick();
		expect(onChange).toHaveBeenLastCalledWith("tag:this-week");
		expect(onSearch).not.toHaveBeenCalled();
	});

	it("switches NOT on and exposes its checked state", async () => {
		const { onChange } = await mount("tag:travel");
		expect(document.querySelector(".exclude-toggle")?.getAttribute("role")).toBe("switch");
		expect(document.querySelector(".exclude-toggle")?.getAttribute("aria-checked")).toBe("false");
		click(".exclude-toggle");
		await tick();
		expect(document.querySelector(".exclude-toggle")?.getAttribute("aria-checked")).toBe("true");
		expect(onChange).toHaveBeenLastCalledWith("-tag:travel");
	});
});

describe("BoardFilterBar suggestions", () => {
	let bar: BoardFilterBar | undefined;
	afterEach(() => {
		bar?.$destroy();
		bar = undefined;
	});

	it("autocompletes tag: prefix and then suggests board tags", async () => {
		bar = new BoardFilterBar({
			target: document.body,
			props: {
				filterQueryText: "",
				appliedQueryText: "",
				filterSyntaxError: "",
				draftQuery: parseFilterQuery("", ["due"]),
				dateFilterKeys: [{ key: "due", label: "Due" }],
				availableTags: ["Project-B", "UnrelatedTag", "cat"],
				taskFilePaths: ["tasks/Even more tasks.md"],
				propertyKeys: [],
				propertyValues: new Map(),
				savedFilterEntries: [],
				onApplyFilter: () => true,
				onClearFilter: vi.fn(),
				onApplySavedFilter: vi.fn(),
				onDeleteSavedFilter: vi.fn(),
				onSaveFilter: vi.fn(),
			},
		});
		await tick();

		const inputEl = document.querySelector<HTMLInputElement>("input.filter-bar-input")!;
		inputEl.focus();
		inputEl.value = "ta";
		inputEl.setSelectionRange(2, 2);
		inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		await tick();

		expect(Array.from(document.querySelectorAll(".suggestion-label"), (n) => n.textContent)).toEqual(["tag:"]);

		// Accept tag: via Tab
		inputEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
		await tick();
		await tick();

		expect(inputEl.value).toBe("tag:");
		expect(Array.from(document.querySelectorAll(".suggestion-label"), (n) => n.textContent)).toEqual([
			"Project-B",
			"UnrelatedTag",
			"cat",
		]);

		// Narrow by typing
		inputEl.value = "tag:c";
		inputEl.setSelectionRange(5, 5);
		inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		await tick();
		expect(Array.from(document.querySelectorAll(".suggestion-label"), (n) => n.textContent)).toEqual([
			"cat",
			"Project-B",
		]);
	});
});
