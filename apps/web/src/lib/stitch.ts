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
}

const DEFAULT_MAX_WIDTH = 1200;
/** Canvas height ceiling; taller strips are scaled down uniformly to fit. */
const MAX_CANVAS_HEIGHT = 30000;
const MIN_CANVAS_WIDTH = 32;

function loadImage(url: string, index: number): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		// Panels are served same-origin (/files/...). Anonymous CORS keeps the
		// canvas untainted when supported, and is harmless for same-origin URLs.
		if (!/^(data:|blob:)/i.test(url)) img.crossOrigin = 'anonymous';
		img.decoding = 'async';
		img.onload = () => {
			if (!img.naturalWidth || !img.naturalHeight) {
				reject(new Error(`Panel ${index + 1} has no usable image size.`));
				return;
			}
			resolve(img);
		};
		img.onerror = () => reject(new Error(`Could not load panel ${index + 1} for the strip.`));
		img.src = url;
	});
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) => {
		try {
			canvas.toBlob((blob) => {
				if (!blob) {
					reject(new Error('The stitched strip could not be encoded as a PNG.'));
					return;
				}
				resolve(blob);
			}, 'image/png');
		} catch {
			// Usually a tainted canvas (security error).
			reject(
				new Error(
					'The strip could not be exported because a panel image could not be read by the browser.'
				)
			);
		}
	});
}

export async function stitchPanelsToPng(urls: string[], opts?: StitchOptions): Promise<Blob> {
	if (typeof document === 'undefined') {
		throw new Error('Stitching panels requires a browser.');
	}
	if (!urls || urls.length === 0) {
		throw new Error('There are no panels to stitch yet.');
	}

	// Load sequentially so large projects do not spike memory all at once.
	const images: HTMLImageElement[] = [];
	for (let i = 0; i < urls.length; i++) {
		images.push(await loadImage(urls[i], i));
	}

	const maxNaturalWidth = images.reduce((max, img) => Math.max(max, img.naturalWidth), 0);
	const requested = opts?.width ?? Math.min(maxNaturalWidth, DEFAULT_MAX_WIDTH);
	let targetWidth = Math.max(
		MIN_CANVAS_WIDTH,
		Math.round(Math.min(Number.isFinite(requested) ? requested : DEFAULT_MAX_WIDTH, 4096))
	);

	const heightsAt = (width: number): number[] =>
		images.map((img) => Math.max(1, Math.floor((width * img.naturalHeight) / img.naturalWidth)));

	let heights = heightsAt(targetWidth);
	let totalHeight = heights.reduce((sum, h) => sum + h, 0);

	// Uniform scale-down if the stack would exceed the safe canvas height.
	let guard = 0;
	while (totalHeight > MAX_CANVAS_HEIGHT) {
		const scale = MAX_CANVAS_HEIGHT / totalHeight;
		targetWidth = Math.floor(targetWidth * scale);
		if (targetWidth < MIN_CANVAS_WIDTH) {
			if (guard++ > 6) {
				throw new Error(`This strip has ${urls.length} panels and is too tall to stitch.`);
			}
			targetWidth = MIN_CANVAS_WIDTH;
		}
		heights = heightsAt(targetWidth);
		totalHeight = heights.reduce((sum, h) => sum + h, 0);
		if (guard++ > 8) {
			throw new Error(`This strip has ${urls.length} panels and is too tall to stitch.`);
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
		} catch {
			throw new Error(`Panel ${i + 1} could not be drawn onto the strip.`);
		}
		y += heights[i];
	}

	return canvasToPng(canvas);
}
