import type { BranchIdea, CoreBranchType, GenerationDirection, SceneSummary } from '@hardlypanels/shared';
import {
	analysisSystemPrompt,
	analysisUserPrompt,
	branchSystemPrompt,
	branchUserPrompt,
	defaultIdeaDrafts,
	defaultRerollDraft,
	normalizeIdeas,
	normalizeRerollIdea,
	normalizeSceneSummary,
	rerollSystemPrompt,
	rerollUserPrompt,
	type IdeaDraft,
	type StoryBibleInput
} from './prompts.js';
import { parseJsonLoose } from '../utils/json.js';
import { safeErrorMessage } from '../utils/errors.js';
import { openrouterApiBase, type AppConfig } from '../env.js';
import { reportUsage, type UsageReporter } from './usage.js';

export interface SuggestBranchesInput {
	summary: SceneSummary;
	instruction?: string;
	direction?: GenerationDirection;
	history?: string[];
	bible?: StoryBibleInput;
	/** Existing options offered for this panel and direction; the new batch avoids repeating them. */
	existingIdeas?: Array<Pick<BranchIdea, 'branchType' | 'title' | 'description'>>;
}

export interface RerollIdeaInput {
	summary: SceneSummary;
	idea: Pick<BranchIdea, 'branchType' | 'title' | 'description' | 'tone' | 'shotSuggestion' | 'direction'>;
	/** Every take and every other option the model must avoid repeating. */
	avoidIdeas: Array<Pick<BranchIdea, 'branchType' | 'title' | 'description'>>;
	instruction?: string;
	history?: string[];
	bible?: StoryBibleInput;
}

export interface TextProvider {
	name: 'openrouter' | 'local' | 'mock';
	revision(): string;
	analyze(input: { imageDataUrl: string; note?: string }): Promise<SceneSummary>;
	suggestBranches(input: SuggestBranchesInput): Promise<IdeaDraft[]>;
	rerollIdea(input: RerollIdeaInput): Promise<IdeaDraft>;
}

interface ChatMessage {
	role: 'system' | 'user';
	content: string | Array<Record<string, unknown>>;
}

async function chatJson(opts: {
	baseUrl: string;
	apiKey?: string;
	model: string;
	messages: ChatMessage[];
	temperature: number;
	maxTokens: number;
	timeoutMs?: number;
	responseFormat?: boolean;
	/** Ask OpenRouter to include usage accounting (token counts + cost) in the response. */
	includeUsage?: boolean;
	/** Disable provider-side reasoning so structured JSON answers are not truncated by a thinking budget. */
	disableReasoning?: boolean;
}): Promise<{ data: unknown; inputTokens: number; outputTokens: number; costUsd: number | null }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 60_000);
	try {
		const headers: Record<string, string> = {
			'content-type': 'application/json',
			'http-referer': 'https://hardlypanels.local',
			'x-title': 'HardlyPanels'
		};
		if (opts.apiKey) headers.authorization = `Bearer ${opts.apiKey}`;
		const body: Record<string, unknown> = {
			model: opts.model,
			messages: opts.messages,
			temperature: opts.temperature,
			max_tokens: opts.maxTokens
		};
		if (opts.responseFormat !== false) body.response_format = { type: 'json_object' };
		if (opts.includeUsage) body.usage = { include: true };
		if (opts.disableReasoning) body.reasoning = { enabled: false };
		const res = await fetch(`${opts.baseUrl}/chat/completions`, {
			method: 'POST',
			headers,
			body: JSON.stringify(body),
			signal: controller.signal
		});
		if (!res.ok) {
			const detail = (await res.text().catch(() => '')).slice(0, 200);
			throw new Error(`Text model request failed (${res.status})${detail ? `: ${detail}` : ''}`);
		}
		const json = (await res.json()) as {
			choices?: Array<{ message?: { content?: unknown } }>;
			usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown };
		};
		const content = json.choices?.[0]?.message?.content;
		const text = typeof content === 'string' ? content : Array.isArray(content)
			? content.map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text) : '')).join('')
			: '';
		if (!text.trim()) throw new Error('Text model returned an empty response');
		const inputTokens = Number(json.usage?.prompt_tokens);
		const outputTokens = Number(json.usage?.completion_tokens);
		const rawCost = Number(json.usage?.cost);
		return {
			data: parseJsonLoose(text),
			inputTokens: Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : 0,
			outputTokens: Number.isFinite(outputTokens) && outputTokens > 0 ? outputTokens : 0,
			costUsd: Number.isFinite(rawCost) && rawCost > 0 ? rawCost : null
		};
	} catch (err) {
		if (err instanceof Error && err.name === 'AbortError') throw new Error('Text model request timed out');
		if (err instanceof TypeError) throw new Error(`Could not reach the model server at ${opts.baseUrl}`);
		throw new Error(safeErrorMessage(err));
	} finally {
		clearTimeout(timer);
	}
}

export function createOpenRouterTextProvider(config: AppConfig, reporter?: UsageReporter): TextProvider {
	return {
		name: 'openrouter',
		revision() {
			// Cached panel summaries depend on the vision model only, not the ideas model.
			return `openrouter:${config.textModel}`;
		},
		async analyze({ imageDataUrl, note }) {
			const { data: raw, ...usage } = await chatJson({
				baseUrl: openrouterApiBase(config),
				apiKey: config.openrouterApiKey,
				model: config.textModel,
				messages: [
					{ role: 'system', content: analysisSystemPrompt() },
					{
						role: 'user',
						content: [
							{ type: 'text', text: analysisUserPrompt(note) },
							{ type: 'image_url', image_url: { url: imageDataUrl } }
						]
					}
				],
				temperature: 0.2,
				maxTokens: 1200,
				includeUsage: true
			});
			reportUsage(reporter, {
				kind: 'text',
				operation: 'analyze',
				provider: 'openrouter',
				model: config.textModel,
				...usage
			});
			return normalizeSceneSummary(raw);
		},
		async suggestBranches({ summary, instruction, direction, history, bible, existingIdeas }) {
			const text = branchUserPrompt(summary, instruction, { direction, history, bible, existingIdeas });
			const { data: raw, ...usage } = await chatJson({
				baseUrl: openrouterApiBase(config),
				apiKey: config.openrouterApiKey,
				model: config.ideasModel,
				messages: [
					{ role: 'system', content: branchSystemPrompt(direction) },
					{ role: 'user', content: text }
				],
				temperature: 0.8,
				// Reasoning tokens count toward max_tokens; a 900 cap truncated the ideas JSON.
				// Give the JSON room to finish and turn reasoning off for this structured reply.
				maxTokens: 1500,
				includeUsage: true,
				disableReasoning: true
			});
			reportUsage(reporter, {
				kind: 'text',
				operation: 'ideas',
				provider: 'openrouter',
				model: config.ideasModel,
				...usage
			});
			return normalizeIdeas(raw, instruction, summary, {
				strict: true,
				direction,
				excludeDescriptions: (existingIdeas ?? []).map((idea) => idea.description)
			});
		},
		async rerollIdea({ summary, idea, avoidIdeas, instruction, history, bible }) {
			const expectedType: CoreBranchType = idea.branchType === 'custom' ? 'natural' : idea.branchType;
			const { data: raw, ...usage } = await chatJson({
				baseUrl: openrouterApiBase(config),
				apiKey: config.openrouterApiKey,
				model: config.ideasModel,
				messages: [
					{ role: 'system', content: rerollSystemPrompt() },
					{
						role: 'user',
						content: rerollUserPrompt({ summary, idea, avoidIdeas, instruction, history, bible })
					}
				],
				temperature: 0.95,
				maxTokens: 900,
				includeUsage: true,
				disableReasoning: true
			});
			reportUsage(reporter, {
				kind: 'text',
				operation: 'ideas',
				provider: 'openrouter',
				model: config.ideasModel,
				...usage
			});
			return normalizeRerollIdea(raw, { expectedType, summary, avoidIdeas });
		}
	};
}

async function firstLocalModel(baseUrl: string, apiKey: string): Promise<string> {
	const headers: Record<string, string> = { accept: 'application/json' };
	if (apiKey) headers.authorization = `Bearer ${apiKey}`;
	const res = await fetch(`${baseUrl}/models`, { headers, signal: AbortSignal.timeout(6000) });
	if (!res.ok) throw new Error(`Local model server answered ${res.status} for /models at ${baseUrl}`);
	const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
	const first = Array.isArray(json.data) ? json.data.find((m) => typeof m?.id === 'string') : undefined;
	if (!first || typeof first.id !== 'string') {
		throw new Error(`No local model is loaded at ${baseUrl}. Load one in LM Studio, then pick it in Settings.`);
	}
	return first.id;
}

export function createLocalTextProvider(config: AppConfig): TextProvider {
	const baseUrl = config.localTextBaseUrl;
	const apiKey = config.localTextApiKey;
	const request = async (
		messages: ChatMessage[],
		temperature: number,
		maxTokens: number
	): Promise<unknown> => {
		const model = config.localTextModel.trim() || (await firstLocalModel(baseUrl, apiKey));
		try {
			const { data } = await chatJson({
				baseUrl,
				apiKey: apiKey || undefined,
				model,
				messages,
				temperature,
				maxTokens,
				timeoutMs: 180_000,
				responseFormat: false
			});
			return data;
		} catch (err) {
			const message = safeErrorMessage(err);
			if (/Could not reach the model server/.test(message)) {
				throw new Error(`${message}. Is LM Studio (or your local server) running with its server enabled?`);
			}
			throw new Error(message);
		}
	};
	return {
		name: 'local',
		revision() {
			return `local:${config.localTextModel.trim() || 'auto'}`;
		},
		async analyze({ imageDataUrl, note }) {
			const raw = await request(
				[
					{ role: 'system', content: analysisSystemPrompt() },
					{
						role: 'user',
						content: [
							{ type: 'text', text: analysisUserPrompt(note) },
							{ type: 'image_url', image_url: { url: imageDataUrl } }
						]
					}
				],
				0.2,
				1200
			);
			return normalizeSceneSummary(raw);
		},
		async suggestBranches({ summary, instruction, direction, history, bible, existingIdeas }) {
			const text = branchUserPrompt(summary, instruction, { direction, history, bible, existingIdeas });
			const raw = await request(
				[
					{ role: 'system', content: branchSystemPrompt(direction) },
					{ role: 'user', content: text }
				],
				0.8,
				1500
			);
			return normalizeIdeas(raw, instruction, summary, {
				strict: true,
				direction,
				excludeDescriptions: (existingIdeas ?? []).map((idea) => idea.description)
			});
		},
		async rerollIdea({ summary, idea, avoidIdeas, instruction, history, bible }) {
			const expectedType: CoreBranchType = idea.branchType === 'custom' ? 'natural' : idea.branchType;
			const raw = await request(
				[
					{ role: 'system', content: rerollSystemPrompt() },
					{
						role: 'user',
						content: rerollUserPrompt({ summary, idea, avoidIdeas, instruction, history, bible })
					}
				],
				0.95,
				900
			);
			return normalizeRerollIdea(raw, { expectedType, summary, avoidIdeas });
		}
	};
}

export function createMockTextProvider(): TextProvider {
	return {
		name: 'mock',
		revision() {
			return 'mock';
		},
		async analyze({ note }) {
			const direction = note?.trim();
			return normalizeSceneSummary({
				characters: ['the lead character'],
				setting: direction ? `the same scene, shaped by the note: ${direction}` : 'a quiet room that hints at the last panel',
				visible_actions: 'a figure caught mid-beat, looking toward what comes next',
				emotional_state: direction ? direction : 'tense anticipation',
				style: 'inked comic art, bold shadows, limited palette',
				camera: 'medium shot',
				continuity_notes: 'keep the same lead character, outfit, palette and line style',
				likely_story_context: direction ? `The next beat should follow the user's direction: ${direction}` : 'The story is at a turning point'
			});
		},
		async suggestBranches({ summary, instruction, direction, existingIdeas }) {
			return defaultIdeaDrafts(summary, instruction, direction, {
				existingCount: existingIdeas?.length ?? 0
			});
		},
		async rerollIdea({ summary, idea, avoidIdeas, instruction }) {
			const expectedType: CoreBranchType = idea.branchType === 'custom' ? 'natural' : idea.branchType;
			return defaultRerollDraft(summary, expectedType, instruction ?? '', idea.direction, avoidIdeas);
		}
	};
}

export function createTextProvider(config: AppConfig, reporter?: UsageReporter): TextProvider {
	if (config.textProvider === 'openrouter') return createOpenRouterTextProvider(config, reporter);
	if (config.textProvider === 'local') return createLocalTextProvider(config);
	return createMockTextProvider();
}

export function ideaLabel(idea: Pick<BranchIdea, 'title'>): string {
	return idea.title.trim().slice(0, 60);
}

export { defaultIdeaDrafts };
