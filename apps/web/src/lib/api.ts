import type {
	ApiErrorBody,
	BranchIdea,
	CustomIdeaResponse,
	HealthResponse,
	IdeasResponse,
	PanelDetail,
	ProjectDetail,
	ProjectTree,
	ProjectsResponse,
	Render,
	RenderRequestResponse,
	SelectRenderResponse,
	ModelsResponse,
	ModelProvider,
	SettingsPatch,
	SettingsResponse,
	UploadPanelResponse
} from '@hardlypanels/shared';

export class ApiRequestError extends Error {
	readonly code: string;
	readonly status: number;

	constructor(code: string, message: string, status: number) {
		super(message);
		this.name = 'ApiRequestError';
		this.code = code;
		this.status = status;
	}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, init);
	} catch {
		throw new ApiRequestError('network', 'Could not reach the HardlyPanels server.', 0);
	}
	const text = await res.text();
	let data: unknown = null;
	if (text) {
		try {
			data = JSON.parse(text);
		} catch {
			data = null;
		}
	}
	if (!res.ok) {
		const err = (data as ApiErrorBody | null)?.error;
		throw new ApiRequestError(err?.code ?? 'request_failed', err?.message ?? `Request failed (${res.status})`, res.status);
	}
	return data as T;
}

function jsonInit(method: string, body?: unknown): RequestInit {
	return {
		method,
		headers: { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	};
}

export const api = {
	health(): Promise<HealthResponse> {
		return request('/api/health');
	},
	listProjects(): Promise<ProjectsResponse> {
		return request('/api/projects');
	},
	createProject(title: string): Promise<ProjectDetail> {
		return request('/api/projects', jsonInit('POST', { title }));
	},
	getProject(id: string): Promise<ProjectDetail> {
		return request(`/api/projects/${encodeURIComponent(id)}`);
	},
	getTree(id: string): Promise<ProjectTree> {
		return request(`/api/projects/${encodeURIComponent(id)}/tree`);
	},
	setCurrentPanel(projectId: string, panelId: string): Promise<{ currentPanelId: string }> {
		return request(`/api/projects/${encodeURIComponent(projectId)}/current`, jsonInit('POST', { panelId }));
	},
	async uploadPanel(projectId: string, file: File, note?: string): Promise<UploadPanelResponse> {
		const form = new FormData();
		form.set('image', file);
		if (note && note.trim()) form.set('note', note.trim());
		return request(`/api/projects/${encodeURIComponent(projectId)}/panels/upload`, {
			method: 'POST',
			body: form
		});
	},
	getPanel(panelId: string): Promise<PanelDetail> {
		return request(`/api/panels/${encodeURIComponent(panelId)}`);
	},
	generateIdeas(panelId: string, instruction?: string): Promise<IdeasResponse> {
		return request(
			`/api/panels/${encodeURIComponent(panelId)}/ideas`,
			jsonInit('POST', instruction && instruction.trim() ? { instruction: instruction.trim() } : {})
		);
	},
	async createCustomIdea(
		panelId: string,
		input: { prompt?: string; title?: string; reference?: File | null }
	): Promise<CustomIdeaResponse> {
		const prompt = input.prompt?.trim() ?? '';
		const title = input.title?.trim() ?? '';
		if (input.reference) {
			const form = new FormData();
			if (prompt) form.set('prompt', prompt);
			if (title) form.set('title', title);
			form.set('reference', input.reference);
			return request(`/api/panels/${encodeURIComponent(panelId)}/ideas/custom`, {
				method: 'POST',
				body: form
			});
		}
		return request(
			`/api/panels/${encodeURIComponent(panelId)}/ideas/custom`,
			jsonInit('POST', title ? { prompt, title } : { prompt })
		);
	},
	getSettings(): Promise<SettingsResponse> {
		return request('/api/settings');
	},
	updateSettings(patch: SettingsPatch): Promise<SettingsResponse> {
		return request('/api/settings', jsonInit('PUT', patch));
	},
	getModels(provider: ModelProvider): Promise<ModelsResponse> {
		return request(`/api/models?provider=${encodeURIComponent(provider)}`);
	},
	updateIdea(
		ideaId: string,
		patch: Partial<Pick<BranchIdea, 'title' | 'description' | 'tone' | 'shotSuggestion'>>
	): Promise<{ idea: BranchIdea }> {
		return request(`/api/ideas/${encodeURIComponent(ideaId)}`, jsonInit('PATCH', patch));
	},
	renderIdeas(panelId: string, ideaIds: string[], prompt?: string): Promise<RenderRequestResponse> {
		return request(
			`/api/panels/${encodeURIComponent(panelId)}/render`,
			jsonInit('POST', prompt !== undefined ? { ideaIds, prompt } : { ideaIds })
		);
	},
	selectRender(renderId: string): Promise<SelectRenderResponse> {
		return request(`/api/renders/${encodeURIComponent(renderId)}/select`, jsonInit('POST', {}));
	},
	rerender(renderId: string, prompt?: string): Promise<{ render: Render }> {
		return request(
			`/api/renders/${encodeURIComponent(renderId)}/rerender`,
			jsonInit('POST', prompt !== undefined ? { prompt } : {})
		);
	}
};
