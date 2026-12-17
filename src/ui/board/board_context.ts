import type { App } from "obsidian";
import { getContext } from "svelte";
import type { Readable } from "svelte/store";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { EMPTY_COLUMN_DATA, type ColumnData, type ColumnDefinition, type ColumnTag } from "../columns/columns";
import type { CardActionMode } from "../selection/card_action_mode";
import { PropertyDisplayMode } from "../settings/settings_store";
import { isDailyNoteDestination, type NewTaskTarget, type TaskActions } from "../tasks/actions";
import type { ManualOrderStore } from "../tasks/manual_order";
import type { PrimaryBucketId, SecondaryBucketId } from "./board_matrix";
import type { BoardDisplayProps } from "./board_presentation";

/**
 * Board-wide dependencies shared across Table, List, headers, cells, and cards.
 * Provided via Svelte context at the two board roots (`main.svelte` and
 * `embedded_board.svelte`) so renderers do not drill 20+ props through 4–5 layers.
 */
export interface BoardContext extends BoardDisplayProps {
	app: App;
	/** Omitted in read-only embedded boards (SPEC 0057). */
	taskActions?: TaskActions;
	/** Read-only boards only: a card click (outside links) opens the board. */
	onOpenCard?: (e: MouseEvent | KeyboardEvent) => void;
	columnData: ColumnData;
	columnDefinitions: ColumnDefinition[];
	cardActionMode: CardActionMode;
	workflowColumns: ColumnTag[];
	targetTaskFile: NewTaskTarget | null;
	targetFileIsDefault: boolean;
	isManualOrder: boolean;
	manualOrder: ManualOrderStore;
	reorderEnabled: boolean;
	onToggleCollapse: (columnId: PrimaryBucketId) => void;
	onToggleGroupCollapse: (groupId: SecondaryBucketId) => void;
}

export const BOARD_CONTEXT = Symbol("board-context");

export function getBoardContext(): Readable<BoardContext> {
	return getContext<Readable<BoardContext>>(BOARD_CONTEXT);
}

export function createBoardContext(overrides: Partial<BoardContext> = {}): BoardContext {
	return {
		app: { vault: { getAbstractFileByPath: () => null } } as unknown as App,
		taskActions: undefined,
		onOpenCard: undefined,
		columnData: EMPTY_COLUMN_DATA,
		columnDefinitions: [],
		taskColors: undefined,
		quickAction: undefined,
		showFilepath: false,
		consolidateTags: false,
		excludedTags: [],
		propertyDisplay: PropertyDisplayMode.None,
		propertySchemaOption: PropertySchemaOption.None,
		treatNestedTasksAsSubtasks: false,
		uncategorizedColumnName: undefined,
		doneColumnName: undefined,
		columnSizing: "fixed",
		cardActionMode: "done",
		workflowColumns: [],
		targetTaskFile: null,
		targetFileIsDefault: false,
		isManualOrder: false,
		manualOrder: {},
		reorderEnabled: false,
		onToggleCollapse: () => {},
		onToggleGroupCollapse: () => {},
		...overrides,
	};
}

function sameTargetTaskFile(a: NewTaskTarget | null, b: NewTaskTarget | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	if (isDailyNoteDestination(a) && isDailyNoteDestination(b)) {
		return (
			a.path === b.path &&
			a.file === b.file &&
			JSON.stringify(a.source) === JSON.stringify(b.source)
		);
	}
	return false;
}

export function boardContextsEqual(a: BoardContext, b: BoardContext): boolean {
	if (a === b) return true;
	return (
		a.app === b.app &&
		a.taskActions === b.taskActions &&
		a.onOpenCard === b.onOpenCard &&
		a.showFilepath === b.showFilepath &&
		a.consolidateTags === b.consolidateTags &&
		a.propertyDisplay === b.propertyDisplay &&
		a.propertySchemaOption === b.propertySchemaOption &&
		a.treatNestedTasksAsSubtasks === b.treatNestedTasksAsSubtasks &&
		a.uncategorizedColumnName === b.uncategorizedColumnName &&
		a.doneColumnName === b.doneColumnName &&
		a.columnSizing === b.columnSizing &&
		a.cardActionMode === b.cardActionMode &&
		a.targetFileIsDefault === b.targetFileIsDefault &&
		a.isManualOrder === b.isManualOrder &&
		a.reorderEnabled === b.reorderEnabled &&
		a.onToggleCollapse === b.onToggleCollapse &&
		a.onToggleGroupCollapse === b.onToggleGroupCollapse &&
		sameTargetTaskFile(a.targetTaskFile, b.targetTaskFile) &&
		JSON.stringify(a.columnData) === JSON.stringify(b.columnData) &&
		JSON.stringify(a.columnDefinitions) === JSON.stringify(b.columnDefinitions) &&
		JSON.stringify(a.taskColors) === JSON.stringify(b.taskColors) &&
		JSON.stringify(a.quickAction) === JSON.stringify(b.quickAction) &&
		JSON.stringify(a.excludedTags) === JSON.stringify(b.excludedTags) &&
		JSON.stringify(a.workflowColumns) === JSON.stringify(b.workflowColumns) &&
		JSON.stringify(a.manualOrder) === JSON.stringify(b.manualOrder)
	);
}
