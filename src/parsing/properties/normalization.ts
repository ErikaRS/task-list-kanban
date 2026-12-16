import type { TaskProperty, TaskPropertyMap } from "./property_schema";

const PROPERTY_KEY_ALIASES: ReadonlyMap<string, string> = new Map([
	["completion", "done"],
	["repeat", "recurrence"],
]);

export function normalizePropertyKey(key: string): string {
	return PROPERTY_KEY_ALIASES.get(key) ?? key;
}

export function getPropertyAliases(key: string): string[] {
	const canonicalKey = normalizePropertyKey(key);
	const aliases = Array.from(PROPERTY_KEY_ALIASES.entries())
		.filter(([, canonical]) => canonical === canonicalKey)
		.map(([alias]) => alias);

	return [
		...(canonicalKey !== key ? [canonicalKey] : []),
		...aliases.filter((alias) => alias !== key),
	];
}

export function getPropertyByKey(
	properties: TaskPropertyMap,
	key: string,
	caseInsensitive = false,
): TaskProperty | undefined {
	const exactMatch = properties.get(key);
	if (exactMatch) return exactMatch;

	const canonicalKey = normalizePropertyKey(caseInsensitive ? key.toLowerCase() : key);
	for (const [propertyKey, property] of properties) {
		const candidate = normalizePropertyKey(caseInsensitive ? propertyKey.toLowerCase() : propertyKey);
		if (candidate === canonicalKey) {
			return property;
		}
	}

	return undefined;
}
