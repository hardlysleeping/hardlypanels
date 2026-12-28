import fs from 'node:fs/promises';
import path from 'node:path';
import { badRequest, notFound } from '../utils/errors.js';

const MIME_BY_EXT: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	webp: 'image/webp',
	gif: 'image/gif',
	svg: 'image/svg+xml',
	ico: 'image/x-icon',
	html: 'text/html; charset=utf-8',
	js: 'text/javascript; charset=utf-8',
	mjs: 'text/javascript; charset=utf-8',
	css: 'text/css; charset=utf-8',
	json: 'application/json; charset=utf-8',
	webmanifest: 'application/manifest+json; charset=utf-8',
	txt: 'text/plain; charset=utf-8',
	woff2: 'font/woff2',
	woff: 'font/woff',
	xml: 'application/xml; charset=utf-8'
};

export function mimeForExt(ext: string): string {
	return MIME_BY_EXT[ext.toLowerCase()] ?? 'application/octet-stream';
}

export interface StoredFile {
	relPath: string;
	url: string;
	bytes: number;
	ext: string;
}

/**
 * Local disk storage under <dataDir>/uploads and <dataDir>/renders.
 * Served publicly (to this app only) at /files/<relPath>.
 * Swapping in R2/Supabase later means replacing this class behind the same methods.
 */
export class LocalStorage {
	readonly root: string;

	constructor(dataDir: string) {
		this.root = path.resolve(dataDir);
	}

	private resolveSafe(relPath: string): string {
		const decoded = decodeURIComponent(relPath);
		const resolved = path.resolve(this.root, decoded);
		if (resolved !== this.root && !resolved.startsWith(this.root + path.sep)) {
			throw badRequest('Invalid file path');
		}
		return resolved;
	}

	async save(data: Buffer, folder: 'uploads' | 'renders', id: string, ext: string): Promise<StoredFile> {
		const cleanExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
		const relPath = `${folder}/${id}.${cleanExt}`;
		const abs = this.resolveSafe(relPath);
		await fs.mkdir(path.dirname(abs), { recursive: true });
		await fs.writeFile(abs, data);
		return { relPath, url: `/files/${relPath}`, bytes: data.length, ext: cleanExt };
	}

	async read(relPath: string): Promise<Buffer> {
		return fs.readFile(this.resolveSafe(relPath));
	}

	/** Only application-generated image names may cross the HTTP boundary.
	 * SQLite, its journals and partial render checkpoints share this root. */
	async readPublicImage(relPath: string): Promise<Buffer> {
		const upload = /^uploads\/(?:panel_|ref-idea_)[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif)$/;
		const render = /^renders\/render_[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif|svg)$/;
		if (!upload.test(relPath) && !render.test(relPath)) throw notFound('File not found');

		// Allow the configured data root itself to be a symlink, but no redirects within it.
		const root = await fs.realpath(this.root);
		const file = path.join(root, relPath);
		if (await fs.realpath(file) !== file) throw notFound('File not found');
		return fs.readFile(file);
	}

	async toDataUrl(fileUrl: string): Promise<string> {
		const rel = fileUrl.startsWith('/files/') ? fileUrl.slice('/files/'.length) : fileUrl;
		const abs = this.resolveSafe(rel);
		const ext = path.extname(abs).slice(1).toLowerCase() || 'png';
		const buf = await fs.readFile(abs);
		return `data:${mimeForExt(ext)};base64,${buf.toString('base64')}`;
	}

	/** Best-effort removal of a previously stored file (missing files are ignored). */
	async removeUrl(fileUrl: string): Promise<void> {
		const rel = fileUrl.startsWith('/files/') ? fileUrl.slice('/files/'.length) : fileUrl;
		const abs = this.resolveSafe(rel);
		await fs.rm(abs, { force: true });
	}
}
