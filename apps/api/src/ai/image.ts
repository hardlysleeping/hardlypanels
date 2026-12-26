import { branchMeta, type BranchType, type GenerationDirection, type StoryFormat } from '@hardlypanels/shared';
import { safeErrorMessage } from '../utils/errors.js';
import { openrouterApiBase, type AppConfig } from '../env.js';
import { reportUsage, type UsageReporter } from './usage.js';

export interface ImageEditInput {
	sourceDataUrl: string;
	aspectRatio?: string;
	cell?: { width: number; height: number; number: number; count: number };
	prompt: string;
	/** Optional second image used as the basis for a custom branch. */
	referenceDataUrl?: string;
	/** Output format; webtoon emits a tall vertical panel. */
	format?: StoryFormat;
	/** Whether the new panel is before or after the source panel. */
	direction?: GenerationDirection;
	meta?: {
		title?: string;
		description?: string;
		branchType?: BranchType;
		tone?: string;
		shotSuggestion?: string;
		format?: StoryFormat;
		direction?: GenerationDirection;
	};
}

export interface ImageEditResult {
	data: Buffer;
	ext: string;
	costUsd: number;
}

export interface ImageProvider {
	name: 'openrouter' | 'local' | 'mock';
	edit(input: ImageEditInput): Promise<ImageEditResult>;
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function wrapText(text: string, maxChars: number, maxLines: number): string[] {
	const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
	const lines: string[] = [];
	let line = '';
	for (const word of words) {
		const candidate = line ? `${line} ${word}` : word;
		if (candidate.length > maxChars && line) {
			lines.push(line);
			line = word;
			if (lines.length === maxLines) break;
		} else {
			line = candidate;
		}
	}
	if (lines.length < maxLines && line) lines.push(line);
	if (lines.length === 0) return [];
	return lines;
}

const ACCENTS: Record<BranchType, string> = {
	natural: '#3ecf9a',
	drama: '#ff7a45',
	twist: '#b08cff',
	action: '#ffd166',
	mystery: '#4cc9f0',
	comedy: '#ff8fb1',
	custom: '#ff8a4c'
};

/** Deterministic storyboard placeholder so the full loop works with no image API key. */
export function renderMockPanelSvg(input: ImageEditInput): string {
	const branch: BranchType =
		input.meta?.branchType && input.meta.branchType in ACCENTS ? input.meta.branchType : 'natural';
	const accent = ACCENTS[branch];
	const direction: GenerationDirection =
		input.direction === 'before' || input.meta?.direction === 'before' ? 'before' : 'after';
	const format: StoryFormat = input.format === 'webtoon' || input.meta?.format === 'webtoon' ? 'webtoon' : 'panel';
	const directionLabel = direction === 'before' ? 'PREVIOUS PANEL' : 'NEXT PANEL';
	const label = `${branchMeta(branch).label.toUpperCase()} · ${directionLabel}`;
	const title = (input.meta?.title || (direction === 'before' ? 'Previous panel' : 'Next panel')).slice(0, 46);
	const description = (input.meta?.description || input.prompt).slice(0, 260);
	const reference = input.referenceDataUrl ?? '';

	// Draw the demo at the actual crop size so even narrow strips retain their number.
	if (input.cell) {
		const { width, height, number, count } = input.cell;
		const unit = Math.min(width, height) / 100;
		const zoom = 1 + (number - 1) * 0.15;
		return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">
			<rect width="100%" height="100%" fill="#191527"/>
			<image xlink:href="${escapeXml(reference || input.sourceDataUrl)}" width="${width * zoom}" height="${height * zoom}" x="${width * (1 - zoom) / 2}" y="${height * (1 - zoom) / 2}" preserveAspectRatio="xMidYMid slice"/>
			<g transform="scale(${unit})">
				<rect x="3" y="3" width="39" height="10" rx="2" fill="#100e19"/>
				<text x="6" y="10" font-family="sans-serif" font-size="5.5" font-weight="bold" fill="${accent}">DEMO · ${number}/${count}</text>
			</g>
		</svg>`;
	}

	const tall = format === 'webtoon';
	const width = tall ? 720 : 1024;
	const height = tall ? 1280 : 1024;
	const frame = tall
		? { x: 24, y: 24, w: 672, h: 800, rx: 20 }
		: { x: 36, y: 36, w: 952, h: 716, rx: 26 };
	const ref = tall
		? { x: 364, y: 536, w: 300, h: 228, rx: 16 }
		: { x: 648, y: 492, w: 316, h: 240, rx: 18 };
	const badge = tall ? { x: 44, y: 44, h: 44, fs: 17, pad: 20 } : { x: 64, y: 64, h: 54, fs: 21, pad: 26 };
	const titleY = tall ? 916 : 820;
	const titleSize = tall ? 50 : 56;
	const descY = tall ? 980 : 910;
	const descChars = tall ? 38 : 54;
	const descSize = tall ? 29 : 31;
	const descStep = tall ? 40 : 42;
	const footerY = tall ? 1254 : 996;
	const accentBar = tall
		? `<rect x="24" y="804" width="332" height="8" fill="${accent}"/>`
		: `<rect x="36" y="716" width="472" height="8" fill="${accent}"/>`;
	const descLines = wrapText(description, descChars, 3)
		.map((line, i) => `<text x="${tall ? 44 : 76}" y="${descY + i * descStep}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="${descSize}" fill="#c9c3d6">${escapeXml(line)}</text>`)
		.join('');
	const titleText = escapeXml(title);
	const badgeWidth = Math.max(tall ? 210 : 250, label.length * (tall ? 12 : 15) + badge.pad * 2);
	const badgeTextY = badge.y + Math.round(badge.h * 0.68);
	const referenceBlock = reference
		? `<g clip-path="url(#refclip)">
		<image href="${escapeXml(reference)}" x="${ref.x}" y="${ref.y}" width="${ref.w}" height="${ref.h}" preserveAspectRatio="xMidYMid slice"/>
		<rect x="${ref.x}" y="${ref.y}" width="${ref.w}" height="${ref.h}" fill="url(#shade)"/>
	</g>
	<rect x="${ref.x}" y="${ref.y}" width="${ref.w}" height="${ref.h}" rx="${ref.rx}" fill="none" stroke="${accent}" stroke-width="4"/>
	<g transform="translate(${ref.x + 16} ${ref.y + 14})">
		<rect width="126" height="36" rx="18" fill="${accent}"/>
		<text x="16" y="24" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-weight="700" font-size="16" letter-spacing="1.2" fill="#0f0d16">REFERENCE</text>
	</g>`
		: '';

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
	<defs>
		<clipPath id="frame"><rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" rx="${frame.rx}"/></clipPath>
		<clipPath id="refclip"><rect x="${ref.x}" y="${ref.y}" width="${ref.w}" height="${ref.h}" rx="${ref.rx}"/></clipPath>
		<linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#000000" stop-opacity="0"/>
			<stop offset="1" stop-color="#000000" stop-opacity="0.78"/>
		</linearGradient>
		<pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
			<circle cx="4" cy="4" r="2.2" fill="#ffffff" fill-opacity="0.09"/>
		</pattern>
	</defs>
	<rect width="${width}" height="${height}" fill="#0f0d16"/>
	<g clip-path="url(#frame)">
		<image href="${escapeXml(input.sourceDataUrl)}" x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" preserveAspectRatio="xMidYMid slice"/>
		<rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" fill="url(#shade)"/>
		<rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" fill="url(#dots)"/>
	</g>
	${referenceBlock}
	<rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" rx="${frame.rx}" fill="none" stroke="#f4efe6" stroke-opacity="0.22" stroke-width="3"/>
	<g transform="translate(${badge.x} ${badge.y})">
		<rect width="${badgeWidth}" height="${badge.h}" rx="${Math.round(badge.h / 2)}" fill="${accent}"/>
		<text x="${badge.pad}" y="${badgeTextY - badge.y}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-weight="700" font-size="${badge.fs}" letter-spacing="1.5" fill="#0f0d16">${escapeXml(label)}</text>
	</g>
	${accentBar}
	<text x="${tall ? 44 : 74}" y="${titleY}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-weight="800" font-size="${titleSize}" fill="#f4efe6">${titleText}</text>
	${descLines}
	<text x="${tall ? 44 : 76}" y="${footerY}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="${tall ? 17 : 19}" fill="#7d7692" letter-spacing="1">DEMO RENDER · source panel preserved, no image model called</text>
</svg>`;
}

export function createMockImageProvider(): ImageProvider {
	return {
		name: 'mock',
		async edit(input) {
			const svg = renderMockPanelSvg(input);
			return { data: Buffer.from(svg, 'utf8'), ext: 'svg', costUsd: 0 };
		}
	};
}

function extFromMediaType(mediaType: unknown): string | null {
	if (typeof mediaType !== 'string') return null;
	const mt = mediaType.toLowerCase();
	if (mt.includes('png')) return 'png';
	if (mt.includes('jpeg') || mt.includes('jpg')) return 'jpg';
	if (mt.includes('webp')) return 'webp';
	if (mt.includes('svg')) return 'svg';
	return null;
}

function extFromContentType(contentType: string | null, url: string): string {
	const known = extFromMediaType(contentType);
	if (known) return known;
	const match = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url);
	return match ? match[1].toLowerCase() : 'png';
}

function sanitizeOpenRouterDetail(detail: string, apiKey: string): string {
	let clean = detail;
	if (apiKey) clean = clean.split(apiKey).join('[redacted]');
	return clean
		.replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+/gi, '[image]')
		.replace(/(Bearer|Key)\s+[A-Za-z0-9._\-]+/gi, '$1 [redacted]')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 240);
}

function openRouterImageFailure(status: number, rawDetail: string, apiKey: string): Error {
	if (status === 401) return new Error('OpenRouter rejected the API key (401) — check the key in Settings');
	if (status === 402)
		return new Error(
			'OpenRouter requires at least $1.00 available credits for image generation (402) — add credits at openrouter.ai/settings/credits'
		);
	if (status === 403) return new Error('OpenRouter refused the image request (403) — check the API key and its limits');
	if (status === 429) return new Error('OpenRouter rate-limited the image request (429) — try again in a moment');
	const detail = sanitizeOpenRouterDetail(rawDetail, apiKey);
	return new Error(`OpenRouter image request failed (${status})${detail ? `: ${detail}` : ''}`);
}

export function createOpenRouterImageProvider(config: AppConfig, reporter?: UsageReporter): ImageProvider {
	const baseUrl = config.openrouterBaseUrl.replace(/\/+$/, '');
	const endpoint = `${openrouterApiBase(config)}/images`;
	const apiKey = config.openrouterApiKey;
	const defaultModel = 'google/gemini-3.1-flash-lite-image';
	return {
		name: 'openrouter',
		async edit(input) {
			const model = config.imageModel.trim() || config.defaultImageModel || defaultModel;
			const format: StoryFormat =
				input.format === 'webtoon' || input.meta?.format === 'webtoon' ? 'webtoon' : 'panel';
			const inputReferences: Array<{ type: 'image_url'; image_url: { url: string } }> = [
				{ type: 'image_url', image_url: { url: input.sourceDataUrl } }
			];
			if (input.referenceDataUrl) {
				inputReferences.push({ type: 'image_url', image_url: { url: input.referenceDataUrl } });
			}

			let res: Response;
			try {
				res = await fetch(endpoint, {
					method: 'POST',
					headers: {
						authorization: `Bearer ${apiKey}`,
						'content-type': 'application/json'
					},
					body: JSON.stringify({
						model,
						prompt: input.prompt,
						input_references: inputReferences,
						aspect_ratio: input.aspectRatio ?? (format === 'webtoon' ? '9:16' : '1:1'),
						n: 1,
						response_format: 'b64_json'
					}),
					signal: AbortSignal.timeout(180_000)
				});
			} catch (err) {
				if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
					throw new Error('OpenRouter image request timed out — try again');
				}
				if (err instanceof TypeError) {
					throw new Error(`Could not reach OpenRouter at ${baseUrl}. Check the connection and try again.`);
				}
				throw new Error(safeErrorMessage(err));
			}

			if (!res.ok) {
				const rawDetail = await res.text().catch(() => '');
				throw openRouterImageFailure(res.status, rawDetail, apiKey);
			}

			const payload = (await res.json().catch(() => null)) as {
				data?: Array<{ b64_json?: unknown; url?: unknown; media_type?: unknown }>;
				usage?: {
					cost?: unknown;
					prompt_tokens?: unknown;
					completion_tokens?: unknown;
					input_tokens?: unknown;
					output_tokens?: unknown;
					total_tokens?: unknown;
				};
			} | null;
			const costValue = Number(payload?.usage?.cost);
			const costUsd = Number.isFinite(costValue) && costValue > 0 ? costValue : 0;
			const usageCount = (...values: unknown[]): number => {
				for (const value of values) {
					const n = Number(value);
					if (Number.isFinite(n) && n > 0) return Math.floor(n);
				}
				return 0;
			};
			const inputTokens = usageCount(payload?.usage?.prompt_tokens, payload?.usage?.input_tokens);
			const outputTokens = usageCount(payload?.usage?.completion_tokens, payload?.usage?.output_tokens);
			const recordSpend = (): void =>
				reportUsage(reporter, {
					kind: 'image',
					operation: 'render',
					provider: 'openrouter',
					model,
					inputTokens,
					outputTokens,
					costUsd
				});
			const first = payload?.data?.[0];
			// The provider bills a completed generation once its output is stored, even if
			// the download below fails. Record the spend from the response before any
			// buffer decoding or URL download can throw.
			const hasImage =
				(typeof first?.b64_json === 'string' && first.b64_json.trim().length > 0) ||
				(typeof first?.url === 'string' && first.url.trim().length > 0);
			if (hasImage) recordSpend();

			if (typeof first?.b64_json === 'string' && first.b64_json.trim()) {
				const b64 = first.b64_json.trim().replace(/^data:[^,]*,/, '');
				const data = Buffer.from(b64, 'base64');
				if (data.length === 0) throw new Error('OpenRouter returned an empty image');
				const ext = extFromMediaType(first.media_type) ?? extFromBuffer(data);
				return { data, ext, costUsd };
			}

			if (typeof first?.url === 'string' && first.url.trim()) {
				const url = first.url.trim();
				let data: Buffer;
				let ext: string;
				if (/^data:/i.test(url)) {
					const comma = url.indexOf(',');
					if (comma < 0) throw new Error('Could not download rendered image (invalid data URL)');
					const meta = url.slice(0, comma);
					const raw = url.slice(comma + 1);
					data = meta.includes(';base64') ? Buffer.from(raw, 'base64') : Buffer.from(decodeURIComponent(raw), 'utf8');
					ext = extFromMediaType(meta.split(';')[0]) ?? extFromBuffer(data);
				} else {
					let download: Response;
					try {
						download = await fetch(url, { signal: AbortSignal.timeout(60_000) });
					} catch (err) {
						const aborted =
							err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
						throw new Error(
							aborted ? 'Could not download rendered image (timed out)' : 'Could not download rendered image (network error)'
						);
					}
					if (!download.ok) throw new Error(`Could not download rendered image (${download.status})`);
					data = Buffer.from(await download.arrayBuffer());
					ext =
						extFromMediaType(first.media_type) ??
						extFromMediaType(download.headers.get('content-type')) ??
						extFromContentType(download.headers.get('content-type'), url);
				}
				if (data.length === 0) throw new Error('OpenRouter returned an empty image');
				return { data, ext, costUsd };
			}

			throw new Error('OpenRouter returned no image (expected data[0].b64_json or data[0].url)');
		}
	};
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; filename: string } {
	const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/s.exec(dataUrl);
	if (!match) throw new Error('Could not read the source image data');
	const mime = match[1] || 'image/png';
	const base64 = dataUrl.includes(';base64,');
	const bytes = base64 ? Buffer.from(match[2], 'base64') : Buffer.from(decodeURIComponent(match[2]), 'utf8');
	const ext = mime.split('/')[1]?.replace('jpeg', 'jpg').split('+')[0] || 'png';
	return { blob: new Blob([new Uint8Array(bytes)], { type: mime }), filename: `image.${ext}` };
}

function extFromBuffer(buffer: Buffer): string {
	if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
	if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpg';
	if (buffer.length >= 12 && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
	if (buffer.toString('utf8', 0, 200).includes('<svg')) return 'svg';
	return 'png';
}

export function createLocalImageProvider(config: AppConfig): ImageProvider {
	const baseUrl = config.localImageBaseUrl.replace(/\/+$/, '');
	const apiKey = config.localImageApiKey;
	return {
		name: 'local',
		async edit(input) {
			const form = new FormData();
			const source = dataUrlToBlob(input.sourceDataUrl);
			form.append('image', source.blob, source.filename);
			if (input.referenceDataUrl) {
				const reference = dataUrlToBlob(input.referenceDataUrl);
				form.append('image', reference.blob, reference.filename);
			}
			form.append('prompt', input.prompt);
			form.append('n', '1');
			if (config.localImageModel.trim()) form.append('model', config.localImageModel.trim());
			const headers: Record<string, string> = {};
			if (apiKey) headers.authorization = `Bearer ${apiKey}`;

			let res: Response;
			try {
				res = await fetch(`${baseUrl}/images/edits`, {
					method: 'POST',
					headers,
					body: form,
					signal: AbortSignal.timeout(180_000)
				});
			} catch (err) {
				if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
					throw new Error('Image model request timed out');
				}
				if (err instanceof TypeError) {
					throw new Error(
						`Could not reach the local image server at ${baseUrl}. Is it running and does it expose /images/edits?`
					);
				}
				throw new Error(safeErrorMessage(err));
			}
			if (!res.ok) {
				const detail = (await res.text().catch(() => '')).slice(0, 240);
				throw new Error(`Local image request failed (${res.status})${detail ? `: ${detail}` : ''}`);
			}
			const payload = (await res.json().catch(() => null)) as {
				data?: Array<{ b64_json?: unknown; url?: unknown }>;
			} | null;
			const first = payload?.data?.[0];
			if (typeof first?.b64_json === 'string' && first.b64_json.trim()) {
				const b64 = first.b64_json.trim().replace(/^data:[^,]*,/, '');
				const data = Buffer.from(b64, 'base64');
				if (data.length === 0) throw new Error('Local image server returned an empty image');
				return { data, ext: extFromBuffer(data), costUsd: 0 };
			}
			if (typeof first?.url === 'string' && first.url.trim()) {
				const url = first.url.trim();
				let download: Response;
				try {
					download = await fetch(url.startsWith('http') ? url : `${baseUrl}${url.startsWith('/') ? '' : '/'}${url}`, {
						headers,
						signal: AbortSignal.timeout(60_000)
					});
				} catch (err) {
					throw new Error(`Could not download rendered image: ${safeErrorMessage(err)}`);
				}
				if (!download.ok) throw new Error(`Could not download rendered image (${download.status})`);
				const data = Buffer.from(await download.arrayBuffer());
				return {
					data,
					ext: extFromContentType(download.headers.get('content-type'), url),
					costUsd: 0
				};
			}
			throw new Error('Local image server returned no image (expected data[0].b64_json or data[0].url)');
		}
	};
}

export function createImageProvider(config: AppConfig, reporter?: UsageReporter): ImageProvider {
	if (config.imageProvider === 'openrouter') return createOpenRouterImageProvider(config, reporter);
	if (config.imageProvider === 'local') return createLocalImageProvider(config);
	return createMockImageProvider();
}
