import { describe, expect, it } from "vitest";
import {
	createGroupAssigner,
	deriveGroupBuckets,
	getTaskTagGroupValue,
	taskBelongsToGroup,
} from "../task_grouping";
import { replacePlacementTags } from "../column_change";
import type { Task } from "../task";
import { parseTask } from "./task_test_helpers";
import { UNIVERSAL_STATUS_PROPERTY_KEY } from "../../../parsing/properties/property_schema";

describe("folder grouping", () => {
	it("derives one bucket per immediate parent folder, sorted, with root tasks last", () => {
		const tasks = [
			parseTask("- [ ] Work item", { path: "Projects/Alpha/work.md" }),
			parseTask("- [ ] Other work", { path: "Projects/Beta/work.md" }),
			parseTask("- [ ] Duplicate folder", { path: "Projects/Alpha/other.md" }),
			parseTask("- [ ] Root task", { path: "root.md" }),
		];

		const buckets = deriveGroupBuckets(tasks, { kind: "folder" });

		expect(buckets.map((bucket) => bucket.label)).toEqual([
			"Projects/Alpha",
			"Projects/Beta",
			"Root",
		]);
		expect(buckets.map((bucket) => bucket.value)).toEqual(["Projects/Alpha", "Projects/Beta", null]);
		expect(buckets.at(-1)?.isDefault).toBe(true);
	});

	it("treats nested subfolders as distinct buckets rather than collapsing to a top ancestor", () => {
		const tasks = [
			parseTask("- [ ] Shallow", { path: "Area/one.md" }),
			parseTask("- [ ] Deep", { path: "Area/Sub/two.md" }),
		];

		const buckets = deriveGroupBuckets(tasks, { kind: "folder" });

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Area", "Area/Sub"]);
	});

	it("assigns tasks to their folder bucket via taskBelongsToGroup and createGroupAssigner", () => {
		const inFolderTask = parseTask("- [ ] In folder", { path: "Projects/Alpha/work.md" });
		const atRootTask = parseTask("- [ ] At root", { path: "root.md" });
		const source = { kind: "folder" as const };
		const buckets = deriveGroupBuckets([inFolderTask, atRootTask], source);
		const folderBucket = buckets.find((bucket) => bucket.label === "Projects/Alpha")!;
		const rootBucket = buckets.find((bucket) => bucket.isDefault)!;

		expect(taskBelongsToGroup(inFolderTask, folderBucket)).toBe(true);
		expect(taskBelongsToGroup(inFolderTask, rootBucket)).toBe(false);
		expect(taskBelongsToGroup(atRootTask, rootBucket)).toBe(true);

		const assign = createGroupAssigner(buckets, source);
		expect(assign(inFolderTask)).toBe(folderBucket.id);
		expect(assign(atRootTask)).toBe(rootBucket.id);
	});
});

describe("tag-prefix grouping", () => {
	it("derives prefix buckets case-insensitively and keeps unassigned last", () => {
		const tasks = [
			parseTask("- [ ] Alpha work #Project-Alpha #tag"),
			parseTask("- [ ] Beta work #project-beta"),
			parseTask("- [ ] Duplicate alpha #project-alpha"),
			parseTask("- [ ] No project #tag"),
		];

		const buckets = deriveGroupBuckets(tasks, { kind: "tag-prefix", prefix: "Project-" });

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Alpha", "beta", "Unassigned"]);
		expect(buckets.map((bucket) => bucket.value)).toEqual(["Project-Alpha", "project-beta", null]);
		expect(buckets.at(-1)?.isDefault).toBe(true);
	});

	it("assigns multi-tag tasks deterministically to the alphabetically first prefixed tag", () => {
		// Tags are intentionally listed out of order to prove assignment does not
		// depend on the order they appear in the source line.
		const task = parseTask("- [ ] Cross-project #Project-Beta #Project-Alpha");
		const buckets = deriveGroupBuckets([task], { kind: "tag-prefix", prefix: "project-" });
		const alphaBucket = buckets.find((bucket) => bucket.label === "Alpha")!;
		const betaBucket = buckets.find((bucket) => bucket.label === "Beta")!;

		expect(getTaskTagGroupValue(task, { kind: "tag-prefix", prefix: "project-" })).toBe("Project-Alpha");
		expect(taskBelongsToGroup(task, alphaBucket)).toBe(true);
		expect(taskBelongsToGroup(task, betaBucket)).toBe(false);
	});

	it("groups by all non-excluded tags when prefix is empty", () => {
		const alpha = parseTask("- [ ] Alpha #status/active #Project-Alpha");
		const unassigned = parseTask("- [ ] Only excluded #status/active");
		const buckets = deriveGroupBuckets(
			[alpha, unassigned],
			{ kind: "tag-prefix", prefix: "" },
			["Status/Active"],
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Project-Alpha", "Unassigned"]);
		expect(taskBelongsToGroup(alpha, buckets[0]!, ["status/active"])).toBe(true);
		expect(taskBelongsToGroup(unassigned, buckets[1]!, ["status/active"])).toBe(true);
	});

	it("uses the alphabetically first non-excluded tag for empty-prefix grouping", () => {
		const task = parseTask("- [ ] Many tags #zeta #alpha #middle");

		expect(getTaskTagGroupValue(task, { kind: "tag-prefix", prefix: "" })).toBe("alpha");
	});

	it("returns only the Unassigned bucket when no task matches the prefix", () => {
		const tasks = [
			parseTask("- [ ] No sprint here #tag"),
			parseTask("- [ ] Also none #other"),
		];

		const buckets = deriveGroupBuckets(tasks, { kind: "tag-prefix", prefix: "Sprint-" });

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Unassigned"]);
		expect(buckets[0]?.isDefault).toBe(true);
	});

	it("reverses tag buckets including Unassigned when descending", () => {
		const tasks = [
			parseTask("- [ ] Alpha work #Project-Alpha"),
			parseTask("- [ ] Beta work #Project-Beta"),
			parseTask("- [ ] No project #tag"),
		];

		const buckets = deriveGroupBuckets(
			tasks,
			{ kind: "tag-prefix", prefix: "Project-" },
			[],
			"",
			"",
			"desc",
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Unassigned", "Beta", "Alpha"]);
		expect(buckets[0]?.isDefault).toBe(true);
	});

	it("derives include-list buckets in configured order including empty swimlanes", () => {
		const tasks = [
			parseTask("- [ ] Beta work #Project-Beta"),
			parseTask("- [ ] Other work #Project-Gamma"),
		];

		const buckets = deriveGroupBuckets(tasks, {
			kind: "tag-prefix",
			prefix: "Project-",
			includeTags: ["Project-Beta", "Project-Alpha"],
		});

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Beta", "Alpha", "Unassigned"]);
		expect(buckets.map((bucket) => bucket.value)).toEqual(["Project-Beta", "Project-Alpha", null]);
	});

	it("normalizes include-list suffixes against the active prefix", () => {
		const task = parseTask("- [ ] Alpha work #Project-Alpha");

		const buckets = deriveGroupBuckets([task], {
			kind: "tag-prefix",
			prefix: "Project-",
			includeTags: ["Alpha"],
		});

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Alpha", "Unassigned"]);
		expect(getTaskTagGroupValue(task, {
			kind: "tag-prefix",
			prefix: "Project-",
			includeTags: ["Alpha"],
		})).toBe("Project-Alpha");
	});

	it("assigns tasks to the earliest matching include-list tag", () => {
		const task = parseTask("- [ ] Cross-project #Project-Beta #Project-Alpha");
		const source = {
			kind: "tag-prefix" as const,
			prefix: "Project-",
			includeTags: ["Project-Beta", "Project-Alpha"],
		};
		const buckets = deriveGroupBuckets([task], source);
		const assignGroupId = createGroupAssigner(buckets, source);

		expect(getTaskTagGroupValue(task, source)).toBe("Project-Beta");
		expect(assignGroupId(task)).toBe(buckets[0]?.id);
		expect(taskBelongsToGroup(task, buckets[0]!)).toBe(true);
		expect(taskBelongsToGroup(task, buckets[1]!)).toBe(false);
	});

	it("assigns tasks without an included tag to Unassigned", () => {
		const task = parseTask("- [ ] Gamma work #Project-Gamma");
		const source = {
			kind: "tag-prefix" as const,
			prefix: "Project-",
			includeTags: ["Project-Alpha", "Project-Beta"],
		};
		const buckets = deriveGroupBuckets([task], source);
		const assignGroupId = createGroupAssigner(buckets, source);

		expect(getTaskTagGroupValue(task, source)).toBeNull();
		expect(assignGroupId(task)).toBe(buckets.at(-1)?.id);
		expect(taskBelongsToGroup(task, buckets.at(-1)!)).toBe(true);
	});

	it("does not create included buckets for excluded tags", () => {
		const task = parseTask("- [ ] Alpha work #Project-Alpha");
		const source = {
			kind: "tag-prefix" as const,
			prefix: "Project-",
			includeTags: ["Project-Alpha", "Project-Beta"],
		};
		const buckets = deriveGroupBuckets([task], source, ["Project-Alpha"]);

		expect(buckets.map((bucket) => bucket.label)).toEqual(["Beta", "Unassigned"]);
		expect(getTaskTagGroupValue(task, source, ["Project-Alpha"])).toBeNull();
	});

	// Mirrors the work performed by the `updateSwimlaneTag` action, which resolves
	// the task's current group tag and rewrites it onto the new swimlane line.
	describe("swimlane reassignment (updateSwimlaneTag path)", () => {
		function moveTaskToSwimlane(
			task: ReturnType<typeof parseTask>,
			newTag: string | null,
			prefix: string,
			excludedTags: string[] = [],
			includeTags?: string[],
		) {
			const oldTag = getTaskTagGroupValue(task, { kind: "tag-prefix", prefix, includeTags }, excludedTags);
			const nextLine = replacePlacementTags(
				task.originalLine,
				oldTag ? [oldTag] : [],
				newTag ? [newTag] : [],
				task.noteTags,
			);
			return { nextLine, nextTask: parseTask(nextLine) };
		}

		it("rewrites the prefixed tag when moving between swimlanes", () => {
			const task = parseTask("- [ ] Ship it #Sprint-1 #column");
			const { nextLine, nextTask } = moveTaskToSwimlane(task, "Sprint-2", "Sprint-");

			expect(nextTask.tags.has("Sprint-1")).toBe(false);
			expect(nextTask.tags.has("Sprint-2")).toBe(true);
			expect(nextLine).toBe("- [ ] Ship it #Sprint-2 #column");
		});

		it("adds a tag when moving an unassigned task into a swimlane", () => {
			const task = parseTask("- [ ] Ship it #column");
			const { nextLine, nextTask } = moveTaskToSwimlane(task, "Sprint-2", "Sprint-");

			expect(nextTask.tags.has("Sprint-2")).toBe(true);
			expect(nextLine).toBe("- [ ] Ship it #column #Sprint-2");
		});

		it("removes the prefixed tag when moving into the Unassigned swimlane", () => {
			const task = parseTask("- [ ] Ship it #Sprint-1 #column");
			const { nextLine, nextTask } = moveTaskToSwimlane(task, null, "Sprint-");

			expect(nextTask.tags.has("Sprint-1")).toBe(false);
			expect(nextLine).toBe("- [ ] Ship it #column");
		});

		it("ignores excluded tags when resolving the tag to replace", () => {
			const task = parseTask("- [ ] Ship it #Sprint-1 #status/active");
			const { nextTask } = moveTaskToSwimlane(task, "Sprint-2", "Sprint-", ["status/active"]);

			// The excluded tag is untouched; only the sprint tag is rewritten.
			expect(nextTask.tags.has("status/active")).toBe(true);
			expect(nextTask.tags.has("Sprint-2")).toBe(true);
			expect(nextTask.tags.has("Sprint-1")).toBe(false);
		});

		it("removes the included source tag when moving a multi-group task", () => {
			const task = parseTask("- [ ] Ship it #Sprint-1 #Sprint-2 #column");
			const { nextTask } = moveTaskToSwimlane(task, "Sprint-3", "Sprint-", [], ["Sprint-2", "Sprint-1"]);

			expect(nextTask.tags.has("Sprint-1")).toBe(true);
			expect(nextTask.tags.has("Sprint-2")).toBe(false);
			expect(nextTask.tags.has("Sprint-3")).toBe(true);
		});
	});
});

describe("property grouping", () => {
	function taskWithProperty(
		value: string | number | Date | null,
		key = "priority",
		rawValue = String(value),
	): Task {
		return {
			path: "tasks.md",
			properties: new Map(value === null ? [] : [[key, {
				key,
				rawValue,
				value,
				startIndex: 0,
				endIndex: 0,
			}]]),
		} as unknown as Task;
	}

	it("derives typed property buckets with missing values last", () => {
		const early = taskWithProperty(new Date("2026-01-01"), "due");
		const late = taskWithProperty(new Date("2026-03-01"), "due");
		const missing = taskWithProperty(null, "due");

		const buckets = deriveGroupBuckets(
			[late, missing, early],
			{ kind: "property", key: "due" },
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual([
			"2026-01-01",
			"2026-03-01",
			"Unassigned",
		]);
		expect(taskBelongsToGroup(early, buckets[0]!)).toBe(true);
		expect(taskBelongsToGroup(missing, buckets[2]!)).toBe(true);
		expect(buckets[2]?.isDefault).toBe(true);
	});

	it("reverses property buckets including missing values when descending", () => {
		const early = taskWithProperty(new Date("2026-01-01"), "due");
		const late = taskWithProperty(new Date("2026-03-01"), "due");
		const missing = taskWithProperty(null, "due");

		const buckets = deriveGroupBuckets(
			[late, missing, early],
			{ kind: "property", key: "due" },
			[],
			"",
			"",
			"desc",
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual([
			"Unassigned",
			"2026-03-01",
			"2026-01-01",
		]);
		expect(buckets[0]?.isDefault).toBe(true);
	});

	it("orders Tasks priority buckets highest first and labels them with markers", () => {
		const buckets = deriveGroupBuckets(
			[
				taskWithProperty(5, "priority", "🔺"),
				taskWithProperty(1, "priority", "⏬"),
				taskWithProperty(3, "priority", "🔼"),
			],
			{ kind: "property", key: "priority" },
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual(["🔺", "🔼", "⏬"]);
	});

	it("orders Dataview priority buckets highest first and labels them with text", () => {
		const buckets = deriveGroupBuckets(
			[
				taskWithProperty("high", "priority", "[priority:: high]"),
				taskWithProperty("low", "priority", "[priority:: low]"),
				taskWithProperty("medium", "priority", "[priority:: medium]"),
			],
			{ kind: "property", key: "priority" },
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual(["high", "medium", "low"]);
	});

	it("sorts numeric non-priority buckets numerically", () => {
		const buckets = deriveGroupBuckets(
			[taskWithProperty(10, "estimate"), taskWithProperty(2, "estimate")],
			{ kind: "property", key: "estimate" },
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual(["2", "10"]);
	});

	it("orders status buckets by configured ascending marker order", () => {
		const buckets = deriveGroupBuckets(
			[
				taskWithProperty("x", UNIVERSAL_STATUS_PROPERTY_KEY),
				taskWithProperty("?", UNIVERSAL_STATUS_PROPERTY_KEY),
				taskWithProperty("/", UNIVERSAL_STATUS_PROPERTY_KEY),
				taskWithProperty(" ", UNIVERSAL_STATUS_PROPERTY_KEY),
			],
			{ kind: "property", key: UNIVERSAL_STATUS_PROPERTY_KEY },
			[],
			"/x",
			"xX",
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual([" ", "/", "?", "x"]);
	});

	it("uses explicit space placement for status buckets", () => {
		const buckets = deriveGroupBuckets(
			[
				taskWithProperty(" ", UNIVERSAL_STATUS_PROPERTY_KEY),
				taskWithProperty("/", UNIVERSAL_STATUS_PROPERTY_KEY),
			],
			{ kind: "property", key: UNIVERSAL_STATUS_PROPERTY_KEY },
			[],
			"/ ",
		);

		expect(buckets.map((bucket) => bucket.label)).toEqual(["/", " "]);
	});

	describe("collapsePastDates (overdue smooshing)", () => {
		const today = new Date("2026-02-01");
		const collapseSource = {
			kind: "property",
			key: "due",
			collapsePastDates: true,
		} as const;

		function deriveCollapsedBuckets(tasks: Task[], groupDirection: "asc" | "desc" = "asc") {
			return deriveGroupBuckets(tasks, collapseSource, [], "", "", groupDirection, today);
		}

		it("collapses all past dates into one Overdue bucket ordered first", () => {
			const older = taskWithProperty(new Date("2026-01-01"), "due");
			const newer = taskWithProperty(new Date("2026-01-15"), "due");
			const dueToday = taskWithProperty(new Date("2026-02-01"), "due");
			const future = taskWithProperty(new Date("2026-03-01"), "due");
			const missing = taskWithProperty(null, "due");

			const buckets = deriveCollapsedBuckets([future, older, missing, dueToday, newer]);

			expect(buckets.map((bucket) => bucket.label)).toEqual([
				"Overdue",
				"2026-02-01",
				"2026-03-01",
				"Unassigned",
			]);
			expect(taskBelongsToGroup(older, buckets[0]!, [], today)).toBe(true);
			expect(taskBelongsToGroup(newer, buckets[0]!, [], today)).toBe(true);
			expect(taskBelongsToGroup(dueToday, buckets[0]!, [], today)).toBe(false);
			expect(taskBelongsToGroup(missing, buckets[0]!, [], today)).toBe(false);
			expect(taskBelongsToGroup(missing, buckets[3]!, [], today)).toBe(true);
		});

		it("assigns past-date tasks to the Overdue bucket and others to their own", () => {
			const past = taskWithProperty(new Date("2026-01-01"), "due");
			const dueToday = taskWithProperty(new Date("2026-02-01"), "due");
			const missing = taskWithProperty(null, "due");

			const buckets = deriveCollapsedBuckets([past, dueToday, missing]);
			const assignGroupId = createGroupAssigner(buckets, collapseSource, [], today);

			expect(assignGroupId(past)).toBe("property:due:__overdue__");
			expect(assignGroupId(dueToday)).toBe(buckets[1]!.id);
			expect(assignGroupId(missing)).toBe(buckets[2]!.id);
		});

		it("keeps the Overdue bucket at the stale end when descending", () => {
			const past = taskWithProperty(new Date("2026-01-01"), "due");
			const future = taskWithProperty(new Date("2026-03-01"), "due");
			const missing = taskWithProperty(null, "due");

			const buckets = deriveCollapsedBuckets([past, future, missing], "desc");

			expect(buckets.map((bucket) => bucket.label)).toEqual([
				"Unassigned",
				"2026-03-01",
				"Overdue",
			]);
		});

		it("uses a stable id for the Overdue bucket regardless of its dates", () => {
			const january = deriveCollapsedBuckets([taskWithProperty(new Date("2026-01-01"), "due")]);
			const earlier = deriveCollapsedBuckets([taskWithProperty(new Date("2025-06-15"), "due")]);

			expect(january[0]!.id).toBe("property:due:__overdue__");
			expect(earlier[0]!.id).toBe("property:due:__overdue__");
			expect(january[0]!.isDefault).toBe(false);
		});

		it("omits the Overdue bucket when no task has a past date", () => {
			const future = taskWithProperty(new Date("2026-03-01"), "due");

			const buckets = deriveCollapsedBuckets([future]);

			expect(buckets.map((bucket) => bucket.label)).toEqual(["2026-03-01"]);
		});

		it("leaves non-date values in their own buckets", () => {
			const text = taskWithProperty("someday", "due");
			const past = taskWithProperty(new Date("2026-01-01"), "due");

			const buckets = deriveCollapsedBuckets([text, past]);
			const assignGroupId = createGroupAssigner(buckets, collapseSource, [], today);

			expect(buckets.map((bucket) => bucket.label)).toEqual(["Overdue", "someday"]);
			expect(assignGroupId(text)).toBe(buckets[1]!.id);
		});

		it("treats a datetime on today's calendar day as not overdue", () => {
			const todayEvening = taskWithProperty(new Date("2026-02-01T18:30:00"), "due");
			const yesterdayEvening = taskWithProperty(new Date("2026-01-31T18:30:00"), "due");

			const buckets = deriveCollapsedBuckets([todayEvening, yesterdayEvening]);
			const assignGroupId = createGroupAssigner(buckets, collapseSource, [], today);

			expect(assignGroupId(yesterdayEvening)).toBe("property:due:__overdue__");
			expect(assignGroupId(todayEvening)).not.toBe("property:due:__overdue__");
		});

		it("keeps per-date buckets when collapsePastDates is off", () => {
			const past = taskWithProperty(new Date("2026-01-01"), "due");

			const buckets = deriveGroupBuckets(
				[past],
				{ kind: "property", key: "due" },
				[],
				"",
				"",
				"asc",
				today,
			);

			expect(buckets.map((bucket) => bucket.label)).toEqual(["2026-01-01"]);
		});
	});
});
