import { usesStatusMatching, type ColumnDefinition } from "../columns/definitions";
import { compareStatusMarkerValues, getOrderedStatusMarkers } from "../../parsing/properties/comparators";
import { isStatusMatch } from "./task";

/** What a status marker means on a board (SPEC 0063). */
export type StatusRole = "open" | "done" | "cancelled" | "archive" | "ignored";

/** The marker settings that give a status its role. */
export type StatusRoleSettings = {
	doneStatusMarkers: string;
	cancelledStatusMarkers: string;
	ignoredStatusMarkers: string;
	replaceArchiveTagWithStatus: boolean;
	archiveStatusMarkers: string;
};

export type StatusChoiceSettings = StatusRoleSettings & {
	statusMarkerOrder: string;
	columnDefinitions: ColumnDefinition[];
	doneColumnName?: string;
};

export type StatusChoice = { marker: string; name?: string; role: StatusRole };

/** A grid row: open statuses, closed ones (done, cancelled), and ones that hide the card. */
export type StatusChoiceSection = { kind: "open" | "closed" | "hidden"; choices: StatusChoice[] };

/**
 * A marker with more than one role takes the one that most changes what the
 * board does with the task: hidden, then closed, then open.
 */
export function getStatusRole(marker: string, settings: StatusRoleSettings): StatusRole {
	if (settings.replaceArchiveTagWithStatus && isStatusMatch(marker, settings.archiveStatusMarkers)) return "archive";
	if (isStatusMatch(marker, settings.ignoredStatusMarkers)) return "ignored";
	if (isStatusMatch(marker, settings.doneStatusMarkers)) return "done";
	if (isStatusMatch(marker, settings.cancelledStatusMarkers)) return "cancelled";
	return "open";
}

/**
 * The statuses a board offers in its status picker: everything its settings
 * name, plus `knownMarkers` (statuses used in scope and the current task's
 * own), each once, in grid rows.
 */
export function getStatusChoices(
	settings: StatusChoiceSettings,
	knownMarkers: Iterable<string> = [],
): StatusChoiceSection[] {
	const statusColumns = settings.columnDefinitions.filter(usesStatusMatching);
	const columnName = (marker: string) =>
		statusColumns.find((column) => (column.matchStatus ?? " ") === marker)?.label;
	const chars = (markers: string) => Array.from(markers);

	const openNames = new Map<string, string | undefined>();
	const addOpen = (marker: string) => {
		if (!openNames.has(marker)) openNames.set(marker, marker === " " ? columnName(marker) ?? "Unchecked" : columnName(marker));
	};
	for (const marker of getOrderedStatusMarkers(settings.statusMarkerOrder)) addOpen(marker);
	for (const column of statusColumns) addOpen(column.matchStatus ?? " ");
	for (const marker of knownMarkers) addOpen(marker);

	const roled: StatusChoice[] = [
		...(settings.replaceArchiveTagWithStatus
			? chars(settings.archiveStatusMarkers).map((marker) => ({ marker, name: "Archived", role: "archive" as const }))
			: []),
		...chars(settings.ignoredStatusMarkers).map((marker) => ({ marker, name: "Ignored", role: "ignored" as const })),
		...chars(settings.doneStatusMarkers).map((marker) => ({ marker, name: settings.doneColumnName || "Done", role: "done" as const })),
		...chars(settings.cancelledStatusMarkers).map((marker) => ({ marker, name: "Cancelled", role: "cancelled" as const })),
		...[...openNames].map(([marker, name]) => ({ marker, name, role: "open" as const })),
	];

	const seen = new Set<string>();
	const unique = roled.filter((choice) => {
		if (seen.has(choice.marker) || getStatusRole(choice.marker, settings) !== choice.role) return false;
		seen.add(choice.marker);
		return true;
	});

	const open = unique.filter((choice) => choice.role === "open")
		.sort((a, b) => compareStatusMarkerValues(a.marker, b.marker, settings.statusMarkerOrder));
	const closed = [
		...unique.filter((choice) => choice.role === "done"),
		...unique.filter((choice) => choice.role === "cancelled"),
	];
	const hidden = [
		...unique.filter((choice) => choice.role === "archive"),
		...unique.filter((choice) => choice.role === "ignored"),
	];
	return ([
		{ kind: "open", choices: open },
		{ kind: "closed", choices: closed },
		{ kind: "hidden", choices: hidden },
	] satisfies StatusChoiceSection[]).filter((section) => section.choices.length > 0);
}
