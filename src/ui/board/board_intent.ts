/**
 * Board intent (SPEC 0068): blank or whitespace-only text means "no intent",
 * so callers store `undefined` and the override (and banner) go away.
 * Non-blank text is kept as typed so a trailing space survives mid-typing.
 */
export function normalizeBoardIntent(value: string | undefined): string | undefined {
	return value === undefined || value.trim() === "" ? undefined : value;
}
