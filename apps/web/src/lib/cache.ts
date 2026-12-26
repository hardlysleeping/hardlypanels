import type {
	HealthResponse,
	ModelsResponse,
	PanelDetail,
	ProjectDetail,
	ProjectSummary,
	ProjectTree,
	SettingsResponse,
	SpendReport,
	SpendSummary,
	TreePanel
} from '@hardlypanels/shared';
import { api } from './api.js';

const trees = new Map<string, ProjectTree>();
const projects = new Map<string, ProjectDetail>();
const panels = new Map<string, PanelDetail>();
let healthCache: HealthResponse | null = null;
let projectsCache: ProjectSummary[] | null = null;
let settingsCache: SettingsResponse | null = null;
let spendSummaryCache: SpendSummary | null = null;
let spendReportCache: SpendReport | null = null;
const modelCaches = new Map<string, ModelsResponse>();

function findPanel(nodes: TreePanel[], id: string): TreePanel | null {
	for (const node of nodes ?? []) {
		if (node.id === id) return node;
		const nested = findPanel(node.children ?? [], id);
		if (nested) return nested;
	}
	return null;
}

export function getCachedTree(id: string): ProjectTree | null {
	return trees.get(id) ?? null;
}

export function putCachedTree(tree: ProjectTree): void {
	trees.set(tree.project.id, tree);
	const detail = projects.get(tree.project.id);
	if (detail) {
		detail.currentPanelId = tree.currentPanelId;
		detail.currentPanel = tree.currentPanelId
			? findPanel(tree.roots, tree.currentPanelId) ?? detail.currentPanel
			: null;
	}
}

export function getCachedProject(id: string): ProjectDetail | null {
	return projects.get(id) ?? null;
}

export function putCachedProject(detail: ProjectDetail): void {
	projects.set(detail.project.id, detail);
}

export function getCachedPanel(id: string): PanelDetail | null {
	return panels.get(id) ?? null;
}

export function putCachedPanel(detail: PanelDetail): void {
	panels.set(detail.panel.id, detail);
}

export function getCachedHealth(): HealthResponse | null {
	return healthCache;
}

export function putCachedHealth(health: HealthResponse | null): void {
	healthCache = health;
}

export function getCachedProjects(): ProjectSummary[] | null {
	return projectsCache;
}

export function putCachedProjects(list: ProjectSummary[]): void {
	projectsCache = list;
}

export function getCachedSettings(): SettingsResponse | null {
	return settingsCache;
}

export function putCachedSettings(next: SettingsResponse | null): void {
	settingsCache = next;
}

export function getCachedModels(kind: string): ModelsResponse | null {
	return modelCaches.get(kind) ?? null;
}

export function putCachedModels(kind: string, value: ModelsResponse): void {
	modelCaches.set(kind, value);
}

export function getCachedSpendSummary(): SpendSummary | null {
	return spendSummaryCache;
}

export function putCachedSpendSummary(value: SpendSummary): void {
	spendSummaryCache = value;
}

export function getCachedSpendReport(): SpendReport | null {
	return spendReportCache;
}

export function putCachedSpendReport(value: SpendReport): void {
	spendReportCache = value;
	spendSummaryCache = value.summary;
}

export async function fetchTree(id: string): Promise<ProjectTree> {
	const tree = await api.getTree(id);
	putCachedTree(tree);
	return tree;
}

export async function fetchProject(id: string): Promise<ProjectDetail> {
	const detail = await api.getProject(id);
	putCachedProject(detail);
	return detail;
}

export async function fetchPanel(id: string): Promise<PanelDetail> {
	const detail = await api.getPanel(id);
	putCachedPanel(detail);
	return detail;
}

export async function fetchProjectsCached(): Promise<ProjectSummary[]> {
	const result = await api.listProjects();
	projectsCache = result.projects;
	return result.projects;
}

export async function fetchSettingsCached(): Promise<SettingsResponse> {
	const result = await api.getSettings();
	settingsCache = result;
	return result;
}

export async function fetchSpendSummaryCached(): Promise<SpendSummary> {
	const summary = await api.spendSummary();
	spendSummaryCache = summary;
	return summary;
}

export async function fetchSpendReportCached(): Promise<SpendReport> {
	const report = await api.spendReport();
	putCachedSpendReport(report);
	return report;
}

export async function fetchHealthCached(): Promise<HealthResponse> {
	const health = await api.health();
	putCachedHealth(health);
	return health;
}

export function markCachedCurrentPanel(projectId: string, panelId: string | null): void {
	const detail = projects.get(projectId);
	if (!detail) return;
	const tree = trees.get(projectId);
	const found = panelId && tree ? findPanel(tree.roots, panelId) : null;
	detail.currentPanelId = panelId;
	if (found) detail.currentPanel = found;
	if (tree) tree.currentPanelId = panelId;
}
