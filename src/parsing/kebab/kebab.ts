const KEBAB_CACHE_LIMIT = 512;
const kebabCache = new Map<string, string>();

export function kebab<T = string>(input: string): T {
	const cached = kebabCache.get(input);
	if (cached !== undefined) {
		return cached as T;
	}
	const result = input
		.replaceAll(/\p{Lu}/gu, (match) => `-${match.toLowerCase()}`) // add a dash in front of upper case letters, and lower case them
		.replaceAll(/\p{Z}/gu, "-") // replace all whitespace with "-"
		.replaceAll(/[^\p{L}\p{N}/-]/gu, "-") // replace all other chars with ""
		.replaceAll(/-+/g, "-") // collapse any consecutive "-" into a single "-"
		.replace(/^-/, "") // if starts with a "-", trim it
		.replace(/-$/, ""); // if ends with a "-", trim it
	if (kebabCache.size >= KEBAB_CACHE_LIMIT) {
		kebabCache.clear();
	}
	kebabCache.set(input, result);
	return result as T;
}

// https://www.regular-expressions.info/unicode.html
