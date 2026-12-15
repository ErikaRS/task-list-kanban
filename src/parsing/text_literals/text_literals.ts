import { escapeRegExp } from "../properties/value_parsers";

export interface TextLiteralMatch {
	start: number;
	end: number;
}

/** Matches a standalone token bounded by whitespace/delimiters on the left and non-identifier characters on the right. */
export function createTokenBoundaryRegex(token: string, flags: string): RegExp {
	return new RegExp(`(?<![^\\s(\\["'])${escapeRegExp(token)}(?![\\p{L}\\p{N}_/@-])`, flags);
}

export function removeSpanCleanly(value: string, start: number, end: number): string {
	if (/\s/u.test(value[end] ?? "")) {
		return value.slice(0, start) + value.slice(end + 1);
	}
	if (/\s/u.test(value[start - 1] ?? "")) {
		return value.slice(0, start - 1) + value.slice(end);
	}
	return value.slice(0, start) + value.slice(end);
}

/** Keep checkbox markers and list indentation outside the editable content. */
export function editTaskLineContent(line: string, edit: (content: string) => string): string {
	const prefix = line.match(/^(\s*[-*+]\s+\[[^[\]]*\]\s)/u)?.[0] ?? "";
	return prefix + edit(line.slice(prefix.length));
}

export function validateTextLiteral(literal: string, existing: string[] = []): string | null {
	if (/[\r\n]/u.test(literal)) return "Text cannot contain a line break.";
	const trimmed = literal.trim();
	if (!trimmed) return "Text cannot be empty.";
	if (trimmed.startsWith("#")) return "Use Tags for text beginning with #.";
	if (existing.some((value) => value.trim() === trimmed)) {
		return "This text is already in the list.";
	}
	return null;
}

export function createTextLiteralMatcher(literal: string): (content: string) => TextLiteralMatch[] {
	const trimmed = literal.trim();
	if (!trimmed) return () => [];
	// The negative lookbehind also allows the start of content, where there
	// is no preceding character. Continuation characters cannot end a token.
	const boundaryExpression = createTokenBoundaryRegex(trimmed, "gu");
	return (content) => Array.from(content.matchAll(boundaryExpression), (match) => ({
		start: match.index,
		end: match.index + match[0].length,
	}));
}

export function findTextLiteralMatches(content: string, literal: string): TextLiteralMatch[] {
	return createTextLiteralMatcher(literal)(content);
}

export function addTextLiteral(line: string, literal: string): string {
	if (!literal.trim()) return line;
	return editTaskLineContent(line, (content) => {
		if (findTextLiteralMatches(content, literal).length) return content;
		const block = content.match(/(\s\^[a-zA-Z0-9-]+\s*)$/u);
		const trimmedContent = content.trimEnd();
		return block?.index !== undefined
			? `${content.slice(0, block.index).trimEnd()} ${literal.trim()}${block[0]}`
			: `${trimmedContent}${trimmedContent ? " " : ""}${literal.trim()}`;
	});
}

export function removeTextLiteral(line: string, literal: string): string {
	return replaceTextLiteral(line, literal, null);
}

export function replaceTextLiteral(line: string, oldLiteral: string, newLiteral: string | null): string {
	return editTaskLineContent(line, (content) => {
		const matches = findTextLiteralMatches(content, oldLiteral);
		if (!matches.length) return newLiteral ? addTextLiteral(content, newLiteral) : content;
		let next = content;
		for (let i = matches.length - 1; i >= 0; i -= 1) {
			const { start, end } = matches[i]!;
			next = i === 0 && newLiteral
				? next.slice(0, start) + newLiteral.trim() + next.slice(end)
				: removeSpanCleanly(next, start, end);
		}
		return next;
	});
}
