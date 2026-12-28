/**
 * Shared contracts between the API and the web client.
 * Pure data + constants: no runtime dependencies, safe in both Node and the browser.
 */

export const BRANCH_TYPES = ['natural', 'drama', 'twist', 'action', 'mystery', 'comedy'] as const;
export type CoreBranchType = (typeof BRANCH_TYPES)[number];
export type BranchType = CoreBranchType | 'custom';

export const STORY_FORMATS = ['panel', 'webtoon'] as const;
export type StoryFormat = (typeof STORY_FORMATS)[number];

export const GENERATION_DIRECTIONS = ['after', 'before'] as const;
export type GenerationDirection = (typeof GENERATION_DIRECTIONS)[number];

export const BRANCH_META: Record<CoreBranchType, { label: string; blurb: string }> = {
	natural: { label: 'Natural', blurb: 'Most likely next beat' },
	drama: { label: 'Drama', blurb: 'Emotion turned up' },
	twist: { label: 'Twist', blurb: 'Surprise, reveal or interruption' },
	action: { label: 'Action', blurb: 'Movement, chase or confrontation' },
	mystery: { label: 'Mystery', blurb: 'A clue, question or hidden detail' },
	comedy: { label: 'Comedy', blurb: 'Light beat, joke or awkward mishap' }
};

export const CUSTOM_BRANCH_META = { label: 'Custom', blurb: 'Your prompt or reference image' } as const;

export function branchMeta(type: BranchType): { label: string; blurb: string } {
	return type !== 'custom' && type in BRANCH_META ? BRANCH_META[type as CoreBranchType] : CUSTOM_BRANCH_META;
}

export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
export const UPLOAD_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const MAX_IDEAS_PER_RENDER = 3;
export const MAX_CUSTOM_PROMPT_CHARS = 2000;

export interface SceneSummary {
	placement?: import('./lettering.js').Placement;
	storyThreads?: string;
	characters: string[];
	setting: string;
	visible_actions: string;
	emotional_state: string;
	style: string;
	camera: string;
	continuity_notes: string;
	likely_story_context: string;
}

export interface BranchIdeaVersion {
	title: string;
	description: string;
	tone: string;
	shotSuggestion: string;
	createdAt: string;
}

export interface BranchIdea {
	id: string;
	panelId: string;
	branchType: BranchType;
	title: string;
	description: string;
	shotSuggestion: string;
	tone: string;
	/** Uploaded image used as the basis for a custom branch, served at /files/uploads/... */
	referenceImageUrl: string | null;
	/** Whether these ideas describe the panel after or immediately before this panel. */
	direction: GenerationDirection;
	createdAt: string;
	/** Every take for this card, oldest first; the active take is mirrored in the fields above. */
	versions: BranchIdeaVersion[];
	versionIndex: number;
}

export type RenderStatus = 'pending' | 'done' | 'failed';

export interface Render {
	id: string;
	panelId: string;
	branchIdeaId: string;
	promptUsed: string;
	imageUrl: string | null;
	status: RenderStatus;
	error: string | null;
	costUsd: number;
	selectedPanelId: string | null;
	/** Number of generated panel images composed into this render (1–4). */
	panelCount: number;
	/** Saved cells on an unfinished attempt, or all cells on a finished page. */
	completedPanels: number;
	/** Built-in layout template id chosen before generation (e.g. `wide-top-split`). */
	layoutTemplate: string;
	createdAt: string;
	idea: Pick<
		BranchIdea,
		'id' | 'branchType' | 'title' | 'description' | 'tone' | 'shotSuggestion' | 'referenceImageUrl' | 'direction'
	> | null;
}

export interface Panel {
	layoutTemplate?: string;
	layout?: import('./lettering.js').Layout | null;
	id: string;
	projectId: string;
	parentPanelId: string | null;
	parentRenderId: string | null;
	imageUrl: string;
	sourceType: 'upload' | 'generated';
	sceneSummary: SceneSummary | null;
	userNote: string | null;
	selectedBranchLabel: string | null;
	createdAt: string;
}

export interface Project {
	id: string;
	title: string;
	createdAt: string;
	updatedAt: string;
	/** 'panel' (default) or 'webtoon' (tall seamless vertical strips). */
	format: StoryFormat;
	/** Locked art style description, default ''. */
	stylePrompt: string;
	/** Continuity descriptions of recurring characters, default []. */
	cast: string[];
}

export interface ProjectPatch {
	title?: string;
	format?: StoryFormat;
	stylePrompt?: string;
	cast?: string[];
}

export interface ProjectSummary extends Project {
	currentPanel: Panel | null;
	panelCount: number;
}

export interface ProjectDetail {
	project: Project;
	currentPanel: Panel | null;
	currentPanelId: string | null;
}

export interface PanelDetail {
	panel: Panel;
	ideas: BranchIdea[];
	renders: Render[];
}

export interface TreePanel extends Panel {
	ideas: BranchIdea[];
	renders: Render[];
	children: TreePanel[];
}

export interface Breadcrumb {
	id: string;
	label: string;
}

export interface PanelLink {
	/** Earlier panel. */
	fromPanelId: string;
	/** Panel immediately after it. */
	toPanelId: string;
	/** True for the chosen story chain edge, false for alternate forks. */
	canonical: boolean;
	branchType: BranchType | null;
}

export interface ProjectTree {
	project: Project;
	currentPanelId: string | null;
	roots: TreePanel[];
	breadcrumb: Breadcrumb[];
	links: PanelLink[];
}

export interface ProviderInfo {
	text: 'openrouter' | 'local' | 'mock';
	image: 'openrouter' | 'local' | 'mock';
	textModel: string;
	ideasModel: string;
	imageModel: string;
	demo: boolean;
}

export interface HealthResponse {
	ok: true;
	version: string;
	providers: ProviderInfo;
	imageEstimate: { meanUsd: number; samples: number } | null;
}

export interface SecretStatus {
	/** True when a key is available from the in-app settings or the environment. */
	set: boolean;
	/** Masked preview (first/last few characters) — never the full key. */
	masked: string;
	source: 'settings' | 'env' | 'none';
}

export interface SettingsResponse {
	providers: ProviderInfo;
	openrouterApiKey: SecretStatus;
	textModel: string;
	ideasModel: string;
	imageModel: string;
	/** Which source the user has selected for ideas — may be `mock` until a key is saved. */
	textSource: 'openrouter' | 'local' | 'mock';
	/** OpenAI-compatible server used when the chat half runs local (default LM Studio). */
	localTextBaseUrl: string;
	localTextModel: string;
	localTextApiKey: SecretStatus;
	/** Which source the user has selected for renders — may be `mock` until a key is saved. */
	imageSource: 'openrouter' | 'local' | 'mock';
	/** OpenAI-compatible image server used when renders run local. */
	localImageBaseUrl: string;
	localImageModel: string;
	localImageApiKey: SecretStatus;
	defaults: {
		textModel: string;
		ideasModel: string;
		imageModel: string;
	};
	/** Provider halves that an environment variable has pinned to mock. */
	envLocked: {
		text: boolean;
		image: boolean;
	};
}

export interface SettingsPatch {
	openrouterApiKey?: string;
	textModel?: string;
	ideasModel?: string;
	imageModel?: string;
	textProvider?: 'openrouter' | 'local' | 'mock';
	localTextBaseUrl?: string;
	localTextModel?: string;
	localTextApiKey?: string;
	imageProvider?: 'openrouter' | 'local' | 'mock';
	localImageBaseUrl?: string;
	localImageModel?: string;
	localImageApiKey?: string;
	clearOpenRouterApiKey?: boolean;
	clearLocalTextApiKey?: boolean;
	clearLocalImageApiKey?: boolean;
}

export interface CustomIdeaResponse {
	idea: BranchIdea;
}

export type ModelProvider = 'openrouter' | 'openrouter-ideas' | 'openrouter-image' | 'local-text' | 'local-image';

export interface ModelOption {
	/** Model id as the provider expects it (e.g. `google/gemini-2.5-flash-lite`). */
	id: string;
	/** Human-friendly display name. */
	name: string;
}

export interface ModelsResponse {
	provider: ModelProvider;
	models: ModelOption[];
	/** `live` when fetched from the provider's public catalog, `fallback` when offline/curated. */
	source: 'live' | 'fallback';
	defaultModel: string;
	warning?: string;
}

export interface ApiErrorBody {
	error: {
		code: string;
		message: string;
	};
}

export interface UploadPanelResponse {
	panel: Panel;
	analysisError?: string;
}

export interface IdeasResponse {
	ideas: BranchIdea[];
	sceneSummary: SceneSummary;
}

export interface RenderRequestResponse {
	renders: Render[];
}

export interface SelectRenderResponse {
	panel: Panel;
	currentPanelId: string;
}

export interface ProjectsResponse {
	projects: ProjectSummary[];
}

export type SpendKind = 'text' | 'image';
export type SpendOperation = 'analyze' | 'ideas' | 'render';
export type SpendCostSource = 'provider' | 'estimated' | 'free' | 'unknown';

export interface SpendSummary {
	todayUsd: number;
	/** `openrouter` when the key's usage_daily answered, otherwise local logged calls. */
	source: 'openrouter' | 'local';
	keyConfigured: boolean;
	updatedAt: string;
}

export interface SpendProviderInfo {
	todayUsd: number;
	weekUsd: number;
	monthUsd: number;
	totalUsd: number;
	limitUsd: number | null;
	limitRemainingUsd: number | null;
	creditsTotalUsd: number | null;
	creditsUsedUsd: number | null;
}

export interface SpendBucket {
	key: string;
	label: string;
	costUsd: number;
}

export interface SpendModelRow {
	model: string;
	kind: SpendKind;
	costUsd: number;
	calls: number;
}

export interface SpendEvent {
	id: string;
	createdAt: string;
	kind: SpendKind;
	operation: SpendOperation;
	provider: string;
	model: string;
	costUsd: number;
	costSource: SpendCostSource;
	inputTokens: number;
	outputTokens: number;
}

export interface SpendReport {
	summary: SpendSummary;
	provider: SpendProviderInfo | null;
	local: {
		todayUsd: number;
		weekUsd: number;
		monthUsd: number;
		totalUsd: number;
	};
	hourly: SpendBucket[];
	daily: SpendBucket[];
	byModel: SpendModelRow[];
	recent: SpendEvent[];
	providerError?: string;
}

export function panelLabel(panel: Pick<Panel, 'selectedBranchLabel' | 'sourceType' | 'createdAt'>, index?: number): string {
	if (panel.selectedBranchLabel) return panel.selectedBranchLabel;
	if (panel.sourceType === 'upload') return 'Starting panel';
	return typeof index === 'number' ? `Branch ${index + 1}` : 'Branch';
}

export * from './lettering.js';
export * from './layouts.js';
