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

function speakerTip(l: Letter, cell: Region) {
	if (!l.text.trim() || (l.kind !== 'speech' && l.kind !== 'thought')) return null;
	return {
		x: Math.max(cell.x + 0.7, Math.min(cell.x + cell.w - 0.7, l.tx)),
		y: Math.max(cell.y + 0.7, Math.min(cell.y + cell.h - 0.7, l.ty))
	};
}

// Clip the tail centerline against a balloon, leaving room for the curved stroke.
function crosses(from: Region, tip: ReturnType<typeof speakerTip>, box: Region) {
	if (!tip) return false;
	let start = 0, end = 1;
	for (const axis of ['x', 'y'] as const) {
		const dimension = axis === 'x' ? 'w' : 'h';
		const origin = from[axis] + from[dimension] / 2;
		const delta = tip[axis] - origin;
		const low = box[axis] - 2 - origin;
		const high = low + box[dimension] + 4;
		if (!delta) {
			if (low > 0 || high < 0) return false;
			continue;
		}
		start = Math.max(start, Math.min(low / delta, high / delta));
		end = Math.min(end, Math.max(low / delta, high / delta));
	}
	return start <= end;
}

function place(l: Letter, w: number, h: number, avoid: Region[], auto: boolean, bounds: Region,
	tips: Array<ReturnType<typeof speakerTip>>, previous: Region[]) {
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
		// Leave visible space between a tip and the next balloon's outline.
		const hidesTail = tips.some((tip) => tip &&
			tip.x >= box.x - 3 && tip.x <= box.x + box.w + 3 &&
			tip.y >= box.y - 3 && tip.y <= box.y + box.h + 3);
		const crossesTail = auto && previous.some((other, i) =>
			crosses(other, tips[i], box) || crosses(box, tips[previous.length], other));
		return {
			box,
			score: collision * 100 + (hidesTail ? 500 : 0) + (crossesTail ? 250 : 0) +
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
	// Reserve speaker targets in both reading directions, even for later lines.
	const tips = letters.map((letter) => speakerTip(letter, cellFor(letter, cells)));
	const visible = new Set<number>();
	const avoid = [...regions];
	const boxes: Region[] = [];
	const markup: string[] = [];
	const issues: { message: string; lineIndex: number | null; blocking: boolean }[] = [];
	function warn(line: number, message: string, blocking = false) {
		issues.push({ message, lineIndex: line - 1, blocking });
	}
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
			warn(line, `Line ${line} is too tall for this panel. Shorten the text.`, true);
		}
		else if (size < l.size * 10) warn(line, `Line ${line} was reduced to fit its panel.`);
		const box = place(l, w / 10, Math.min(bounds.h, (h / H) * 100), avoid, auto, bounds, tips, boxes);
		if (regions.some((region) => overlap(box, region) > 1))
			warn(line, `Line ${line} overlaps protected artwork. Move the line or try Reflow lines.`);
		boxes.forEach((other, earlier) => {
			if (overlap(box, other) > 1) warn(line, `Line ${line} overlaps line ${earlier + 1}. Drag the lines apart.`);
		});
		boxes.push(box);
		avoid.push(box);
		if (!l.text.trim() || !fits()) continue;
		const x = box.x * 10,
			y = (box.y * H) / 100,
			cx = x + w / 2,
			cy = y + h / 2;
		const dark = caption && style === 'cinematic';
		const fill = dark ? '#111' : caption && style === 'classic' ? '#ffea96' : 'white';
		const ink = dark ? 'white' : '#101015';
		visible.add(index - 1);
		const tip = tips[index - 1];
		const tx = tip?.x ?? l.tx;
		const ty = tip?.y ?? l.ty;
		const dx = tx * 10 - cx,
			dy = (ty * H) / 100 - cy;
		const distance = Math.max(1, Math.hypot(dx, dy));
		const px = (dy / distance) * size * 0.62,
			py = (-dx / distance) * size * 0.62;
		const tail = `M${cx + px} ${cy + py} Q${cx + dx * 0.68 + px} ${cy + dy * 0.68 + py} ${cx + dx} ${cy + dy} Q${cx + dx * 0.5 - px * 0.25} ${cy + dy * 0.5 - py * 0.25} ${cx - px} ${cy - py}`;
		const shape = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${caption ? 3 : Math.min(w, h, size * 3.4) * 0.4}"`;
		if (tip && !containsPoint(cell, l.tx, l.ty))
			warn(line, `Line ${line}’s tail stops at the panel edge. Move the orange dot inside the panel.`);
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
	// Manual layouts can point into a later balloon. Check the finished layout
	// using the same cell-clamped coordinates as the SVG.
	for (const i of visible) {
		const tip = tips[i];
		if (!tip) continue;
		const line = i + 1;
		const target = boxes.findIndex((other, j) => j !== i && visible.has(j) && containsPoint(other, tip.x, tip.y));
		const crossing = boxes.findIndex((other, j) => j !== i && visible.has(j) && crosses(boxes[i], tip, other));
		if (containsPoint(boxes[i], tip.x, tip.y))
			warn(line, `Line ${line}'s speaker tail is hidden inside its balloon. Drag the orange dot toward the speaker.`);
		else if (target >= 0)
			warn(line, `Line ${line}'s speaker tail points into line ${target + 1}. Move the orange dot or the other line.`);
		else if (crossing >= 0)
			warn(line, `Line ${line}'s tail passes close to or through line ${crossing + 1}. Move the balloon to clear the tail.`);
		else if (auto && regions.length > 0 && !regions.some((region) => containsPoint(region, tip.x, tip.y)))
			warn(line, `Line ${line}'s speaker tail does not land on a marked face or figure.`);
	}
	if (auto && !regions.length && visible.size) {
		issues.push({ message: 'No protected areas detected. Check that the lettering leaves faces clear.', lineIndex: null, blocking: false });
	}
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${H}" width="1000" height="${H}">${markup.join('')}</svg>`;
	return {
		url: markup.length ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '',
		boxes,
		overflow,
		issues,
		warnings: issues.map((issue) => issue.message)
	};
}
