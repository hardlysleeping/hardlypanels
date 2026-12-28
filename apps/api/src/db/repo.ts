import {
	BRANCH_TYPES,
	findTemplate,
	type BranchIdea,
	type BranchIdeaVersion,
	type BranchType,
	type CoreBranchType,
	type GenerationDirection,
	type Panel,
	type PanelLink,
	type Project,
	type ProjectPatch,
	type ProjectSummary,
	type Render,
	type SceneSummary,
	type SpendCostSource,
	type SpendEvent,
	type SpendKind,
	type SpendModelRow,
	type SpendOperation
} from '@hardlypanels/shared';
import type { Db } from './client.js';
import { newId, nowIso } from '../utils/id.js';

type Row = Record<string, unknown>;

export interface PanelEdge {
	id: string;
	projectId: string;
	fromPanelId: string;
	toPanelId: string;
	canonical: boolean;
	branchType: BranchType | null;
	createdAt: string;
}

function str(v: unknown): string {
	return typeof v === 'string' ? v : '';
}

function strOrNull(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}

function parseSummary(raw: unknown): SceneSummary | null {
	if (typeof raw !== 'string' || !raw) return null;
	try {
		return JSON.parse(raw) as SceneSummary;
	} catch {
		return null;
	}
}

function parseCast(raw: unknown): string[] {
	if (typeof raw !== 'string' || !raw) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
	} catch {
		return [];
	}
}

export function mapProject(row: Row): Project {
	return {
		id: str(row.id),
		title: str(row.title),
		createdAt: str(row.created_at),
		updatedAt: str(row.updated_at),
		format: row.format === 'webtoon' ? 'webtoon' : 'panel',
		stylePrompt: str(row.style_prompt),
		cast: parseCast(row.cast_json)
	};
}

export function mapPanel(row: Row): Panel {
	return {
		id: str(row.id),
		projectId: str(row.project_id),
		parentPanelId: strOrNull(row.parent_panel_id),
		parentRenderId: strOrNull(row.parent_render_id),
		imageUrl: str(row.image_url),
		sourceType: row.source_type === 'generated' ? 'generated' : 'upload',
		layoutTemplate: str(row.layout_template) || 'full',
		layout: row.layout_json ? JSON.parse(str(row.layout_json)) : null,
		sceneSummary: parseSummary(row.scene_summary),
		userNote: strOrNull(row.user_note),
		selectedBranchLabel: strOrNull(row.selected_branch_label),
		createdAt: str(row.created_at)
	};
}

function parseVersions(raw: unknown, fallback: BranchIdeaVersion): BranchIdeaVersion[] {
	if (typeof raw !== 'string' || !raw) return [fallback];
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [fallback];
		const versions = parsed
			.map((item) => {
				if (!item || typeof item !== 'object') return null;
				const value = item as Record<string, unknown>;
				const title = str(value.title);
				const description = str(value.description);
				if (!title || !description) return null;
				return {
					title,
					description,
					tone: str(value.tone),
					shotSuggestion: str(value.shotSuggestion),
					createdAt: str(value.createdAt) || fallback.createdAt
				};
			})
			.filter((item): item is BranchIdeaVersion => item !== null);
		return versions.length > 0 ? versions : [fallback];
	} catch {
		return [fallback];
	}
}

export function mapIdea(row: Row): BranchIdea {
	const createdAt = str(row.created_at);
	const active: BranchIdeaVersion = {
		title: str(row.title),
		description: str(row.description),
		tone: str(row.tone),
		shotSuggestion: str(row.shot_suggestion),
		createdAt
	};
	const versions = parseVersions(row.versions_json, active);
	const rawIndex = Number(row.version_index);
	const versionIndex = Number.isInteger(rawIndex) ? Math.min(Math.max(rawIndex, 0), versions.length - 1) : versions.length - 1;
	const normalizedVersions = versions.map((version, index) =>
		index === versionIndex ? { ...version, ...active, createdAt: version.createdAt } : version
	);
	return {
		id: str(row.id),
		panelId: str(row.panel_id),
		branchType: str(row.branch_type) as BranchType,
		title: active.title,
		description: active.description,
		shotSuggestion: active.shotSuggestion,
		tone: active.tone,
		referenceImageUrl: strOrNull(row.reference_image_url),
		direction: row.direction === 'before' ? 'before' : 'after',
		createdAt,
		versions: normalizedVersions,
		versionIndex
	};
}

function parsePartial(raw: unknown): Array<string | null> {
	if (!raw) return [];
	try {
		const urls = JSON.parse(str(raw));
		return Array.isArray(urls) ? urls.map((v) => typeof v === 'string' ? v : null) : [];
	} catch {
		return [];
	}
}

function mapRender(row: Row): Render {
	const panelCount = findTemplate(str(row.layout_template))?.count ?? 1;
	const ideaId = strOrNull(row.i_id);
	return {
		id: str(row.id),
		panelId: str(row.panel_id),
		branchIdeaId: str(row.branch_idea_id),
		promptUsed: str(row.prompt_used),
		layoutTemplate: str(row.layout_template),
		panelCount,
		completedPanels: row.status === 'done' ? panelCount : parsePartial(row.partial_json).slice(0, panelCount).filter(Boolean).length,
		imageUrl: strOrNull(row.image_url),
		status: (row.status === 'done' || row.status === 'failed' ? row.status : 'pending') as Render['status'],
		error: strOrNull(row.error),
		costUsd: typeof row.cost_usd === 'number' ? row.cost_usd : 0,
		selectedPanelId: strOrNull(row.selected_panel_id),
		createdAt: str(row.created_at),
		idea: row.idea_json ? JSON.parse(str(row.idea_json)) : ideaId
			? {
					id: ideaId,
					branchType: str(row.i_branch_type) as BranchType,
					title: str(row.i_title),
					description: str(row.i_description),
					tone: str(row.i_tone),
					shotSuggestion: str(row.i_shot),
					referenceImageUrl: strOrNull(row.i_reference_image_url),
					direction: row.i_direction === 'before' ? 'before' : 'after'
				}
			: null
	};
}

function mapEdge(row: Row): PanelEdge {
	const branchRaw = strOrNull(row.branch_type);
	return {
		id: str(row.id),
		projectId: str(row.project_id),
		fromPanelId: str(row.from_panel_id),
		toPanelId: str(row.to_panel_id),
		canonical: Number(row.canonical) === 1,
		branchType: branchRaw as BranchType | null,
		createdAt: str(row.created_at)
	};
}

function mapSpendEvent(row: Row): SpendEvent {
	const kind = row.kind === 'image' ? 'image' : 'text';
	const operation = row.operation === 'analyze' || row.operation === 'ideas' || row.operation === 'render'
		? (row.operation as SpendOperation)
		: 'analyze';
	const source = row.cost_source === 'provider' || row.cost_source === 'estimated' || row.cost_source === 'free'
		? (row.cost_source as SpendCostSource)
		: 'unknown';
	return {
		id: str(row.id),
		createdAt: str(row.created_at),
		kind,
		operation,
		provider: str(row.provider),
		model: str(row.model),
		inputTokens: typeof row.input_tokens === 'number' ? row.input_tokens : Number(row.input_tokens) || 0,
		outputTokens: typeof row.output_tokens === 'number' ? row.output_tokens : Number(row.output_tokens) || 0,
		costUsd: typeof row.cost_usd === 'number' ? row.cost_usd : Number(row.cost_usd) || 0,
		costSource: source
	};
}

const RENDER_SELECT = `
SELECT r.*, i.id AS i_id, i.branch_type AS i_branch_type, i.title AS i_title,
	i.description AS i_description, i.tone AS i_tone, i.shot_suggestion AS i_shot,
	i.reference_image_url AS i_reference_image_url, i.direction AS i_direction
FROM renders r LEFT JOIN branch_ideas i ON i.id = r.branch_idea_id`;

export class Repo {
	constructor(private readonly db: Db) {}

	transaction<T>(fn: () => T): T {
		this.db.exec('BEGIN');
		try {
			const out = fn();
			this.db.exec('COMMIT');
			return out;
		} catch (err) {
			this.db.exec('ROLLBACK');
			throw err;
		}
	}

	// ---- projects -------------------------------------------------------

	createProject(project: Project): Project {
		const format = project.format === 'webtoon' ? 'webtoon' : 'panel';
		const stylePrompt = project.stylePrompt ?? '';
		const cast = Array.isArray(project.cast) ? project.cast : [];
		this.db
			.prepare(
				`INSERT INTO projects (id, title, format, style_prompt, cast_json, created_at, updated_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)`
			)
			.run(project.id, project.title, format, stylePrompt, JSON.stringify(cast), project.createdAt, project.updatedAt);
		this.db.prepare('INSERT INTO project_state (project_id, current_panel_id) VALUES (?, NULL)').run(project.id);
		return { ...project, format, stylePrompt, cast };
	}

	getProject(id: string): Project | null {
		const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined;
		return row ? mapProject(row) : null;
	}

	touchProject(id: string, at: string): void {
		this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(at, id);
	}

	updateProject(id: string, patch: ProjectPatch, at = nowIso()): Project | null {
		const current = this.getProject(id);
		if (!current) return null;
		const nextTitle = patch.title ?? current.title;
		const nextFormat = patch.format ?? current.format;
		const nextStylePrompt = patch.stylePrompt ?? current.stylePrompt;
		const nextCast = patch.cast ?? current.cast;
		this.db
			.prepare(
				`UPDATE projects SET title = ?, format = ?, style_prompt = ?, cast_json = ?, updated_at = ? WHERE id = ?`
			)
			.run(nextTitle, nextFormat, nextStylePrompt, JSON.stringify(nextCast), at, id);
		return this.getProject(id);
	}

	listProjects(): ProjectSummary[] {
		const rows = this.db
			.prepare(
				`SELECT p.*, s.current_panel_id AS state_current_panel_id,
					(SELECT COUNT(*) FROM panels WHERE project_id = p.id) AS panel_count
				FROM projects p LEFT JOIN project_state s ON s.project_id = p.id
				ORDER BY p.updated_at DESC`
			)
			.all() as Row[];
		return rows.map((row) => {
			const project = mapProject(row);
			const currentId = strOrNull(row.state_current_panel_id);
			return {
				...project,
				currentPanel: currentId ? this.getPanel(currentId) : null,
				panelCount: typeof row.panel_count === 'number' ? row.panel_count : 0
			};
		});
	}

	getCurrentPanelId(projectId: string): string | null {
		const row = this.db.prepare('SELECT current_panel_id FROM project_state WHERE project_id = ?').get(projectId) as Row | undefined;
		return row ? strOrNull(row.current_panel_id) : null;
	}

	setCurrentPanel(projectId: string, panelId: string | null): void {
		this.db
			.prepare(
				`INSERT INTO project_state (project_id, current_panel_id) VALUES (?, ?)
				ON CONFLICT(project_id) DO UPDATE SET current_panel_id = excluded.current_panel_id`
			)
			.run(projectId, panelId);
	}

	// ---- panels ---------------------------------------------------------

	insertPanel(panel: Panel, summarySource: string | null = null): Panel {
		this.db
			.prepare(
				`INSERT INTO panels (id, project_id, parent_panel_id, parent_render_id, image_url, source_type, scene_summary, summary_source, user_note, selected_branch_label, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				panel.id,
				panel.projectId,
				panel.parentPanelId,
				panel.parentRenderId,
				panel.imageUrl,
				panel.sourceType,
				panel.sceneSummary ? JSON.stringify(panel.sceneSummary) : null,
				panel.sceneSummary ? summarySource : null,
				panel.userNote,
				panel.selectedBranchLabel,
				panel.createdAt
			);
		return panel;
	}

	getPanel(id: string): Panel | null {
		const row = this.db.prepare('SELECT p.*, r.layout_template FROM panels p LEFT JOIN renders r ON p.parent_render_id = r.id WHERE p.id = ?').get(id) as Row | undefined;
		return row ? mapPanel(row) : null;
	}

	listPanelsByProject(projectId: string): Panel[] {
		const rows = this.db
			.prepare('SELECT p.*, r.layout_template FROM panels p LEFT JOIN renders r ON p.parent_render_id = r.id WHERE p.project_id = ? ORDER BY p.created_at ASC, p.rowid ASC')
			.all(projectId) as Row[];
		return rows.map(mapPanel);
	}

	saveLayout(panel: Panel, layout: Panel['layout']): void {
		this.db.prepare('UPDATE panels SET layout_json = ? WHERE id = ?').run(JSON.stringify(layout), panel.id);
		this.touchProject(panel.projectId, nowIso());
	}

	setPanelSummary(panelId: string, summary: SceneSummary, source?: string | null): void {
		if (source === undefined) {
			this.db.prepare('UPDATE panels SET scene_summary = ? WHERE id = ?').run(JSON.stringify(summary), panelId);
			return;
		}
		this.db
			.prepare('UPDATE panels SET scene_summary = ?, summary_source = ? WHERE id = ?')
			.run(JSON.stringify(summary), source, panelId);
	}

	getSummarySource(panelId: string): string | null {
		const row = this.db.prepare('SELECT summary_source FROM panels WHERE id = ?').get(panelId) as Row | undefined;
		return row ? strOrNull(row.summary_source) : null;
	}

	updatePanelParent(panelId: string, parentPanelId: string | null): void {
		this.db.prepare('UPDATE panels SET parent_panel_id = ? WHERE id = ?').run(parentPanelId, panelId);
	}

	// ---- panel edges ----------------------------------------------------

	listEdges(projectId: string): PanelEdge[] {
		const rows = this.db
			.prepare('SELECT * FROM panel_edges WHERE project_id = ? ORDER BY created_at ASC, rowid ASC')
			.all(projectId) as Row[];
		return rows.map(mapEdge);
	}

	listLinks(projectId: string): PanelLink[] {
		return this.listEdges(projectId).map((edge) => ({
			fromPanelId: edge.fromPanelId,
			toPanelId: edge.toPanelId,
			canonical: edge.canonical,
			branchType: edge.branchType
		}));
	}

	getEdge(fromPanelId: string, toPanelId: string): PanelEdge | null {
		const row = this.db
			.prepare('SELECT * FROM panel_edges WHERE from_panel_id = ? AND to_panel_id = ?')
			.get(fromPanelId, toPanelId) as Row | undefined;
		return row ? mapEdge(row) : null;
	}

	upsertEdge(input: {
		projectId: string;
		fromPanelId: string;
		toPanelId: string;
		canonical: boolean;
		branchType?: BranchType | null;
		createdAt?: string;
	}): PanelEdge {
		const createdAt = input.createdAt ?? nowIso();
		this.db
			.prepare(
				`INSERT INTO panel_edges (id, project_id, from_panel_id, to_panel_id, canonical, branch_type, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(from_panel_id, to_panel_id) DO UPDATE SET
					canonical = excluded.canonical,
					branch_type = COALESCE(excluded.branch_type, panel_edges.branch_type)`
			)
			.run(
				newId('edge'),
				input.projectId,
				input.fromPanelId,
				input.toPanelId,
				input.canonical ? 1 : 0,
				input.branchType ?? null,
				createdAt
			);
		const edge = this.getEdge(input.fromPanelId, input.toPanelId);
		if (!edge) throw new Error('Edge upsert failed');
		return edge;
	}

	/** Demote every canonical edge entering a panel to an alternate fork edge. */
	clearCanonicalIncoming(projectId: string, toPanelId: string): void {
		this.db
			.prepare('UPDATE panel_edges SET canonical = 0 WHERE project_id = ? AND to_panel_id = ? AND canonical = 1')
			.run(projectId, toPanelId);
	}

	// ---- branch ideas ---------------------------------------------------

	insertIdeas(ideas: BranchIdea[]): void {
		const stmt = this.db.prepare(
			`INSERT INTO branch_ideas (id, panel_id, branch_type, title, description, shot_suggestion, tone, reference_image_url, direction, versions_json, version_index, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		);
		this.transaction(() => {
			for (const idea of ideas) {
				const version: BranchIdeaVersion = {
					title: idea.title,
					description: idea.description,
					tone: idea.tone,
					shotSuggestion: idea.shotSuggestion,
					createdAt: idea.createdAt
				};
				const versions = idea.versions?.length ? idea.versions : [version];
				const versionIndex = Math.min(Math.max(idea.versionIndex ?? 0, 0), versions.length - 1);
				stmt.run(
					idea.id,
					idea.panelId,
					idea.branchType,
					idea.title,
					idea.description,
					idea.shotSuggestion,
					idea.tone,
					idea.referenceImageUrl ?? null,
					idea.direction === 'before' ? 'before' : 'after',
					JSON.stringify(versions),
					versionIndex,
					idea.createdAt
				);
			}
		});
	}

	getIdea(id: string): BranchIdea | null {
		const row = this.db.prepare('SELECT * FROM branch_ideas WHERE id = ?').get(id) as Row | undefined;
		return row ? mapIdea(row) : null;
	}

	/**
	 * The current suggestion set for a panel: the newest idea for each core branch
	 * (natural, drama, twist) per direction (after/before), plus every custom branch,
	 * which the user authored.
	 */
	listIdeasForPanel(panelId: string): BranchIdea[] {
		const all = this.listAllIdeasForPanel(panelId);
		const core = all.filter(
			(idea) => idea.branchType !== 'custom' && (BRANCH_TYPES as readonly string[]).includes(idea.branchType)
		);
		const customIdeas = all.filter((idea) => idea.branchType === 'custom');
		return [...core, ...customIdeas];
	}

	listAllIdeasForPanel(panelId: string): BranchIdea[] {
		const rows = this.db.prepare('SELECT * FROM branch_ideas WHERE panel_id = ? ORDER BY rowid ASC').all(panelId) as Row[];
		return rows.map(mapIdea);
	}

	/**
	 * Remove stale generated suggestions for one direction that were never rendered;
	 * custom user branches and the other direction stay.
	 */
	deleteUnrenderedIdeas(panelId: string, direction: GenerationDirection = 'after'): void {
		this.db
			.prepare(
				`DELETE FROM branch_ideas WHERE panel_id = ? AND direction = ? AND edited = 0 AND branch_type != 'custom' AND id NOT IN (
					SELECT branch_idea_id FROM renders WHERE panel_id = ?
				)`
			)
			.run(panelId, direction === 'before' ? 'before' : 'after', panelId);
	}

	updateIdea(id: string, patch: Partial<Pick<BranchIdea, 'title' | 'description' | 'tone' | 'shotSuggestion'>>): BranchIdea | null {
		const current = this.getIdea(id);
		if (!current) return null;
		const next = {
			title: patch.title ?? current.title,
			description: patch.description ?? current.description,
			tone: patch.tone ?? current.tone,
			shotSuggestion: patch.shotSuggestion ?? current.shotSuggestion
		};
		const versions = current.versions.map((version, index) =>
			index === current.versionIndex ? { ...version, ...next } : version
		);
		this.db
			.prepare(
				'UPDATE branch_ideas SET edited = 1, title = ?, description = ?, tone = ?, shot_suggestion = ?, versions_json = ? WHERE id = ?'
			)
			.run(next.title, next.description, next.tone, next.shotSuggestion, JSON.stringify(versions), id);
		const updated = this.getIdea(id);
		if (!updated) return null;
		return updated;
	}

	/** Add a freshly generated take to this card and make it the active version. */
	appendIdeaVersion(
		id: string,
		draft: Pick<BranchIdea, 'title' | 'description' | 'tone' | 'shotSuggestion'>,
		createdAt: string
	): BranchIdea | null {
		const current = this.getIdea(id);
		if (!current) return null;
		const versions = [
			...current.versions,
			{
				title: draft.title,
				description: draft.description,
				tone: draft.tone,
				shotSuggestion: draft.shotSuggestion,
				createdAt
			}
		];
		const versionIndex = versions.length - 1;
		this.db
			.prepare(
				'UPDATE branch_ideas SET title = ?, description = ?, tone = ?, shot_suggestion = ?, versions_json = ?, version_index = ? WHERE id = ?'
			)
			.run(
				draft.title,
				draft.description,
				draft.tone,
				draft.shotSuggestion,
				JSON.stringify(versions),
				versionIndex,
				id
			);
		return this.getIdea(id);
	}

	setIdeaVersion(id: string, index: number): BranchIdea | null {
		const current = this.getIdea(id);
		if (!current) return null;
		const versions = current.versions;
		if (!Number.isInteger(index) || index < 0 || index >= versions.length) return null;
		const version = versions[index];
		this.db
			.prepare(
				'UPDATE branch_ideas SET title = ?, description = ?, tone = ?, shot_suggestion = ?, version_index = ? WHERE id = ?'
			)
			.run(version.title, version.description, version.tone, version.shotSuggestion, index, id);
		return this.getIdea(id);
	}

	// ---- renders --------------------------------------------------------

	insertRender(
		render: Pick<Render, 'id' | 'panelId' | 'branchIdeaId' | 'promptUsed' | 'createdAt' | 'layoutTemplate' | 'idea'>,
		resumeFrom: string | null = null
	): Render {
		this.db
			.prepare(
				`INSERT INTO renders (id, panel_id, branch_idea_id, prompt_used, status, cost_usd, created_at, layout_template, idea_json, resume_from)
				VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)`
			)
			.run(render.id, render.panelId, render.branchIdeaId, render.promptUsed, render.createdAt,
				render.layoutTemplate, JSON.stringify(render.idea), resumeFrom);
		const fresh = this.getRender(render.id);
		if (!fresh) throw new Error('Render insert failed');
		return fresh;
	}

	getRenderResumeFrom(id: string): string | null {
		const row = this.db.prepare('SELECT resume_from FROM renders WHERE id = ?').get(id) as Row | undefined;
		return row ? strOrNull(row.resume_from) : null;
	}

	/** Partial tile file URLs (cell-indexed) saved before a render finished or failed. */
	getRenderPartial(id: string): Array<string | null> {
		const row = this.db.prepare('SELECT partial_json FROM renders WHERE id = ?').get(id) as Row | undefined;
		return parsePartial(row?.partial_json);
	}

	hasPendingRender(ideaId: string): boolean {
		return !!this.db.prepare("SELECT 1 FROM renders WHERE branch_idea_id = ? AND status = 'pending' LIMIT 1").get(ideaId);
	}

	imageEstimate(model: string): { meanUsd: number; samples: number } | null {
		const row = this.db.prepare(`
			SELECT AVG(cost_usd) AS meanUsd, COUNT(*) AS samples FROM (
				SELECT cost_usd FROM spend_events
				WHERE provider = 'openrouter' AND kind = 'image' AND operation = 'render'
					AND model = ? AND cost_source = 'provider' AND cost_usd > 0
				ORDER BY created_at DESC, rowid DESC LIMIT 20
			)`).get(model) as { meanUsd: number; samples: number };
		return row.samples ? { meanUsd: row.meanUsd, samples: row.samples } : null;
	}

	setRenderPartial(id: string, urls: Array<string | null>, costUsd: number): void {
		this.db.prepare('UPDATE renders SET partial_json = ?, cost_usd = ? WHERE id = ?').run(JSON.stringify(urls), costUsd, id);
	}

	getRender(id: string): Render | null {
		const row = this.db.prepare(`${RENDER_SELECT} WHERE r.id = ?`).get(id) as Row | undefined;
		return row ? mapRender(row) : null;
	}

	listRendersForPanel(panelId: string): Render[] {
		const rows = this.db.prepare(`${RENDER_SELECT} WHERE r.panel_id = ? ORDER BY r.rowid DESC`).all(panelId) as Row[];
		return rows.map(mapRender);
	}

	updateRenderPrompt(id: string, prompt: string): void {
		this.db.prepare('UPDATE renders SET prompt_used = ? WHERE id = ?').run(prompt, id);
	}

	/** Commit the finished image and retire checkpoints together. Only after
	 * commit may the caller remove the returned files from disk. */
	markRenderDone(id: string, imageUrl: string, costUsd: number, projectId: string): string[] {
		return this.transaction(() => {
			const files: string[] = [];
			const seen = new Set<string>();
			let attempt: string | null = id;
			while (attempt && !seen.has(attempt)) {
				seen.add(attempt);
				const urls = this.getRenderPartial(attempt);
				if (!urls.length) break;
				for (const url of urls) if (url) files.push(url);
				this.db.prepare('UPDATE renders SET partial_json = NULL WHERE id = ?').run(attempt);
				attempt = this.getRenderResumeFrom(attempt);
			}
			this.db.prepare("UPDATE renders SET status = 'done', image_url = ?, cost_usd = ?, error = NULL WHERE id = ?").run(imageUrl, costUsd, id);
			this.touchProject(projectId, nowIso());
			return files;
		});
	}

	markRenderFailed(id: string, error: string, costUsd = 0): void {
		this.db.prepare("UPDATE renders SET status = 'failed', error = ?, cost_usd = ? WHERE id = ?").run(error, costUsd, id);
	}

	/** Fail renders left pending by a previous process so the UI stops polling them. */
	failPendingRenders(error: string): number {
		const result = this.db.prepare("UPDATE renders SET status = 'failed', error = ? WHERE status = 'pending'").run(error);
		return Number(result.changes);
	}

	setRenderSelectedPanel(renderId: string, panelId: string): void {
		this.db.prepare('UPDATE renders SET selected_panel_id = ? WHERE id = ?').run(panelId, renderId);
	}

	// ---- spend ----------------------------------------------------------

	insertSpendEvent(event: {
		id: string;
		createdAt: string;
		kind: SpendKind;
		operation: SpendOperation;
		provider: string;
		model: string;
		inputTokens: number;
		outputTokens: number;
		costUsd: number;
		costSource: SpendCostSource;
	}): void {
		this.db
			.prepare(
				`INSERT OR IGNORE INTO spend_events (id, created_at, kind, operation, provider, model, input_tokens, output_tokens, cost_usd, cost_source)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				event.id,
				event.createdAt,
				event.kind,
				event.operation,
				event.provider,
				event.model,
				event.inputTokens,
				event.outputTokens,
				event.costUsd,
				event.costSource
			);
	}

	listSpendEventsSince(sinceIso: string): SpendEvent[] {
		const rows = this.db
			.prepare('SELECT * FROM spend_events WHERE created_at >= ? ORDER BY created_at ASC, rowid ASC')
			.all(sinceIso) as Row[];
		return rows.map(mapSpendEvent);
	}

	listRecentSpendEvents(limit = 20): SpendEvent[] {
		const rows = this.db
			.prepare('SELECT * FROM spend_events ORDER BY created_at DESC, rowid DESC LIMIT ?')
			.all(limit) as Row[];
		return rows.map(mapSpendEvent);
	}

	sumSpendSince(sinceIso: string): number {
		const row = this.db
			.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS total FROM spend_events WHERE created_at >= ?')
			.get(sinceIso) as Row | undefined;
		return row ? Number(row.total) || 0 : 0;
	}

	sumSpendAll(): number {
		const row = this.db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS total FROM spend_events').get() as Row | undefined;
		return row ? Number(row.total) || 0 : 0;
	}

	listSpendByModel(): SpendModelRow[] {
		const rows = this.db
			.prepare(
				`SELECT model, kind, COUNT(*) AS calls, COALESCE(SUM(cost_usd), 0) AS total
				FROM spend_events
				GROUP BY model, kind
				ORDER BY total DESC, calls DESC`
			)
			.all() as Row[];
		return rows.map((row) => ({
			model: str(row.model),
			kind: row.kind === 'image' ? 'image' : 'text',
			calls: typeof row.calls === 'number' ? row.calls : Number(row.calls) || 0,
			costUsd: typeof row.total === 'number' ? row.total : Number(row.total) || 0
		}));
	}

	// ---- settings -------------------------------------------------------

	getSettings(): Record<string, string> {
		const rows = this.db.prepare('SELECT key, value FROM settings').all() as Row[];
		const out: Record<string, string> = {};
		for (const row of rows) {
			const key = str(row.key);
			if (key) out[key] = str(row.value);
		}
		return out;
	}

	setSetting(key: string, value: string, at: string): void {
		this.db
			.prepare(
				`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
				ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
			)
			.run(key, value, at);
	}

	deleteSetting(key: string): void {
		this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
	}
}
