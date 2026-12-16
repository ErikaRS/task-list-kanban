import type { Task } from "../tasks/task";
import { resolveBoardColumn } from "../tasks/task_reading";
import type { ColumnTag, DefaultColumns, ColumnDefinition } from "../columns/columns";
import { FORBIDDEN_COLUMN_IDS, sanitizeColumnColor } from "../columns/definitions";
import { VisibilityOption, FlowDirection, type SettingValues } from "../settings/settings_store";
import {
	deriveGroupBuckets,
	createGroupAssigner,
	type GroupBucket,
} from "../tasks/task_grouping";
import {
	ColumnOrderMode,
	compareByProperty,
	compareLocaleStrings,
	type SortDirection,
} from "../../parsing/properties/comparators";
import { computeDisplayOrder } from "../tasks/manual_order";
import { getToday } from "../filters/date_filter";

export type PrimaryBucketId = ColumnTag | DefaultColumns;
export type SecondaryBucketId = string;

export interface AxisBucket<TId extends string = string> {
	id: TId;
	label: string;
	kind: "column" | "group";
	collapsed: boolean;
	/** Current automatic default, supplied by board presentation. */
	defaultCollapsed?: boolean;
	meta?: {
		color?: string;
		value?: GroupBucket["value"];
		source?: GroupBucket["source"];
		isDefault?: boolean;
	};
}

export interface BoardCell {
	primaryId: PrimaryBucketId;
	secondaryId: SecondaryBucketId;
	tasks: Task[];
	isEmpty: boolean;
	/** Presentation-only effective fold used by inner List sections. */
	collapsed?: boolean;
	defaultCollapsed?: boolean;
}

export interface BoardMatrix {
	primaryAxis: AxisBucket<PrimaryBucketId>[];
	secondaryAxis: AxisBucket<SecondaryBucketId>[];
	cells: Record<string, Record<string, BoardCell>>;
}

export function deriveBoardMatrix(
	tasks: Task[],
	columns: ColumnDefinition[],
	settings: Pick<
		SettingValues,
		| "columnOrderMode"
		| "sortProperty"
		| "sortDirection"
		| "statusMarkerOrder"
		| "doneStatusMarkers"
		| "propertySchema"
		| "manualOrder"
		| "collapsedColumns"
		| "collapsedGroups"
		| "uncategorizedVisibility"
		| "uncategorizedColumnName"
		| "doneVisibility"
		| "doneColumnName"
		| "flowDirection"
		| "groupSource"
		| "groupDirection"
		| "excludedTags"
	>,
	today: Date = getToday(),
): BoardMatrix {
	const tasksByPrimary = Object.create(null) as Record<string, Task[]>;
	tasksByPrimary.uncategorised = [];
	tasksByPrimary.done = [];

	for (const column of columns) {
		if (FORBIDDEN_COLUMN_IDS.has(column.id)) continue;
		tasksByPrimary[column.id] = [];
	}

	for (const task of tasks) {
		const bucket = resolveBoardColumn(task);
		if (!bucket || FORBIDDEN_COLUMN_IDS.has(bucket)) continue;
		if (!Object.prototype.hasOwnProperty.call(tasksByPrimary, bucket)) {
			tasksByPrimary[bucket] = [];
		}
		tasksByPrimary[bucket]!.push(task);
	}

	// Apply primary-bucket ordering. Property sort falls back to file order as a
	// stable tiebreak. Manual mode starts from file order here, then applies pins
	// after secondary grouping so each grouped cell owns its own prefix.
	const orderMode = settings.columnOrderMode ?? ColumnOrderMode.FileOrder;
	const sortProperty = settings.sortProperty ?? null;
	const sortDirection: SortDirection = settings.sortDirection ?? "asc";
	const useProperty = orderMode === ColumnOrderMode.Property && !!sortProperty;
	const useManual = orderMode === ColumnOrderMode.Manual;
	const manualOrder = settings.manualOrder ?? {};

	for (const bucketTasks of Object.values(tasksByPrimary)) {
		if (orderMode === ColumnOrderMode.TaskName) {
			sortTasksByTaskName(bucketTasks, sortDirection);
		} else if (useProperty && sortProperty) {
			sortTasksByProperty(
				bucketTasks,
				sortProperty,
				sortDirection,
				settings.statusMarkerOrder ?? "",
				settings.doneStatusMarkers ?? "",
				settings.propertySchema,
			);
		} else {
			sortTasksByFile(bucketTasks);
		}
	}

	const collapsedColumns = new Set(settings.collapsedColumns ?? []);
	const collapsedGroups = new Set(settings.collapsedGroups ?? []);

	const uncategorizedVisibility = settings.uncategorizedVisibility ?? VisibilityOption.Auto;
	const showUncategorizedColumn =
		uncategorizedVisibility === VisibilityOption.AlwaysShow ||
		(uncategorizedVisibility === VisibilityOption.Auto && tasksByPrimary["uncategorised"].length > 0);

	const doneVisibility = settings.doneVisibility ?? VisibilityOption.AlwaysShow;
	const showDoneColumn =
		doneVisibility === VisibilityOption.AlwaysShow ||
		(doneVisibility === VisibilityOption.Auto && tasksByPrimary["done"].length > 0);

	const allColumns: string[] = [];
	if (showUncategorizedColumn) allColumns.push("uncategorised");
	for (const column of columns) {
		allColumns.push(column.id);
	}
	if (showDoneColumn) allColumns.push("done");

	const flowDirection = settings.flowDirection ?? FlowDirection.LeftToRight;
	const shouldReverse =
		flowDirection === FlowDirection.RightToLeft ||
		flowDirection === FlowDirection.BottomToTop;

	if (shouldReverse) {
		allColumns.reverse();
	}

	const primaryAxis: AxisBucket<PrimaryBucketId>[] = allColumns.map((id) => {
		let label = id;
		let color: string | undefined = undefined;
		const colDef = columns.find(c => c.id === id);

		if (id === "uncategorised") {
			label = settings.uncategorizedColumnName || "Uncategorized";
		} else if (id === "done") {
			label = settings.doneColumnName || "Done";
		} else {
			if (colDef) {
				label = colDef.label;
				color = sanitizeColumnColor(colDef.color);
			}
		}

		return {
			id: id as PrimaryBucketId,
			label,
			kind: "column",
			collapsed: collapsedColumns.has(id),
			meta: { color },
		};
	});

	const groupSource = settings.groupSource ?? { kind: "none" };
	const groupBuckets = deriveGroupBuckets(
		Object.values(tasksByPrimary).flat(),
		groupSource,
		settings.excludedTags,
		settings.statusMarkerOrder ?? "",
		settings.doneStatusMarkers ?? "",
		settings.groupDirection ?? "asc",
		today,
	);
	const assignTaskToBucket = createGroupAssigner(groupBuckets, groupSource, settings.excludedTags, today);
	const secondaryAxis: AxisBucket<SecondaryBucketId>[] = groupBuckets.map((bucket) => ({
		id: bucket.id,
		label: bucket.label,
		kind: "group",
		collapsed: collapsedGroups.has(bucket.id),
		meta: {
			value: bucket.value,
			source: bucket.source,
			isDefault: bucket.isDefault,
		},
	}));

	const cells = Object.create(null) as Record<string, Record<string, BoardCell>>;

	for (const primaryBucket of primaryAxis) {
		const pId = primaryBucket.id;
		const primaryCells = Object.create(null) as Record<string, BoardCell>;
		cells[pId] = primaryCells;
		const cellTasksByPrimary = tasksByPrimary[pId] ?? [];

		const cellTasksBySecondary = new Map<string, Task[]>();
		for (const task of cellTasksByPrimary) {
			const sId = assignTaskToBucket(task);
			if (sId === undefined) continue;
			let bucketTasks = cellTasksBySecondary.get(sId);
			if (!bucketTasks) {
				bucketTasks = [];
				cellTasksBySecondary.set(sId, bucketTasks);
			}
			bucketTasks.push(task);
		}

		for (const groupBucket of groupBuckets) {
			const sId = groupBucket.id;
			const cellTasks = cellTasksBySecondary.get(sId) ?? [];
			const groupManualOrder = Object.prototype.hasOwnProperty.call(manualOrder, sId)
				? manualOrder[sId]
				: undefined;
			const cellManualOrder = groupManualOrder && Object.prototype.hasOwnProperty.call(groupManualOrder, pId)
				? groupManualOrder[pId]
				: undefined;
			const orderedCellTasks = useManual
				? computeDisplayOrder(cellTasks, cellManualOrder)
				: cellTasks;

			primaryCells[sId] = {
				primaryId: pId,
				secondaryId: sId,
				tasks: orderedCellTasks,
				isEmpty: orderedCellTasks.length === 0,
			};
		}
	}

	return {
		primaryAxis,
		secondaryAxis,
		cells,
	};
}

/**
 * Looks up a cell by axis ids. `deriveBoardMatrix` populates every
 * (primary, secondary) pair, so the fallback only guards against axis ids
 * from a stale render.
 */
export function getBoardCell(
	matrix: BoardMatrix,
	primaryId: PrimaryBucketId,
	secondaryId: SecondaryBucketId,
): BoardCell {
	return (
		matrix.cells[primaryId]?.[secondaryId] ?? {
			primaryId,
			secondaryId,
			tasks: [],
			isEmpty: true,
		}
	);
}

/**
 * Removes rendered swimlanes whose cards are all inside collapsed columns.
 *
 * The underlying matrix stays complete so grouping, selection, and task
 * actions retain their normal semantics. Empty configured lanes are kept: a
 * lane is hidden only when it has content and every such card is concealed by
 * a collapsed column.
 */
export function hideSwimlanesWithOnlyCollapsedContent(matrix: BoardMatrix): BoardMatrix {
	const secondaryAxis = matrix.secondaryAxis.filter((secondary) => {
		// A user-collapsed group still needs its compact header so it can be
		// expanded, even when every underlying card is in a folded column.
		if (secondary.collapsed) return true;
		let hasTasks = false;
		for (const primary of matrix.primaryAxis) {
			const cell = getBoardCell(matrix, primary.id, secondary.id);
			if (cell.isEmpty) continue;
			hasTasks = true;
			if (!primary.collapsed) return true;
		}
		return !hasTasks;
	});

	return secondaryAxis.length === matrix.secondaryAxis.length
		? matrix
		: { ...matrix, secondaryAxis };
}

function sortTasksByFile(tasks: Task[]) {
	tasks.sort(compareByFile);
}

function compareByFile(a: Task, b: Task): number {
	if (a.path === b.path) {
		return a.rowIndex - b.rowIndex;
	}
	return compareLocaleStrings(a.path, b.path);
}

function sortTasksByProperty(
	tasks: Task[],
	key: string,
	direction: SortDirection,
	statusMarkerOrder: string,
	doneStatusMarkers: string,
	propertySchema: SettingValues["propertySchema"],
) {
	tasks.sort((a, b) => {
		const result = compareByProperty(a, b, key, direction, { statusMarkerOrder, doneStatusMarkers, propertySchema });
		return result !== 0 ? result : compareByFile(a, b);
	});
}

// Numeric-aware so "Task 2" sorts before "Task 10".
const taskNameCollator = new Intl.Collator(undefined, { numeric: true });

function sortTasksByTaskName(tasks: Task[], direction: SortDirection) {
	tasks.sort((a, b) => {
		const result = taskNameCollator.compare(a.content.trim(), b.content.trim());
		if (result !== 0) {
			return direction === "desc" ? -result : result;
		}
		return compareByFile(a, b);
	});
}
