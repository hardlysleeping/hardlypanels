export class HttpError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = 'HttpError';
		this.status = status;
		this.code = code;
	}
}

export function badRequest(message: string, code = 'bad_request'): HttpError {
	return new HttpError(400, code, message);
}

export function notFound(message = 'Not found'): HttpError {
	return new HttpError(404, 'not_found', message);
}

export function conflict(code: string, message: string): HttpError {
	return new HttpError(409, code, message);
}

/** Keeps only a short, credential-free message from an upstream/provider failure. */
export function safeErrorMessage(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error);
	const redacted = raw
		.replace(/(Bearer|Key)\s+[A-Za-z0-9._\-]+/gi, '$1 [redacted]')
		.replace(/(api[_-]?key=)[^&\s]+/gi, '$1[redacted]')
		.replace(/\s+/g, ' ')
		.trim();
	return (redacted || 'Unknown error').slice(0, 300);
}
