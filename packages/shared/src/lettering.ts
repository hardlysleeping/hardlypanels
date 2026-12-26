export const styles = ['webtoon', 'classic', 'manga', 'cinematic'] as const;
export const kinds = ['speech', 'thought', 'caption', 'effect'] as const;
export type Letter = {
	kind: (typeof kinds)[number];
	text: string;
	speaker: string;
	/** Centers, tail tips and type size in percent of artwork (size relative to width). */
	x: number;
	y: number;
	tx: number;
	ty: number;
	size: number;
};
export type Layout = { version: 1; style: (typeof styles)[number]; letters: Letter[] };
export type Region = { x: number; y: number; w: number; h: number };
export type Placement = { style: Layout['style']; letters: Letter[]; avoid: Region[]; existing: boolean };
const between = (n: unknown, min = 0, max = 100): n is number =>
	typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
function isLetter(value: unknown): value is Letter {
	if (!value || typeof value !== 'object') return false;
	const l = value as Letter;
	return (
		kinds.includes(l.kind) &&
		typeof l.text === 'string' &&
		l.text.length <= 180 &&
		typeof l.speaker === 'string' &&
		l.speaker.length <= 60 &&
		[l.x, l.y, l.tx, l.ty].every((v) => between(v)) &&
		between(l.size, 2, 8)
	);
}
export function isLayout(value: unknown): value is Layout {
	if (!value || typeof value !== 'object') return false;
	const l = value as Layout;
	return (
		l.version === 1 &&
		styles.includes(l.style) &&
		Array.isArray(l.letters) &&
		l.letters.length <= 8 &&
		l.letters.every(isLetter)
	);
}
export function readPlacement(raw: unknown): Placement | undefined {
	if (!raw || typeof raw !== 'object') return;
	const p = raw as Placement;
	if (!Array.isArray(p.letters)) return;
	const avoid = Array.isArray(p.avoid)
		? p.avoid.filter((r) => r && [r.x, r.y, r.w, r.h].every((v) => between(v))).slice(0, 12)
		: [];
	const letters = p.letters
		.slice(0, 3)
		.map((l) => ({
			kind: l?.kind,
			text: l?.text,
			speaker: l?.speaker ?? '',
			x: l?.x,
			y: l?.y,
			tx: l?.tx ?? l?.x,
			ty: l?.ty ?? l?.y,
			size: 4
		}))
		.filter(isLetter)
		.filter((l) => l.text.trim());
	const style = styles.includes(p.style) && !p.existing ? p.style : 'webtoon';
	return { style, existing: p.existing === true, avoid, letters: p.existing ? [] : letters };
}
