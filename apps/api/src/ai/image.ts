import { branchMeta, type BranchType } from '@hardlypanels/shared';
import { safeErrorMessage } from '../utils/errors.js';
import type { AppConfig } from '../env.js';

export interface ImageEditInput {
	sourceDataUrl: string;
	prompt: string;
	/** Optional second image used as the basis for a custom branch. */
	referenceDataUrl?: string;
	meta?: {
		title?: string;
		description?: string;
		branchType?: BranchType;
		tone?: string;
		shotSuggestion?: string;
	};
}

export interface ImageEditResult {
	data: Buffer;
	ext: string;
	costUsd: number;
}

export interface ImageProvider {
	name: 'fal' | 'mock';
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
	custom: '#ff8a4c'
};

/** Deterministic storyboard placeholder so the full loop works with no image API key. */
export function renderMockPanelSvg(input: ImageEditInput): string {
	const branch: BranchType =
		input.meta?.branchType && input.meta.branchType in ACCENTS ? input.meta.branchType : 'natural';
	const accent = ACCENTS[branch];
	const label = `${branchMeta(branch).label.toUpperCase()} · NEXT PANEL`;
	const title = (input.meta?.title || 'Next panel').slice(0, 46);
	const description = (input.meta?.description || input.prompt).slice(0, 260);
	const descLines = wrapText(description, 54, 3)
		.map((line, i) => `<text x="76" y="${910 + i * 42}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="31" fill="#c9c3d6">${escapeXml(line)}</text>`)
		.join('');
	const titleText = escapeXml(title);
	const badgeWidth = Math.max(250, label.length * 15 + 48);
	const reference = input.referenceDataUrl ?? '';
	const referenceBlock = reference
		? `<g clip-path="url(#refclip)">
		<image href="${escapeXml(reference)}" x="648" y="492" width="316" height="240" preserveAspectRatio="xMidYMid slice"/>
		<rect x="648" y="492" width="316" height="240" fill="url(#shade)"/>
	</g>
	<rect x="648" y="492" width="316" height="240" rx="18" fill="none" stroke="${accent}" stroke-width="4"/>
	<g transform="translate(664 506)">
		<rect width="126" height="36" rx="18" fill="${accent}"/>
		<text x="16" y="24" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-weight="700" font-size="16" letter-spacing="1.2" fill="#0f0d16">REFERENCE</text>
	</g>`
		: '';

	return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
	<defs>
		<clipPath id="frame"><rect x="36" y="36" width="952" height="716" rx="26"/></clipPath>
		<clipPath id="refclip"><rect x="648" y="492" width="316" height="240" rx="18"/></clipPath>
		<linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#000000" stop-opacity="0"/>
			<stop offset="1" stop-color="#000000" stop-opacity="0.78"/>
		</linearGradient>
		<pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
			<circle cx="4" cy="4" r="2.2" fill="#ffffff" fill-opacity="0.09"/>
		</pattern>
	</defs>
	<rect width="1024" height="1024" fill="#0f0d16"/>
	<g clip-path="url(#frame)">
		<image href="${escapeXml(input.sourceDataUrl)}" x="36" y="36" width="952" height="716" preserveAspectRatio="xMidYMid slice"/>
		<rect x="36" y="36" width="952" height="716" fill="url(#shade)"/>
		<rect x="36" y="36" width="952" height="716" fill="url(#dots)"/>
	</g>
	${referenceBlock}
	<rect x="36" y="36" width="952" height="716" rx="26" fill="none" stroke="#f4efe6" stroke-opacity="0.22" stroke-width="3"/>
	<g transform="translate(64 64)">
		<rect width="${badgeWidth}" height="54" rx="27" fill="${accent}"/>
		<text x="26" y="36" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-weight="700" font-size="21" letter-spacing="1.5" fill="#0f0d16">${escapeXml(label)}</text>
	</g>
	<rect x="36" y="716" width="472" height="8" fill="${accent}"/>
	<text x="74" y="820" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-weight="800" font-size="56" fill="#f4efe6">${titleText}</text>
	${descLines}
	<text x="76" y="996" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="19" fill="#7d7692" letter-spacing="1">DEMO RENDER · source panel preserved, no image model called</text>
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

function extFromContentType(contentType: string | null, url: string): string {
	const ct = (contentType || '').toLowerCase();
	if (ct.includes('png')) return 'png';
	if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
	if (ct.includes('webp')) return 'webp';
	if (ct.includes('svg')) return 'svg';
	const match = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url);
	return match ? match[1].toLowerCase() : 'png';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function falFetch(url: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, { ...init, signal: controller.signal });
	} catch (err) {
		if (err instanceof Error && err.name === 'AbortError') throw new Error('Image model request timed out');
		throw new Error(safeErrorMessage(err));
	} finally {
		clearTimeout(timer);
	}
}

export function createFalImageProvider(config: AppConfig): ImageProvider {
	const auth = { authorization: `Key ${config.falKey}` };
	return {
		name: 'fal',
		async edit(input) {
			const model = config.imageModel;
			const submit = await falFetch(
				`https://queue.fal.run/${model}`,
				{
					method: 'POST',
					headers: { ...auth, 'content-type': 'application/json' },
					body: JSON.stringify({
						prompt: input.prompt,
						image_urls: input.referenceDataUrl
							? [input.sourceDataUrl, input.referenceDataUrl]
							: [input.sourceDataUrl],
						num_images: 1
					})
				},
				60_000
			);
			if (!submit.ok) {
				const detail = (await submit.text().catch(() => '')).slice(0, 240);
				throw new Error(`Image model submit failed (${submit.status})${detail ? `: ${detail}` : ''}`);
			}
			const ticket = (await submit.json()) as {
				request_id?: string;
				status_url?: string;
				response_url?: string;
			};
			if (!ticket.request_id || !ticket.response_url) throw new Error('Image model returned no request ticket');
			const statusUrl = ticket.status_url ?? `https://queue.fal.run/${model}/requests/${ticket.request_id}/status`;

			const deadline = Date.now() + 180_000;
			while (Date.now() < deadline) {
				await sleep(1500);
				const poll = await falFetch(statusUrl, { headers: auth }, 20_000);
				if (!poll.ok) throw new Error(`Image model status check failed (${poll.status})`);
				const state = (await poll.json()) as { status?: string; error?: unknown };
				if (state.status === 'COMPLETED') break;
				if (state.status === 'FAILED' || state.error) {
					throw new Error(`Image model job failed: ${safeErrorMessage(state.error ?? 'unknown')}`);
				}
			}

			const result = await falFetch(ticket.response_url, { headers: auth }, 30_000);
			if (!result.ok) {
				const detail = (await result.text().catch(() => '')).slice(0, 240);
				throw new Error(`Image model result failed (${result.status})${detail ? `: ${detail}` : ''}`);
			}
			const payload = (await result.json()) as {
				images?: Array<{ url?: string }>;
				image?: { url?: string };
			};
			const imageUrl = payload.images?.[0]?.url ?? payload.image?.url;
			if (!imageUrl) throw new Error('Image model returned no image');

			const download = await falFetch(imageUrl, {}, 60_000);
			if (!download.ok) throw new Error(`Could not download rendered image (${download.status})`);
			const buffer = Buffer.from(await download.arrayBuffer());
			const ext = extFromContentType(download.headers.get('content-type'), imageUrl);
			return { data: buffer, ext, costUsd: 0.009 };
		}
	};
}

export function createImageProvider(config: AppConfig): ImageProvider {
	return config.imageProvider === 'fal' ? createFalImageProvider(config) : createMockImageProvider();
}
