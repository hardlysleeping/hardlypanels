# HardlyPanels

Upload a comic panel, choose among three ideas, render favorites, pick a continuation and repeat. Fork before or after any panel. Six idea types, custom prompts and optional reference images support different story directions.

- **Create** lets you guide pacing and edit ideas. Open **Lettering & layout** to move speech balloons, point tails at speakers, add thoughts, captions and effects, or change framing without regenerating art.
- **Canvas** at `/p/<id>/canvas` lets you explore, compare and collapse branches. The highlighted path matches Reader. Only Continue here or Insert before switches the working panel.
- **Reader** at `/p/<id>/read` displays the chosen path and downloads a composed PNG. Vertical strips stack edge to edge.

### Generating a page

Select the branches you want to compare. Use **Panels per branch** to pick 1–4 panels and choose a layout. Two branches with three panels each make six image requests and produce two selectable pages. Each page counts as one step in the story. Rerendering a finished page repeats the whole page and keeps its original idea version. If a page fails, retrying with the same prompt reuses available saved panels. A changed prompt starts fresh.

Create shows the current panel and how many panels have been saved. Only one render per branch can run at a time. OpenRouter image estimates use up to 20 recent reported charges for the selected model. Actual costs can vary. Estimates exclude text and vision calls. The render card shows image costs returned with the results for that attempt. Check the spending dashboard for other calls, including billed images whose download failed.

For multi-panel pages, Sharp center-crops each image into its cell and adds white gutters. The page follows the original upload’s aspect ratio with a 2048-pixel long edge. Single panels keep the project format. In **Lettering & layout**, use **Move to panel** to place a line, then drag the balloon and its speaker dot. **Preview** hides the editing handles.

See [the handoff](docs/next-agent.md) for implementation details and next priorities.

Mobile-first PWA (installable, dark "comic noir" UI) on SvelteKit, backed by a Hono API with SQLite and local file storage. Without API keys the whole loop works in **demo mode** (deterministic mock ideas + SVG storyboard renders).

![HardlyPanels home: start a story or open one from the list](docs/screenshots/home.png)

<p align="center">
  <img src="docs/screenshots/workspace.png" width="49%" alt="Story workspace: the current panel, its scene read and branch controls">
  <img src="docs/screenshots/reader.png" width="49%" alt="Reader: the chosen path of panels stacked in order">
</p>

The screenshots are the built app in demo mode with a throwaway story.

## Quick start

```bash
npm install
npm run build        # shared → api → web
npm start            # http://127.0.0.1:8897
```

Dev (API on 8897, Vite on 5183 proxying `/api` and `/files`):

```bash
npm run dev          # opens the app at http://localhost:5183
```

Tests and checks:

```bash
npm test             # shared build → API tests (node:test + tsx) → svelte-check
```

## Live AI mode

The easiest path is the in-app **Settings** page (`/settings`, also linked from the header of every screen). **One OpenRouter API key powers everything**: the vision model for panel analysis and lettering, the text model for branch ideas *and* the image model for renders (OpenRouter's unified Image API). Each half can still be chosen independently between an API, a local OpenAI-compatible server, or built-in placeholders: ideas can use **OpenRouter API**, a **local chat server** (LM Studio at `http://127.0.0.1:1234/v1` by default; a vision-capable chat model must be loaded), or placeholders; renders can use **OpenRouter API**, a **local image server** (`http://127.0.0.1:8080/v1` by default, calling `/images/edits` — LocalAI or any OpenAI-compatible image-edit server), or placeholders. Key fields save themselves when you leave them, and the source switches take effect on the next request without a restart. Choosing OpenRouter for a half without a key falls back to placeholders until the key is set; clearing the key returns both halves to placeholder mode. Models come from searchable pickers fed by each provider's live catalog (`GET /api/models` for `openrouter`, `openrouter-image`, `local-text`, `local-image`, with a fallback list when offline; custom ids still accepted). Keys are stored server-side in SQLite (masked in every API response, never sent back in full). Header chips say **Demo mode** only when both halves are placeholders, **Partly live** when one half is real, and **Live AI** when both are. Values saved in Settings override `.env` unless a provider is pinned to `mock` by environment (`envLocked` shows that in the UI).

Environment variables (`.env` at the repo root or `apps/api/.env`) still work and are used as fallbacks/seed values:

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Enables OpenRouter for panel analysis, branch ideas **and** panel renders (one key, both halves) |
| `OPENROUTER_BASE_URL` | OpenRouter API root, default `https://openrouter.ai` |
| `TEXT_MODEL` | Vision model id (reads each panel once), default `google/gemini-2.5-flash-lite` |
| `IDEAS_MODEL` | Branch-idea model id (reuses the cached panel read), default `deepseek/deepseek-v4.1-flash-1214` |
| `IMAGE_MODEL` | Image generation/edit model id, default `google/gemini-3.1-flash-lite-image` |
| `TEXT_PROVIDER` / `IMAGE_PROVIDER` | `mock`, `local` or `openrouter` to override auto-detection |
| `LOCAL_TEXT_BASE_URL` | OpenAI-compatible chat server for local ideas, default `http://127.0.0.1:1234/v1` (LM Studio) |
| `LOCAL_TEXT_MODEL` | Local chat model id; empty = auto-pick the first loaded chat model |
| `LOCAL_TEXT_API_KEY` | Optional bearer key for a local server that requires one |
| `LOCAL_IMAGE_BASE_URL` | OpenAI-compatible image server for local renders, default `http://127.0.0.1:8080/v1` |
| `LOCAL_IMAGE_MODEL` | Local image model id; empty = let the server pick its default |
| `LOCAL_IMAGE_API_KEY` | Optional bearer key for a local image server that requires one |
| `HARDLYPANELS_DATA_DIR` | Where SQLite + uploads/renders live (default `<repo>/data`) |
| `PORT` / `HOST` | API bind, default `127.0.0.1:8897` |

With one OpenRouter key set, both halves switch to live; each half can be pinned to `mock` to stay in demo. The UI shows a **Demo mode** / **Live AI** chip from `GET /api/health`.

## Layout

```
packages/shared   types + constants shared by API and web (tsc → dist)
apps/api          Hono + node:sqlite API, AI providers, services, tests
apps/web          SvelteKit 3 SPA (adapter-static) + Tailwind v4 PWA
docs/             product, API, prompt and MVP board notes
```

The production API serves the built web app (`apps/web/build`) from the same origin, including SPA fallback for `/p/<id>`. API routes live under `/api/*`, generated and uploaded files under `/files/*`.

## How the loop works

1. `POST /api/projects` creates a story. `PATCH /api/projects/:id` edits its title, **format** (`panel` or vertical-strip `webtoon`) and **Story continuity** bible (locked art style `stylePrompt` + `cast` descriptions). On the first live vision read the bible auto-fills from the panel's own style and characters if still empty; your edits always win afterwards.
2. `POST /api/projects/:id/panels/upload` stores the panel (PNG/JPEG/WebP/GIF ≤ 12 MB), analyzes it with the vision model (failure is tolerated and retried on demand), and makes it the current panel. Summary provenance is tracked (`mock`, `derived`, `live:<revision>`): a placeholder summary is never trusted once a live model is configured — raster panels are re-read from the actual image, while generated SVG demo panels derive their summary from the parent and the chosen idea.
3. `POST /api/panels/:id/ideas` (optional `instruction`, `direction: 'after' | 'before'`) sends the actual panel image to the vision model, which first reads what is really visible and then scripts exactly three concrete ideas for the panel immediately **after** or immediately **before** the current one: natural, drama, twist. Unrendered core ideas for that direction are replaced on regenerate; ideas that already have renders stay, and user-authored **custom** branches are never deleted by regeneration. A live model reply that is missing a core branch fails loudly instead of being filled with placeholder text.
4. A custom 4th branch is added with `POST /api/panels/:id/ideas/custom` (`direction` optional): a prompt, a reference image, or both. Custom ideas are persisted as `branchType: 'custom'` with an optional `referenceImageUrl` that is passed as a second `input_references` entry to the image model.
5. Ideas can be edited inline (`PATCH /api/ideas/:id`), then selected for render.
6. `POST /api/panels/:id/render` with `ideaIds`, optional `panelCount` (1–4), and optional `layoutTemplate` (see `packages/shared/src/layouts.ts`) creates pending renders and processes them in the background. The prompt is built from the scene summary + the idea + direction + the project's continuity bible and format (+ the custom reference when present); clients poll `GET /api/panels/:id` until renders are `done` or `failed`. Vertical-strip renders ask for a tall portrait webtoon panel designed to stack seamlessly with the reference.
7. `POST /api/renders/:id/select` makes a finished render canon:
   - **after** idea: creates the next panel (`parent_panel_id`, `parent_render_id`) and adds a canonical edge from the source panel to it; the project's current panel points at the new panel.
   - **before** idea: creates the previous panel `B` and splices it into the canonical chain between the old parent `A` and the current panel `P` (`A → B → P`); the old `A → P` edge becomes a non-canonical alternate fork and is kept. Current panel points at `B`.
   Re-selecting the same render is idempotent.
8. `POST /api/renders/:id/rerender` (optional `prompt` override) tries again or renders from a rewritten prompt. `POST /api/projects/:id/current` jumps to any panel to fork differently.
9. `GET /api/projects/:id/tree` supplies Canvas and Reader with the panel tree, links and current breadcrumb.
10. `PATCH /api/panels/:id/layout` saves editable lettering and framing separately from the image. `POST /api/panels/:id/placement` reuses cached placement or requests a vision read for older artwork.

## Limitations (deliberate for this build)

- **Storage is local disk.** Uploads and renders live in `<dataDir>/{uploads,renders}` and are served at `/files/*` with a locked-down CSP. There is no cloud object storage adapter yet (the `LocalStorage` class is the boundary to swap).
- **SQLite is a single local file** via Node's built-in `node:sqlite`. Single-process; no multi-user auth or sync.
- **OpenRouter receives the source panel (and a custom branch's reference image, if any) as base64 `input_references`**, posts to its Image API (`/api/v1/images`) with the configured image model and aspect ratio, and the generated image is saved locally. Demo renders are SVG placeholders (1024×1024 panel storyboard cards, 720×1280 for vertical strips, including a reference inset for custom branches), not raster art.
- **Generated demo panels have no raster content for a vision model**, so their scene summary is derived from the parent panel and the chosen idea instead of being re-analyzed.
- **The story bible is text conditioning**, not trained character LoRAs or masks: consistency comes from repeating the locked style/cast description in every vision and render prompt.
- **Stitching is done in the browser** from the saved panel images; very tall strips are scaled down to stay within canvas limits.
- **PWA service worker caches the app shell only** (`/`, manifest, icon, `/_app/*`); `/api` and `/files` always hit the network.
- **No image cropping/editing UI.** Rerender uses the prompt you give it; there is no mask/inpaint tool.
