import { MAX_IDEAS_PER_RENDER, type Panel, type Render } from '@hardlypanels/shared';
import { badRequest, conflict, HttpError, notFound, safeErrorMessage } from '../utils/errors.js';
import { newId, nowIso } from '../utils/id.js';
import { buildRenderPrompt } from '../ai/prompts.js';
import type { Repo } from '../db/repo.js';
import type { LocalStorage } from '../storage/local.js';
import type { ImageProvider } from '../ai/image.js';
import type { PanelAnalysisService } from './panelAnalysisService.js';

export interface RenderRequest {
	ideaIds: string[];
	/** Full prompt override (used by "Edit prompt" flows). */
	prompt?: string;
}

export class PanelRenderService {
	private readonly jobs = new Set<Promise<void>>();

	constructor(
		private readonly repo: Repo,
		private readonly storage: LocalStorage,
		private readonly image: ImageProvider,
		private readonly analysis: PanelAnalysisService
	) {}

	/** Create pending render(s) for the selected ideas and start processing in the background. */
	requestRenders(panelId: string, input: RenderRequest): Render[] {
		const panel = this.repo.getPanel(panelId);
		if (!panel) throw notFound('Panel not found');

		const ideaIds = Array.from(new Set((input.ideaIds ?? []).filter((id) => typeof id === 'string' && id.length > 0)));
		if (ideaIds.length === 0) throw badRequest('Select at least one idea to render');
		if (ideaIds.length > MAX_IDEAS_PER_RENDER) throw badRequest(`Render at most ${MAX_IDEAS_PER_RENDER} branches at once`);

		const promptOverride = typeof input.prompt === 'string' ? input.prompt.trim().slice(0, 6000) : '';
		if (promptOverride && ideaIds.length > 1) throw badRequest('A custom prompt can only apply to a single idea');
		if (input.prompt !== undefined && !promptOverride) throw badRequest('Prompt cannot be empty');

		const ideas = ideaIds.map((id) => {
			const idea = this.repo.getIdea(id);
			if (!idea || idea.panelId !== panelId) throw badRequest('Idea does not belong to this panel');
			return idea;
		});

		const createdAt = nowIso();
		const renders = ideas.map((idea) =>
			this.repo.insertRender({
				id: newId('render'),
				panelId,
				branchIdeaId: idea.id,
				promptUsed: promptOverride,
				createdAt
			})
		);
		this.repo.touchProject(panel.projectId, createdAt);

		for (const render of renders) this.spawn(render.id);
		return renders;
	}

	rerender(renderId: string, promptOverride?: string): Render {
		const previous = this.repo.getRender(renderId);
		if (!previous) throw notFound('Render not found');
		const idea = this.repo.getIdea(previous.branchIdeaId);
		if (!idea) throw badRequest('The idea behind this render no longer exists');

		let promptUsed = previous.promptUsed;
		if (promptOverride !== undefined) {
			const clean = String(promptOverride).trim().slice(0, 6000);
			if (!clean) throw badRequest('Prompt cannot be empty');
			promptUsed = clean;
		}

		const createdAt = nowIso();
		const render = this.repo.insertRender({
			id: newId('render'),
			panelId: previous.panelId,
			branchIdeaId: previous.branchIdeaId,
			promptUsed,
			createdAt
		});
		const panel = this.repo.getPanel(previous.panelId);
		if (panel) this.repo.touchProject(panel.projectId, createdAt);
		this.spawn(render.id);
		return render;
	}

	selectRender(renderId: string): { panel: Panel; currentPanelId: string } {
		const render = this.repo.getRender(renderId);
		if (!render) throw notFound('Render not found');
		if (render.status !== 'done' || !render.imageUrl) {
			throw conflict('render_not_ready', render.status === 'failed' ? 'That render failed — rerender it first.' : 'That render is still in progress.');
		}
		const sourcePanel = this.repo.getPanel(render.panelId);
		if (!sourcePanel) throw notFound('Source panel not found');

		const existingChild = render.selectedPanelId ? this.repo.getPanel(render.selectedPanelId) : null;
		if (existingChild) {
			this.repo.setCurrentPanel(sourcePanel.projectId, existingChild.id);
			return { panel: existingChild, currentPanelId: existingChild.id };
		}

		const createdAt = nowIso();
		const direction = render.idea?.direction === 'before' ? 'before' : 'after';
		const branchType = render.idea?.branchType ?? null;
		const oldParentId =
			direction === 'before' && sourcePanel.parentPanelId && this.repo.getPanel(sourcePanel.parentPanelId)
				? sourcePanel.parentPanelId
				: null;

		const child: Panel = {
			id: newId('panel'),
			projectId: sourcePanel.projectId,
			parentPanelId: direction === 'before' ? oldParentId : sourcePanel.id,
			parentRenderId: render.id,
			imageUrl: render.imageUrl,
			sourceType: 'generated',
			sceneSummary: null,
			userNote: null,
			selectedBranchLabel: render.idea?.title ?? null,
			createdAt
		};

		this.repo.transaction(() => {
			this.repo.insertPanel(child);
			if (direction === 'before') {
				// Splice the new panel B between old parent A and source panel P: A → B → P.
				this.repo.clearCanonicalIncoming(sourcePanel.projectId, sourcePanel.id);
				this.repo.upsertEdge({
					projectId: sourcePanel.projectId,
					fromPanelId: child.id,
					toPanelId: sourcePanel.id,
					canonical: true,
					branchType,
					createdAt
				});
				if (oldParentId) {
					this.repo.upsertEdge({
						projectId: sourcePanel.projectId,
						fromPanelId: oldParentId,
						toPanelId: child.id,
						canonical: true,
						branchType,
						createdAt
					});
				}
				this.repo.updatePanelParent(sourcePanel.id, child.id);
			} else {
				this.repo.upsertEdge({
					projectId: sourcePanel.projectId,
					fromPanelId: sourcePanel.id,
					toPanelId: child.id,
					canonical: true,
					branchType,
					createdAt
				});
			}
			this.repo.setRenderSelectedPanel(render.id, child.id);
			this.repo.setCurrentPanel(sourcePanel.projectId, child.id);
			this.repo.touchProject(sourcePanel.projectId, createdAt);
		});

		return { panel: child, currentPanelId: child.id };
	}

	setCurrentPanel(projectId: string, panelId: string): string {
		const panel = this.repo.getPanel(panelId);
		if (!panel || panel.projectId !== projectId) throw notFound('Panel not found in this project');
		this.repo.setCurrentPanel(projectId, panelId);
		this.repo.touchProject(projectId, nowIso());
		return panelId;
	}

	/** Resolves once every background render job started so far has settled (used by tests and shutdown). */
	async settle(): Promise<void> {
		while (this.jobs.size > 0) {
			await Promise.allSettled(Array.from(this.jobs));
		}
	}

	private spawn(renderId: string): void {
		const job = this.processRender(renderId)
			.catch(() => {
				/* processRender records failures on the render row */
			})
			.finally(() => {
				this.jobs.delete(job);
			});
		this.jobs.add(job);
	}

	private async processRender(renderId: string): Promise<void> {
		const render = this.repo.getRender(renderId);
		if (!render || render.status !== 'pending') return;
		try {
			const panel = this.repo.getPanel(render.panelId);
			if (!panel) throw new Error('Source panel not found');
			const idea = render.idea;

			const project = this.repo.getProject(panel.projectId);
			const direction = idea?.direction === 'before' ? 'before' : 'after';
			const format = project?.format === 'webtoon' ? 'webtoon' : 'panel';
			const bible = {
				stylePrompt: project?.stylePrompt ?? '',
				cast: project?.cast ?? []
			};

			let promptUsed = render.promptUsed;
			if (!promptUsed) {
				const summary = await this.analysis.ensureSummaryForPanel(panel);
				const extraDirection =
					idea?.branchType === 'custom' && idea.description ? idea.description : undefined;
				promptUsed = buildRenderPrompt({
					summary,
					idea: idea ?? {
						branchType: 'natural',
						title: direction === 'before' ? 'Previous beat' : 'Next beat',
						description: 'Continue the story by one beat.',
						tone: 'steady',
						shotSuggestion: summary.camera
					},
					extraDirection,
					hasReferenceImage: !!idea?.referenceImageUrl,
					direction,
					bible,
					format
				});
				this.repo.updateRenderPrompt(render.id, promptUsed);
			}

			const sourceDataUrl = await this.storage.toDataUrl(panel.imageUrl);
			let referenceDataUrl: string | undefined;
			if (idea?.referenceImageUrl) {
				referenceDataUrl = await this.storage.toDataUrl(idea.referenceImageUrl);
			}
			const result = await this.image.edit({
				sourceDataUrl,
				prompt: promptUsed,
				referenceDataUrl,
				format,
				direction,
				meta: idea
					? {
							title: idea.title,
							description: idea.description,
							branchType: idea.branchType,
							tone: idea.tone,
							shotSuggestion: idea.shotSuggestion,
							format,
							direction
						}
					: undefined
			});
			const saved = await this.storage.save(result.data, 'renders', render.id, result.ext);
			this.repo.markRenderDone(render.id, saved.url, result.costUsd);
			this.repo.touchProject(panel.projectId, nowIso());
		} catch (err) {
			const message = err instanceof HttpError ? err.message : safeErrorMessage(err);
			this.repo.markRenderFailed(renderId, message);
		}
	}
}
