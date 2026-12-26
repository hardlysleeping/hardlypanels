import type {
	ApiErrorBody,
	BranchIdea,
	CustomIdeaResponse,
	GenerationDirection,
	HealthResponse,
	IdeasResponse,
	PanelDetail,
	ProjectDetail,
	ProjectPatch,
	ProjectTree,
	ProjectsResponse,
	Render,
	RenderRequestResponse,
	SelectRenderResponse,
	ModelsResponse,
	ModelProvider,
	SettingsPatch,
	SettingsResponse,
	SpendReport,
	SpendSummary,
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
	saveLayout(id: string, layout: import('@hardlypanels/shared').Layout): Promise<import('@hardlypanels/shared').Panel> {
		return request(`/api/panels/${encodeURIComponent(id)}/layout`, jsonInit('PATCH', layout));
	},
	placement(id: string): Promise<import('@hardlypanels/shared').Panel> {
		return request(`/api/panels/${encodeURIComponent(id)}/placement`, jsonInit('POST'));
	},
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
	updateProject(projectId: string, patch: ProjectPatch): Promise<ProjectDetail> {
		return request(`/api/projects/${encodeURIComponent(projectId)}`, jsonInit('PATCH', patch));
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
	generateIdeas(
		panelId: string,
		instruction?: string,
		direction?: GenerationDirection,
		append = false
	): Promise<IdeasResponse> {
		const body: { instruction?: string; direction?: GenerationDirection; append?: boolean } = {};
		const cleanInstruction = instruction?.trim();
		if (cleanInstruction) body.instruction = cleanInstruction;
		if (direction) body.direction = direction;
		if (append) body.append = true;
		return request(`/api/panels/${encodeURIComponent(panelId)}/ideas`, jsonInit('POST', body));
	},
	async createCustomIdea(
		panelId: string,
		input: { prompt?: string; title?: string; reference?: File | null; direction?: GenerationDirection }
	): Promise<CustomIdeaResponse> {
		const prompt = input.prompt?.trim() ?? '';
		const title = input.title?.trim() ?? '';
		const direction = input.direction;
		if (input.reference) {
			const form = new FormData();
			if (prompt) form.set('prompt', prompt);
			if (title) form.set('title', title);
			if (direction) form.set('direction', direction);
			form.set('reference', input.reference);
			return request(`/api/panels/${encodeURIComponent(panelId)}/ideas/custom`, {
				method: 'POST',
				body: form
			});
		}
		const body: { prompt: string; title?: string; direction?: GenerationDirection } = { prompt };
		if (title) body.title = title;
		if (direction) body.direction = direction;
		return request(`/api/panels/${encodeURIComponent(panelId)}/ideas/custom`, jsonInit('POST', body));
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
	spendSummary(): Promise<SpendSummary> {
		return request('/api/spend/summary');
	},
	spendReport(): Promise<SpendReport> {
		return request('/api/spend');
	},
	updateIdea(
		ideaId: string,
		patch: Partial<Pick<BranchIdea, 'title' | 'description' | 'tone' | 'shotSuggestion'>>
	): Promise<{ idea: BranchIdea }> {
		return request(`/api/ideas/${encodeURIComponent(ideaId)}`, jsonInit('PATCH', patch));
	},
	rerollIdea(ideaId: string, instruction?: string): Promise<{ idea: BranchIdea }> {
		const clean = instruction?.trim();
		return request(
			`/api/ideas/${encodeURIComponent(ideaId)}/reroll`,
			jsonInit('POST', clean ? { instruction: clean } : {})
		);
	},
	setIdeaVersion(ideaId: string, index: number): Promise<{ idea: BranchIdea }> {
		return request(`/api/ideas/${encodeURIComponent(ideaId)}/version`, jsonInit('POST', { index }));
	},
	renderIdeas(panelId: string, ideaIds: string[], options: { panelCount?: number; layoutTemplate?: string; prompt?: string } = {}): Promise<RenderRequestResponse> {
		return request(
			`/api/panels/${encodeURIComponent(panelId)}/render`,
			jsonInit('POST', { ideaIds, ...options })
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
