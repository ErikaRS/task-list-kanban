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
	compareByFile,
	compareTasksByCriteria,
	resolveSortOrders,
	splitSortOrdersAtManual,
	type PropertyCompareOptions,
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
	/**
	 * Present when `Manual` is in the active sort chain: task IDs grouped
	 * into contiguous reorder bounds (one group per tie-class of criteria
	 * preceding `Manual`).
	 */
	manualBounds?: ReadonlyArray<readonly string[]>;
	/** True when `Manual` is preceded by at least one sort criterion. */
	isBoundedManualSort?: boolean;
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
		| "sortOrders"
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

	// Apply primary-bucket ordering across the resolved multi-sort chain.
	// Criteria preceding `Manual` define contiguous reorder bounds per cell;
	// criteria following `Manual` (plus implicit file order) order unpinned
	// tasks within each bound. Manual pins are applied after secondary grouping
	// so each grouped cell owns its own pins.
	const sortOrders = resolveSortOrders(settings);
	const { hasManual: useManual, preceding, following } = splitSortOrdersAtManual(sortOrders);
	const compareOptions: PropertyCompareOptions = {
		statusMarkerOrder: settings.statusMarkerOrder ?? "",
		doneStatusMarkers: settings.doneStatusMarkers ?? "",
		propertySchema: settings.propertySchema,
	};
	const nonManualCriteria = following.length > 0 ? [...preceding, ...following] : preceding;
	const manualOrder = settings.manualOrder ?? {};

	for (const bucketTasks of Object.values(tasksByPrimary)) {
		bucketTasks.sort((a, b) => {
			const result = compareTasksByCriteria(a, b, nonManualCriteria, compareOptions);
			return result !== 0 ? result : compareByFile(a, b);
		});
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
			let orderedCellTasks = cellTasks;
			let manualBounds: string[][] | undefined;
			if (useManual) {
				const runs = partitionSortBounds(cellTasks, preceding, compareOptions);
				const orderedRuns = runs.map((run) => computeDisplayOrder(run, cellManualOrder));
				orderedCellTasks = orderedRuns.flat();
				manualBounds = orderedRuns.map((run) => run.map((task) => task.id));
			}

			primaryCells[sId] = {
				primaryId: pId,
				secondaryId: sId,
				tasks: orderedCellTasks,
				isEmpty: orderedCellTasks.length === 0,
				...(useManual
					? {
						manualBounds,
						isBoundedManualSort: preceding.length > 0,
					}
					: {}),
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

function partitionSortBounds(
	sortedTasks: Task[],
	preceding: ReturnType<typeof splitSortOrdersAtManual>["preceding"],
	options: PropertyCompareOptions,
): Task[][] {
	if (sortedTasks.length === 0) return [];
	if (preceding.length === 0) return [sortedTasks];

	const runs: Task[][] = [];
	let currentRun: Task[] = [sortedTasks[0]!];
	for (let i = 1; i < sortedTasks.length; i++) {
		const prev = sortedTasks[i - 1]!;
		const curr = sortedTasks[i]!;
		if (compareTasksByCriteria(prev, curr, preceding, options) === 0) {
			currentRun.push(curr);
		} else {
			runs.push(currentRun);
			currentRun = [curr];
		}
	}
	runs.push(currentRun);
	return runs;
}
