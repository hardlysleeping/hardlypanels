import {
	MAX_CUSTOM_PROMPT_CHARS,
	type BranchIdea,
	type GenerationDirection,
	type Panel,
	type SceneSummary
} from '@hardlypanels/shared';
import { HttpError, badRequest, notFound, safeErrorMessage } from '../utils/errors.js';
import { newId, nowIso } from '../utils/id.js';
import { IdeaValidationError, normalizeIdeas, type IdeaDraft } from '../ai/prompts.js';
import type { Repo } from '../db/repo.js';
import type { LocalStorage } from '../storage/local.js';
import type { TextProvider } from '../ai/text.js';
import type { PanelAnalysisService } from './panelAnalysisService.js';

export interface UpdateIdeaPatch {
	title?: string;
	description?: string;
	tone?: string;
	shotSuggestion?: string;
}

export interface CustomIdeaInput {
	prompt?: string;
	title?: string;
	direction?: GenerationDirection;
	reference?: { data: Buffer; ext: string };
}

function deriveTitle(prompt: string): string {
	const clean = prompt.replace(/\s+/g, ' ').trim();
	if (!clean) return 'Custom branch';
	const words = clean.split(' ').slice(0, 6).join(' ');
	return (words.length > 60 ? `${words.slice(0, 57)}…` : words).replace(/^[a-z]/, (ch) => ch.toUpperCase());
}

export class BranchIdeaService {
	constructor(
		private readonly repo: Repo,
		private readonly analysis: PanelAnalysisService,
		private readonly text: TextProvider,
		private readonly storage: LocalStorage
	) {}

	/** User-authored fourth branch: a text prompt, a reference image, or both. */
	async createCustom(panelId: string, input: CustomIdeaInput): Promise<BranchIdea> {
		const panel = this.repo.getPanel(panelId);
		if (!panel) throw notFound('Panel not found');

		const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
		if (prompt.length > MAX_CUSTOM_PROMPT_CHARS) {
			throw new HttpError(400, 'bad_request', `Custom prompt is limited to ${MAX_CUSTOM_PROMPT_CHARS} characters`);
		}
		if (!prompt && !input.reference) throw new HttpError(400, 'bad_request', 'Add a prompt or a reference image for the custom branch');

		const createdAt = nowIso();
		const ideaId = newId('idea');
		let referenceImageUrl: string | null = null;
		if (input.reference) {
			const saved = await this.storage.save(input.reference.data, 'uploads', `ref-${ideaId}`, input.reference.ext);
			referenceImageUrl = saved.url;
		}

		const title =
			(typeof input.title === 'string' && input.title.trim().slice(0, 80)) ||
			deriveTitle(prompt || 'Custom branch from reference image');
		const idea: BranchIdea = {
			id: ideaId,
			panelId,
			branchType: 'custom',
			title,
			description: prompt || 'Continue from the reference image, keeping the comic continuity.',
			shotSuggestion: '',
			tone: 'custom',
			referenceImageUrl,
			direction: input.direction === 'before' ? 'before' : 'after',
			createdAt,
			versions: [
				{
					title,
					description: prompt || 'Continue from the reference image, keeping the comic continuity.',
					tone: 'custom',
					shotSuggestion: '',
					createdAt
				}
			],
			versionIndex: 0
		};

		this.repo.insertIdeas([idea]);
		this.repo.touchProject(panel.projectId, createdAt);
		return idea;
	}

	async generate(
		panelId: string,
		instruction?: string,
		direction: GenerationDirection = 'after',
		append = false
	): Promise<{ ideas: BranchIdea[]; sceneSummary: SceneSummary }> {
		const panel = this.repo.getPanel(panelId);
		if (!panel) throw notFound('Panel not found');
		const dir: GenerationDirection = direction === 'before' ? 'before' : 'after';

		const cleanInstruction = instruction?.trim().slice(0, 300) || undefined;
		let summary: SceneSummary;
		try {
			summary = await this.analysis.ensureSummaryForPanel(panel);
		} catch (err) {
			throw new HttpError(502, 'text_provider_error', `Could not read the panel: ${safeErrorMessage(err)}`);
		}

		// "Show more" keeps the current options, so the new batch must avoid repeating them.
		// A fresh generate replaces them, so it starts clean.
		const existingIdeas = append
			? this.repo
					.listIdeasForPanel(panelId)
					.filter((idea) => idea.direction === dir && idea.branchType !== 'custom')
					.map((idea) => ({ branchType: idea.branchType, title: idea.title, description: idea.description }))
			: [];
		const project = this.repo.getProject(panel.projectId);
		const bible = {
			stylePrompt: project?.stylePrompt ?? '',
			cast: project?.cast ?? []
		};
		const history = dir === 'before' ? [] : this.buildHistory(panel);
		const currentMemory = this.memory(panel, summary);
		if (currentMemory) history.push('Current panel: ' + currentMemory);

		let drafts;
		try {
			drafts = await this.text.suggestBranches({
				summary,
				instruction: cleanInstruction,
				direction: dir,
				history,
				bible,
				existingIdeas
			});
		} catch (err) {
			throw new HttpError(502, 'text_provider_error', `Could not generate ideas: ${safeErrorMessage(err)}`);
		}

		let ideasDrafts;
		try {
			ideasDrafts = normalizeIdeas(drafts, cleanInstruction, summary, { direction: dir });
		} catch (err) {
			throw new HttpError(502, 'text_provider_error', `Could not generate ideas: ${safeErrorMessage(err)}`);
		}

		const createdAt = nowIso();
		const ideas: BranchIdea[] = ideasDrafts.map((draft) => ({
			id: newId('idea'),
			panelId,
			referenceImageUrl: null,
			direction: dir,
			createdAt,
			versions: [
				{
					title: draft.title,
					description: draft.description,
					tone: draft.tone,
					shotSuggestion: draft.shotSuggestion,
					createdAt
				}
			],
			versionIndex: 0,
			...draft
		}));

		// Fresh generation replaces this direction's unused suggestions; "Show more" appends without deleting.
		if (!append) this.repo.deleteUnrenderedIdeas(panelId, dir);
		this.repo.insertIdeas(ideas);
		this.repo.touchProject(panel.projectId, createdAt);
		const current = this.repo
			.listIdeasForPanel(panelId)
			.filter((idea) => idea.direction === dir && idea.branchType !== 'custom');
		return { ideas: current, sceneSummary: summary };
	}

	async reroll(ideaId: string, instruction?: string): Promise<BranchIdea> {
		const idea = this.repo.getIdea(ideaId);
		if (!idea) throw notFound('Branch idea not found');
		if (idea.branchType === 'custom') {
			throw badRequest('Custom branches are yours — only generated ideas can be rerolled');
		}
		const panel = this.repo.getPanel(idea.panelId);
		if (!panel) throw notFound('Panel not found');
		const dir: GenerationDirection = idea.direction === 'before' ? 'before' : 'after';
		const cleanInstruction = instruction?.trim().slice(0, 300) || undefined;

		let summary: SceneSummary;
		try {
			summary = await this.analysis.ensureSummaryForPanel(panel);
		} catch (err) {
			throw new HttpError(502, 'text_provider_error', `Could not read the panel: ${safeErrorMessage(err)}`);
		}

		// Never repeat a previous take on this card, or any take/option on another card.
		const otherCards = this.repo
			.listAllIdeasForPanel(panel.id)
			.filter(
				(other) =>
					other.id !== idea.id &&
					other.direction === dir &&
					other.branchType !== 'custom'
			);
		const avoidIdeas = [
			...idea.versions.map((version) => ({
				branchType: idea.branchType,
				title: version.title,
				description: version.description
			})),
			...otherCards.flatMap((other) =>
				other.versions.map((version) => ({
					branchType: other.branchType,
					title: version.title,
					description: version.description
				}))
			)
		];

		const project = this.repo.getProject(panel.projectId);
		const bible = {
			stylePrompt: project?.stylePrompt ?? '',
			cast: project?.cast ?? []
		};
		const history = dir === 'before' ? [] : this.buildHistory(panel);
		const currentMemory = this.memory(panel, summary);
		if (currentMemory) history.push('Current panel: ' + currentMemory);

		let draft: IdeaDraft | null = null;
		let lastError: unknown = null;
		for (let attempt = 0; attempt < 2; attempt += 1) {
			try {
				draft = await this.text.rerollIdea({
					summary,
					idea,
					avoidIdeas,
					instruction: cleanInstruction,
					history,
					bible
				});
				break;
			} catch (err) {
				lastError = err;
				if (err instanceof IdeaValidationError && attempt === 0) continue;
				throw new HttpError(502, 'text_provider_error', `Could not reroll the idea: ${safeErrorMessage(err)}`);
			}
		}
		if (!draft) {
			throw new HttpError(502, 'text_provider_error', `Could not reroll the idea: ${safeErrorMessage(lastError)}`);
		}

		const createdAt = nowIso();
		const updated = this.repo.appendIdeaVersion(
			ideaId,
			{
				title: draft.title,
				description: draft.description,
				tone: draft.tone,
				shotSuggestion: draft.shotSuggestion
			},
			createdAt
		);
		if (!updated) throw notFound('Branch idea not found');
		this.repo.touchProject(panel.projectId, createdAt);
		return updated;
	}

	setVersion(ideaId: string, index: number): BranchIdea {
		const idea = this.repo.getIdea(ideaId);
		if (!idea) throw notFound('Branch idea not found');
		if (!Number.isInteger(index) || index < 0 || index >= idea.versions.length) {
			throw badRequest('That version does not exist');
		}
		const updated = this.repo.setIdeaVersion(ideaId, index);
		if (!updated) throw notFound('Branch idea not found');
		const panel = this.repo.getPanel(idea.panelId);
		if (panel) this.repo.touchProject(panel.projectId, nowIso());
		return updated;
	}

	private memory(panel: Panel, summary = panel.sceneSummary): string {
		const letters = panel.layout?.letters ?? (panel.sourceType === 'generated' ? summary?.placement?.letters : []);
		return [summary?.storyThreads, summary?.camera, ...(letters ?? []).map(l => `${l.speaker || l.kind}: ${l.text}`)]
			.filter(Boolean).join(' · ').slice(0,650);
	}

	/** Short ancestor history (oldest first) for continuity when scripting the next panel. */
	private buildHistory(panel: Panel): string[] {
		const beats: string[] = [];
		const guard = new Set<string>();
		let cursorId: string | null = panel.parentPanelId;
		while (cursorId && !guard.has(cursorId) && beats.length < 4) {
			guard.add(cursorId);
			const cursor = this.repo.getPanel(cursorId);
			if (!cursor) break;
			const render = cursor.parentRenderId ? this.repo.getRender(cursor.parentRenderId) : null;
			const idea = render?.idea ?? null;
			const beat = [idea ? `${idea.title}: ${idea.description}` : cursor.selectedBranchLabel, this.memory(cursor)].filter(Boolean).join(' · ');
			if (beat) beats.push(beat);
			cursorId = cursor.parentPanelId;
		}
		return beats.reverse().slice(-4);
	}

	update(ideaId: string, patch: UpdateIdeaPatch): BranchIdea {
		const idea = this.repo.getIdea(ideaId);
		if (!idea) throw notFound('Branch idea not found');
		const clean: UpdateIdeaPatch = {};
		if (patch.title !== undefined) {
			const title = String(patch.title).trim().slice(0, 80);
			if (!title) throw new HttpError(400, 'bad_request', 'Title cannot be empty');
			clean.title = title;
		}
		if (patch.description !== undefined) {
			const description = String(patch.description).trim().slice(0, 600);
			if (!description) throw new HttpError(400, 'bad_request', 'Description cannot be empty');
			clean.description = description;
		}
		if (patch.tone !== undefined) clean.tone = String(patch.tone).trim().slice(0, 40);
		if (patch.shotSuggestion !== undefined) clean.shotSuggestion = String(patch.shotSuggestion).trim().slice(0, 60);
		const updated = this.repo.updateIdea(ideaId, clean);
		if (!updated) throw notFound('Branch idea not found');
		const panel = this.repo.getPanel(idea.panelId);
		if (panel) this.repo.touchProject(panel.projectId, nowIso());
		return updated;
	}
}
