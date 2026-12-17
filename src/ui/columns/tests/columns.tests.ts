import { describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { createCollapsedColumnsStore, createColumnData, createColumnStores, isColumnTag, resolveDefaultColumnName, type ColumnTag } from "../columns";
import { createSettingsStore, defaultSettings } from "../../settings/settings_store";
import {
	dateMatchesColumnRule,
	getDateColumnWriteOffset,
	migrateColumnDefinitions,
	normalizeColumnDateRule,
	resolveDateColumnWriteDate,
} from "../definitions";

describe("resolveDefaultColumnName", () => {
	it("returns default 'Uncategorized' when no custom name is set", () => {
		expect(resolveDefaultColumnName("uncategorised", undefined, undefined)).toBe("Uncategorized");
	});

	it("returns default 'Done' when no custom name is set", () => {
		expect(resolveDefaultColumnName("done", undefined, undefined)).toBe("Done");
	});

	it("returns custom uncategorized name when set", () => {
		expect(resolveDefaultColumnName("uncategorised", "Backlog", undefined)).toBe("Backlog");
	});

	it("returns custom done name when set", () => {
		expect(resolveDefaultColumnName("done", undefined, "Complete")).toBe("Complete");
	});

	it("falls back to default when custom name is empty string", () => {
		expect(resolveDefaultColumnName("uncategorised", "", undefined)).toBe("Uncategorized");
		expect(resolveDefaultColumnName("done", undefined, "")).toBe("Done");
	});
});

describe("createCollapsedColumnsStore", () => {
	it("updates reactively when settings change", () => {
		const settingsStore = createSettingsStore();
		const store = createCollapsedColumnsStore(settingsStore);

		expect(get(store).size).toBe(0);

		settingsStore.set({ ...defaultSettings, collapsedColumns: ["today"] });
		expect(get(store).has("today")).toBe(true);

		settingsStore.set({ ...defaultSettings, collapsedColumns: [] });
		expect(get(store).size).toBe(0);
	});
});

describe("createColumnStores", () => {
	// Column ids are generated as `column-<label>`, so a column labelled like a
	// built-in section never collides with the reserved "done"/"uncategorised" keys.
	it("keeps user columns whose labels match the built-in sections", () => {
		const settingsStore = createSettingsStore();
		settingsStore.set({ ...defaultSettings, columns: migrateColumnDefinitions(["Done(#ff0000)", "Uncategorised", "In Progress"]) });
		const { columnData } = createColumnStores(settingsStore);
		const data = get(columnData);

		expect(Object.values(data.columnTagTable)).toEqual(["Done", "Uncategorised", "In Progress"]);
		expect(Object.values(data.columnColourTable)).toEqual(["#ff0000"]);
		expect(Object.values(data.columnPlacementTagTable).flat()).toEqual(["done", "uncategorised", "in-progress"]);
	});

	it("stores explicit match tags separately from labels", () => {
		const columnId = "col-a" as ColumnTag;
		const settingsStore = createSettingsStore();
		settingsStore.set({
			...defaultSettings,
			columns: [
				{ id: columnId, label: "Doing", matchMode: "tags", matchTags: ["status/now"] },
			],
		});
		const { columnData } = createColumnStores(settingsStore);
		const data = get(columnData);

		expect(data.columnTagTable[columnId]).toBe("Doing");
		expect(data.columnPlacementTagTable[columnId]).toEqual(["status/now"]);
		expect(data.columnMatchTagTable[columnId]).toEqual(["status/now"]);
	});

	it("stores status columns without placement tags and with a header status marker", () => {
		const columnId = "col-status" as ColumnTag;
		const settingsStore = createSettingsStore();
		settingsStore.set({
			...defaultSettings,
			columns: [
				{ id: columnId, label: "Doing", matchMode: "status", matchTags: [], matchStatus: "/" },
			],
		});
		const { columnData } = createColumnStores(settingsStore);
		const data = get(columnData);

		expect(data.columnTagTable[columnId]).toBe("Doing");
		expect(data.columnPlacementTagTable[columnId]).toEqual([]);
		expect(data.columnMatchTagTable[columnId]).toEqual([]);
		expect(data.columnSubtitleTable[columnId]).toEqual({ kind: "status", value: "/", label: "/" });
	});

	it("stores priority columns without placement tags and with a header priority subtitle", () => {
		const columnId = "col-priority" as ColumnTag;
		const settingsStore = createSettingsStore();
		settingsStore.set({
			...defaultSettings,
			columns: [
				{ id: columnId, label: "High", matchMode: "priority", matchTags: [], matchPriority: "high" },
			],
		});
		const { columnData } = createColumnStores(settingsStore);
		const data = get(columnData);

		expect(data.columnTagTable[columnId]).toBe("High");
		expect(data.columnPlacementTagTable[columnId]).toEqual([]);
		expect(data.columnMatchTagTable[columnId]).toEqual([]);
		expect(data.columnSubtitleTable[columnId]).toEqual({
			kind: "priority",
			value: "high",
			label: "High",
			icon: "⏫",
		});
	});

	it("stores file columns without placement tags and with a header file subtitle", () => {
		const columnId = "col-file" as ColumnTag;
		const settingsStore = createSettingsStore();
		settingsStore.set({
			...defaultSettings,
			columns: migrateColumnDefinitions([
				{ id: columnId, label: "Inbox", matchMode: "file", matchTags: [], matchFile: "Projects/Inbox.md" },
			]),
		});
		const { columnData } = createColumnStores(settingsStore);
		const data = get(columnData);

		expect(data.columnTagTable[columnId]).toBe("Inbox");
		expect(data.columnPlacementTagTable[columnId]).toEqual([]);
		expect(data.columnMatchTagTable[columnId]).toEqual([]);
		expect(data.columnSubtitleTable[columnId]).toEqual({
			kind: "file",
			value: "Projects/Inbox.md",
			label: "Inbox.md",
		});
	});

	it("stores relative-date columns without placement tags and resolves range write dates", () => {
		const today = new Date(Date.UTC(2026, 11, 17));
		const columns = migrateColumnDefinitions([
			{
				id: "col-overdue" as ColumnTag,
				label: "Overdue",
				matchMode: "date",
				matchTags: [],
				matchDateProperty: "due",
				matchDateRule: { maxDays: -1 },
			},
			{
				id: "col-week" as ColumnTag,
				label: "Next 7 days",
				matchMode: "date",
				matchTags: [],
				matchDateProperty: "scheduled",
				matchDateRule: { minDays: 1, maxDays: 7 },
			},
			{
				id: "col-later" as ColumnTag,
				label: "Later",
				matchMode: "date",
				matchTags: [],
				matchDateProperty: "start",
				matchDateRule: { minDays: 8 },
			},
		]);
		const data = createColumnData(columns);

		expect(data.columnPlacementTagTable["col-week" as ColumnTag]).toEqual([]);
		expect(data.columnSubtitleTable["col-overdue" as ColumnTag]).toMatchObject({
			kind: "date",
			property: "due",
			label: "Due: Overdue",
		});
		expect(data.columnSubtitleTable["col-week" as ColumnTag]).toMatchObject({
			kind: "date",
			property: "scheduled",
			label: "Scheduled: Tomorrow..+7d",
		});
		expect(data.columnSubtitleTable["col-later" as ColumnTag]).toMatchObject({
			kind: "date",
			property: "start",
			label: "Start: ≥ +8d",
		});

		expect(getDateColumnWriteOffset({ minDays: 0, maxDays: 0 })).toBe(0);
		expect(getDateColumnWriteOffset({ minDays: 1, maxDays: 7 })).toBe(1);
		expect(getDateColumnWriteOffset({ minDays: 8 })).toBe(8);
		expect(getDateColumnWriteOffset({ maxDays: -1 })).toBe(-1);
		expect(resolveDateColumnWriteDate(columns[0], today)).toBe("2026-12-16");
		expect(resolveDateColumnWriteDate(columns[1], today)).toBe("2026-12-18");
		expect(resolveDateColumnWriteDate(columns[2], today)).toBe("2026-12-25");
		expect(normalizeColumnDateRule({})).toBeUndefined();
		expect(normalizeColumnDateRule({ minDays: 5, maxDays: 2 })).toBeUndefined();
		expect(dateMatchesColumnRule(new Date(Date.UTC(2026, 11, 20)), { minDays: 1, maxDays: 7 }, today)).toBe(true);
		expect(dateMatchesColumnRule(new Date(Date.UTC(2026, 11, 25)), { minDays: 1, maxDays: 7 }, today)).toBe(false);
	});

	it("ignores prototype-key column IDs and non-hex colors and guards isColumnTag lookups", () => {
		const data = createColumnData([
			{ id: "__proto__" as ColumnTag, label: "Bad", color: "url(https://example.invalid/p)", matchMode: "name", matchTags: [] },
			{ id: "col-ok" as ColumnTag, label: "Ok", color: "red", matchMode: "name", matchTags: [] },
		]);
		expect(Object.getPrototypeOf(data.columnPlacementTagTable)).toBe(Object.prototype);
		expect(data.columnColourTable["col-ok" as ColumnTag]).toBeUndefined();
		expect(isColumnTag("constructor" as ColumnTag, data.columnTagTable)).toBe(false);
		expect(isColumnTag("col-ok" as ColumnTag, data.columnTagTable)).toBe(true);
	});
});
