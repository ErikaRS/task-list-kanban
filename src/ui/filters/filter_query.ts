import { parseDateOnly, parseNumber } from "../../parsing/properties/value_parsers";
import type { TaskProperty, TaskPropertyMap } from "../../parsing/properties/property_schema";
import { getPropertyByKey, normalizePropertyKey } from "../../parsing/properties/normalization";
import { NONE_PRIORITY_WEIGHT, TASKS_PRIORITY_OPTIONS } from "../../parsing/properties/tasks_schema";
import { getTagsFromContent } from "../../parsing/tags/tags";
import { getSourceNodeText } from "../tasks/source_block";
import { flattenTreeItems, type TreeItem } from "../tasks/task_tree";
import type {
	DateFilterCondition,
	DateFilterOperator,
} from "../settings/settings_store";
import {
	DATE_FILTER_OPERATORS,
	TODAY_FILTER_VALUE,
	matchesOperator,
	taskMatchesDateConditions,
} from "./date_filter";

/**
 * Parsed form of the unified filter query (SPEC 0029 + limited CNF + SPEC 0047).
 * Clauses AND together; atoms inside a clause OR together.
 */
export interface FilterQuery {
	clauses: FilterClause[];
}

export type FilterAtom =
	| { kind: "content" | "tag" | "file"; value: string; negative: boolean }
	| { kind: "date"; condition: DateFilterCondition; negative: false }
	| { kind: "property"; key: string; match: PropertyMatch; negative: boolean };

/** How a `key::…` atom (SPEC 0047) tests a task property. */
export type PropertyMatch =
	| { type: "present" }
	| { type: "any-of"; values: string[] }
	| { type: "compare"; operator: DateFilterOperator; value: string };

export interface FilterClause {
	atoms: FilterAtom[];
	// Explicit parentheses prevent file alternatives from merging with
	// ungrouped positive file tokens elsewhere in the query.
	explicit?: boolean;
}

export interface FilterQueryResult {
	query: FilterQuery;
	error?: string;
}

export interface FilterableTask {
	content: string;
	path: string;
	tags: ReadonlySet<string>;
	properties: TaskPropertyMap;
	// The nested subtask/note rows and continuation lines the card's scope
	// lets filters search (SPEC 0069): its whole subtree when nested tasks
	// are subtasks, none otherwise. Content and tag matching search these
	// along with the task's own line; the card matches if any of them
	// satisfies each token.
	searchedSourceChildren?: readonly TreeItem[];
	searchedContinuation?: string;
}

// Two-character operators must be tried before their one-character prefixes.
const OPERATORS_BY_TEXT: ReadonlyArray<[string, DateFilterOperator]> = [...DATE_FILTER_OPERATORS]
	.sort((a, b) => b.symbol.length - a.symbol.length)
	.map(({ symbol, value }) => [symbol, value]);

export const TEXT_BY_OPERATOR = Object.fromEntries(
	DATE_FILTER_OPERATORS.map(({ value, symbol }) => [value, symbol]),
) as Record<DateFilterOperator, string>;

const PRIORITY_RANKS: ReadonlyMap<string, number> = new Map([
	...TASKS_PRIORITY_OPTIONS.map((option): [string, number] => [option.value, option.weight]),
	// The Tasks plugin's "normal": what a task without a priority has.
	["none", NONE_PRIORITY_WEIGHT],
]);

const STATUS_VALUE_ALIASES: ReadonlyMap<string, string> = new Map([["todo", " "]]);

export function emptyFilterQuery(): FilterQuery {
	return { clauses: [] };
}

export function isEmptyFilterQuery(query: FilterQuery): boolean {
	return query.clauses.length === 0;
}

interface TokenSegment {
	text: string;
	quoted: boolean;
}

/**
 * Splits a single token into alternating unquoted/quoted segments. A `"`
 * opens a quoted region running to the next `"` (or end of input). There is
 * no escape syntax, so a literal `"` is not expressible.
 */
function splitTokenSegments(text: string): TokenSegment[] {
	const segments: TokenSegment[] = [];
	let current = "";
	let quoted = false;

	const endSegment = () => {
		if (current !== "" || quoted) {
			segments.push({ text: current, quoted });
		}
		current = "";
	};

	for (const char of text) {
		if (char === '"') {
			endSegment();
			quoted = !quoted;
		} else {
			current += char;
		}
	}
	endSegment();
	return segments;
}

function segmentsText(segments: TokenSegment[]): string {
	return segments.map((segment) => segment.text).join("");
}

function rawTokens(text: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let quoted = false;
	for (const char of text) {
		if (char === '"') quoted = !quoted;
		if (!quoted && /\s/.test(char)) {
			if (current) tokens.push(current);
			current = "";
		} else {
			current += char;
		}
	}
	if (current) tokens.push(current);
	return tokens;
}

function hasUnquotedParenthesis(text: string): boolean {
	let quoted = false;
	for (const char of text) {
		if (char === '"') quoted = !quoted;
		else if (!quoted && (char === "(" || char === ")")) return true;
	}
	return false;
}

function groupHasOr(tokens: string[], start: number): boolean {
	for (let i = start; i < tokens.length; i++) {
		const token = tokens[i]!;
		if (token === "OR" || token === "OR)") return true;
		if (token.endsWith(")")) return false;
	}
	return false;
}

function parseDateToken(
	property: string,
	rest: string,
): DateFilterCondition | null {
	const operatorEntry = OPERATORS_BY_TEXT.find(([text]) =>
		rest.startsWith(text),
	);
	if (!operatorEntry) {
		return null;
	}

	const rawValue = rest.slice(operatorEntry[0].length);
	// `today` / `$today` in any case canonicalizes to $TODAY.
	if (/^\$?today$/i.test(rawValue)) {
		return { property, operator: operatorEntry[1], value: TODAY_FILTER_VALUE };
	}
	if (parseDateOnly(rawValue)) {
		return { property, operator: operatorEntry[1], value: rawValue };
	}
	return null;
}

/**
 * Parses a `key::value-spec` token (SPEC 0047), without any leading `-`.
 * Returns null when the token is not shaped like a property token, so the
 * caller falls back to the other atom kinds.
 */
function parsePropertyToken(
	segments: TokenSegment[],
	dateKeys: string[],
): { atom?: Omit<Extract<FilterAtom, { kind: "property" }>, "negative">; error?: string } | null {
	const first = segments[0];
	if (!first || first.quoted) return null;
	const keyMatch = /^([A-Za-z0-9_-]+)::/.exec(first.text);
	if (!keyMatch) return null;
	const key = keyMatch[1]!;
	const pieces: TokenSegment[] = [
		{ text: first.text.slice(keyMatch[0].length), quoted: false },
		...segments.slice(1),
	].filter((piece) => piece.text !== "" || piece.quoted);
	const lowerKey = key.toLowerCase();
	const isDateKey = dateKeys.some((dateKey) => dateKey.toLowerCase() === lowerKey);

	if (pieces.length === 0) return { error: `Add a value after ${key}::.` };

	const head = pieces[0]!;
	if (pieces.length === 1 && !head.quoted && head.text === "*") {
		return { atom: { kind: "property", key, match: { type: "present" } } };
	}
	if (isDateKey) {
		return { error: `${key}:: only checks whether the date exists (${key}::*). Compare dates with ${key}:=, ${key}:< or ${key}:>.` };
	}

	const operatorEntry = head.quoted
		? undefined
		: OPERATORS_BY_TEXT.find(([op]) => head.text.startsWith(op));
	if (operatorEntry) {
		const value = head.text.slice(operatorEntry[0].length) + segmentsText(pieces.slice(1));
		if (value === "") return { error: `Add a value to compare ${key} with.` };
		if (lowerKey === "status") return { error: "Status can't be compared. Use status::x to match a marker." };
		if (lowerKey === "priority") {
			if (!PRIORITY_RANKS.has(value.toLowerCase())) {
				return { error: "Compare priority with highest, high, medium, none, low or lowest." };
			}
		} else if (parseNumber(value) === null) {
			return { error: `Only numbers can be compared. ${key}::${operatorEntry[0]}${value} is not a number.` };
		}
		return { atom: { kind: "property", key, match: { type: "compare", operator: operatorEntry[1], value } } };
	}

	// Commas outside quotes separate "any of" values; empty entries drop.
	const values: string[] = [""];
	for (const piece of pieces) {
		if (piece.quoted) {
			values[values.length - 1] += piece.text;
			continue;
		}
		const parts = piece.text.split(",");
		values[values.length - 1] += parts[0]!;
		values.push(...parts.slice(1));
	}
	const nonEmpty = values.filter((value) => value !== "");
	if (nonEmpty.length === 0) return { error: `Add a value after ${key}::.` };
	return { atom: { kind: "property", key, match: { type: "any-of", values: nonEmpty } } };
}

function parseSignedAtom(raw: string, dateKeys: string[]): { atoms?: FilterAtom[]; error?: string } {
	const negative = raw.startsWith("-");
	const text = negative ? raw.slice(1) : raw;
	if (!text) return { error: "Add a term after -." };
	if (negative && text.startsWith("(")) return { error: "- can only exclude one term, not a group." };

	const segments = splitTokenSegments(text);
	const property = parsePropertyToken(segments, dateKeys);
	if (property) {
		if (property.error) return { error: property.error };
		const atom = property.atom!;
		if (negative && atom.match.type === "any-of" && atom.match.values.length > 1) {
			return { error: "Exclude property values individually; - cannot apply to a comma list." };
		}
		return { atoms: [{ ...atom, negative }] };
	}

	const first = segments[0];
	const colonIndex = !first || first.quoted ? -1 : first.text.indexOf(":");
	if (colonIndex > 0) {
		const prefix = first!.text.slice(0, colonIndex).toLowerCase();
		const rest = first!.text.slice(colonIndex + 1) + segmentsText(segments.slice(1));

		if (prefix === "tag" || prefix === "file") {
			const entries = rest.split(",").filter((entry) => entry !== "");
			if (entries.length === 0) {
				return negative ? { error: "Add a term to the filter." } : { atoms: [] };
			}
			if (negative && entries.length > 1) {
				return { error: `Exclude ${prefix}s individually; - cannot apply to a comma list.` };
			}
			return { atoms: entries.map((value) => ({ kind: prefix, value, negative })) };
		}

		const dateKey = dateKeys.find((key) => key.toLowerCase() === prefix);
		if (dateKey) {
			const condition = parseDateToken(dateKey, rest);
			if (condition) {
				if (negative) return { error: "Date comparisons cannot be excluded." };
				return { atoms: [{ kind: "date", condition, negative: false }] };
			}
		}
	}

	const value = segmentsText(segments);
	if (!value) return negative ? { error: "Add a term to the filter." } : { atoms: [] };
	return { atoms: [{ kind: "content", value, negative }] };
}

/**
 * Parses the search bar text into a query. `dateKeys` is the active property
 * schema's date-typed keys; tokens shaped like `<key>:<op><value>` are date
 * conditions only when the key matches one of them (case-insensitively,
 * canonicalized to the schema's key). Any token that is not a recognized
 * `tag:` / `file:` / `key::` / date token falls back to a content term.
 * Returns a syntax error on invalid boolean or property syntax without
 * returning a partial query.
 */
export function parseFilterQueryResult(text: string, dateKeys: string[]): FilterQueryResult {
	const tokens = rawTokens(text);
	const clauses: FilterClause[] = [];
	let fileClause: FilterClause | undefined;

	for (let i = 0; i < tokens.length; i++) {
		const raw = tokens[i]!;
		if (raw.startsWith("(") && groupHasOr(tokens, i)) {
			const group: string[] = [];
			let closed = false;
			while (i < tokens.length) {
				const part = tokens[i]!;
				group.push(part);
				if (part.endsWith(")")) { closed = true; break; }
				i++;
			}
			if (!closed) return { query: emptyFilterQuery(), error: "Close the OR group with )." };
			group[0] = group[0]!.slice(1);
			group[group.length - 1] = group[group.length - 1]!.slice(0, -1);
			const parts = group.filter((part) => part !== "");
			if (parts.some(hasUnquotedParenthesis)) {
				return { query: emptyFilterQuery(), error: "OR groups cannot be nested or contain empty terms." };
			}
			const alternatives: string[][] = [[]];
			for (const part of parts) {
				if (part === "OR") alternatives.push([]);
				else alternatives[alternatives.length - 1]!.push(part);
			}
			if (alternatives.length < 2 || alternatives.some((arm) => arm.length !== 1)) {
				return { query: emptyFilterQuery(), error: "Separate each OR alternative with OR inside parentheses." };
			}
			const atoms: FilterAtom[] = [];
			for (const arm of alternatives) {
				const parsed = parseSignedAtom(arm[0]!, dateKeys);
				if (parsed.error) return { query: emptyFilterQuery(), error: parsed.error };
				if (!parsed.atoms?.length) return { query: emptyFilterQuery(), error: "Add a term to every OR alternative." };
				atoms.push(...parsed.atoms);
			}
			clauses.push({ atoms, explicit: true });
			continue;
		}
		if (raw.startsWith("-(")) return { query: emptyFilterQuery(), error: "- can only exclude one term, not a group." };
		const parsed = parseSignedAtom(raw, dateKeys);
		if (parsed.error) return { query: emptyFilterQuery(), error: parsed.error };
		const atoms = parsed.atoms!;
		if (atoms.length === 0) continue;
		// Repeated ungrouped positive `file:` tokens merge into one any-of clause.
		if (atoms.every((atom) => atom.kind === "file" && !atom.negative)) {
			if (!fileClause) {
				fileClause = { atoms: [] };
				clauses.push(fileClause);
			}
			fileClause.atoms.push(...atoms);
		} else {
			clauses.push({ atoms });
		}
	}
	return { query: { clauses } };
}

export function parseFilterQuery(text: string, dateKeys: string[]): FilterQuery {
	return parseFilterQueryResult(text, dateKeys).query;
}

/**
 * A content term is quoted when unquoted text would tokenize or parse
 * differently: whitespace, a leading quote, or a leading `word:` prefix
 * (a superset of the recognized prefixes, since date keys vary by schema —
 * over-quoting is harmless and keeps the round-trip schema-independent).
 */
export function serializeContentTerm(term: string): string {
	const needsQuoting = /\s/.test(term) || /^[^\s:"]+:/.test(term) || term.startsWith('"') || term.startsWith("-") || term === "OR" || term.startsWith("(") || term.endsWith(")");
	return needsQuoting ? `"${term}"` : term;
}

function serializeFileEntry(path: string): string {
	return /\s/.test(path) ? `"${path}"` : path;
}

function serializePropertyValue(value: string): string {
	return /[\s,]/.test(value) || /^[<>=]/.test(value) || value === "*" || value.startsWith("(") || value.endsWith(")")
		? `"${value}"`
		: value;
}

/** The part of a property atom after `key::`. */
export function serializePropertyMatch(match: PropertyMatch): string {
	switch (match.type) {
		case "present": return "*";
		case "any-of": return match.values.map(serializePropertyValue).join(",");
		case "compare": return `${TEXT_BY_OPERATOR[match.operator]}${serializePropertyValue(match.value)}`;
	}
}

/**
 * Inverse of parseFilterQuery: `parse(serialize(query))` equals `query`
 * for any query whose terms contain no `"` (not expressible in the syntax).
 */
export function serializeFilterQuery(query: FilterQuery): string {
	return query.clauses.map((clause) => {
		const atoms = clause.atoms.map((atom) => {
			let text: string;
			switch (atom.kind) {
				case "content": text = serializeContentTerm(atom.value); break;
				case "tag": text = `tag:${atom.value}`; break;
				case "file": text = `file:${serializeFileEntry(atom.value)}`; break;
				case "date": text = `${atom.condition.property}:${TEXT_BY_OPERATOR[atom.condition.operator]}${atom.condition.value}`; break;
				case "property": text = `${atom.key}::${serializePropertyMatch(atom.match)}`; break;
			}
			return atom.negative ? `-${text}` : text;
		});
		if (clause.explicit && atoms.length > 1) return `(${atoms.join(" OR ")})`;
		if (atoms.length > 1 && clause.atoms.every((atom) => atom.kind === "tag" && !atom.negative)) {
			return `tag:${clause.atoms.map((atom) => (atom as { value: string }).value).join(",")}`;
		}
		if (atoms.length > 1 && clause.atoms.every((atom) => atom.kind === "file" && !atom.negative)) {
			return `file:${clause.atoms.map((atom) => serializeFileEntry((atom as { value: string }).value)).join(",")}`;
		}
		return atoms.length > 1 ? `(${atoms.join(" OR ")})` : atoms[0] ?? "";
	}).filter(Boolean).join(" ");
}

/**
 * ANDs every clause and ORs atoms inside each clause. Content and file
 * matching is case-insensitive substring; tag matching is exact set
 * membership; date conditions follow taskMatchesDateConditions (missing /
 * non-date property values always pass).
 *
 * Content terms and tags match against the whole rendered card: the task's
 * own line plus every nested subtask/note row. File paths and properties
 * belong to the top-level task only.
 */
export function taskMatchesFilterQuery(
	task: FilterableTask,
	query: FilterQuery,
	today: Date,
): boolean {
	let descendants: TreeItem[] | undefined;
	let texts: string[] | undefined;
	let tags: ReadonlySet<string> | undefined;
	let lowerPath: string | undefined;
	const getDescendants = () => descendants ??= task.searchedSourceChildren?.length
		? flattenTreeItems(task.searchedSourceChildren)
		: [];
	return query.clauses.every((clause) => clause.atoms.some((atom) => {
		let matches: boolean;
		switch (atom.kind) {
			case "content": {
				texts ??= [task.content, task.searchedContinuation ?? "", ...getDescendants().map(getSourceNodeText)].map((text) => text.toLowerCase());
				const needle = atom.value.toLowerCase();
				matches = texts.some((text) => text.includes(needle));
				break;
			}
			case "tag":
				if (!tags) {
					const continuation = task.searchedContinuation ?? "";
					const hasExtraChildren = (task.searchedSourceChildren?.length ?? 0) > 0;
					if (!continuation.includes("#") && !hasExtraChildren) {
						tags = task.tags;
					} else {
						const collected = new Set(task.tags);
						if (continuation.includes("#")) {
							for (const tag of getTagsFromContent(continuation)) collected.add(tag);
						}
						for (const node of getDescendants()) {
							const text = getSourceNodeText(node);
							if (text.includes("#")) {
								for (const tag of getTagsFromContent(text)) collected.add(tag);
							}
						}
						tags = collected;
					}
				}
				matches = tags.has(atom.value);
				break;
			case "file":
				lowerPath ??= task.path.toLowerCase();
				matches = lowerPath.includes(atom.value.toLowerCase());
				break;
			case "date": matches = taskMatchesDateConditions(task, [atom.condition], today); break;
			case "property": matches = taskMatchesPropertyAtom(task.properties, atom.key, atom.match); break;
		}
		return atom.negative ? !matches : matches;
	}));
}

function propertyText(value: TaskProperty["value"]): string {
	if (value === null) return "";
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	return String(value).trim();
}

// Tasks-plugin priorities are stored as weights, Dataview ones as text. A
// task with no priority ranks as "none", as in the Tasks plugin.
function priorityRank(property: TaskProperty | undefined): number | null {
	if (!property || property.value === null) return PRIORITY_RANKS.get("none")!;
	if (typeof property.value === "number") return property.value;
	return PRIORITY_RANKS.get(propertyText(property.value).toLowerCase()) ?? null;
}

function propertyEquals(key: string, property: TaskProperty | undefined, value: string): boolean {
	if (key === "priority") {
		const rank = PRIORITY_RANKS.get(value.toLowerCase());
		if (rank !== undefined) return priorityRank(property) === rank;
	}
	if (!property || property.value === null) return false;
	if (key === "status") return property.value === (STATUS_VALUE_ALIASES.get(value.toLowerCase()) ?? value);
	if (typeof property.value === "number") return property.value === parseNumber(value);
	return propertyText(property.value).toLowerCase() === value.toLowerCase();
}

/**
 * Evaluates one `key::…` atom against a task's own properties (SPEC 0047).
 * Keys match case-insensitively and through the schema's aliases. A value
 * or comparison atom is false when the property is missing, except that a
 * missing priority counts as "none".
 */
export function taskMatchesPropertyAtom(
	properties: TaskPropertyMap,
	key: string,
	match: PropertyMatch,
): boolean {
	const property = getPropertyByKey(properties, key, true);
	const canonicalKey = normalizePropertyKey(key.toLowerCase());
	switch (match.type) {
		case "present":
			return !!property && propertyText(property.value) !== "";
		case "any-of":
			return match.values.some((value) => propertyEquals(canonicalKey, property, value));
		case "compare": {
			if (canonicalKey === "priority") {
				const actual = priorityRank(property);
				const expected = PRIORITY_RANKS.get(match.value.toLowerCase());
				return actual !== null && expected !== undefined && matchesOperator(actual, expected, match.operator);
			}
			const expected = parseNumber(match.value);
			return typeof property?.value === "number" && expected !== null
				&& matchesOperator(property.value, expected, match.operator);
		}
	}
}
