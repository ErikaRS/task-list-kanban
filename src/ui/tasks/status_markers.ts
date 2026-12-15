import type { Brand } from "src/brand";

/**
 * A string containing characters that mark tasks as completed.
 * Each character represents a valid checkbox status that indicates completion.
 */
export type DoneStatusMarkers = Brand<string, "DoneStatusMarkers">;

/**
 * Default characters that mark a task as done in checkbox notation.
 *
 * - 'x': Standard lowercase completion marker (e.g., `- [x] Task`)
 * - 'X': Standard uppercase completion marker (e.g., `- [X] Task`)
 *
 * These characters are recognized as "done" status when parsing task checkboxes.
 * Users can customize this via settings to include additional Unicode characters
 * like emoji (✓, ✅, 👍) or other symbols.
 *
 * @example
 * ```typescript
 * // These would all be considered "done" with default markers:
 * "- [x] Completed task"
 * "- [X] Another completed task"
 *
 * // These would NOT be considered done:
 * "- [ ] Incomplete task"
 * "- [?] Unknown status"
 * ```
 */
export const DEFAULT_DONE_STATUS_MARKERS: DoneStatusMarkers = "xX" as DoneStatusMarkers;

/**
 * A string containing characters that mark tasks as non-tasks (ignored).
 * Each character represents a checkbox status that should be completely ignored by the kanban.
 */
export type IgnoredStatusMarkers = Brand<string, "IgnoredStatusMarkers">;

/**
 * Default characters that mark a task as ignored/non-task in checkbox notation.
 *
 * By default, no tasks are ignored (empty string). Users can customize this via
 * settings to include characters like '-', '~', or emoji that should be ignored.
 *
 * These characters are recognized as "ignored" status when parsing task checkboxes.
 * Tasks with these markers are not processed as kanban tasks at all.
 *
 * @example
 * ```typescript
 * // With default settings, all these would be processed normally:
 * "- [ ] Regular task"
 * "- [x] Completed task"
 * "- [-] This would also be processed"
 *
 * // If configured with ignored markers like "-~":
 * "- [-] Cancelled task"    // ignored
 * "- [~] Irrelevant task"   // ignored
 * "- [ ] Regular task"      // processed normally
 * ```
 */
export const DEFAULT_IGNORED_STATUS_MARKERS: IgnoredStatusMarkers = "" as IgnoredStatusMarkers;

/**
 * A string containing characters that mark tasks as cancelled.
 * Each character represents a checkbox status that indicates a cancelled task.
 */
export type CancelledStatusMarkers = Brand<string, "CancelledStatusMarkers">;

/**
 * Default character that marks a task as cancelled in checkbox notation.
 *
 * - '-': Standard cancellation marker (e.g., `- [-] Cancelled task`)
 */
export const DEFAULT_CANCELLED_STATUS_MARKERS: CancelledStatusMarkers = "-" as CancelledStatusMarkers;

/**
 * Common validation logic for status marker strings.
 *
 * Valid markers must:
 * - Be single Unicode code points (properly handles emoji and accented characters)
 * - Not contain whitespace, newlines, or control characters
 * - Not contain duplicates
 *
 * @param markers - The string to validate
 * @returns Array of validation errors, empty if valid
 */
function validateStatusMarkers(markers: string): string[] {
	const errors: string[] = [];
	const chars = Array.from(markers);
	const seen = new Set<string>();

	for (let i = 0; i < chars.length; i++) {
		const char = chars[i];
		if (!char) continue;

		// Check for duplicates
		if (seen.has(char)) {
			errors.push(`Duplicate marker '${char}' at position ${i + 1}`);
			continue;
		}
		seen.add(char);

		// Check for whitespace
		if (/\s/.test(char)) {
			errors.push(`Marker at position ${i + 1} is whitespace`);
		}

		// Check for control characters
		if (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) {
			errors.push(`Marker at position ${i + 1} is a control character`);
		}
	}

	return errors;
}

/**
 * Validates a status markers string with configurable empty-string handling.
 *
 * @param markers - The string to validate
 * @param label - Human-readable label for error messages (e.g., "Done", "Cancelled")
 * @param allowEmpty - Whether an empty string is valid
 * @returns Array of validation errors, empty if valid
 */
function validateTypedStatusMarkers(markers: string, label: string, allowEmpty: boolean): string[] {
	if (!markers || markers.length === 0) {
		return allowEmpty ? [] : [`${label} status markers cannot be empty`];
	}
	return validateStatusMarkers(markers);
}

export function validateDoneStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Done", false);
}

export function createDoneStatusMarkers(markers: string): DoneStatusMarkers {
	const errors = validateDoneStatusMarkers(markers);
	if (errors.length > 0) {
		throw new Error(`Invalid done status markers: ${errors.join(", ")}`);
	}
	return markers as DoneStatusMarkers;
}

export function validateIgnoredStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Ignored", true);
}

export function validateArchiveStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Archive", false);
}

export function createIgnoredStatusMarkers(markers: string): IgnoredStatusMarkers {
	const errors = validateIgnoredStatusMarkers(markers);
	if (errors.length > 0) {
		throw new Error(`Invalid ignored status markers: ${errors.join(", ")}`);
	}
	return markers as IgnoredStatusMarkers;
}

export function validateCancelledStatusMarkers(markers: string): string[] {
	return validateTypedStatusMarkers(markers, "Cancelled", false);
}

export function validateStatusMarkerOrder(markers: string): string[] {
	const errors: string[] = [];
	const chars = Array.from(markers);
	const seen = new Set<string>();

	for (let i = 0; i < chars.length; i++) {
		const char = chars[i]!;
		if (char !== " " && /\s/.test(char)) {
			errors.push(`Marker at position ${i + 1} is whitespace`);
		}
		if (seen.has(char)) {
			errors.push(`Duplicate marker '${char}' at position ${i + 1}`);
		}
		seen.add(char);
	}

	return errors;
}

export function createCancelledStatusMarkers(markers: string): CancelledStatusMarkers {
	const errors = validateCancelledStatusMarkers(markers);
	if (errors.length > 0) {
		throw new Error(`Invalid cancelled status markers: ${errors.join(", ")}`);
	}
	return markers as CancelledStatusMarkers;
}
