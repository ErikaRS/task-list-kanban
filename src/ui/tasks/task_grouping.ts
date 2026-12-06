import { createTextLiteralMatcher, findTextLiteralMatches } from "../../parsing/text_literals/text_literals";
import type { Task } from "./task";
import {
	compareStatusMarkerValues,
	compareValues,
	getPriorityWeight,
	type SortDirection,
} from "../../parsing/properties/comparators";
import { UNIVERSAL_STATUS_PROPERTY_KEY, type TaskProperty } from "../../parsing/properties/property_schema";
import { getToday, toCalendarDay } from "../filters/date_filter";

export const DEFAULT_GROUP_BUCKET_ID = "__default__";

export type GroupSource =
	| { kind: "text"; literals: string[] }
	| { kind: "none" }
	| { kind: "file" }
	| { kind: "folder" }
	| { kind: "tag-prefix"; prefix?: string; includeTags?: string[] }
	| { kind: "property"; key: string; collapsePastDates?: boolean };

/** Whether a saved group id belongs to the grouping currently being displayed. */
export function groupBucketBelongsToSource(id: string, source: GroupSource): boolean {
	switch (source.kind) {
		case "none": return id === DEFAULT_GROUP_BUCKET_ID;
		case "file": return id.startsWith("file:") || id === DEFAULT_GROUP_BUCKET_ID;
		case "folder": return id.startsWith("folder:");
		case "tag-prefix": return id.startsWith(`tag-prefix:${normalizeTagPrefix(source.prefix)}:`);
		case "property": return id.startsWith(`property:${source.key}:`);
		case "text": return id === "text-unassigned" || source.literals.some(value => id === `text:${value.trim()}`);
	}
}

export interface GroupBucket {
	id: string; // stable internal id
	label: string; // user-facing label
	value: string | number | Date | null;
	source: GroupSource;
	isDefault: boolean;
}

export function deriveGroupBuckets(
	tasks: Task[],
	source: GroupSource,
	excludedTags: string[] = [],
	statusMarkerOrder = "",
	doneStatusMarkers = "",
	groupDirection: SortDirection = "asc",
	today: Date = getToday(),
): GroupBucket[] {
	if (source.kind === "text") {
		const buckets: GroupBucket[] = source.literals.map((literal) => ({
			id: `text:${literal.trim()}`,
			label: literal,
			value: literal,
			source,
			isDefault: false,
		}));
		buckets.push({ id: "text-unassigned", label: "Unassigned", value: null, source, isDefault: true });
		return applyGroupDirection(buckets, groupDirection);
	}
	if (source.kind === "file") {
		const paths = [...new Set(tasks.map((task) => task.path))].sort((a, b) =>
			a.localeCompare(b),
		);

		if (paths.length === 0) {
			return [
				{
					id: DEFAULT_GROUP_BUCKET_ID,
					label: "No files",
					value: null,
					source,
					isDefault: true,
				},
			];
		}

		const buckets = paths.map((path) => ({
			id: createFileGroupBucketId(path),
			label: path,
			value: path,
			source,
			isDefault: false,
		}));

		return applyGroupDirection(buckets, groupDirection);
	}

	if (source.kind === "folder") {
		const folders = new Set<string>();
		let hasRootTask = false;

		for (const task of tasks) {
			const folder = getTaskFolderPath(task.path);
			if (folder === null) {
				hasRootTask = true;
			} else {
				folders.add(folder);
			}
		}

		const buckets: GroupBucket[] = [...folders]
			.sort((a, b) => a.localeCompare(b))
			.map((folder) => ({
				id: createFolderGroupBucketId(folder),
				label: folder,
				value: folder,
				source,
				isDefault: false,
			}));

		if (hasRootTask || buckets.length === 0) {
			buckets.push({
				id: FOLDER_ROOT_GROUP_BUCKET_ID,
				label: "Root",
				value: null,
				source,
				isDefault: true,
			});
		}

		return applyGroupDirection(buckets, groupDirection);
	}

	if (source.kind === "tag-prefix") {
		const prefix = normalizeTagPrefix(source.prefix);
		const excludeSet = createNormalizedTagSet(excludedTags);
		const includedTags = normalizeTagIncludeList(source.includeTags, prefix)
			.filter((tag) => !isTagExcluded(tag, excludeSet));

		if (includedTags.length > 0) {
			const buckets: GroupBucket[] = includedTags.map((fullTag) => {
				const label = prefix && fullTag.toLowerCase().startsWith(prefix)
					? fullTag.slice(prefix.length)
					: fullTag;
				return {
					id: createTagPrefixGroupBucketId(prefix, fullTag.toLowerCase()),
					label,
					value: fullTag,
					source: { kind: "tag-prefix", prefix, includeTags: includedTags },
					isDefault: false,
				};
			});

			buckets.push({
				id: createTagPrefixUnassignedGroupBucketId(prefix),
				label: "Unassigned",
				value: null,
				source: { kind: "tag-prefix", prefix, includeTags: includedTags },
				isDefault: true,
			});

			return applyGroupDirection(buckets, groupDirection);
		}

		const tagMap = new Map<string, string>();

		for (const task of tasks) {
			for (const tag of task.tags) {
				if (isTagExcluded(tag, excludeSet)) continue;

				if (prefix) {
					if (tag.toLowerCase().startsWith(prefix)) {
						const suffix = tag.slice(prefix.length);
						const key = suffix.toLowerCase();
						if (suffix && !tagMap.has(key)) {
							tagMap.set(key, tag);
						}
					}
				} else {
					const key = tag.toLowerCase();
					if (!tagMap.has(key)) {
						tagMap.set(key, tag);
					}
				}
			}
		}

		const sortedFullTags = Array.from(tagMap.entries())
			.sort((a, b) => a[0].localeCompare(b[0]))
			.map((entry) => entry[1]);

		const buckets: GroupBucket[] = sortedFullTags.map((fullTag) => {
			const label = prefix ? fullTag.slice(prefix.length) : fullTag;
			return {
				id: createTagPrefixGroupBucketId(prefix, label.toLowerCase()),
				label: label,
				value: fullTag,
				source: { kind: "tag-prefix", prefix },
				isDefault: false,
			};
		});

		buckets.push({
			id: createTagPrefixUnassignedGroupBucketId(prefix),
			label: "Unassigned",
			value: null,
			source: { kind: "tag-prefix", prefix },
			isDefault: true,
		});

		return applyGroupDirection(buckets, groupDirection);
	}

	if (source.kind === "property") {
		const valueMap = new Map<string, { value: string | number | Date; label: string }>();
		let hasMissingValue = false;
		let hasOverdueValue = false;

		for (const task of tasks) {
			const property = task.properties.get(source.key);
			const value = property?.value ?? null;
			if (value === null) {
				hasMissingValue = true;
				continue;
			}
			if (source.collapsePastDates && isOverdueValue(value, today)) {
				hasOverdueValue = true;
				continue;
			}
			const key = propertyValueKey(value);
			if (!valueMap.has(key)) {
				valueMap.set(key, {
					value,
					label: property ? formatPropertyGroupLabel(property) : formatPropertyValueLabel(value),
				});
			}
		}

		const buckets: GroupBucket[] = Array.from(valueMap.values())
			.sort((a, b) => comparePropertyGroupValues(
				source.key,
				a.value,
				b.value,
				statusMarkerOrder,
				doneStatusMarkers,
			))
			.map((entry) => ({
				id: createPropertyGroupBucketId(source.key, entry.value),
				label: entry.label,
				value: entry.value,
				source,
				isDefault: false,
			}));

		if (hasOverdueValue) {
			// One synthetic bucket for every past date, ordered before all dated
			// buckets in ascending order so applyGroupDirection keeps it at the
			// stale end either way. Its id carries no date, so it stays stable
			// across day rollovers and manual-order pins inside it survive.
			buckets.unshift({
				id: createPropertyOverdueGroupBucketId(source.key),
				label: "Overdue",
				value: null,
				source,
				isDefault: false,
			});
		}

		if (hasMissingValue || buckets.length === 0) {
			buckets.push({
				id: createPropertyMissingGroupBucketId(source.key),
				label: "Unassigned",
				value: null,
				source,
				isDefault: true,
			});
		}

		return applyGroupDirection(buckets, groupDirection);
	}

	return [
		{
			id: DEFAULT_GROUP_BUCKET_ID,
			label: "Default",
			value: null,
			source,
			isDefault: true,
		},
	];
}

function applyGroupDirection<T>(buckets: T[], groupDirection: SortDirection): T[] {
	return groupDirection === "desc" ? [...buckets].reverse() : buckets;
}

export function taskBelongsToGroup(
	task: Task,
	bucket: GroupBucket,
	excludedTags: string[] = [],
	today: Date = getToday(),
): boolean {
	switch (bucket.source.kind) {
		case "text": {
			const literal = bucket.source.literals.find((value) => findTextLiteralMatches(task.textMatchContent, value).length > 0) ?? null;
			return bucket.isDefault ? literal === null : literal === bucket.value;
		}
		case "file":
			return bucket.value !== null && task.path === bucket.value;
		case "folder": {
			const folder = getTaskFolderPath(task.path);
			return bucket.isDefault ? folder === null : folder === bucket.value;
		}
		case "tag-prefix": {
			const groupTag = getTaskTagGroupValue(task, bucket.source, excludedTags);
			const bucketValue = typeof bucket.value === "string" ? bucket.value : null;
			return bucket.isDefault ? groupTag === null : groupTag?.toLowerCase() === bucketValue?.toLowerCase();
		}
		case "property": {
			const value = task.properties.get(bucket.source.key)?.value ?? null;
			if (isPropertyOverdueBucket(bucket)) {
				return value !== null && isOverdueValue(value, today);
			}
			return bucket.isDefault
				? value === null
				: value !== null && bucket.value !== null && propertyValueKey(value) === propertyValueKey(bucket.value);
		}
		case "none":
			return true;
	}
}

export function getTaskTagGroupValue(
	task: Task,
	source: Extract<GroupSource, { kind: "tag-prefix" }>,
	excludedTags: string[] = [],
): string | null {
	const prefix = normalizeTagPrefix(source.prefix);
	return resolveTaskGroupTag(
		task,
		prefix,
		createNormalizedTagSet(excludedTags),
		normalizeTagIncludeList(source.includeTags, prefix),
	);
}

function resolveTaskGroupTag(
	task: Task,
	prefix: string,
	excludeSet: Set<string>,
	includeTags: string[] = [],
): string | null {
	const candidateTags = Array.from(task.tags)
		.filter((tag) => !isTagExcluded(tag, excludeSet))
		.filter((tag) => {
			if (!prefix) return true;
			return tag.toLowerCase().startsWith(prefix) && tag.slice(prefix.length).length > 0;
		});

	if (includeTags.length > 0) {
		const candidateByLowercase = new Map(candidateTags.map((tag) => [tag.toLowerCase(), tag]));
		for (const includeTag of includeTags) {
			const matchedTag = candidateByLowercase.get(includeTag.toLowerCase());
			if (matchedTag) return matchedTag;
		}
		return null;
	}

	// Pick the alphabetically first matching tag so swimlane assignment is
	// deterministic regardless of the order tags appear in the source line.
	return candidateTags
		.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))[0] ?? null;
}

/**
 * Builds a function that maps a task to the id of the bucket it belongs to.
 *
 * The per-source setup (normalising the prefix, building the excluded-tag set
 * and the value→bucket lookup) happens once here rather than once per
 * (task × bucket) inside {@link taskBelongsToGroup}, keeping board derivation
 * linear in the number of tasks.
 */
export function createGroupAssigner(
	buckets: GroupBucket[],
	source: GroupSource,
	excludedTags: string[] = [],
	today: Date = getToday(),
): (task: Task) => string | undefined {
	const defaultBucketId = buckets.find((bucket) => bucket.isDefault)?.id;
	if (source.kind === "text") {
		const matchers = source.literals.map((literal) => ({
			id: `text:${literal.trim()}`,
			match: createTextLiteralMatcher(literal),
		}));
		return (task) => matchers.find(({ match }) => match(task.textMatchContent).length > 0)?.id ?? defaultBucketId;
	}

	if (source.kind === "tag-prefix") {
		const prefix = normalizeTagPrefix(source.prefix);
		const excludeSet = createNormalizedTagSet(excludedTags);
		const includedTags = normalizeTagIncludeList(source.includeTags, prefix);
		const idByValue = new Map<string, string>();
		for (const bucket of buckets) {
			if (!bucket.isDefault && typeof bucket.value === "string") {
				idByValue.set(bucket.value.toLowerCase(), bucket.id);
			}
		}
		return (task) => {
			const groupTag = resolveTaskGroupTag(task, prefix, excludeSet, includedTags);
			if (groupTag === null) return defaultBucketId;
			return idByValue.get(groupTag.toLowerCase()) ?? defaultBucketId;
		};
	}

	if (source.kind === "file") {
		const idByPath = new Map<string, string>();
		for (const bucket of buckets) {
			if (typeof bucket.value === "string") idByPath.set(bucket.value, bucket.id);
		}
		return (task) => idByPath.get(task.path) ?? defaultBucketId;
	}

	if (source.kind === "folder") {
		const idByFolder = new Map<string, string>();
		for (const bucket of buckets) {
			if (!bucket.isDefault && typeof bucket.value === "string") {
				idByFolder.set(bucket.value, bucket.id);
			}
		}
		return (task) => {
			const folder = getTaskFolderPath(task.path);
			if (folder === null) return defaultBucketId;
			return idByFolder.get(folder) ?? defaultBucketId;
		};
	}

	if (source.kind === "property") {
		const idByValue = new Map<string, string>();
		for (const bucket of buckets) {
			if (!bucket.isDefault && bucket.value !== null) {
				idByValue.set(propertyValueKey(bucket.value), bucket.id);
			}
		}
		const overdueBucketId = buckets.find(isPropertyOverdueBucket)?.id;
		return (task) => {
			const value = task.properties.get(source.key)?.value ?? null;
			if (value === null) return defaultBucketId;
			if (overdueBucketId !== undefined && isOverdueValue(value, today)) {
				return overdueBucketId;
			}
			return idByValue.get(propertyValueKey(value)) ?? defaultBucketId;
		};
	}

	return () => defaultBucketId;
}

export function getFileGroupPath(bucket: GroupBucket): string | null {
	return bucket.source.kind === "file" && typeof bucket.value === "string"
		? bucket.value
		: null;
}

function createFileGroupBucketId(path: string): string {
	return `file:${path}`;
}

const FOLDER_ROOT_GROUP_BUCKET_ID = "folder:__root__";

function createFolderGroupBucketId(folder: string): string {
	return `folder:${folder}`;
}

/** The vault-relative parent directory of a task's file, or null if the file lives at the vault root. */
function getTaskFolderPath(path: string): string | null {
	const separatorIndex = path.lastIndexOf("/");
	return separatorIndex === -1 ? null : path.slice(0, separatorIndex);
}

function createTagPrefixGroupBucketId(prefix: string, label: string): string {
	return `tag-prefix:${prefix}:${label}`;
}

function createTagPrefixUnassignedGroupBucketId(prefix: string): string {
	return createTagPrefixGroupBucketId(prefix, "__unassigned__");
}

function createPropertyGroupBucketId(key: string, value: string | number | Date): string {
	return `property:${key}:${propertyValueKey(value)}`;
}

function createPropertyMissingGroupBucketId(key: string): string {
	return `property:${key}:__missing__`;
}

export function createPropertyOverdueGroupBucketId(key: string): string {
	return `property:${key}:__overdue__`;
}

function isPropertyOverdueBucket(bucket: GroupBucket): boolean {
	return (
		bucket.source.kind === "property" &&
		bucket.id === createPropertyOverdueGroupBucketId(bucket.source.key)
	);
}

// Datetime values (possible under Dataview) are truncated to their local
// calendar day, matching the date-filter semantics: overdue means strictly
// before today's calendar day.
export function isOverdueValue(value: string | number | Date, today: Date): boolean {
	return value instanceof Date && toCalendarDay(value).getTime() < today.getTime();
}

function propertyValueKey(value: string | number | Date): string {
	if (value instanceof Date) {
		return `date:${value.getTime()}`;
	}
	return `${typeof value}:${String(value).toLowerCase()}`;
}

function comparePropertyGroupValues(
	key: string,
	a: string | number | Date,
	b: string | number | Date,
	statusMarkerOrder: string,
	doneStatusMarkers: string,
): number {
	if (key === "priority") {
		return comparePriorityGroupValues(a, b);
	}
	if (key === UNIVERSAL_STATUS_PROPERTY_KEY) {
		return compareStatusMarkerValues(a, b, statusMarkerOrder, doneStatusMarkers);
	}
	return compareValues(a, b);
}

function comparePriorityGroupValues(a: string | number | Date, b: string | number | Date): number {
	const aRank = getPriorityWeight(a);
	const bRank = getPriorityWeight(b);
	if (aRank !== null && bRank !== null && aRank !== bRank) {
		return bRank - aRank;
	}
	if (aRank !== null && bRank === null) return -1;
	if (aRank === null && bRank !== null) return 1;
	return compareValues(a, b);
}

function formatPropertyGroupLabel(property: TaskProperty): string {
	if (property.key === "priority") {
		if (typeof property.value === "number") {
			return property.rawValue || formatPropertyValueLabel(property.value);
		}
		if (property.value !== null) {
			return String(property.value);
		}
		return property.rawValue;
	}

	return property.value === null
		? property.rawValue
		: formatPropertyValueLabel(property.value);
}

function formatPropertyValueLabel(value: string | number | Date): string {
	if (value instanceof Date) {
		return value.toISOString().slice(0, 10);
	}
	return String(value);
}

export function normalizeTagPrefix(prefix: string | undefined): string {
	return prefix?.trim().replace(/^#/, "").toLowerCase() ?? "";
}

export function normalizeTagName(tag: string): string {
	return tag.trim().replace(/^#/, "");
}

export function normalizeTagIncludeList(tags: string[] | undefined, normalizedPrefix = ""): string[] {
	const seen = new Set<string>();
	const normalized: string[] = [];

	for (const rawTag of tags ?? []) {
		const tag = normalizeTagName(rawTag);
		if (!tag) continue;

		const fullTag = normalizedPrefix && !tag.toLowerCase().startsWith(normalizedPrefix)
			? `${normalizedPrefix}${tag}`
			: tag;
		const key = fullTag.toLowerCase();
		if (seen.has(key)) continue;

		seen.add(key);
		normalized.push(fullTag);
	}

	return normalized;
}

function createNormalizedTagSet(tags: string[]): Set<string> {
	return new Set(tags.map((tag) => normalizeTagName(tag).toLowerCase()).filter(Boolean));
}

function isTagExcluded(tag: string, excludeSet: Set<string>): boolean {
	return excludeSet.has(tag.toLowerCase());
}
