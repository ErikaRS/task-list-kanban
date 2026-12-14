import { parseFrontmatter } from "../frontmatter";
import { isValidNonNumericTag } from "./tags";

export const EMPTY_NOTE_TAGS: ReadonlySet<string> = new Set();

/**
 * Reads note-level tags from a Markdown file's YAML frontmatter `tags` (and
 * legacy `tag`) property, matching Obsidian's rules: YAML lists or strings
 * split on commas/whitespace, optional leading `#` dropped, invalid or
 * numeric-only values ignored, deduplicated case-insensitively. Malformed,
 * missing, or unclosed frontmatter returns an empty set with no error.
 */
export function getNoteTagsFromContents(contents: string): ReadonlySet<string> {
	const { data, closed } = parseFrontmatter(contents, {
		requireClosingDelimiter: true,
		tolerateMalformedYaml: true,
	});
	if (!closed) return EMPTY_NOTE_TAGS;

	const result = new Set<string>();
	const seenLower = new Set<string>();
	const addCandidate = (raw: string) => {
		const cleaned = raw.trim().replace(/^#/, "");
		if (!cleaned || !isValidNonNumericTag(cleaned)) return;
		const key = cleaned.toLowerCase();
		if (seenLower.has(key)) return;
		seenLower.add(key);
		result.add(cleaned);
	};

	for (const [key, value] of Object.entries(data)) {
		const lowerKey = key.toLowerCase();
		if (lowerKey !== "tags" && lowerKey !== "tag") continue;

		if (Array.isArray(value)) {
			for (const entry of value) {
				if (typeof entry === "string") {
					addCandidate(entry);
				}
			}
		} else if (typeof value === "string") {
			for (const token of value.split(/[\s,]+/u)) {
				if (token) addCandidate(token);
			}
		}
	}

	return result;
}

/** Finds the note tag matching `tag` case-insensitively, preserving its note casing. */
export function findMatchingNoteTag(
	noteTags: ReadonlySet<string>,
	tag: string,
): string | undefined {
	if (noteTags.size === 0) return undefined;
	if (noteTags.has(tag)) return tag;
	const target = tag.toLowerCase();
	for (const noteTag of noteTags) {
		if (noteTag.toLowerCase() === target) return noteTag;
	}
	return undefined;
}

export interface OptOutMarkerMatch {
	start: number;
	end: number;
}

/**
 * Matches `-#tag` opt-out markers (SPEC 0067) using the same left/right token
 * boundaries as `text_literals.ts`, matched case-insensitively.
 */
export function findOptOutMarkerMatches(content: string, tag: string): OptOutMarkerMatch[] {
	const trimmed = tag.trim().replace(/^#/, "");
	if (!trimmed) return [];
	const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
	const expression = new RegExp(`(?<![^\\s(\\["'])-#${escaped}(?![\\p{L}\\p{N}_/@-])`, "giu");
	return Array.from(content.matchAll(expression), (match) => ({
		start: match.index,
		end: match.index + match[0].length,
	}));
}

export function hasOptOutMarker(content: string, tag: string): boolean {
	return findOptOutMarkerMatches(content, tag).length > 0;
}

/**
 * Removes `-#tag` markers for every tag in `tags` from a task content string
 * (or raw task line, keeping its list/checkbox prefix untouched).
 */
export function removeOptOutMarkers(lineOrContent: string, tags: readonly string[]): string {
	if (tags.length === 0) return lineOrContent;
	const prefix = lineOrContent.match(/^(\s*[-*+]\s+\[[^[\]]*\]\s)/u)?.[0] ?? "";
	let next = lineOrContent.slice(prefix.length);
	for (const tag of tags) {
		const matches = findOptOutMarkerMatches(next, tag);
		for (let i = matches.length - 1; i >= 0; i -= 1) {
			const { start, end } = matches[i]!;
			next = removeSpanCleanly(next, start, end);
		}
	}
	return prefix + next;
}

/**
 * Strips active opt-out markers (`-#tag` where `tag` is in `noteTags`,
 * case-insensitively) from a task's displayed content.
 */
export function stripActiveOptOutMarkersFromContent(
	content: string,
	noteTags: ReadonlySet<string>,
): string {
	if (noteTags.size === 0) return content;
	let next = content;
	for (const noteTag of noteTags) {
		const matches = findOptOutMarkerMatches(next, noteTag);
		for (let i = matches.length - 1; i >= 0; i -= 1) {
			const { start, end } = matches[i]!;
			next = removeSpanCleanly(next, start, end);
		}
	}
	return next.replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Computes a task's effective tags: its line tags plus uncancelled note tags,
 * deduplicated case-insensitively (line tags keep priority for casing/order).
 */
export function computeEffectiveTags(
	content: string,
	lineTags: ReadonlySet<string>,
	noteTags: ReadonlySet<string>,
): {
	effectiveTags: Set<string>;
	cancelledNoteTags: Set<string>;
} {
	const effectiveTags = new Set<string>(lineTags);
	const cancelledNoteTags = new Set<string>();
	if (noteTags.size === 0) {
		return { effectiveTags, cancelledNoteTags };
	}

	const seenLower = new Set<string>();
	for (const tag of lineTags) {
		seenLower.add(tag.toLowerCase());
	}

	for (const noteTag of noteTags) {
		if (hasOptOutMarker(content, noteTag)) {
			cancelledNoteTags.add(noteTag);
			continue;
		}
		const key = noteTag.toLowerCase();
		if (!seenLower.has(key)) {
			seenLower.add(key);
			effectiveTags.add(noteTag);
		}
	}

	return { effectiveTags, cancelledNoteTags };
}

function removeSpanCleanly(value: string, start: number, end: number): string {
	if (/\s/u.test(value[end] ?? "")) {
		return value.slice(0, start) + value.slice(end + 1);
	}
	if (/\s/u.test(value[start - 1] ?? "")) {
		return value.slice(0, start - 1) + value.slice(end);
	}
	return value.slice(0, start) + value.slice(end);
}
