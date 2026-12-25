# HardlyPanels — API spec

Base URL: `http://127.0.0.1:8787` in production (same origin as the web app). All request and response bodies are JSON unless noted. Errors use `{ "error": { "code": string, "message": string } }` with an appropriate 4xx/5xx status.

Types come from `@hardlypanels/shared`.

## Health

`GET /api/health` → 200
```json
{ "ok": true, "version": "0.1.0", "providers": { "text": "mock", "image": "mock", "textModel": "mock", "imageModel": "mock", "demo": true } }
```
`text` ∈ `openrouter|local|mock`, `image` ∈ `fal|local|mock`, `demo` is true when either provider is mock. Values reflect the effective configuration (Settings overrides env on every request).

## Settings

Keys and model ids are saved in SQLite (`settings` table) and applied on the next request — no restart. Secrets are never returned in full, only masked.

`GET /api/settings` → 200 `SettingsResponse`:
```json
{
  "providers": { "text": "mock", "image": "mock", "textModel": "mock", "imageModel": "mock", "demo": true },
  "openrouterApiKey": { "set": false, "masked": "", "source": "none" },
  "falKey": { "set": false, "masked": "", "source": "none" },
  "textModel": "google/gemini-2.5-flash-lite",
  "imageModel": "blackforestlabs/flux-3/klein/edit-image",
  "textSource": "openrouter",
  "localTextBaseUrl": "http://127.0.0.1:1234/v1",
  "localTextModel": "",
  "localTextApiKey": { "set": false, "masked": "", "source": "none" },
  "imageSource": "fal",
  "localImageBaseUrl": "http://127.0.0.1:8080/v1",
  "localImageModel": "",
  "localImageApiKey": { "set": false, "masked": "", "source": "none" },
  "defaults": { "textModel": "google/gemini-2.5-flash-lite", "imageModel": "blackforestlabs/flux-3/klein/edit-image" },
  "envLocked": { "text": false, "image": false }
}
```
- `source` ∈ `settings|env|none`.
- `textSource` is the source the user selected for ideas (`openrouter|local|mock`); `providers.text` is the effective one, which stays `mock` until an OpenRouter key exists or the local server is selected. `imageSource` / `providers.image` work the same way for renders (`fal|local|mock`).
- `envLocked` is true when `TEXT_PROVIDER=mock` / `IMAGE_PROVIDER=mock` pins that half to the placeholder; a saved key then cannot switch it to live.

`PUT /api/settings` → 200 `SettingsResponse`.
- Body `SettingsPatch`: any of `openrouterApiKey`, `falKey`, `textModel`, `imageModel`, `textProvider` (`openrouter|local|mock`), `localTextBaseUrl`, `localTextModel`, `localTextApiKey`, `imageProvider` (`fal|local|mock`), `localImageBaseUrl`, `localImageModel`, `localImageApiKey`, `clearOpenRouterApiKey`, `clearFalKey`, `clearLocalTextApiKey`, `clearLocalImageApiKey`. Empty body → 400 `Nothing to update`.
- Non-empty key values are trimmed and saved; `clear*` deletes the saved key; an empty model id resets to the built-in default. Keys from Settings take precedence over env unless env pins the provider to `mock`. `localTextBaseUrl` / `localImageBaseUrl` must start with `http://` or `https://`.
- The Settings UI saves OpenRouter and fal key fields automatically when they change (paste/blur/Enter); local server fields and model choices save with Save. Changing either source (`textProvider` / `imageProvider`) saves immediately and flips on the next request.

`GET /api/models?provider=openrouter|fal|local-text|local-image` → 200 `ModelsResponse`; anything else → 400.
```json
{
  "provider": "openrouter",
  "models": [{ "id": "acme/vision", "name": "Acme Vision" }],
  "source": "live",
  "defaultModel": "google/gemini-2.5-flash-lite",
  "warning": "optional"
}
```
- Public provider catalogs (no key required), cached in memory (live 30 min, fallback 2 min). OpenRouter is filtered to image-input + text-output models; fal (`limit=200` image list) to `status: active` and `category: image-to-image`. The default model is always included even if the live list omits it.
- `source` is `live` for the fetched list and `fallback` for the curated built-in list when the provider is unreachable or returns no usable models; `warning` explains the fallback. The Settings pickers filter this list by name or id and still allow typing a custom model id.
- `local-text` reads `GET <localTextBaseUrl>/models` (OpenAI format) and drops embedding/whisper/tts entries; the list comes from the running server, so no built-in fallback models are listed and an offline server returns an empty list with a warning. `TEXT_PROVIDER=local` uses an OpenAI-compatible `/chat/completions` request with the panel as an `image_url` data URL; an empty `localTextModel` auto-picks the first loaded chat model.
- `local-image` reads `GET <localImageBaseUrl>/models` the same way (custom ids are still accepted). `IMAGE_PROVIDER=local` posts the source panel (and a custom branch's reference image, when present) plus the prompt as multipart form data to `<localImageBaseUrl>/images/edits` (`image`, `prompt`, `n=1`, optional `model`), with an optional `Authorization: Bearer` key, and accepts `data[0].b64_json` or `data[0].url` in the response; an empty `localImageModel` leaves the model choice to the server.

## Projects

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| `GET` | `/api/projects` | – | 200 `{ projects: ProjectSummary[] }` (newest first; includes `currentPanel`, `panelCount`) |
| `POST` | `/api/projects` | `{ title?: string }` | 201 `ProjectDetail` `{ project, currentPanel: null, currentPanelId: null }`; empty title → "Untitled story", max 80 chars |
| `GET` | `/api/projects/:id` | – | 200 `ProjectDetail` `{ project, currentPanel, currentPanelId }`; 404 if missing |
| `POST` | `/api/projects/:id/current` | `{ panelId: string }` | 200 `{ currentPanelId, currentPanel }`; panel must belong to the project, else 404 |
| `GET` | `/api/projects/:id/tree` | – | 200 `ProjectTree` `{ project, currentPanelId, roots: TreePanel[], breadcrumb: Breadcrumb[] }` |
| `POST` | `/api/projects/:id/panels/upload` | `multipart/form-data`: `image` (File, required), `note` (text, optional ≤ 280) | 201 `{ panel: Panel, analysisError?: string }` |

### Upload rules
- `image` MIME must be `image/png`, `image/jpeg`, `image/webp` or `image/gif`; size 1 byte – 12 MB. Otherwise 400.
- Stored under `<dataDir>/uploads/<panelId>.<ext>`, served at `/files/uploads/...`.
- Analysis runs immediately; if it fails the panel is still created (201) with `analysisError` and `sceneSummary: null`; idea generation retries analysis later.
- The first panel in an empty project becomes the project's current panel.

## Panels

`GET /api/panels/:id` → 200 `PanelDetail` `{ panel, ideas: BranchIdea[], renders: Render[] }` (ideas oldest → newest; renders newest first). 404 if missing.

`POST /api/panels/:id/ideas` → 200 `{ ideas: BranchIdea[], sceneSummary: SceneSummary }`.
- Body `{ instruction?: string }` (≤ 300 chars); body may be empty/omitted.
- Returns the latest `natural`, `drama`, `twist` ideas in that order, plus every `custom` idea (oldest → newest).
- Deletes unrendered non-custom ideas for the panel, inserts the new three. Custom ideas and ideas that already have renders are kept.
- 502 `text_provider_error` if analysis or the text provider fails.

`POST /api/panels/:id/ideas/custom` → 201 `{ idea: BranchIdea }`.
- Accepts JSON `{ prompt?: string, title?: string }` or `multipart/form-data` with `prompt`, `title` and optional `reference` image file (`image/png|jpeg|webp|gif`, ≤ 12 MB).
- At least one of `prompt` (≤ 2000 chars) or `reference` is required; otherwise 400.
- Creates a `branchType: 'custom'` idea; `description` is the prompt (a default sentence when only a reference is given), and a reference is saved under `<dataDir>/uploads/ref-<ideaId>.<ext>` and exposed as `referenceImageUrl`.
- Custom ideas are never removed by regeneration and render with the reference passed as a second image to the image model.

`BranchIdea` includes `referenceImageUrl: string | null` (`null` for non-custom ideas).

`POST /api/panels/:id/render` → 202 `{ renders: Render[] }` (pending rows, processed in the background).
- Body `{ ideaIds: string[] (1–3), prompt?: string }`. A custom `prompt` is allowed only with a single idea (≤ 6000 chars, non-empty).
- Every idea id must exist and belong to the panel; otherwise 400.
- Renderer: fal queue (`/queue.fal.run/<model>` → poll status → fetch response → download image → save under `<dataDir>/renders/<renderId>.<ext>`), or mock SVG storyboard (1024×1024, cost 0).
- Prompt is `buildRenderPrompt(summary, idea)` unless `promptUsed` is overridden.

## Ideas

`PATCH /api/ideas/:id` → 200 `{ idea: BranchIdea }`.
- Body any of `{ title?, description?, tone?, shotSuggestion? }`; non-empty body required (400 otherwise), values trimmed/capped (title 80, description 600, tone 40, shot 60), title/description cannot be empty. 404 if unknown.

## Renders

`POST /api/renders/:id/select` → 200 `SelectRenderResponse` `{ panel, currentPanelId }`.
- Only a `done` render can be selected: pending → 409 `render_not_ready` ("still in progress"), failed → 409 `render_not_ready` ("failed — rerender it first").
- First selection creates a generated child `Panel` (`parentPanelId`, `parentRenderId`, `selectedBranchLabel` = idea title, `imageUrl` = render image, `sceneSummary: null`) and makes it the project's current panel.
- Selecting the same render again returns the existing child and makes it current (idempotent).

`POST /api/renders/:id/rerender` → 202 `{ render: Render }` (new pending row sharing the same panel + idea).
- Body optional `{ prompt?: string }`; when provided it must be non-empty and becomes the new row's `promptUsed`; otherwise the previous row's `promptUsed` is reused (or rebuilt if empty).

## Files

`GET /files/*` → raw bytes from `<dataDir>` with traversal guard, `Content-Type` from extension, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`, `Cache-Control: private, max-age=31536000, immutable`. Missing → 404 JSON.

## Static web app

All non-API GET routes serve `apps/web/build`: existing files by path, `index.html` for extension-less SPA routes (e.g. `/p/<id>`), JSON 404 for unknown `/api/*` and unknown file extensions, 503 `web_not_built` when the build is absent.

## Storage schema (SQLite, `node:sqlite`)

- `projects(id, title, created_at, updated_at)`
- `panels(id, project_id, parent_panel_id, parent_render_id, image_url, source_type, scene_summary_json, user_note, selected_branch_label, created_at)`
- `branch_ideas(id, panel_id, branch_type, title, description, tone, shot_suggestion, reference_image_url, created_at)`
- `settings(key PK, value, updated_at)` — `openrouter_api_key`, `fal_key`, `text_model`, `image_model`
- `renders(id, panel_id, branch_idea_id, prompt_used, image_url, status, error, cost_usd, selected_panel_id, created_at, updated_at)`
- `project_state(project_id PK, current_panel_id)`
