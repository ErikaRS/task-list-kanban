import { parse } from "yaml";

export const FRONTMATTER_DELIMITER = "---";

export interface ParsedFrontmatter {
	data: Record<string, unknown>;
	content: string;
	closed: boolean;
}

export interface ParseFrontmatterOptions {
	requireClosingDelimiter?: boolean;
	tolerateMalformedYaml?: boolean;
}

/**
 * Extracts a leading YAML frontmatter block (`---` ... `---`) and the body
 * after it. Supports LF and CRLF line endings and an optional leading UTF-8
 * BOM.
 */
export function parseFrontmatter(
	data: string,
	{
		requireClosingDelimiter = false,
		tolerateMalformedYaml = false,
	}: ParseFrontmatterOptions = {},
): ParsedFrontmatter {
	const source = data.startsWith("\uFEFF") ? data.slice(1) : data;
	const openMatch = /^---[ \t]*(?:\r?\n|$)/.exec(source);
	if (!openMatch) {
		return { data: {}, content: data, closed: false };
	}

	if (!openMatch[0].includes("\n")) {
		return { data: {}, content: requireClosingDelimiter ? data : "", closed: false };
	}

	const rest = source.slice(openMatch[0].length);
	const closeMatch = /(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/.exec(rest);
	if (!closeMatch) {
		if (requireClosingDelimiter) {
			return { data: {}, content: data, closed: false };
		}
		return {
			data: parseYamlRecord(rest, tolerateMalformedYaml),
			content: "",
			closed: false,
		};
	}

	const rawFrontmatter = rest.slice(0, closeMatch.index);
	const content = rest.slice(closeMatch.index + closeMatch[0].length);
	return {
		data: parseYamlRecord(rawFrontmatter, tolerateMalformedYaml),
		content,
		closed: true,
	};
}

function parseYamlRecord(
	rawFrontmatter: string,
	tolerateMalformedYaml: boolean,
): Record<string, unknown> {
	if (rawFrontmatter.trim() === "") {
		return {};
	}
	try {
		const parsed: unknown = parse(rawFrontmatter);
		return isRecord(parsed) ? parsed : {};
	} catch (error) {
		if (tolerateMalformedYaml) {
			return {};
		}
		throw error;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
