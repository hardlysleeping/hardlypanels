/**
 * Built-in comic page layouts for multi-panel generation (1–4 panels).
 * Coordinates are percentages of the uploaded page (0–100 from top-left).
 * Values already include white gutters between cells; cells are read in array order.
 */

export const PANEL_COUNTS = [1, 2, 3, 4] as const;
export type PanelCount = (typeof PANEL_COUNTS)[number];

export interface PageCell {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface PageLayoutTemplate {
	id: string;
	count: PanelCount;
	label: string;
	blurb: string;
	cells: PageCell[];
}

export const PAGE_LAYOUT_TEMPLATES: readonly PageLayoutTemplate[] = [
	{ id: 'full', count: 1, label: 'Full page', blurb: 'One panel filling the page', cells: [{ x: 0, y: 0, w: 100, h: 100 }] },
	{
		id: 'two-rows',
		count: 2,
		label: 'Two rows',
		blurb: 'Wide top panel, wide bottom panel',
		cells: [
			{ x: 0, y: 0, w: 100, h: 48.5 },
			{ x: 0, y: 51.5, w: 100, h: 48.5 }
		]
	},
	{
		id: 'two-columns',
		count: 2,
		label: 'Two columns',
		blurb: 'Tall left panel, tall right panel',
		cells: [
			{ x: 0, y: 0, w: 48.5, h: 100 },
			{ x: 51.5, y: 0, w: 48.5, h: 100 }
		]
	},
	{
		id: 'wide-top-split',
		count: 3,
		label: 'Wide top, split bottom',
		blurb: 'Establishing top panel over two reaction panels',
		cells: [
			{ x: 0, y: 0, w: 100, h: 47 },
			{ x: 0, y: 49.5, w: 48.5, h: 50.5 },
			{ x: 51.5, y: 49.5, w: 48.5, h: 50.5 }
		]
	},
	{
		id: 'tall-left-two',
		count: 3,
		label: 'Tall left, two right',
		blurb: 'Tall left panel beside two stacked beats',
		cells: [
			{ x: 0, y: 0, w: 48.5, h: 100 },
			{ x: 51.5, y: 0, w: 48.5, h: 48.5 },
			{ x: 51.5, y: 51.5, w: 48.5, h: 48.5 }
		]
	},
	{
		id: 'three-rows',
		count: 3,
		label: 'Three rows',
		blurb: 'Three stacked strips, natural for vertical reading',
		cells: [
			{ x: 0, y: 0, w: 100, h: 32 },
			{ x: 0, y: 33.6, w: 100, h: 32.8 },
			{ x: 0, y: 68, w: 100, h: 32 }
		]
	},
	{
		id: 'grid',
		count: 4,
		label: '2×2 grid',
		blurb: 'Four equal panels in a square grid',
		cells: [
			{ x: 0, y: 0, w: 48.5, h: 48.5 },
			{ x: 51.5, y: 0, w: 48.5, h: 48.5 },
			{ x: 0, y: 51.5, w: 48.5, h: 48.5 },
			{ x: 51.5, y: 51.5, w: 48.5, h: 48.5 }
		]
	},
	{
		id: 'hero-three',
		count: 4,
		label: 'Hero + three',
		blurb: 'Wide hero panel over three beats',
		cells: [
			{ x: 0, y: 0, w: 100, h: 47 },
			{ x: 0, y: 49.5, w: 31.4, h: 50.5 },
			{ x: 34.3, y: 49.5, w: 31.4, h: 50.5 },
			{ x: 68.6, y: 49.5, w: 31.4, h: 50.5 }
		]
	},
	{
		id: 'four-rows',
		count: 4,
		label: 'Four rows',
		blurb: 'Four stacked strips for vertical reading',
		cells: [
			{ x: 0, y: 0, w: 100, h: 23.5 },
			{ x: 0, y: 25.5, w: 100, h: 23.5 },
			{ x: 0, y: 51, w: 100, h: 23.5 },
			{ x: 0, y: 76.5, w: 100, h: 23.5 }
		]
	}
] as const;

export function templatesForCount(count: number): PageLayoutTemplate[] {
	return PAGE_LAYOUT_TEMPLATES.filter((template) => template.count === count);
}

export function findTemplate(id: string | null | undefined): PageLayoutTemplate | undefined {
	if (!id) return undefined;
	return PAGE_LAYOUT_TEMPLATES.find((template) => template.id === id);
}

/** Default built-in layout chosen before any panel image is generated. */
export function defaultTemplateId(count: number, format: 'panel' | 'webtoon' = 'panel'): string {
	if (count <= 1) return 'full';
	if (format === 'webtoon') return count === 2 ? 'two-rows' : count === 3 ? 'three-rows' : 'four-rows';
	return count === 2 ? 'two-rows' : count === 3 ? 'wide-top-split' : 'grid';
}

export function cellShape(cell: PageCell): 'wide' | 'tall' | 'balanced' {
	const ratio = cell.w / cell.h;
	if (ratio >= 1.35) return 'wide';
	if (ratio <= 0.8) return 'tall';
	return 'balanced';
}

export function describeCell(cell: PageCell): string {
	const shape = cellShape(cell);
	if (shape === 'wide') return 'wide horizontal panel';
	if (shape === 'tall') return 'tall vertical panel';
	return 'balanced panel';
}
