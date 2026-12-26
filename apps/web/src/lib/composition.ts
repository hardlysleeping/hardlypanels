import type { Layout, Letter, Panel, Region } from '@hardlypanels/shared';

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

function place(l: Letter, w: number, h: number, avoid: Region[], auto: boolean, inset: number) {
	const candidates = [[l.x, l.y]];
	if (auto) for (const y of [12, 30, 50, 70, 88]) for (const x of [20, 50, 80]) candidates.push([x, y]);
	const boxes = candidates.map(([x, y]) => {
		const box = {
			x: Math.max(3, Math.min(97 - w, x - w / 2)),
			y: Math.max(inset, Math.min(100 - inset - h, y - h / 2)),
			w,
			h
		};
		const collision = avoid.reduce((sum, r) => sum + overlap(box, r), 0);
		return { box, collision, score: collision * 100 + Math.hypot(x - l.x, y - l.y) };
	});
	return boxes.sort((a, b) => a.score - b.score)[0];
}

// A single SVG is used in the editor, Reader, lightbox and exported bitmap.
// Layout coordinates stay independent of the source image resolution.
export function compose(layout: Layout, ratio: number, regions: Region[] = [], auto = false) {
	const H = 1000 * ratio;
	const { style, letters } = layout;
	const avoid = [...regions];
	const boxes: Region[] = [];
	const markup: string[] = [];
	const warnings = new Set<string>();
	if (style === 'classic' || style === 'manga') {
		markup.push(
			`<rect width="1000" height="${H}" fill="none" stroke="white" stroke-width="34"/><rect x="17" y="17" width="966" height="${H - 34}" fill="none" stroke="black" stroke-width="${style === 'manga' ? 5 : 10}"/>`
		);
	} else if (style === 'cinematic') {
		markup.push(`<path d="M0 0H1000V${H * 0.07}H0Z M0 ${H * 0.93}H1000V${H}H0Z" fill="black"/>`);
	}
	let index = 0;
	for (const l of letters) {
		const line = ++index;
		const effect = l.kind === 'effect',
			caption = l.kind === 'caption';
		const size = l.size * 10;
		const family = style === 'manga' ? 'serif' : 'sans-serif';
		const font = (effect ? 'italic ' : '') + 'bold ' + size + 'px ' + family;
		const value = style === 'classic' || effect ? l.text.toUpperCase() : l.text;
		const { lines, width } = wrap(value, font, caption || effect || ratio < 0.65 ? 760 : 480);
		const lineHeight = size * 1.14;
		const w = width + (caption || effect ? 48 : 96);
		const h = lines.length * lineHeight + (caption || effect ? 32 : 68);
		const inset = style === 'cinematic' ? 9 : 3;
		const { box } = place(l, w / 10, (h / H) * 100, avoid, auto, inset);
		if (regions.some((region) => overlap(box, region) > 1))
			warnings.add(`Line ${line} overlaps protected artwork.`);
		boxes.forEach((other, earlier) => {
			if (overlap(box, other) > 1) warnings.add(`Line ${line} overlaps line ${earlier + 1}.`);
		});
		boxes.push(box);
		avoid.push(box);
		if (box.h > 100 - 2 * inset)
			warnings.add(`Line ${line} is too tall for this panel. Shorten it or reduce the size.`);
		if (auto && regions.length === 0 && letters.length > 0)
			warnings.add('Automatic placement has no protected areas from the scene read. Check the balloons by eye.');
		if (!l.text.trim() || (auto && box.h > 100 - 2 * inset)) continue;
		const x = box.x * 10,
			y = (box.y * H) / 100,
			cx = x + w / 2,
			cy = y + h / 2;
		const dark = caption && style === 'cinematic';
		const fill = dark ? '#111' : caption && style === 'classic' ? '#ffea96' : 'white';
		const ink = dark ? 'white' : '#101015';
		const dx = l.tx * 10 - cx,
			dy = (l.ty * H) / 100 - cy;
		const distance = Math.max(1, Math.hypot(dx, dy));
		const px = (dy / distance) * 28,
			py = (-dx / distance) * 28;
		const tail = `M${cx + px} ${cy + py} L${cx + dx} ${cy + dy} L${cx - px} ${cy - py}`;
		const shape = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${caption ? 3 : Math.min(w, h) * 0.39}"`;
		if (l.kind === 'speech' || l.kind === 'thought') {
			if (containsPoint(box, l.tx, l.ty)) {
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
		warnings: [...warnings]
	};
}
