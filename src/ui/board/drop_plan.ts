import { sameHeading, isHeadingTarget, parseHeadingDestination, type HeadingDestination } from "../../parsing/headings";
import { TFile, Notice } from "obsidian";
import type { DraggingData } from "../dnd/store";
import type { GroupBucket } from "../tasks/task_grouping";
import { isWritableSwimlanePropertyKey } from "../tasks/swimlane_property";
import type { AxisBucket, PrimaryBucketId, SecondaryBucketId } from "./board_matrix";
import type { TaskActions } from "../tasks/actions";
import {
	dateMatchesColumnRule,
	getColumnDateProperty,
	getColumnDateRule,
	getColumnFile,
	getColumnPrioritySchema,
	getDateColumnWriteOffset,
	normalizePriorityMatchValue,
	usesDateMatching,
	usesFileMatching,
	usesPriorityMatching,
	usesStatusMatching,
	type ColumnDefinition,
	type PriorityColumnSchema,
} from "../columns/definitions";
import { PropertySchemaOption, UNIVERSAL_STATUS_PROPERTY_KEY } from "../../parsing/properties/property_schema";
import { getTasksPriorityValueFromWeight } from "../../parsing/properties/tasks_schema";
import { getToday } from "../filters/date_filter";

export type ResolvedColumnFile = {
	matchFile: string;
	file: TFile | null;
	reason?: "missing" | "outsideScope";
};

/**
 * Resolves a file-matched column's destination file against the vault and board
 * scope. Returns `null` when `column` is not a file-matched column.
 */
export function resolveColumnTargetFile(
	column: PrimaryBucketId,
	columnDefinitions: readonly ColumnDefinition[],
	vault: { getAbstractFileByPath: (path: string) => unknown },
	isPathInScope?: (path: string) => boolean,
): ResolvedColumnFile | null {
	if (column === "done" || column === "uncategorised") return null;
	const definition = columnDefinitions.find((candidate) => candidate.id === column);
	if (!definition || !usesFileMatching(definition)) return null;
	if (definition.matchHeading !== undefined && !isHeadingTarget(definition.matchHeading)) return { matchFile: definition.matchFile ?? "", file: null, reason: "missing" };
	const matchFile = getColumnFile(definition);
	if (!matchFile) return { matchFile: "", file: null, reason: "missing" };
	if (isPathInScope && !isPathInScope(matchFile)) {
		return { matchFile, file: null, reason: "outsideScope" };
	}
	const found = vault.getAbstractFileByPath(matchFile);
	return found instanceof TFile
		? { matchFile, file: found }
		: { matchFile, file: null, reason: "missing" };
}

function normalizeLanePriorityValue(
	value: GroupBucket["value"] | undefined,
	schema: PriorityColumnSchema | undefined,
): string | undefined {
	if (value === null || value === undefined || value instanceof Date || !schema) return undefined;
	if (schema === PropertySchemaOption.TasksPlugin) {
		if (typeof value === "number") return getTasksPriorityValueFromWeight(value);
		return normalizePriorityMatchValue(value, schema);
	}
	return normalizePriorityMatchValue(String(value), schema);
}

/**
 * What a drop onto a board cell should do. Derived once per drag state by
 * {@link deriveDropPlan}; `canDrop` is simply "the plan is not null", and the
 * drop handler executes the plan, so drop detection and drop behaviour cannot
 * drift apart.
 *
 * `changeColumn` is false for drops within the task's current column, so a
 * pure lane move touches nothing but the swimlane metadata.
 */
export type DropPlan =
	| { kind: "move-to-heading"; destination: HeadingDestination; changeColumn: boolean }
	| { kind: "set-text"; literal: string | null; literals: string[]; changeColumn: boolean }
	| { kind: "column-only"; changeColumn: true }
	| { kind: "move-to-file"; targetFilePath: string; changeColumn: boolean }
	| {
			kind: "set-tag";
			tag: string | null;
			prefix: string;
			includeTags?: string[];
			changeColumn: boolean;
	  }
	| {
			kind: "set-property";
			key: string;
			value: GroupBucket["value"];
			changeColumn: boolean;
	  };

export function deriveDropPlan({
	dragging,
	column,
	secondaryId,
	bucketMeta,
	fileGroupTargetFilePath,
	canWriteProperties,
	changeColumnOverride,
	columnDefinitions = [],
	columnTargetFilePath,
	today = getToday(),
}: {
	dragging: DraggingData | null;
	column: PrimaryBucketId;
	secondaryId: SecondaryBucketId;
	bucketMeta: AxisBucket<SecondaryBucketId>["meta"];
	/** The file a file-group lane writes to, or null if unresolved/invalid. */
	fileGroupTargetFilePath: string | null;
	/** Whether the active property schema has a write adapter. */
	canWriteProperties: boolean;
	/** Used by collapsed group headers, which only change swimlane metadata. */
	changeColumnOverride?: boolean;
	/** Board columns for file-column targets and same-axis conflict rules (SPEC 0073, 0074). */
	columnDefinitions?: readonly ColumnDefinition[];
	/**
	 * Resolved in-scope target file path when `column` is a file column;
	 * `null` when missing/outside scope; omitted falls back to the column's `matchFile`.
	 */
	columnTargetFilePath?: string | null;
	/** Local calendar day as UTC midnight, used for relative-date columns (SPEC 0074). */
	today?: Date;
}): DropPlan | null {
	if (!dragging) return null;

	const crossLane = dragging.fromSecondaryId !== secondaryId;
	const changeColumn = changeColumnOverride ?? dragging.fromColumn !== column;
	if (changeColumn && dragging.refusedColumns?.includes(column)) return null;

	const targetColumnDef = column === "done" || column === "uncategorised"
		? undefined
		: columnDefinitions.find((candidate) => candidate.id === column);
	const fromColumnDef = dragging.fromColumn && dragging.fromColumn !== "done" && dragging.fromColumn !== "uncategorised"
		? columnDefinitions.find((candidate) => candidate.id === dragging.fromColumn)
		: undefined;
	const targetIsFileColumn = !!targetColumnDef && usesFileMatching(targetColumnDef);
	const resolvedColumnFilePath = targetIsFileColumn
		? (columnTargetFilePath === undefined ? (getColumnFile(targetColumnDef) ?? null) : columnTargetFilePath)
		: undefined;

	// A file column whose file is missing or outside board scope cannot accept moves.
	if (changeColumn && targetIsFileColumn && resolvedColumnFilePath === null) {
		return null;
	}

	// A relative-date column requires a property schema (Tasks Plugin or Dataview) to write dates.
	if (changeColumn && targetColumnDef && usesDateMatching(targetColumnDef)) {
		if (!canWriteProperties || !getColumnDateProperty(targetColumnDef) || !getColumnDateRule(targetColumnDef)) {
			return null;
		}
	}

	const source = bucketMeta?.source;

	// Dropping from a file column onto Uncategorized cannot move the task out of
	// its file unless a cross-lane file swimlane moves it to a different unclaimed file.
	if (
		changeColumn
		&& column === "uncategorised"
		&& fromColumnDef
		&& usesFileMatching(fromColumnDef)
		&& fromColumnDef.matchHeading === undefined
		&& !(
			source?.kind === "file"
			&& crossLane
			&& fileGroupTargetFilePath !== null
			&& fileGroupTargetFilePath !== getColumnFile(fromColumnDef)
		)
	) {
		return null;
	}

	if (source && source.kind !== "none") {
		switch (source.kind) {
			case "heading": {
				if (!crossLane && changeColumn) return { kind: "column-only", changeColumn: true };
				const includesOtherSections = dragging.draggedTaskIds.some(id => dragging.taskHeadingDestinations?.[id] !== undefined && dragging.taskHeadingDestinations[id] !== bucketMeta?.value);
				if (!crossLane && !includesOtherSections) return null;
				const destination = parseHeadingDestination(bucketMeta?.value);
				if (!destination || !fileGroupTargetFilePath) return null;
				if (targetIsFileColumn && (destination.filePath !== resolvedColumnFilePath
					|| (targetColumnDef.matchHeading !== undefined && !sameHeading(targetColumnDef.matchHeading, destination.heading)))) return null;
				if (dragging.hasNestedTasks) return null;
				return { kind: "move-to-heading", destination, changeColumn };
			}
			case "file": {
				if (targetIsFileColumn) {
					if (crossLane) {
						// Column wins: refuse cross-lane drops onto a file lane that disagrees
						// with the target file column (SPEC 0073).
						if (!resolvedColumnFilePath || fileGroupTargetFilePath !== resolvedColumnFilePath) {
							return null;
						}
						return {
							kind: "move-to-file",
							targetFilePath: resolvedColumnFilePath,
							changeColumn,
						};
					}
					// Same-lane drop into another file column: column wins.
					return changeColumn ? { kind: "column-only", changeColumn: true } : null;
				}
				if (fileGroupTargetFilePath === null) break;
				// If a cross-lane file drop targets Uncategorized (or a column preceded by a
				// file column matching that lane's file), the file column would claim it.
				if (crossLane) {
					if (
						column === "uncategorised"
						&& columnDefinitions.some((candidate) => usesFileMatching(candidate) && candidate.matchHeading === undefined && getColumnFile(candidate) === fileGroupTargetFilePath)
					) {
						return null;
					}
					if (targetColumnDef) {
						const targetIndex = columnDefinitions.findIndex((candidate) => candidate.id === column);
						if (
							targetIndex > 0
							&& columnDefinitions
								.slice(0, targetIndex)
								.some((candidate) => usesFileMatching(candidate) && candidate.matchHeading === undefined && getColumnFile(candidate) === fileGroupTargetFilePath)
						) {
							return null;
						}
					}
				}
				// A same-lane drop still moves files when the multi-selection
				// includes tasks living outside this lane's file.
				const hasTaskOutsideTargetFile = dragging.draggedTaskIds.some(
					(id) => dragging.taskSecondaryIds[id] !== fileGroupTargetFilePath,
				);
				if (crossLane || hasTaskOutsideTargetFile) {
					return {
						kind: "move-to-file",
						targetFilePath: fileGroupTargetFilePath,
						changeColumn,
					};
				}
				break;
			}
			case "folder": {
				// A folder bucket spans many files, so there's no single file to
				// move a cross-lane drop into. Only ever change the column; the
				// task keeps living in its current file and folder.
				return changeColumn ? { kind: "column-only", changeColumn: true } : null;
			}
			case "text": {
				if (!crossLane) break;
				return {
					kind: "set-text",
					literal: typeof bucketMeta?.value === "string" ? bucketMeta.value : null,
					literals: source.literals,
					changeColumn,
				};
			}
			case "tag-prefix": {
				if (!crossLane) break;
				const value = bucketMeta?.value;
				return {
					kind: "set-tag",
					tag: typeof value === "string" ? value : null,
					prefix: source.prefix ?? "",
					includeTags: source.includeTags,
					changeColumn,
				};
			}
			case "property": {
				if (!crossLane) break;
				// Same-axis column × swimlane conflict rules (SPEC 0073):
				// column wins; conflicting cross-lane drops are refused, matching ones accepted.
				if (source.key === "priority" && targetColumnDef && usesPriorityMatching(targetColumnDef)) {
					const colSchema = getColumnPrioritySchema(targetColumnDef);
					const colPriority = normalizePriorityMatchValue(targetColumnDef.matchPriority, colSchema);
					const lanePriority = normalizeLanePriorityValue(bucketMeta?.value, colSchema);
					if (!colPriority || lanePriority !== colPriority) {
						return null;
					}
					return changeColumn ? { kind: "column-only", changeColumn: true } : null;
				}
				if (source.key === UNIVERSAL_STATUS_PROPERTY_KEY && targetColumnDef && usesStatusMatching(targetColumnDef)) {
					const laneStatus = typeof bucketMeta?.value === "string" ? bucketMeta.value : undefined;
					if (!targetColumnDef.matchStatus || laneStatus !== targetColumnDef.matchStatus) {
						return null;
					}
					return changeColumn ? { kind: "column-only", changeColumn: true } : null;
				}
				// Same-axis date × date rules (SPEC 0074):
				// - Overdue lane: accept via column-only when the column writes a past date; otherwise refuse.
				// - Concrete date lane inside column range: accept and write the lane's exact date.
				// - Out-of-range or Unassigned lane: refuse.
				if (targetColumnDef && usesDateMatching(targetColumnDef) && source.key === getColumnDateProperty(targetColumnDef)) {
					const rule = getColumnDateRule(targetColumnDef);
					if (!canWriteProperties || !rule) {
						return null;
					}
					if (secondaryId === `property:${source.key}:__overdue__`) {
						return getDateColumnWriteOffset(rule) < 0 && changeColumn
							? { kind: "column-only", changeColumn: true }
							: null;
					}
					if (!(bucketMeta?.value instanceof Date) || !dateMatchesColumnRule(bucketMeta.value, rule, today)) {
						return null;
					}
					return {
						kind: "set-property",
						key: source.key,
						value: bucketMeta.value,
						changeColumn,
					};
				}
				// A cross-lane date drop onto Uncategorized whose date is claimed by a date column on that key would bounce.
				if (
					column === "uncategorised"
					&& bucketMeta?.value instanceof Date
					&& columnDefinitions.some((candidate) => {
						if (!usesDateMatching(candidate) || getColumnDateProperty(candidate) !== source.key) return false;
						const rule = getColumnDateRule(candidate);
						return !!rule && dateMatchesColumnRule(bucketMeta.value as Date, rule, today);
					})
				) {
					return null;
				}
				// Reject drops onto lanes we cannot write back; accepting them
				// would only change the column and the card would snap back to
				// its original lane.
				if (!canWriteProperties || !isWritableSwimlanePropertyKey(source.key)) {
					return null;
				}
				return {
					kind: "set-property",
					key: source.key,
					value: bucketMeta?.value ?? null,
					changeColumn,
				};
			}
			default: {
				// Compile-time exhaustiveness: adding a GroupSource kind without
				// deciding its drop behaviour is an error, not a dead drop zone.
				const unhandled: never = source;
				return unhandled;
			}
		}
	}

	return changeColumn && !crossLane ? { kind: "column-only", changeColumn: true } : null;
}

/**
 * Plans a drop onto a folded group header. When `column` is omitted (an outer
 * group header spanning all columns), its semantic column is the source column
 * and the drop only changes swimlane metadata. When `column` is provided (an
 * inner group header for a specific column cell in column-dominant List
 * layout), the drop also changes the column when `column !== dragging.fromColumn`.
 * Overdue is an aggregate, not a writable property value, so it deliberately
 * remains unavailable as a cross-lane collapsed destination.
 */
export function deriveCollapsedGroupDropPlan({
	dragging,
	column,
	secondaryId,
	bucketMeta,
	fileGroupTargetFilePath,
	canWriteProperties,
	columnDefinitions,
	columnTargetFilePath,
	today,
}: Omit<Parameters<typeof deriveDropPlan>[0], "column" | "changeColumnOverride"> & {
	column?: PrimaryBucketId;
}): DropPlan | null {
	const source = bucketMeta?.source;
	if (
		source?.kind === "property"
		&& secondaryId === `property:${source.key}:__overdue__`
		&& (column === undefined || dragging?.fromSecondaryId !== secondaryId)
	) {
		return null;
	}
	return deriveDropPlan({
		dragging,
		column: column ?? ((dragging?.fromColumn ?? "uncategorised") as PrimaryBucketId),
		secondaryId,
		bucketMeta,
		fileGroupTargetFilePath,
		canWriteProperties,
		changeColumnOverride: column === undefined ? false : undefined,
		columnDefinitions,
		columnTargetFilePath,
		today,
	});
}

/**
 * Runs the part of a drop that changes a task's group. Board cells and
 * collapsed group headers share this so their writes cannot drift apart.
 */
export async function executeDropPlan({
	plan,
	taskActions,
	taskIds,
	taskSecondaryIds,
	targetFile,
	column,
	excludedTags,
}: {
	plan: DropPlan;
	taskActions: TaskActions;
	taskIds: string[];
	taskSecondaryIds: Record<string, string>;
	targetFile: TFile | null;
	column: PrimaryBucketId;
	excludedTags: string[];
}): Promise<void> {
	switch (plan.kind) {
		case "move-to-heading":
			await taskActions.moveTasksToHeading(taskIds, plan.destination, column).catch((error: unknown) => {
				new Notice(`Could not move task: ${error instanceof Error ? error.message : String(error)}`);
				throw error;
			});
			return;
		case "move-to-file": {
			if (!targetFile) return;
			const idsBySourceGroup = groupIdsBySecondaryId(taskIds, taskSecondaryIds);
			for (const [sourceFilePath, ids] of idsBySourceGroup) {
				if (sourceFilePath === plan.targetFilePath) {
					if (plan.changeColumn) await taskActions.moveTasksToColumn(ids, column);
				} else {
					await taskActions.moveTasksToFile(ids, targetFile, column);
				}
			}
			return;
		}
		case "set-text":
			await taskActions.updateSwimlaneText(
				taskIds, plan.literal, plan.literals, plan.changeColumn ? column : undefined,
			);
			return;
		case "set-tag":
			await taskActions.updateSwimlaneTag(
				taskIds, plan.tag, plan.prefix, excludedTags, plan.includeTags, plan.changeColumn ? column : undefined,
			);
			return;
		case "set-property":
			await taskActions.updateSwimlaneProperty(
				taskIds, plan.key, plan.value, plan.changeColumn ? column : undefined,
			);
			return;
		case "column-only":
			await taskActions.moveTasksToColumn(taskIds, column);
	}
}

function groupIdsBySecondaryId(
	taskIds: string[],
	taskSecondaryIds: Record<string, string>,
): Map<string, string[]> {
	const grouped = new Map<string, string[]>();
	for (const id of taskIds) {
		const secondaryId = taskSecondaryIds[id] ?? "";
		const ids = grouped.get(secondaryId) ?? [];
		ids.push(id);
		grouped.set(secondaryId, ids);
	}
	return grouped;
}
