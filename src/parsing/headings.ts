/** Exact source identity; never a tag or a rendered-text slug. */
export interface HeadingTarget {
	level: 1 | 2 | 3 | 4 | 5 | 6;
	text: string;
}

function hasControlCharacters(value: string, allowLines = false): boolean {
	return [...value].some(char => {
		const code = char.charCodeAt(0);
		return code === 127 || (code < 32 && code !== 9 && !(allowLines && (code === 10 || code === 13)));
	});
}

export function isHeadingTarget(value: unknown): value is HeadingTarget {
	if (!value || typeof value !== "object") return false;
	const h = value as Partial<HeadingTarget>;
	return Number.isInteger(h.level) && h.level! >= 1 && h.level! <= 6
		&& typeof h.text === "string" && !!h.text.trim() && !hasControlCharacters(h.text, true);
}

export function sameHeading(a: HeadingTarget | null | undefined, b: HeadingTarget | null | undefined): boolean {
	return a == null || b == null ? a == null && b == null : a.level === b.level && a.text === b.text;
}

export function formatHeading(h: HeadingTarget): string {
	return `${"#".repeat(h.level)} ${h.text}`;
}

export function parseHeadingSelector(value: string): HeadingTarget | null {
	if (hasControlCharacters(value)) return null;
	const match = /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(value.trim());
	if (!match) return null;
	const text = match[2]!.replace(/[ \t]+#+[ \t]*$/, "").trim();
	return text ? { level: match[1]!.length as HeadingTarget["level"], text } : null;
}

export interface HeadingDestination {
	filePath: string;
	/** null means the file preamble; undefined is used separately for any section. */
	heading: HeadingTarget | null;
}

export function headingDestinationKey(filePath: string, heading: HeadingTarget | null): string {
	return JSON.stringify([filePath, heading?.level ?? null, heading?.text ?? null]);
}

export function parseHeadingDestination(value: unknown): HeadingDestination | null {
	if (typeof value !== "string") return null;
	try {
		const parsed: unknown = JSON.parse(value);
		if (!Array.isArray(parsed) || parsed.length !== 3) return null;
		const [filePath, level, text] = parsed as unknown[];
		if (typeof filePath !== "string") return null;
		const heading = level === null && text === null ? null : { level, text };
		return heading === null || isHeadingTarget(heading) ? { filePath, heading } : null;
	} catch { return null; }
}
