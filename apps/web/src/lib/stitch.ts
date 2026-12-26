import type { Panel } from '@hardlypanels/shared';
import { compose, layoutFor } from './composition.js';

/**
 * Stitch a vertical stack of panel images into one seamless PNG strip.
 *
 * Background choice: solid white (#ffffff). Webtoon panels are stacked with
 * zero gap, and an opaque white base is the safest neutral for comic strips
 * (transparent PNG pixels render as black/checkerboard in many image viewers).
 */

export interface StitchOptions {
	/** Target strip width in pixels. Defaults to the widest panel, capped at 1200. */
	width?: number;
	/** Called after each panel image has loaded, for busy feedback. */
	onProgress?: (loaded: number, total: number) => void;
}

const DEFAULT_MAX_WIDTH = 1200;
/** Canvas height ceiling; taller strips are scaled down uniformly to fit. */
const MAX_CANVAS_HEIGHT = 30000;
const MIN_CANVAS_WIDTH = 32;
const MAX_CANVAS_WIDTH = 4096;

function loadImage(url: string, index: number, total: number): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		if (!url || typeof url !== 'string') {
			reject(new Error(`Panel ${index + 1} of ${total} has no image address to stitch.`));
			return;
		}
		const img = new Image();
		// Panels are served same-origin (/files/...). Anonymous CORS keeps the
		// canvas untainted when supported, and is harmless for same-origin URLs.
		if (!/^(data:|blob:)/i.test(url)) img.crossOrigin = 'anonymous';
		img.decoding = 'async';
		img.onload = () => {
			if (!img.naturalWidth || !img.naturalHeight) {
				reject(new Error(`Panel ${index + 1} of ${total} has no usable image size.`));
				return;
			}
			resolve(img);
		};
		img.onerror = () =>
			reject(
				new Error(
					`Could not load panel ${index + 1} of ${total} for the strip. The image may be missing or blocked by the server.`
				)
			);
		img.src = url;
	});
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) => {
		try {
			canvas.toBlob((blob) => {
				if (!blob) {
					reject(new Error('The stitched strip could not be encoded as a PNG. Try again with fewer panels.'));
					return;
				}
				resolve(blob);
			}, 'image/png');
		} catch {
			// Usually a tainted canvas (security error) or an oversized canvas.
			reject(
				new Error(
					'The strip could not be exported because the browser blocked reading a panel image. Try again from the workspace.'
				)
			);
		}
	});
}

export async function reviewPanelLettering(
	panels: Panel[]
): Promise<Array<{ panelId: string; index: number; warnings: string[] }>> {
	const issues: Array<{ panelId: string; index: number; warnings: string[] }> = [];
	for (let i = 0; i < panels.length; i++) {
		const panel = panels[i];
		const layout = layoutFor(panel);
		if (layout.letters.length === 0) continue;
		try {
			const image = await loadImage(panel.imageUrl, i, panels.length);
			const ratio = image.naturalHeight / image.naturalWidth;
			const { warnings } = compose(
				layout,
				ratio,
				panel.sceneSummary?.placement?.avoid,
				!panel.layout, panel.layoutTemplate
			);
			if (warnings.length > 0) issues.push({ panelId: panel.id, index: i, warnings });
		} catch {
			// The export itself reports image loading failures.
		}
	}
	return issues;
}

export async function stitchPanelsToPng(panels: Panel[], opts?: StitchOptions): Promise<Blob> {
	const urls = panels.map(panel=>panel.imageUrl);
	if (typeof document === 'undefined') {
		throw new Error('Stitching panels requires a browser.');
	}
	if (!urls || urls.length === 0) {
		throw new Error('There are no panels to stitch yet.');
	}

	const total = urls.length;
	const onProgress = opts?.onProgress;

	// Load sequentially so large projects do not spike memory all at once.
	const images: HTMLImageElement[] = [];
	for (let i = 0; i < urls.length; i++) {
		images.push(await loadImage(urls[i], i, total));
		onProgress?.(i + 1, total);
	}

	const maxNaturalWidth = images.reduce((max, img) => Math.max(max, img.naturalWidth), 0);
	const requested = opts?.width ?? Math.min(maxNaturalWidth, DEFAULT_MAX_WIDTH);
	const finiteWidth =
		typeof requested === 'number' && Number.isFinite(requested) ? requested : DEFAULT_MAX_WIDTH;
	let targetWidth = Math.max(
		MIN_CANVAS_WIDTH,
		Math.round(Math.min(finiteWidth, MAX_CANVAS_WIDTH))
	);

	const heightsAt = (width: number): number[] =>
		images.map((img) => Math.max(1, Math.floor((width * img.naturalHeight) / img.naturalWidth)));
	const totalHeightAt = (heights: number[]): number => heights.reduce((sum, h) => sum + h, 0);

	let heights = heightsAt(targetWidth);
	let totalHeight = totalHeightAt(heights);

	// Uniform scale-down if the stack would exceed the safe canvas height.
	if (totalHeight > MAX_CANVAS_HEIGHT) {
		const scaledWidth = Math.floor(targetWidth * (MAX_CANVAS_HEIGHT / totalHeight));
		if (scaledWidth < MIN_CANVAS_WIDTH) {
			throw new Error(
				`This strip is too tall to export: ${total} panels would be taller than ${MAX_CANVAS_HEIGHT.toLocaleString()}px even at the minimum width. Try fewer panels or a narrower strip.`
			);
		}
		targetWidth = scaledWidth;
		heights = heightsAt(targetWidth);
		totalHeight = totalHeightAt(heights);
		// Flooring can leave a few pixels of rounding slack; step down until it fits.
		let guard = 0;
		while (totalHeight > MAX_CANVAS_HEIGHT && targetWidth > MIN_CANVAS_WIDTH && guard++ < 64) {
			targetWidth -= 1;
			heights = heightsAt(targetWidth);
			totalHeight = totalHeightAt(heights);
		}
		if (totalHeight > MAX_CANVAS_HEIGHT) {
			throw new Error(
				`This strip is too tall to export: ${total} panels would be taller than ${MAX_CANVAS_HEIGHT.toLocaleString()}px tall. Try fewer panels.`
			);
		}
	}

	const canvas = document.createElement('canvas');
	canvas.width = targetWidth;
	canvas.height = totalHeight;
	const ctx = canvas.getContext('2d');
	if (!ctx) {
		throw new Error('The browser could not create a canvas for the strip.');
	}

	// Opaque white base (see file header).
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';

	let y = 0;
	for (let i = 0; i < images.length; i++) {
		try {
			ctx.drawImage(images[i], 0, y, targetWidth, heights[i]);
			const panel = panels[i];
			const ratio = images[i].naturalHeight / images[i].naturalWidth;
			const overlay = compose(layoutFor(panel),ratio,panel.sceneSummary?.placement?.avoid,!panel.layout, panel.layoutTemplate);
			if (overlay.url) ctx.drawImage(await loadImage(overlay.url,i,total),0,y,targetWidth,heights[i]);
		} catch {
			throw new Error(`Panel ${i + 1} of ${total} could not be drawn onto the strip.`);
		}
		y += heights[i];
	}

	return canvasToPng(canvas);
}
