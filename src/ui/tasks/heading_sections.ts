import { formatHeading, sameHeading, type HeadingTarget } from "../../parsing/headings";
import { parseMarkdownSource } from "./markdown_source";

/** Insert a complete root block into an exact flat section, or the file preamble. */
export function insertIntoHeading(contents: string, block: string, heading: HeadingTarget | null, top = false): string {
	const eol = contents.match(/\r\n|\n|\r/)?.[0] ?? "\n";
	const headings = parseMarkdownSource(contents).filter(source => source.heading !== undefined);
	const target = heading ? headings.find(source => sameHeading(source.heading, heading)) : undefined;
	if (heading && !target) {
		const headingText = /[\r\n]/.test(heading.text)
			? `${heading.text.replace(/\r\n|\n|\r/g, eol)}${eol}${heading.level === 1 ? "=" : "-"}`
			: formatHeading(heading);
		const prefix = contents && !/(?:\r\n|\n|\r){2}$/.test(contents) ? (/[\r\n]$/.test(contents) ? eol : eol + eol) : "";
		const withHeading = contents + prefix + headingText + eol;
		if (!parseMarkdownSource(withHeading).some(source => source.heading && sameHeading(source.heading, heading) && source.start >= contents.length)) {
			throw new Error("Cannot create this header safely. Check the destination Markdown for unclosed code fences or frontmatter.");
		}
		return insertIntoHeading(withHeading, block, heading, top);
	}
	let start = target?.end ?? (contents.startsWith("\uFEFF") ? 1 : 0);
	if (!target && /^\uFEFF?---[ \t]*(?:\r\n|\n|\r)/.test(contents)) {
		const close = /(?:\r\n|\n|\r)(?:---|\.\.\.)[ \t]*(?=\r\n|\n|\r|$)/g;
		const match = close.exec(contents);
		if (!match) throw new Error("Cannot insert into unclosed frontmatter.");
		start = match.index + match[0].length;
	}
	const nextHeading = headings.find(source => source.start > (target?.start ?? -1));
	const end = nextHeading?.start ?? contents.length;
	// Keep existing blank separation in the destination and avoid inheriting child context.
	let offset = top ? start : end;
	if (top) {
		const blank = /^(?:[ \t]*(?:\r\n|\n|\r))*/.exec(contents.slice(start, end))?.[0] ?? "";
		offset += blank.length;
	} else {
		const trailing = /(?:[ \t]*(?:\r\n|\n|\r))*$/.exec(contents.slice(start, end))?.[0] ?? "";
		offset -= trailing.length;
		// Keep the existing line terminator attached to its original content.
		offset += trailing.match(/^[ \t]*(?:\r\n|\n|\r)/)?.[0].length ?? 0;
	}
	const before = contents.slice(0, offset);
	const after = contents.slice(offset);
	const body = block.replace(/\r\n|\n|\r/g, eol);
	const prefix = before && !/(?:\r\n|\n|\r){2}$/.test(before) ? (/[\r\n]$/.test(before) ? eol : eol + eol) : "";
	const suffix = after ? (after.startsWith(eol) ? eol : eol + eol) : (/[\r\n]$/.test(contents) ? eol : "");
	const next = before + prefix + body + suffix + after;
	const inserted = parseMarkdownSource(next).find(source => source.listPrefix && source.start === before.length + prefix.length);
	if (!inserted || !sameHeading(inserted.sectionHeading, heading)) throw new Error("Cannot insert into this section safely. Check the destination Markdown.");
	return next;
}
