import { openDb, type Db } from './db/client.js';
import { Repo } from './db/repo.js';
import { LocalStorage } from './storage/local.js';
import { createTextProvider, type TextProvider } from './ai/text.js';
import { createImageProvider, type ImageProvider, type ImageEditInput, type ImageEditResult } from './ai/image.js';
import { PanelAnalysisService } from './services/panelAnalysisService.js';
import { BranchIdeaService } from './services/branchIdeaService.js';
import { PanelRenderService } from './services/panelRenderService.js';
import { ProjectTreeService } from './services/projectTreeService.js';
import { SettingsService } from './services/settingsService.js';
import { ModelCatalogService } from './services/modelCatalogService.js';
import { SpendService } from './services/spendService.js';
import type { AppConfig } from './env.js';

export interface AppContext {
	config: AppConfig;
	db: Db;
	repo: Repo;
	storage: LocalStorage;
	settings: SettingsService;
	models: ModelCatalogService;
	spend: SpendService;
	text: TextProvider;
	image: ImageProvider;
	analysis: PanelAnalysisService;
	ideas: BranchIdeaService;
	renders: PanelRenderService;
	tree: ProjectTreeService;
}

/** Reads settings-backed config at call time so saving a key in the UI takes effect without a restart. */
function dynamicTextProvider(getConfig: () => AppConfig, spend: SpendService): TextProvider {
	return {
		get name() {
			return createTextProvider(getConfig()).name;
		},
		revision() {
			return createTextProvider(getConfig()).revision();
		},
		analyze(input) {
			return createTextProvider(getConfig(), (report) => spend.record(report)).analyze(input);
		},
		suggestBranches(input) {
			return createTextProvider(getConfig(), (report) => spend.record(report)).suggestBranches(input);
		},
		rerollIdea(input) {
			return createTextProvider(getConfig(), (report) => spend.record(report)).rerollIdea(input);
		}
	};
}

function dynamicImageProvider(getConfig: () => AppConfig, spend: SpendService): ImageProvider {
	return {
		get name() {
			return createImageProvider(getConfig()).name;
		},
		edit(input: ImageEditInput): Promise<ImageEditResult> {
			return createImageProvider(getConfig(), (report) => spend.record(report)).edit(input);
		}
	};
}

export function createContext(config: AppConfig): AppContext {
	const db = openDb(config.dataDir);
	const repo = new Repo(db);
	const storage = new LocalStorage(config.dataDir);
	const settings = new SettingsService(repo, config);
	const getConfig = () => settings.effectiveConfig();
	const models = new ModelCatalogService(config, fetch, getConfig);
	const spend = new SpendService(repo, getConfig);
	const text = dynamicTextProvider(getConfig, spend);
	const image = dynamicImageProvider(getConfig, spend);
	const analysis = new PanelAnalysisService(repo, storage, text);
	const ideas = new BranchIdeaService(repo, analysis, text, storage);
	const renders = new PanelRenderService(repo, storage, image, analysis);
	const tree = new ProjectTreeService(repo);
	return { config, db, repo, storage, settings, models, spend, text, image, analysis, ideas, renders, tree };
}
