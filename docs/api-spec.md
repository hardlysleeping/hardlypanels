# HardlyPanels — API spec

Base URL: `http://127.0.0.1:8897` in production (same origin as the web app). All request and response bodies are JSON unless noted. Errors use `{ "error": { "code": string, "message": string } }` with an appropriate 4xx/5xx status.

Types come from `@hardlypanels/shared`.

## Health

`GET /api/health` → 200
```json
{ "ok": true, "version": "0.1.1", "imageEstimate": null, "providers": { "text": "mock", "image": "mock", "textModel": "mock", "imageModel": "mock", "demo": true } }
```
`text` ∈ `openrouter|local|mock`, `image` ∈ `openrouter|local|mock`, `demo` is true when either provider is mock. Values reflect the effective configuration (Settings overrides env on every request). One OpenRouter key drives both halves: when it exists (Settings or env) and a half's source is `openrouter`, that half is live.

`imageEstimate` is `{ meanUsd, samples }` for the latest 20 positive provider-reported OpenRouter image charges matching the active model. It is null for mock or local providers and when there are no matching charges.

## Settings

Keys and model ids are saved in SQLite (`settings` table) and applied on the next request — no restart. Secrets are never returned in full, only masked.

`GET /api/settings` → 200 `SettingsResponse`:
```json
{
  "providers": { "text": "mock", "image": "mock", "textModel": "mock", "imageModel": "mock", "demo": true },
  "openrouterApiKey": { "set": false, "masked": "", "source": "none" },
  "textModel": "google/gemini-2.5-flash-lite",
  "imageModel": "google/gemini-3.1-flash-lite-image",
  "textSource": "openrouter",
  "localTextBaseUrl": "http://127.0.0.1:1234/v1",
  "localTextModel": "",
  "localTextApiKey": { "set": false, "masked": "", "source": "none" },
  "imageSource": "openrouter",
  "localImageBaseUrl": "http://127.0.0.1:8080/v1",
  "localImageModel": "",
  "localImageApiKey": { "set": false, "masked": "", "source": "none" },
  "defaults": { "textModel": "google/gemini-2.5-flash-lite", "imageModel": "google/gemini-3.1-flash-lite-image" },
  "envLocked": { "text": false, "image": false }
}
```
- `source` ∈ `settings|env|none`.
- `textSource` is the source the user selected for ideas (`openrouter|local|mock`); `providers.text` is the effective one, which stays `mock` until an OpenRouter key exists or the local server is selected. `imageSource` / `providers.image` work the same way for renders (`openrouter|local|mock`): with `openrouter` selected it is live whenever the OpenRouter key exists (the same key as ideas), otherwise `mock`. Legacy stored `fal` values normalize to `openrouter`.
- `envLocked` is true when `TEXT_PROVIDER=mock` / `IMAGE_PROVIDER=mock` pins that half to the placeholder; a saved key then cannot switch it to live.

`PUT /api/settings` → 200 `SettingsResponse`.
- Body `SettingsPatch`: any of `openrouterApiKey`, `textModel`, `imageModel`, `textProvider` (`openrouter|local|mock`), `localTextBaseUrl`, `localTextModel`, `localTextApiKey`, `imageProvider` (`openrouter|local|mock`), `localImageBaseUrl`, `localImageModel`, `localImageApiKey`, `clearOpenRouterApiKey`, `clearLocalTextApiKey`, `clearLocalImageApiKey`. Empty body → 400 `Nothing to update`. Legacy `falKey`/`clearFalKey` fields from old clients are ignored (a fal-only body is a harmless 200 no-op), and `imageProvider: 'fal'` is normalized to `'openrouter'`.
- Non-empty key values are trimmed and saved; `clear*` deletes the saved key; an empty model id resets to the built-in default. Keys from Settings take precedence over env unless env pins the provider to `mock`. `localTextBaseUrl` / `localImageBaseUrl` must start with `http://` or `https://`.
- The Settings UI saves the OpenRouter key field automatically when it changes (paste/blur/Enter); local server fields and model choices save with Save. Changing either source (`textProvider` / `imageProvider`) saves immediately and flips on the next request.

`GET /api/models?provider=openrouter|openrouter-image|local-text|local-image` → 200 `ModelsResponse`; anything else → 400.
```json
{
  "provider": "openrouter",
  "models": [{ "id": "acme/vision", "name": "Acme Vision" }],
  "source": "live",
  "defaultModel": "google/gemini-2.5-flash-lite",
  "warning": "optional"
}
```
- Public provider catalogs (no key required), cached in memory (live 30 min, fallback 2 min). `openrouter` is filtered to image-input + text-output chat models. `openrouter-image` fetches `GET <OPENROUTER_BASE_URL>/api/v1/images/models` and keeps models that output images and accept reference images (`supported_parameters.input_references` with max ≥ 1); its default is `google/gemini-3.1-flash-lite-image`. The default model is always included even if the live list omits it.
- `source` is `live` for the fetched list and `fallback` for the curated built-in list when the provider is unreachable or returns no usable models; `warning` explains the fallback. The Settings pickers filter this list by name or id and still allow typing a custom model id.
- `local-text` reads `GET <localTextBaseUrl>/models` (OpenAI format) and drops embedding/whisper/tts entries; the list comes from the running server, so no built-in fallback models are listed and an offline server returns an empty list with a warning. `TEXT_PROVIDER=local` uses an OpenAI-compatible `/chat/completions` request with the panel as an `image_url` data URL; an empty `localTextModel` auto-picks the first loaded chat model.
- `local-image` reads `GET <localImageBaseUrl>/models` the same way (custom ids are still accepted). `IMAGE_PROVIDER=local` posts the source panel (and a custom branch's reference image, when present) plus the prompt as multipart form data to `<localImageBaseUrl>/images/edits` (`image`, `prompt`, `n=1`, optional `model`), with an optional `Authorization: Bearer` key, and accepts `data[0].b64_json` or `data[0].url` in the response; an empty `localImageModel` leaves the model choice to the server.

## Projects

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| `GET` | `/api/projects` | – | 200 `{ projects: ProjectSummary[] }` (newest first; includes `currentPanel`, `panelCount`) |
| `POST` | `/api/projects` | `{ title?: string }` | 201 `ProjectDetail` `{ project, currentPanel: null, currentPanelId: null }`; empty title → "Untitled story", max 80 chars |
| `GET` | `/api/projects/:id` | – | 200 `ProjectDetail` `{ project, currentPanel, currentPanelId }`; 404 if missing |
| `PATCH` | `/api/projects/:id` | `ProjectPatch`: `{ title?, format?, stylePrompt?, cast? }` | 200 `ProjectDetail`; title trimmed ≤ 80 chars; `format` ∈ `panel\|webtoon`; `stylePrompt` trimmed ≤ 1200 chars; `cast` array of trimmed non-empty strings (≤ 12 entries, each ≤ 240 chars) |
| `POST` | `/api/projects/:id/current` | `{ panelId: string }` | 200 `{ currentPanelId, currentPanel }`; panel must belong to the project, else 404 |
| `GET` | `/api/projects/:id/tree` | – | 200 `ProjectTree` `{ project, currentPanelId, roots: TreePanel[], breadcrumb: Breadcrumb[], links: PanelLink[] }` — `links` lists every edge (canonical chain plus alternate forks) |
| `POST` | `/api/projects/:id/panels/upload` | `multipart/form-data`: `image` (File, required), `note` (text, optional ≤ 280) | 201 `{ panel: Panel, analysisError?: string }` |

`Project` now includes `format: 'panel' | 'webtoon'` (default `panel`), `stylePrompt: string` (locked art style, default `''`) and `cast: string[]` (continuity descriptions of recurring characters, default `[]`). `PanelLink` is `{ fromPanelId, toPanelId, canonical: boolean, branchType: BranchType | null }`.

The first live vision analysis auto-fills `stylePrompt` from the panel's observed style and `cast` from its characters **only when both are still empty**; PATCH edits always win afterwards.

### Upload rules
- `image` MIME must be `image/png`, `image/jpeg`, `image/webp` or `image/gif`; size 1 byte – 12 MB. Otherwise 400.
- Stored under `<dataDir>/uploads/<panelId>.<ext>`, served at `/files/uploads/...`.
- Analysis runs immediately; if it fails the panel is still created (201) with `analysisError` and `sceneSummary: null`; idea generation retries analysis later.
- Summaries carry provenance (`summary_source`): `mock`, `derived` (generated SVG panels derived from parent + idea), or `live:<provider revision>`. `ensureSummaryForPanel` reuses a stored summary only when it matches the current live revision (or when the current provider is mock); stale/legacy/mock/derived summaries on raster panels are re-analyzed from the actual image once a live provider is active. SVG demo panels are never sent to vision.
- On the first live analysis that fills an empty story bible, the project's `stylePrompt`/`cast` are saved.
- The first panel in an empty project becomes the project's current panel.

## Panels

`GET /api/panels/:id` → 200 `PanelDetail` `{ panel, ideas: BranchIdea[], renders: Render[] }` (ideas oldest → newest; renders newest first). 404 if missing.

`POST /api/panels/:id/ideas` → 200 `{ ideas: BranchIdea[], sceneSummary: SceneSummary }`.
- Body `{ instruction?: string, direction?: 'after' | 'before' }` (default `after`, instruction ≤ 300 chars); body may be empty/omitted.
- The vision model receives the current panel image, the scene summary, optional instruction, direction, a short ancestor history and the story bible; it first reads what is really visible, then scripts the panel immediately after (or immediately before) the current one.
- Returns the latest `natural`, `drama`, `twist` ideas for that direction in that order, plus every `custom` idea (oldest → newest).
- Deletes unrendered non-custom ideas **for that direction only**, inserts the new three. Custom ideas and ideas that already have renders are kept.
- A live model reply that does not contain valid natural, drama and twist ideas (non-empty title + description) fails loudly; placeholder filler is never silently substituted for a live reply. The mock provider returns deterministic drafts.
- 502 `text_provider_error` if analysis or the text provider fails.

`POST /api/panels/:id/ideas/custom` → 201 `{ idea: BranchIdea }`.
- Accepts JSON `{ prompt?: string, title?: string, direction?: 'after' | 'before' }` or `multipart/form-data` with `prompt`, `title`, optional `direction` and optional `reference` image file (`image/png|jpeg|webp|gif`, ≤ 12 MB).
- At least one of `prompt` (≤ 2000 chars) or `reference` is required; otherwise 400.
- Creates a `branchType: 'custom'` idea; `description` is the prompt (a default sentence when only a reference is given), and a reference is saved under `<dataDir>/uploads/ref-<ideaId>.<ext>` and exposed as `referenceImageUrl`.
- Custom ideas are never removed by regeneration and render with the reference passed as a second image to the image model.

`BranchIdea` includes `referenceImageUrl: string | null` (`null` for non-custom ideas) and `direction: 'after' | 'before'` (default `after`). `Render.idea` also carries `direction`.

`POST /api/panels/:id/render` → 202 `{ renders: Render[] }` (pending rows, processed in the background).
- Body `{ ideaIds: string[] (1–3), panelCount?: 1–4, layoutTemplate?: string, prompt?: string }`. A custom `prompt` is allowed only with a single idea (≤ 6000 chars, non-empty).
- Every idea id must exist and belong to the panel. Invalid ids return 400. If any requested branch already has a pending render, both render and rerender return 409 `render_in_progress` before starting new work.
- `completedPanels` counts saved checkpoints on pending or failed attempts and equals `panelCount` on success. Once a retry succeeds, its predecessors no longer have saved checkpoints. `costUsd` is scoped to this attempt.
- Renderer: **OpenRouter Image API** (`POST <OPENROUTER_BASE_URL>/api/v1/images` with the OpenRouter key, `model`, `prompt`, `input_references` = [source panel, optional custom reference], `aspect_ratio` `9:16` for `webtoon` / `1:1` for `panel`, `n: 1`, `response_format: 'b64_json'`; accepts `data[0].b64_json` or downloads `data[0].url`, records `usage.cost` as `costUsd`, and maps 401/402/403/429/5xx to friendly messages that never leak the key or data URLs), local `/images/edits` (OpenAI-compatible) or mock SVG storyboard (1024×1024 for panels, 720×1280 tall vertical for `webtoon` format, labelled NEXT/PREVIOUS by direction, cost 0). Images are saved under `<dataDir>/renders/<renderId>.<ext>`.
- Prompt is `buildRenderPrompt(summary, idea, { direction, bible: { stylePrompt, cast }, format })` unless `promptUsed` is overridden: after-ideas ask for the panel immediately AFTER the attached reference panel, before-ideas ask for the panel immediately BEFORE / leading into it; the STORY BIBLE block keeps characters and art style consistent; `webtoon` asks for a tall portrait vertical webtoon panel designed to stack seamlessly with the reference panel, edge-to-edge colour, no gutters or outer border.

## Ideas

`PATCH /api/ideas/:id` → 200 `{ idea: BranchIdea }`.
- Body any of `{ title?, description?, tone?, shotSuggestion? }`; non-empty body required (400 otherwise), values trimmed/capped (title 80, description 600, tone 40, shot 60), title/description cannot be empty. 404 if unknown.

## Renders

`POST /api/renders/:id/select` → 200 `SelectRenderResponse` `{ panel, currentPanelId }`.
- Only a `done` render can be selected: pending → 409 `render_not_ready` ("still in progress"), failed → 409 `render_not_ready` ("failed — rerender it first").
- **after** idea: first selection creates a generated child panel `C` (`parentPanelId = sourcePanel.id`, `parentRenderId`, `selectedBranchLabel` = idea title, `imageUrl` = render image, `sceneSummary: null`), adds a canonical edge `source → C` and makes `C` the project's current panel. Selecting again returns the same panel and makes it current (idempotent).
- **before** idea: creates a generated panel `B` placed immediately before the source panel `P`. If `P.parentPanelId = A`, the canonical chain `… → A → P` becomes `… → A → B → P`: `B.parentPanelId = A`, `P.parentPanelId = B.id`. Edges: the previously canonical incoming edge(s) into `P` (including `A → P`) become `canonical = 0` and are kept as alternate forks; `B → P` is canonical; if `A` exists, `A → B` is canonical. `B.parentRenderId = render.id`, render records `selectedPanelId = B.id`, and `B` becomes current. Selecting the same render again returns `B` (idempotent).
- Edges live in `panel_edges`, one row per ordered `(from_panel_id, to_panel_id)` pair; legacy panels are backfilled from `parent_panel_id` on open. `GET /api/projects/:id/tree` builds the canonical breadcrumb/roots from canonical edges and shows alternate edges as forks.

`POST /api/renders/:id/rerender` → 202 `{ render: Render }` (new pending row sharing the same panel + idea).
- Body optional `{ prompt?: string }`; when provided it must be non-empty and becomes the new row's `promptUsed`; otherwise the previous row's `promptUsed` is reused (or rebuilt if empty).
- Retrying a failed multi-panel page with the same prompt reuses saved tiles. Each attempt records only its own new tile costs. A failed final save leaves the tiles available for another attempt. After the finished image and database update succeed, the server retires the retry chain’s checkpoints and removes their files on a best-effort basis.

## Files

`GET /files/*` → uploaded panels, custom reference images and finished renders only, `Content-Type` from extension, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`, `Cache-Control: private, max-age=31536000, immutable`. Missing files, SQLite data, partial render tiles and symlink redirects within the data directory return 404 JSON.

## Static web app

All non-API GET routes serve `apps/web/build`: existing files by path, `index.html` for extension-less SPA routes (e.g. `/p/<id>`), JSON 404 for unknown `/api/*` and unknown file extensions, 503 `web_not_built` when the build is absent.

## Storage schema (SQLite, `node:sqlite`)

- `projects(id, title, created_at, updated_at, format DEFAULT 'panel', style_prompt DEFAULT '', cast_json DEFAULT '[]')`
- `panels(id, project_id, parent_panel_id, parent_render_id, image_url, source_type, scene_summary_json, summary_source NULL, user_note, selected_branch_label, created_at)`
- `branch_ideas(id, panel_id, branch_type, title, description, tone, shot_suggestion, reference_image_url, direction DEFAULT 'after', created_at)`
- `panel_edges(id PK, project_id, from_panel_id, to_panel_id, canonical 0/1, branch_type NULL, created_at, UNIQUE(from_panel_id, to_panel_id))` + indexes
- `settings(key PK, value, updated_at)` — provider keys/models/sources and local server settings
- `renders(id, panel_id, branch_idea_id, prompt_used, image_url, status, error, cost_usd, selected_panel_id, created_at, layout_template, idea_json, partial_json, resume_from)`
- `project_state(project_id PK, current_panel_id)`

Migrations are additive through `ensureColumn` on open; existing databases keep their data.
