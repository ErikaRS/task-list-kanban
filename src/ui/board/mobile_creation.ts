import type { HeadingDestination } from "../../parsing/headings";
import type { Writable } from "svelte/store";
import type { NewTaskTarget, TaskActions } from "../tasks/actions";
import type { GroupProperty, NewTaskColumn } from "../tasks/task_line_builder";
import type { EditablePropertyValues, PropertySchemaOption } from "../../parsing/properties";
export const MOBILE_CREATION = Symbol("mobile-task-creation");
export interface MobileCreationSession {
	readonly id: symbol;
	column: NewTaskColumn;
	context: string;
	file: NewTaskTarget | null;
	fixedFile: boolean;
	additionalTags: string[];
	groupProperty: GroupProperty | null;
	additionalText?: string[];
	headingDestination?: HeadingDestination;
	propertySchemaOption: PropertySchemaOption;
	taskActions: TaskActions;
}
export type MobileCreationStore = Writable<MobileCreationSession | null>;

/** Capture the tapped cell; later filtering/regrouping must not retarget a draft. */
export function captureMobileCreation(session: Omit<MobileCreationSession, "id">): MobileCreationSession {
	return {
		...session,
		id: Symbol("creation-session"),
		additionalTags: [...session.additionalTags],
		additionalText: [...(session.additionalText ?? [])],
		headingDestination: session.headingDestination ? structuredClone(session.headingDestination) : undefined,
		groupProperty: session.groupProperty ? { ...session.groupProperty } : null,
	};
}

export async function saveMobileCreation(
	session: MobileCreationSession,
	content: string,
	values: Partial<EditablePropertyValues>,
): Promise<void> {
	if (!session.file) throw new Error("Choose a destination file before creating the task.");
	if (!content.trim()) throw new Error("Enter some task text before creating the task.");
	if (session.headingDestination) await session.taskActions.createTask(session.file, content, session.column, session.additionalTags, values, session.groupProperty, session.additionalText, session.headingDestination);
	else await session.taskActions.createTask(session.file, content, session.column, session.additionalTags, values, session.groupProperty, session.additionalText);
}
