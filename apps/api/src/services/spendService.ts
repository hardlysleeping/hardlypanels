import type {
	SpendBucket,
	SpendCostSource,
	SpendModelRow,
	SpendProviderInfo,
	SpendReport,
	SpendSummary
} from '@hardlypanels/shared';
import type { Repo } from '../db/repo.js';
import type { AppConfig } from '../env.js';
import { openrouterApiBase } from '../env.js';
import type { UsageReport } from '../ai/usage.js';
import { newId, nowIso } from '../utils/id.js';

interface ModelPricing {
	prompt: number;
	completion: number;
	imageInput: number;
	imageOutput: number;
}

interface KeyUsage {
	usage: number;
	usageDaily: number;
	usageWeekly: number;
	usageMonthly: number;
	limit: number | null;
	limitRemaining: number | null;
}

interface CreditsUsage {
	totalCredits: number;
	totalUsage: number;
}

interface ProviderSnapshot {
	key: KeyUsage | null;
	credits: CreditsUsage | null;
	error: string | null;
}

const KEY_TTL_MS = 10_000;
const PRICING_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Used only when the live OpenRouter model catalog cannot be reached and a call
// response omits its cost. Rates mirror openrouter.ai/api/v1/models (USD per token).
const FALLBACK_PRICING: Record<string, ModelPricing> = {
	'google/gemini-2.5-flash-lite': {
		prompt: 0.0000001,
		completion: 0.0000004,
		imageInput: 0.0000001,
		imageOutput: 0
	},
	'deepseek/deepseek-v4.1-flash-1214': {
		prompt: 0.00000002,
		completion: 0.0000001,
		imageInput: 0,
		imageOutput: 0
	},
	'google/gemini-3.1-flash-lite-image': {
		prompt: 0.00000025,
		completion: 0.0000015,
		imageInput: 0,
		imageOutput: 0.00003
	}
};

function finiteNumber(value: unknown): number | null {
	if (value === null || value === undefined || value === '') return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

function priceNumber(value: unknown): number {
	const n = finiteNumber(value);
	return n !== null && n > 0 ? n : 0;
}

function tokenCount(value: unknown): number {
	const n = finiteNumber(value);
	return n !== null && n > 0 ? Math.floor(n) : 0;
}

function localDateKey(date: Date): string {
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

function hourLabel(hour: number): string {
	const base = hour % 12 === 0 ? 12 : hour % 12;
	return `${base}${hour < 12 ? 'am' : 'pm'}`;
}

export class SpendService {
	private pricingCache: { at: number; base: string; map: Map<string, ModelPricing> } | null = null;
	private pricingInFlight: { base: string; promise: Promise<Map<string, ModelPricing>> } | null = null;
	private keyCache: { at: number; fingerprint: string; value: ProviderSnapshot } | null = null;
	private keyInFlight: { fingerprint: string; promise: Promise<ProviderSnapshot> } | null = null;

	constructor(
		private readonly repo: Repo,
		private readonly getConfig: () => AppConfig
	) {}

	/** Record one billable provider call. Never throws into the caller. */
	async record(report: UsageReport): Promise<void> {
		try {
			const inputTokens = Math.max(0, Math.floor(report.inputTokens ?? 0));
			const outputTokens = Math.max(0, Math.floor(report.outputTokens ?? 0));
			const reported = finiteNumber(report.costUsd);
			let costUsd = reported !== null && reported > 0 ? reported : 0;
			let costSource: SpendCostSource = costUsd > 0 ? 'provider' : 'free';

			if (costUsd <= 0 && (inputTokens > 0 || outputTokens > 0)) {
				const pricing = await this.pricingFor(report.model);
				if (pricing) {
					const outputRate =
						report.kind === 'image' && outputTokens > 0 && pricing.imageOutput > 0
							? pricing.imageOutput
							: pricing.completion;
					const estimated = inputTokens * pricing.prompt + outputTokens * outputRate;
					if (estimated > 0) {
						costUsd = estimated;
						costSource = 'estimated';
					} else {
						costSource = 'unknown';
					}
				} else {
					costSource = 'unknown';
				}
			} else if (costUsd <= 0) {
				costSource = 'unknown';
			}

			this.repo.insertSpendEvent({
				id: newId('spend'),
				createdAt: nowIso(),
				kind: report.kind,
				operation: report.operation,
				provider: report.provider,
				model: report.model || 'unknown',
				inputTokens,
				outputTokens,
				costUsd,
				costSource
			});
		} catch {
			/* spend logging is best-effort */
		}
	}

	async summary(): Promise<SpendSummary> {
		const config = this.getConfig();
		const keyConfigured = !!config.openrouterApiKey;
		const snapshot = await this.fetchProviderSnapshot(config);
		if (snapshot.key) {
			return {
				todayUsd: snapshot.key.usageDaily,
				source: 'openrouter',
				keyConfigured,
				updatedAt: nowIso()
			};
		}
		return {
			todayUsd: this.localTotals().todayUsd,
			source: 'local',
			keyConfigured,
			updatedAt: nowIso()
		};
	}

	async report(): Promise<SpendReport> {
		const config = this.getConfig();
		const keyConfigured = !!config.openrouterApiKey;
		const snapshot = await this.fetchProviderSnapshot(config);
		const local = this.localTotals();
		const summary: SpendSummary = {
			todayUsd: snapshot.key ? snapshot.key.usageDaily : local.todayUsd,
			source: snapshot.key ? 'openrouter' : 'local',
			keyConfigured,
			updatedAt: nowIso()
		};

		const provider: SpendProviderInfo | null = snapshot.key
			? {
					todayUsd: snapshot.key.usageDaily,
					weekUsd: snapshot.key.usageWeekly,
					monthUsd: snapshot.key.usageMonthly,
					totalUsd: snapshot.key.usage,
					limitUsd: snapshot.key.limit,
					limitRemainingUsd: snapshot.key.limitRemaining,
					creditsTotalUsd: snapshot.credits?.totalCredits ?? null,
					creditsUsedUsd: snapshot.credits?.totalUsage ?? null
				}
			: null;

		const now = new Date();
		const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
		const dailyStart = new Date(todayStart);
		dailyStart.setDate(dailyStart.getDate() - 13);
		const firstHour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours());
		firstHour.setTime(firstHour.getTime() - 23 * 60 * 60 * 1000);

		const events = this.repo.listSpendEventsSince(dailyStart.toISOString());
		const hourly: SpendBucket[] = [];
		for (let i = 0; i < 24; i += 1) {
			const hour = new Date(firstHour.getTime() + i * 60 * 60 * 1000);
			hourly.push({ key: String(hour.getTime()), label: hourLabel(hour.getHours()), costUsd: 0 });
		}
		const daily: SpendBucket[] = [];
		const dailyIndex = new Map<string, number>();
		for (let i = 0; i < 14; i += 1) {
			const day = new Date(todayStart);
			day.setDate(day.getDate() - 13 + i);
			const key = localDateKey(day);
			dailyIndex.set(key, i);
			daily.push({ key, label: `${MONTHS[day.getMonth()]} ${day.getDate()}`, costUsd: 0 });
		}
		const hourStartMs = firstHour.getTime();
		for (const event of events) {
			const at = new Date(event.createdAt);
			const ms = at.getTime();
			if (ms >= hourStartMs && ms < hourStartMs + 24 * 60 * 60 * 1000) {
				const idx = Math.floor((ms - hourStartMs) / (60 * 60 * 1000));
				if (idx >= 0 && idx < hourly.length) hourly[idx].costUsd += event.costUsd;
			}
			const dayIdx = dailyIndex.get(localDateKey(at));
			if (dayIdx !== undefined) daily[dayIdx].costUsd += event.costUsd;
		}

		const byModel: SpendModelRow[] = this.repo.listSpendByModel();
		const report: SpendReport = {
			summary,
			provider,
			local,
			hourly,
			daily,
			byModel,
			recent: this.repo.listRecentSpendEvents(20)
		};
		if (snapshot.error && keyConfigured) report.providerError = snapshot.error;
		return report;
	}

	private localTotals(): SpendReport['local'] {
		const now = new Date();
		const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
		const weekStart = new Date(todayStart);
		weekStart.setDate(weekStart.getDate() - 6);
		const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
		return {
			todayUsd: this.repo.sumSpendSince(todayStart.toISOString()),
			weekUsd: this.repo.sumSpendSince(weekStart.toISOString()),
			monthUsd: this.repo.sumSpendSince(monthStart.toISOString()),
			totalUsd: this.repo.sumSpendAll()
		};
	}

	private async pricingFor(model: string): Promise<ModelPricing | null> {
		const config = this.getConfig();
		const base = openrouterApiBase(config);
		let map = await this.loadPricing(base);
		if (map) {
			const live = map.get(model);
			if (live) return live;
		}
		return FALLBACK_PRICING[model] ?? null;
	}

	private async loadPricing(base: string): Promise<Map<string, ModelPricing> | null> {
		const now = Date.now();
		if (this.pricingCache && this.pricingCache.base === base && now - this.pricingCache.at < PRICING_TTL_MS) {
			return this.pricingCache.map;
		}
		if (this.pricingInFlight && this.pricingInFlight.base === base) return this.pricingInFlight.promise;
		const promise = (async () => {
			try {
				const res = await fetch(`${base}/models`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
				if (!res.ok) return new Map<string, ModelPricing>();
				const payload = (await res.json().catch(() => null)) as { data?: unknown } | null;
				const map = new Map<string, ModelPricing>();
				const data = Array.isArray(payload?.data) ? payload.data : [];
				for (const row of data) {
					if (!row || typeof row !== 'object') continue;
					const item = row as { id?: unknown; pricing?: Record<string, unknown> };
					if (typeof item.id !== 'string' || !item.pricing) continue;
					map.set(item.id, {
						prompt: priceNumber(item.pricing.prompt),
						completion: priceNumber(item.pricing.completion),
						imageInput: priceNumber(item.pricing.image),
						imageOutput: priceNumber(item.pricing.image_output)
					});
				}
				this.pricingCache = { at: Date.now(), base, map };
				return map;
			} catch {
				return new Map<string, ModelPricing>();
			} finally {
				if (this.pricingInFlight?.base === base) this.pricingInFlight = null;
			}
		})();
		this.pricingInFlight = { base, promise };
		return promise;
	}

	private async fetchProviderSnapshot(config: AppConfig): Promise<ProviderSnapshot> {
		if (!config.openrouterApiKey) return { key: null, credits: null, error: null };
		const fingerprint = `${config.openrouterApiKey}|${openrouterApiBase(config)}`;
		const now = Date.now();
		if (this.keyCache && this.keyCache.fingerprint === fingerprint && now - this.keyCache.at < KEY_TTL_MS) {
			return this.keyCache.value;
		}
		if (this.keyInFlight && this.keyInFlight.fingerprint === fingerprint) return this.keyInFlight.promise;

		const promise = (async (): Promise<ProviderSnapshot> => {
			const base = openrouterApiBase(config);
			const headers = { authorization: `Bearer ${config.openrouterApiKey}` };
			try {
				const [keyRes, creditsRes] = await Promise.all([
					fetch(`${base}/key`, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
					fetch(`${base}/credits`, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }).catch(
						() => null
					)
				]);
				if (!keyRes.ok) {
					const error =
						keyRes.status === 401
							? 'OpenRouter rejected the API key (401)'
							: `OpenRouter usage request failed (${keyRes.status})`;
					const value: ProviderSnapshot = { key: null, credits: null, error };
					this.keyCache = { at: Date.now(), fingerprint, value };
					return value;
				}
				const keyJson = (await keyRes.json().catch(() => null)) as { data?: Record<string, unknown> } | null;
				const row = keyJson?.data ?? {};
				const key: KeyUsage = {
					usage: finiteNumber(row.usage) ?? 0,
					usageDaily: finiteNumber(row.usage_daily) ?? 0,
					usageWeekly: finiteNumber(row.usage_weekly) ?? 0,
					usageMonthly: finiteNumber(row.usage_monthly) ?? 0,
					limit: finiteNumber(row.limit),
					limitRemaining: finiteNumber(row.limit_remaining)
				};
				let credits: CreditsUsage | null = null;
				if (creditsRes && creditsRes.ok) {
					const creditsJson = (await creditsRes.json().catch(() => null)) as
						| { data?: Record<string, unknown> }
						| null;
					const cRow = creditsJson?.data;
					const totalCredits = finiteNumber(cRow?.total_credits);
					const totalUsage = finiteNumber(cRow?.total_usage);
					if (totalCredits !== null || totalUsage !== null) {
						credits = { totalCredits: totalCredits ?? 0, totalUsage: totalUsage ?? 0 };
					}
				}
				const value: ProviderSnapshot = { key, credits, error: null };
				this.keyCache = { at: Date.now(), fingerprint, value };
				return value;
			} catch {
				const error = 'Could not reach OpenRouter for usage totals';
				const value: ProviderSnapshot = { key: null, credits: null, error };
				this.keyCache = { at: Date.now(), fingerprint, value };
				return value;
			} finally {
				if (this.keyInFlight?.fingerprint === fingerprint) this.keyInFlight = null;
			}
		})();
		this.keyInFlight = { fingerprint, promise };
		return promise;
	}
}
