import { describe, expect, it, vi } from "vitest";
import { PropertySchemaOption } from "../../../parsing/properties";
import { parseDateOnly } from "../../../parsing/properties/value_parsers";
import { BOARD_DEFAULT_SETTING_KEYS, parseGlobalSettings } from "../../settings/global_settings";
import { parseSettingsOverrides } from "../../settings/settings_store";
import { createTaskActions } from "../actions";
import {
	addCalendarDays,
	addCalendarMonths,
	applyQuickActionTransform,
	calendarDayDiff,
	DEFAULT_QUICK_ACTION_NAME,
	getEnabledQuickActionDateKeys,
	getQuickActionDatePresets,
	getQuickActionLabel,
	getQuickActionPriority,
	isQuickActionConfigured,
	parseQuickAction,
	quickActionValidationError,
	type QuickActionSettings,
} from "../quick_action";
import type { Metadata } from "../tasks";
import type { Task } from "../task";
import { parseTask } from "./task_test_helpers";
import type { TFile, Vault, Workspace } from "obsidian";

vi.mock("obsidian", () => ({
	Keymap: { isModEvent: () => false },
	MarkdownView: class MarkdownView {},
	Notice: vi.fn(),
	Menu: class Menu {
		addItem() { return this; }
		addSeparator() { return this; }
		showAtPosition() { return undefined; }
	},
	TFile: class TFile {},
}));

describe("quick_action", () => {
	describe("parseQuickAction and settings persistence", () => {
		it("normalizes valid fields, deduplicates lists, and drops invalid subfields", () => {
			expect(parseQuickAction({
				name: "  Snooze  ",
				dates: { due: false, scheduled: true, start: "yes", created: true },
				priority: { tasks: "HIGH", dataview: "  urgent  " },
				status: "s",
				tags: ["#snoozed", "snoozed", "123", "later/week", "bad tag"],
				textLiterals: [" @waiting ", "@waiting", "#not-a-literal", "line1\nline2", "[[Next]]"],
			})).toEqual({
				name: "Snooze",
				dates: { scheduled: true },
				priority: { tasks: "high", dataview: "urgent" },
				status: "s",
				tags: ["snoozed", "later/week"],
				textLiterals: ["@waiting", "[[Next]]"],
			});
		});

		it("returns undefined when nothing valid is configured", () => {
			expect(parseQuickAction(undefined)).toBeUndefined();
			expect(parseQuickAction({})).toBeUndefined();
			expect(parseQuickAction({
				name: "   ",
				dates: { due: false },
				status: "too-long",
				tags: ["1234"],
			})).toBeUndefined();
		});

		it("isolates malformed quickAction data inside board settings and global defaults", () => {
			const overrides = parseSettingsOverrides(JSON.stringify({
				showFilepath: false,
				quickAction: { name: "Defer", status: "[", tags: ["later"] },
			}));
			expect(overrides.showFilepath).toBe(false);
			expect(overrides.quickAction).toEqual({ name: "Defer", tags: ["later"] });

			expect(BOARD_DEFAULT_SETTING_KEYS).toContain("quickAction");
			const globalSettings = parseGlobalSettings({
				version: 1,
				boardDefaults: {
					quickAction: { name: "Snooze", dates: { start: true }, status: "s" },
				},
			});
			expect(globalSettings.boardDefaults.quickAction).toEqual({
				name: "Snooze",
				dates: { start: true },
				status: "s",
			});
		});
	});

	describe("validation and active checks", () => {
		it("flags invalid status, priority, duplicate tags, and invalid text literals", () => {
			expect(quickActionValidationError({ status: "]" })).toMatch(/Status marker/i);
			expect(quickActionValidationError({ status: "ab" })).toMatch(/Status marker/i);
			expect(quickActionValidationError({ status: " " })).toBeNull();
			expect(quickActionValidationError({ priority: { tasks: "super" } })).toMatch(/priority/i);
			expect(quickActionValidationError({ priority: { dataview: "bad]val" } })).toMatch(/Dataview priority/i);
			expect(quickActionValidationError({ tags: ["snoozed", "#snoozed"] })).toMatch(/Duplicate/i);
			expect(quickActionValidationError({ tags: ["123"] })).toMatch(/Tags/i);
			expect(quickActionValidationError({ textLiterals: ["#tag"] })).toMatch(/Use Tags/i);
			expect(quickActionValidationError({ textLiterals: ["@later", "@later"] })).toMatch(/already/i);
			expect(quickActionValidationError({
				name: "Snooze",
				dates: { start: true },
				priority: { tasks: "low" },
				status: "s",
				tags: ["snoozed"],
				textLiterals: ["@later"],
			})).toBeNull();
		});

		it("treats name-only as unconfigured and gates dates/priority on active schema", () => {
			const nameOnly: QuickActionSettings = { name: "Snooze" };
			expect(isQuickActionConfigured(nameOnly, PropertySchemaOption.TasksPlugin)).toBe(false);
			expect(getQuickActionLabel(nameOnly)).toBe("Snooze");
			expect(getQuickActionLabel(undefined)).toBe(DEFAULT_QUICK_ACTION_NAME);

			const dateAndPriority: QuickActionSettings = {
				name: "Snooze",
				dates: { scheduled: true, start: true },
				priority: { tasks: "low", dataview: "2" },
			};
			expect(isQuickActionConfigured(dateAndPriority, PropertySchemaOption.None)).toBe(false);
			expect(getEnabledQuickActionDateKeys(dateAndPriority, PropertySchemaOption.None)).toEqual([]);
			expect(getQuickActionPriority(dateAndPriority, PropertySchemaOption.None)).toBeUndefined();

			expect(isQuickActionConfigured(dateAndPriority, PropertySchemaOption.TasksPlugin)).toBe(true);
			expect(getEnabledQuickActionDateKeys(dateAndPriority, PropertySchemaOption.TasksPlugin)).toEqual([
				"scheduled",
				"start",
			]);
			expect(getQuickActionPriority(dateAndPriority, PropertySchemaOption.TasksPlugin)).toBe("low");
			expect(getQuickActionPriority(dateAndPriority, PropertySchemaOption.Dataview)).toBe("2");

			const dateless: QuickActionSettings = { status: "s", dates: { start: true } };
			expect(isQuickActionConfigured(dateless, PropertySchemaOption.None)).toBe(true);
		});
	});

	describe("date helpers", () => {
		it("adds calendar days, clamps month rollovers, builds presets, and computes day deltas", () => {
			const dec31 = parseDateOnly("2026-12-31")!;
			expect(addCalendarDays(dec31, 0)).toBe("2026-12-31");
			expect(addCalendarDays(dec31, 1)).toBe("2027-01-01");
			expect(addCalendarDays(dec31, 32)).toBe("2027-02-01");
			expect(addCalendarMonths(parseDateOnly("2027-01-31")!, 1)).toBe("2027-02-28");
			expect(getQuickActionDatePresets(parseDateOnly("2026-12-13")!).map((p) => [p.label, p.isoDate])).toEqual([
				["Tomorrow", "2026-12-14"],
				["In 3 days", "2026-12-16"],
				["In 1 week", "2026-12-20"],
				["In 1 month", "2027-01-13"],
			]);
			expect(calendarDayDiff("2026-12-31", "2027-01-01")).toBe(1);
			expect(calendarDayDiff("2026-12-31", "2026-12-31")).toBe(0);
			expect(calendarDayDiff("2026-12-31", "2026-12-29")).toBe(-2);
			expect(calendarDayDiff("bad", "2026-12-31")).toBeNull();
		});
	});

	describe("applyQuickActionTransform", () => {
		it("upserts Tasks Plugin dates/priority and adds status, tags, and text before block links", () => {
			const line = "  - [ ] Follow up ⏰ 2026-12-10 ⏫ #existing ^blk1";
			const next = applyQuickActionTransform(line, {
				quickAction: {
					dates: { scheduled: true, start: true },
					priority: { tasks: "low" },
					status: "s",
					tags: ["existing", "snoozed"],
					textLiterals: ["@later"],
				},
				propertySchemaOption: PropertySchemaOption.TasksPlugin,
				dates: { scheduled: "2026-12-15", start: "2026-12-14" },
			});

			expect(next).toBe("  - [s] Follow up ⏰ 2026-12-15 🔽 #existing 🛫 2026-12-14 #snoozed @later ^blk1");
		});

		it("upserts Dataview dates and priority without duplicating existing tags or literals", () => {
			const line = "- [/] Review PR [scheduled:: 2026-12-10] [priority:: high] #waiting @followup";
			const next = applyQuickActionTransform(line, {
				quickAction: {
					dates: { scheduled: true, due: true },
					priority: { dataview: "low" },
					tags: ["waiting", "snoozed"],
					textLiterals: ["@followup", "[[Inbox]]"],
				},
				propertySchemaOption: PropertySchemaOption.Dataview,
				dates: { scheduled: "2026-12-18", due: "2026-12-20" },
			});

			expect(next).toBe(
				"- [/] Review PR [scheduled:: 2026-12-18] [priority:: low] #waiting @followup [due:: 2026-12-20] #snoozed [[Inbox]]",
			);
		});

		it("ignores schema-gated dates and priority when propertySchema is None", () => {
			const line = "- [ ] Call dentist";
			const next = applyQuickActionTransform(line, {
				quickAction: {
					dates: { start: true },
					priority: { tasks: "highest", dataview: "high" },
					status: ">",
					tags: ["later"],
				},
				propertySchemaOption: PropertySchemaOption.None,
				dates: { start: "2026-12-15" },
			});

			expect(next).toBe("- [>] Call dentist #later");
		});
	});

	describe("taskActions.applyQuickAction wiring", () => {
		it("batches per-file edits, skips done tasks, and skips unchanged files", async () => {
			const fileA = { path: "a.md" } as TFile;
			const fileB = { path: "b.md" } as TFile;
			const contents = new Map<TFile, string>([
				[fileA, "- [ ] First\n  nested note\n- [x] Already done\n- [ ] Second #snoozed"],
				[fileB, "- [s] Already snoozed #snoozed 🛫 2026-12-15"],
			]);
			const modify = vi.fn(async (file: TFile, next: string) => {
				contents.set(file, next);
			});
			const vault = {
				read: vi.fn(async (file: TFile) => contents.get(file) ?? ""),
				modify,
			} as unknown as Vault;

			const t1 = parseTask("- [ ] First", { path: "a.md", rowIndex: 0 });
			const tDone = parseTask("- [x] Already done", { path: "a.md", rowIndex: 2 });
			const t2 = parseTask("- [ ] Second #snoozed", { path: "a.md", rowIndex: 3 });
			const tNoop = parseTask("- [s] Already snoozed #snoozed 🛫 2026-12-15", { path: "b.md", rowIndex: 0 });

			const tasksByTaskId = new Map<string, Task>([
				[t1.id, t1],
				[tDone.id, tDone],
				[t2.id, t2],
				[tNoop.id, tNoop],
			]);
			const metadataByTaskId = new Map<string, Metadata>([
				[t1.id, { fileHandle: fileA, rowIndex: 0 }],
				[tDone.id, { fileHandle: fileA, rowIndex: 2 }],
				[t2.id, { fileHandle: fileA, rowIndex: 3 }],
				[tNoop.id, { fileHandle: fileB, rowIndex: 0 }],
			]);

			const actions = createTaskActions({
				tasksByTaskId,
				metadataByTaskId,
				vault,
				workspace: {} as Workspace,
				getFilenameFilter: () => null,
				getExcludeFilter: () => null,
				getBoardFolderPath: () => null,
				getPlacementTagsForColumn: () => [],
				getColumnDefinitions: () => [],
				getDefaultTaskFile: () => null,
				getLastUsedTaskFile: () => null,
				setLastUsedTaskFile: () => {},
				getPropertySchemaOption: () => PropertySchemaOption.TasksPlugin,
				getQuickAction: () => ({
					dates: { start: true },
					status: "s",
					tags: ["snoozed"],
				}),
				getStatusMarkerOrder: () => "",
				getManualOrder: () => ({}),
				setManualOrder: () => {},
			});

			await actions.applyQuickAction([t1.id, tDone.id, t2.id, tNoop.id], { start: "2026-12-15" });

			expect(modify).toHaveBeenCalledTimes(1);
			expect(contents.get(fileA)).toBe(
				"- [s] First 🛫 2026-12-15 #snoozed\n  nested note\n- [x] Already done\n- [s] Second #snoozed 🛫 2026-12-15",
			);
			expect(contents.get(fileB)).toBe("- [s] Already snoozed #snoozed 🛫 2026-12-15");
		});

		it("removes -#tag instead of writing #tag when the tag is supplied by the note", () => {
			expect(applyQuickActionTransform("- [ ] Fix sensor -#snoozed", {
				quickAction: { tags: ["snoozed"] },
				propertySchemaOption: PropertySchemaOption.None,
				noteTags: new Set(["snoozed"]),
			})).toBe("- [ ] Fix sensor");
		});
	});
});
