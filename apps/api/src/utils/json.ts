/**
 * Extract and parse a JSON object/array from model output that may be wrapped
 * in prose or markdown fences.
 */
export function parseJsonLoose<T = unknown>(text: string): T {
	const cleaned = text
		.trim()
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/```\s*$/i, '')
		.trim();

	try {
		return JSON.parse(cleaned) as T;
	} catch {
		// fall through to bracket scan
	}

	const starts = [cleaned.indexOf('{'), cleaned.indexOf('[')].filter((i) => i >= 0);
	if (starts.length === 0) throw new Error('No JSON found in model output');
	const start = Math.min(...starts);
	const open = cleaned[start];
	const close = open === '{' ? '}' : ']';

	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = start; i < cleaned.length; i++) {
		const ch = cleaned[i];
		if (inString) {
			if (escaped) escaped = false;
			else if (ch === '\\') escaped = true;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') inString = true;
		else if (ch === open) depth++;
		else if (ch === close) {
			depth--;
			if (depth === 0) {
				return JSON.parse(cleaned.slice(start, i + 1)) as T;
			}
		}
	}
	throw new Error('Incomplete JSON in model output');
}
