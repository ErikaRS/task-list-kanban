// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { ColumnOrderMode, type SortOrderCriterion } from "../../parsing/properties/comparators";
import SortOrderEditor from "../components/SortOrderEditor.svelte";
import ViewEditor from "../view_editor.svelte";

vi.mock("obsidian", () => ({ setIcon: vi.fn() }));

let component: ViewEditor | undefined;
let sortEditor: SortOrderEditor | undefined;
afterEach(() => {
	component?.$destroy();
	component = undefined;
	sortEditor?.$destroy();
	sortEditor = undefined;
	document.body.innerHTML = "";
});

function mount(props: {
	layout: "table" | "list";
	isMobile: boolean;
	onSetLayout?: (layout: "table" | "list") => void;
	intent?: string;
	onSetIntent?: (intent: string) => void;
	collapseEmptySections?: boolean;
	onSetCollapseEmptySections?: (collapse: boolean) => void;
	sortOrders?: SortOrderCriterion[];
	availableSortKeys?: Array<{ key: string; label: string }>;
	onUpdateSortOrders?: (orders: SortOrderCriterion[]) => void;
}) {
	const host = document.createElement("div");
	document.body.append(host);
	const noop = vi.fn();
	component = new ViewEditor({ target: host, props: {
		sortOrders: [{ mode: ColumnOrderMode.FileOrder, direction: "asc" }],
		onUpdateSortOrders: noop,
		groupSelectValue: "", onGroupChange: noop, onToggleGroupDirection: noop,
		onSetCollapsePastDates: noop, onSetTagGroupInputMode: noop,
		onUpdateTagGroupPrefix: noop, onUpdateTagGroupIncludeTags: noop,
		onSetFlowDirection: noop, onSetColumnWidth: noop,
		onSaveCurrentView: noop, onApplySavedView: noop, onDeleteSavedView: noop, onToggleSavedViewList: noop,
		...props,
	} });
	return {
		host,
		layoutGroup: () => host.querySelector('[role="group"][aria-label="Board layout"]'),
		cardWidth: () => host.querySelector('input[aria-label="Card width"]'),
		button: (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('[aria-label="Board layout"] button'))
			.find((button) => button.textContent?.trim() === label)!,
	};
}

// SPEC 0055: Card width only applies to Table, and mobile has no layout choice.
it("offers Layout on desktop, hides Card width for List, and switches layouts", async () => {
	const onSetLayout = vi.fn();
	const view = mount({ layout: "table", isMobile: false, onSetLayout });
	expect(view.layoutGroup()).not.toBeNull();
	expect(view.cardWidth()).not.toBeNull();
	expect(view.button("Table").getAttribute("aria-pressed")).toBe("true");

	view.button("List").click();
	expect(onSetLayout).toHaveBeenCalledWith("list");

	component!.$set({ layout: "list" });
	await tick();
	expect(view.cardWidth()).toBeNull();
	expect(view.button("List").getAttribute("aria-pressed")).toBe("true");
});

it("shows neither Layout nor Card width on mobile, whatever the stored layout", () => {
	const view = mount({ layout: "table", isMobile: true });
	expect(view.layoutGroup()).toBeNull();
	expect(view.cardWidth()).toBeNull();
});

// SPEC 0068: the View menu is where an intent is set, and where a cleared one comes back.
it("shows the board intent and reports edits to it", () => {
	const onSetIntent = vi.fn();
	mount({ layout: "table", isMobile: false, intent: "Plan Q1", onSetIntent });
	const field = document.querySelector<HTMLInputElement>('input[aria-label="Board intent"]')!;
	expect(field.value).toBe("Plan Q1");
	field.value = "Plan Q2";
	field.dispatchEvent(new Event("input", { bubbles: true }));
	expect(onSetIntent).toHaveBeenCalledWith("Plan Q2");
});

// The moved control must remain available in desktop and mobile View panels.
it.each([false, true])("changes empty-section collapse from View (mobile=%s)", async (isMobile) => {
	const onSetCollapseEmptySections = vi.fn();
	mount({ layout: "list", isMobile, collapseEmptySections: true, onSetCollapseEmptySections });
	const field = Array.from(document.querySelectorAll<HTMLLabelElement>("label"))
		.find(label => label.textContent?.includes("Collapse empty sections"))!.querySelector("input")!;
	expect(field.checked).toBe(true);
	field.click();
	expect(onSetCollapseEmptySections).toHaveBeenCalledWith(false);
	component!.$set({ collapseEmptySections: false });
	await tick();
	expect(field.checked).toBe(false);
});

// SPEC 0076: multi-sort editor adds, reorders, flips directions, prevents
// duplicates, truncates on File order, and preserves unknown property keys.
it("manages multi-level sort orders in ViewEditor", async () => {
	let current: SortOrderCriterion[] = [
		{ mode: ColumnOrderMode.FileOrder, direction: "asc" },
	];
	const onUpdateSortOrders = vi.fn((next: SortOrderCriterion[]) => {
		current = next;
		component!.$set({ sortOrders: current });
	});
	const { host } = mount({
		layout: "table",
		isMobile: false,
		sortOrders: current,
		availableSortKeys: [
			{ key: "status", label: "Status" },
			{ key: "priority", label: "Priority" },
		],
		onUpdateSortOrders,
	});

	// File order is terminal: no Add sort button.
	expect(host.querySelector(".sort-order-add-button")).toBeNull();

	// Switch level 1 to Status -> Add sort appears.
	const select0 = host.querySelector<HTMLSelectElement>('select[aria-label="Sort tasks"]')!;
	select0.value = "prop:status";
	select0.dispatchEvent(new Event("change", { bubbles: true }));
	await tick();
	expect(current).toEqual([{ mode: ColumnOrderMode.Property, property: "status", direction: "asc" }]);
	expect(host.querySelector(".sort-order-add-button")).not.toBeNull();

	// Add second level (defaults to next unused property: Priority).
	host.querySelector<HTMLButtonElement>(".sort-order-add-button")!.click();
	await tick();
	expect(current).toEqual([
		{ mode: ColumnOrderMode.Property, property: "status", direction: "asc" },
		{ mode: ColumnOrderMode.Property, property: "priority", direction: "asc" },
	]);

	// Flip level 2 direction to descending independently.
	host.querySelector<HTMLButtonElement>('button[aria-label="Toggle sort direction for level 2"]')!.click();
	await tick();
	expect(current[1]?.direction).toBe("desc");
	expect(current[0]?.direction).toBe("asc");

	// Move level 2 up -> swaps Priority ↓ ahead of Status ↑.
	host.querySelector<HTMLButtonElement>('button[aria-label="Move sort level 2 up"]')!.click();
	await tick();
	expect(current).toEqual([
		{ mode: ColumnOrderMode.Property, property: "priority", direction: "desc" },
		{ mode: ColumnOrderMode.Property, property: "status", direction: "asc" },
	]);

	// Selecting File order on level 1 truncates the chain.
	const updatedSelect0 = host.querySelector<HTMLSelectElement>('select[aria-label="Sort tasks"]')!;
	updatedSelect0.value = "__file__";
	updatedSelect0.dispatchEvent(new Event("change", { bubbles: true }));
	await tick();
	expect(current).toEqual([{ mode: ColumnOrderMode.FileOrder, direction: "asc" }]);
	expect(host.querySelectorAll(".sort-order-row")).toHaveLength(1);
});

it("preserves unknown property keys when schema is switched to None", async () => {
	const { host } = mount({
		layout: "table",
		isMobile: false,
		sortOrders: [
			{ mode: ColumnOrderMode.Property, property: "priority", direction: "desc" },
			{ mode: ColumnOrderMode.Manual, direction: "asc" },
		],
		availableSortKeys: [],
	});
	const select0 = host.querySelector<HTMLSelectElement>('select[aria-label="Sort tasks"]')!;
	expect(select0.value).toBe("prop:priority");
	expect(host.querySelectorAll("optgroup")).toHaveLength(0);
});

it("supports Leave unchanged and multi-sort without properties in allowEmpty mode (Global Saved Views)", async () => {
	const host = document.createElement("div");
	document.body.append(host);
	let current: SortOrderCriterion[] = [];
	sortEditor = new SortOrderEditor({
		target: host,
		props: {
			orders: current,
			availableSortKeys: [],
			allowEmpty: true,
			onChange: (next: SortOrderCriterion[]) => {
				current = next;
				sortEditor!.$set({ orders: current });
			},
		},
	});

	// Starts at Leave unchanged with no Properties optgroup.
	const initialSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Sort tasks"]')!;
	expect(initialSelect.value).toBe("");
	expect(host.querySelector("optgroup")).toBeNull();
	expect(host.querySelector(".sort-order-add-button")).toBeNull();

	// Pick Manual -> Add sort appears (offering Task name).
	initialSelect.value = "__manual__";
	initialSelect.dispatchEvent(new Event("change", { bubbles: true }));
	await tick();
	expect(current).toEqual([{ mode: ColumnOrderMode.Manual, direction: "asc" }]);

	host.querySelector<HTMLButtonElement>(".sort-order-add-button")!.click();
	await tick();
	expect(current).toEqual([
		{ mode: ColumnOrderMode.Manual, direction: "asc" },
		{ mode: ColumnOrderMode.TaskName, direction: "asc" },
	]);
	// No remaining unused non-File options -> Add sort hides.
	expect(host.querySelector(".sort-order-add-button")).toBeNull();

	// Removing both levels returns to Leave unchanged ([]).
	host.querySelector<HTMLButtonElement>('button[aria-label="Remove sort level 2"]')!.click();
	await tick();
	host.querySelector<HTMLButtonElement>('button[aria-label="Clear sort"]')!.click();
	await tick();
	expect(current).toEqual([]);
	expect(host.querySelector<HTMLSelectElement>('select[aria-label="Sort tasks"]')!.value).toBe("");
});
