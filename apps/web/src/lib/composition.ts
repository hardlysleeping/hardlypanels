import { findTemplate, type Layout, type Letter, type Panel, type Region } from '@hardlypanels/shared';

export function layoutFor(panel: Panel): Layout {
	return (
		panel.layout ?? {
			version: 1,
			style:
				panel.sourceType === 'generated' ? (panel.sceneSummary?.placement?.style ?? 'webtoon') : 'webtoon',
			letters: panel.sourceType === 'generated' ? (panel.sceneSummary?.placement?.letters ?? []) : []
		}
	);
}

function escapeXml(text: string) {
	return text
		.replace(/[\u0000-\u001f]/g, ' ')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;');
}

let measure: CanvasRenderingContext2D | null;
function wrap(text: string, font: string, width: number) {
	measure ??= document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Text measurement is unavailable');
	measure.font = font;
	const length = (s: string) => measure!.measureText(s).width;
	const lines: string[] = [];
	for (const paragraph of text.split('\n')) {
		let line = '';
		for (const word of paragraph.trim().split(/\s+/)) {
			const next = line ? line + ' ' + word : word;
			if (length(next) <= width) {
				line = next;
				continue;
			}
			if (line) lines.push(line);
			line = '';
			for (const character of word) {
				if (length(line + character) > width) {
					lines.push(line);
					line = '';
				}
				line += character;
			}
		}
		lines.push(line);
	}
	return { lines, width: Math.max(...lines.map(length)) };
}

function overlap(a: Region, b: Region) {
	return (
		Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
		Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
	);
}

function containsPoint(box: Region, x: number, y: number) {
	return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

// A line belongs to the nearest cell, even when its center is dragged through a gutter.
export function cellFor(letter: Letter, cells: Region[]) {
	const distance = (r: Region) => Math.hypot(
		Math.max(r.x - letter.x, 0, letter.x - r.x - r.w),
		Math.max(r.y - letter.y, 0, letter.y - r.y - r.h)
	);
	return cells.reduce((a, b) => distance(a) <= distance(b) ? a : b);
}

function place(l: Letter, w: number, h: number, avoid: Region[], auto: boolean, bounds: Region) {
	const candidates = [[l.x, l.y]];
	if (auto) {
		for (const y of [0, 0.25, 0.5, 0.75, 1]) {
			for (const x of [0, 0.25, 0.5, 0.75, 1]) {
				candidates.push([bounds.x + bounds.w * x, bounds.y + bounds.h * y]);
			}
		}
	}
	const boxes = candidates.map(([x, y]) => {
		const box = {
			x: Math.max(bounds.x, Math.min(bounds.x + bounds.w - w, x - w / 2)),
			y: Math.max(bounds.y, Math.min(bounds.y + bounds.h - h, y - h / 2)),
			w, h
		};
		const collision = avoid.reduce((sum, r) => sum + overlap(box, r), 0);
		const hidesTail = (l.kind === 'speech' || l.kind === 'thought') && containsPoint(box, l.tx, l.ty);
		return {
			box,
			score: collision * 100 + (hidesTail ? 500 : 0) +
				Math.hypot(box.x + w / 2 - l.x, box.y + h / 2 - l.y)
		};
	});
	return boxes.sort((a, b) => a.score - b.score)[0].box;
}

// A single SVG is used in the editor, Reader, lightbox and exported bitmap.
// Layout coordinates stay independent of the source image resolution.
export function compose(layout: Layout, ratio: number, regions: Region[] = [], auto = false, templateId?: string) {
	const cells = findTemplate(templateId)?.cells ?? [{ x: 0, y: 0, w: 100, h: 100 }];
	const H = 1000 * ratio;
	const { style, letters } = layout;
	const avoid = [...regions];
	const boxes: Region[] = [];
	const markup: string[] = [];
	const warnings = new Set<string>();
	let overflow = false;
	const singleCell = cells.length === 1;
	if (singleCell && (style === 'classic' || style === 'manga')) {
		markup.push(
			`<rect width="1000" height="${H}" fill="none" stroke="white" stroke-width="34"/><rect x="17" y="17" width="966" height="${H - 34}" fill="none" stroke="black" stroke-width="${style === 'manga' ? 5 : 10}"/>`
		);
	} else if (singleCell && style === 'cinematic') {
		markup.push(`<path d="M0 0H1000V${H * 0.07}H0Z M0 ${H * 0.93}H1000V${H}H0Z" fill="black"/>`);
	}
	let index = 0;
	for (const l of letters) {
		const line = ++index;
		const effect = l.kind === 'effect',
			caption = l.kind === 'caption';
		const cell = cellFor(l, cells);
		const margin = Math.min(3, cell.w * 0.05);
		const inset = style === 'cinematic' && singleCell ? 9 : 3;
		const top = Math.max(inset, cell.y + 1.5);
		const bounds = {
			x: cell.x + margin, y: top, w: cell.w - 2 * margin,
			h: Math.min(100 - inset, cell.y + cell.h - 1.5) - top
		};
		const family = style === 'manga' ? 'serif' : 'sans-serif';
		const value = style === 'classic' || effect ? l.text.toUpperCase() : l.text;
		function measureLine(size: number) {
			const font = (effect ? 'italic ' : '') + 'bold ' + size + 'px ' + family;
			const pad = size * (caption || effect ? 1.1 : 1.8);
			const maxWidth = Math.min(caption || effect || cell.h * ratio < 65 ? 760 : 480, bounds.w * 10 - pad);
			let wrapped = wrap(value, font, maxWidth);
			// Even up short final lines without making the balloon any taller.
			if (!caption && !effect && wrapped.lines.length > 1) {
				for (const fraction of [0.9, 0.8, 0.7, 0.6]) {
					const next = wrap(value, font, maxWidth * fraction);
					if (next.lines.length > wrapped.lines.length) break;
					wrapped = next;
				}
			}
			const lineHeight = size * 1.16;
			return { size, font, lines: wrapped.lines, lineHeight, w: wrapped.width + pad,
				h: wrapped.lines.length * lineHeight + pad * 0.72 };
		}
		let measured = measureLine(l.size * 10);
		const fits = () => measured.h <= bounds.h * H / 100 && measured.w <= bounds.w * 10;
		while (!fits() && measured.size > 20) measured = measureLine(Math.max(20, measured.size - 2));
		const { size, lines, font, lineHeight, w, h } = measured;
		if (!fits()) {
			overflow = true;
			warnings.add(`Line ${line} is too tall for this panel. Shorten the text.`);
		}
		else if (size < l.size * 10) warnings.add(`Line ${line} was reduced to fit its panel.`);
		const box = place(l, w / 10, Math.min(bounds.h, (h / H) * 100), avoid, auto, bounds);
		if (regions.some((region) => overlap(box, region) > 1))
			warnings.add(`Line ${line} overlaps protected artwork.`);
		boxes.forEach((other, earlier) => {
			if (overlap(box, other) > 1) warnings.add(`Line ${line} overlaps line ${earlier + 1}.`);
		});
		boxes.push(box);
		avoid.push(box);
		if (auto && regions.length === 0 && letters.length > 0)
			warnings.add('Automatic placement has no protected areas from the scene read. Check the balloons by eye.');
		if (!l.text.trim() || !fits()) continue;
		const x = box.x * 10,
			y = (box.y * H) / 100,
			cx = x + w / 2,
			cy = y + h / 2;
		const dark = caption && style === 'cinematic';
		const fill = dark ? '#111' : caption && style === 'classic' ? '#ffea96' : 'white';
		const ink = dark ? 'white' : '#101015';
		const tx = Math.max(cell.x + 0.7, Math.min(cell.x + cell.w - 0.7, l.tx));
		const ty = Math.max(cell.y + 0.7, Math.min(cell.y + cell.h - 0.7, l.ty));
		const dx = tx * 10 - cx,
			dy = (ty * H) / 100 - cy;
		const distance = Math.max(1, Math.hypot(dx, dy));
		const px = (dy / distance) * size * 0.62,
			py = (-dx / distance) * size * 0.62;
		const tail = `M${cx + px} ${cy + py} Q${cx + dx * 0.68 + px} ${cy + dy * 0.68 + py} ${cx + dx} ${cy + dy} Q${cx + dx * 0.5 - px * 0.25} ${cy + dy * 0.5 - py * 0.25} ${cx - px} ${cy - py}`;
		const shape = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${caption ? 3 : Math.min(w, h, size * 3.4) * 0.4}"`;
		if (l.kind === 'speech' || l.kind === 'thought') {
			if (!containsPoint(cell, l.tx, l.ty)) warnings.add(`Line ${line}’s tail stops at the panel edge. Move the orange dot inside the panel.`);
			if (containsPoint(box, tx, ty)) {
				warnings.add(`Line ${line}'s speaker tail is hidden inside its balloon.`);
			} else {
				const target = boxes.findIndex((other, j) => j !== index - 1 && containsPoint(other, l.tx, l.ty));
				if (target >= 0) {
					warnings.add(`Line ${line}'s speaker tail points into line ${target + 1}.`);
				} else if (auto && regions.length > 0 && !regions.some((region) => containsPoint(region, l.tx, l.ty))) {
					warnings.add(`Line ${line}'s speaker tail does not land on a marked face or figure.`);
				}
			}
		}
		if (!effect) {
			markup.push(`<g stroke="#101015" stroke-width="5" fill="${fill}">`);
			if (l.kind === 'speech') markup.push(`<path d="${tail}"/>`);
			if (l.kind === 'thought')
				for (const t of [0.53, 0.73, 0.9])
					markup.push(`<circle cx="${cx + dx * t}" cy="${cy + dy * t}" r="${(1 - t) * 30 + 4}"/>`);
			markup.push(shape + '/>' + (l.kind === 'speech' ? `<path stroke="none" d="${tail}"/>` : '') + '</g>');
		}
		const attrs = effect
			? 'fill="#ffce48" stroke="#101015" stroke-width="9" paint-order="stroke"'
			: `fill="${ink}"`;
		lines.forEach((line, i) =>
			markup.push(
				`<text x="${cx}" y="${cy + (i - (lines.length - 1) / 2) * lineHeight + size * 0.34}" text-anchor="middle" style="font:${font}" ${attrs}>${escapeXml(line)}</text>`
			)
		);
	}
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${H}" width="1000" height="${H}">${markup.join('')}</svg>`;
	return {
		url: markup.length ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '',
		boxes,
		overflow,
		warnings: [...warnings]
	};
}
