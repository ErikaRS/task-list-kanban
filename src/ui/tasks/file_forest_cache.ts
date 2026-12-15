import { EMPTY_NOTE_TAGS, getNoteTagsFromContents } from "../../parsing/tags/note_tags";
import { createEmptyTaskForest, hasTaskLikeLine, parseTaskForest, type TaskForest } from "./task_tree";

export interface ParsedFileEntry {
	readonly forest: TaskForest;
	readonly noteTags: ReadonlySet<string>;
}

export interface FileTaskForestCache {
	/**
	 * Returns the board-independent `TaskForest` and frontmatter `noteTags` for
	 * `(path, contents)`. Repeated calls for the same path whose contents hash
	 * to the same fingerprint return the cached entry without running
	 * `fromMarkdown` or frontmatter parsing.
	 */
	get(path: string, contents: string): ParsedFileEntry;
	invalidate(path: string): void;
	clear(): void;
	readonly size: number;
}

const DEFAULT_MAX_CACHED_FILES = 1000;

/**
 * Computes a fast 128-bit content fingerprint (length + four independent
 * 32-bit mixing lanes) so the cache detects any content edit without retaining
 * full Markdown file strings in heap memory or relying on filesystem mtime
 * granularity.
 */
function contentFingerprint(contents: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0xdeadbeef;
	let h3 = 0x41c6ce57;
	let h4 = 0x9e3779b9;
	for (let i = 0; i < contents.length; i += 1) {
		const code = contents.charCodeAt(i);
		h1 = Math.imul(h1 ^ code, 0x01000193);
		h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
		h3 = Math.imul((h3 ^ code) + (h1 >>> 16), 0xc2b2ae35);
		h4 = Math.imul(h4 ^ (code + (i >>> 1)), 0x27d4eb2d);
	}
	h1 ^= h2 >>> 15;
	h2 ^= h3 >>> 13;
	h3 ^= h4 >>> 16;
	h4 ^= h1 >>> 14;
	return `${contents.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}:${(h3 >>> 0).toString(16)}:${(h4 >>> 0).toString(16)}`;
}

/**
 * Bounded LRU cache of per-file board-independent `TaskForest` and frontmatter
 * `noteTags`, shared across live boards, embedded boards, dashboard stats, and
 * archive readers so each Markdown file is AST-parsed once per content version.
 */
export function createFileTaskForestCache(maxEntries = DEFAULT_MAX_CACHED_FILES): FileTaskForestCache {
	const entries = new Map<string, { fingerprint: string; entry: ParsedFileEntry }>();

	return {
		get(path, contents) {
			const fingerprint = contentFingerprint(contents);
			const cached = entries.get(path);
			if (cached && cached.fingerprint === fingerprint) {
				// Refresh LRU recency.
				entries.delete(path);
				entries.set(path, cached);
				return cached.entry;
			}

			let entry: ParsedFileEntry;
			if (!hasTaskLikeLine(contents)) {
				entry = { forest: createEmptyTaskForest(path), noteTags: EMPTY_NOTE_TAGS };
			} else {
				const forest = parseTaskForest(contents, path);
				const noteTags = forest.tasks.length > 0
					? getNoteTagsFromContents(contents)
					: EMPTY_NOTE_TAGS;
				entry = { forest, noteTags };
			}

			entries.delete(path);
			entries.set(path, { fingerprint, entry });
			while (entries.size > maxEntries) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) break;
				entries.delete(oldest);
			}
			return entry;
		},

		invalidate(path) {
			entries.delete(path);
		},

		clear() {
			entries.clear();
		},

		get size() {
			return entries.size;
		},
	};
}
