import {
	MAX_CUSTOM_PROMPT_CHARS,
	type BranchIdea,
	type SceneSummary
} from '@hardlypanels/shared';
import { HttpError, notFound, safeErrorMessage } from '../utils/errors.js';
import { newId, nowIso } from '../utils/id.js';
import { normalizeIdeas, defaultIdeaDrafts, type IdeaDraft } from '../ai/prompts.js';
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
			createdAt
		};

		this.repo.insertIdeas([idea]);
		this.repo.touchProject(panel.projectId, createdAt);
		return idea;
	}

	async generate(panelId: string, instruction?: string): Promise<{ ideas: BranchIdea[]; sceneSummary: SceneSummary }> {
		const panel = this.repo.getPanel(panelId);
		if (!panel) throw notFound('Panel not found');

		const cleanInstruction = instruction?.trim().slice(0, 300) || undefined;
		let summary: SceneSummary;
		try {
			summary = await this.analysis.ensureSummaryForPanel(panel);
		} catch (err) {
			throw new HttpError(502, 'text_provider_error', `Could not read the panel: ${safeErrorMessage(err)}`);
		}

		let drafts: IdeaDraft[];
		try {
			drafts = await this.text.suggestBranches({ summary, instruction: cleanInstruction });
		} catch (err) {
			throw new HttpError(502, 'text_provider_error', `Could not generate ideas: ${safeErrorMessage(err)}`);
		}

		const normalized = normalizeIdeas(drafts, cleanInstruction, summary);
		// Guarantee the three options are actually different readings.
		const fallback = defaultIdeaDrafts(summary, cleanInstruction);
		const seen = new Set<string>();
		const ideasDrafts = normalized.map((draft, index) => {
			const key = draft.description.toLowerCase();
			if (seen.has(key)) return fallback[index];
			seen.add(key);
			return draft;
		});

		const createdAt = nowIso();
		const ideas: BranchIdea[] = ideasDrafts.map((draft) => ({
			id: newId('idea'),
			panelId,
			referenceImageUrl: null,
			createdAt,
			...draft
		}));

		// Keep ideas that already have renders (history); replace unused suggestions.
		this.repo.deleteUnrenderedIdeas(panelId);
		this.repo.insertIdeas(ideas);
		this.repo.touchProject(panel.projectId, createdAt);
		return { ideas, sceneSummary: summary };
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
