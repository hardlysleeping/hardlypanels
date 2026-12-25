# HardlyPanels

Branching comic continuation. Upload a comic panel → get three ways the next panel could go (**Natural**, **Drama**, **Twist**) plus your own **Custom** branch (written prompt and/or reference image) → render the branches you like → pick one and continue.

Mobile-first PWA (installable, dark "comic noir" UI) on SvelteKit, backed by a Hono API with SQLite and local file storage. Without API keys the whole loop works in **demo mode** (deterministic mock ideas + SVG storyboard renders).

## Quick start

```bash
npm install
npm run build        # shared → api → web
npm start            # http://127.0.0.1:8787
```

Dev (API on 8787, Vite on 5183 proxying `/api` and `/files`):

```bash
npm run dev          # opens the app at http://localhost:5183
```

Tests and checks:

```bash
npm test             # shared build → 14 API tests (node:test + tsx) → svelte-check
```

## Live AI mode

The easiest path is the in-app **Settings** page (`/settings`, also linked from the header of every screen). Each half is chosen independently between an API, a local OpenAI-compatible server, or built-in placeholders: ideas can use **OpenRouter API**, a **local chat server** (LM Studio at `http://127.0.0.1:1234/v1` by default; a vision-capable chat model must be loaded), or placeholders; renders can use **fal**, a **local image server** (`http://127.0.0.1:8080/v1` by default, calling `/images/edits` — LocalAI or any OpenAI-compatible image-edit server), or placeholders. Key fields save themselves when you leave them, and the source switches take effect on the next request without a restart. Models come from searchable pickers fed by each provider's live catalog (`GET /api/models` for `openrouter`, `fal`, `local-text`, `local-image`, with a fallback list when offline; custom ids still accepted). Keys are stored server-side in SQLite (masked in every API response, never sent back in full). Header chips say **Demo mode** only when both halves are placeholders, **Partly live** when one half is real, and **Live AI** when both are. Values saved in Settings override `.env` unless a provider is pinned to `mock` by environment (`envLocked` shows that in the UI).

Environment variables (`.env` at the repo root or `apps/api/.env`) still work and are used as fallbacks/seed values:

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Enables OpenRouter for panel analysis and branch ideas |
| `TEXT_MODEL` | Model id, default `google/gemini-2.5-flash-lite` |
| `FAL_KEY` | Enables fal.ai for panel renders |
| `IMAGE_MODEL` | Model id, default `blackforestlabs/flux-3/klein/edit-image` |
| `TEXT_PROVIDER` / `IMAGE_PROVIDER` | `mock`, `local` or `openrouter` / `fal` to override auto-detection |
| `LOCAL_TEXT_BASE_URL` | OpenAI-compatible chat server for local ideas, default `http://127.0.0.1:1234/v1` (LM Studio) |
| `LOCAL_TEXT_MODEL` | Local chat model id; empty = auto-pick the first loaded chat model |
| `LOCAL_TEXT_API_KEY` | Optional bearer key for a local server that requires one |
| `LOCAL_IMAGE_BASE_URL` | OpenAI-compatible image server for local renders, default `http://127.0.0.1:8080/v1` |
| `LOCAL_IMAGE_MODEL` | Local image model id; empty = let the server pick its default |
| `LOCAL_IMAGE_API_KEY` | Optional bearer key for a local image server that requires one |
| `HARDLYPANELS_DATA_DIR` | Where SQLite + uploads/renders live (default `<repo>/data`) |
| `PORT` / `HOST` | API bind, default `127.0.0.1:8787` |

Each provider is selected independently: a key switches that half over, or force `mock` to stay in demo. The UI shows a **Demo mode** / **Live AI** chip from `GET /api/health`.

## Layout

```
packages/shared   types + constants shared by API and web (tsc → dist)
apps/api          Hono + node:sqlite API, AI providers, services, tests
apps/web          SvelteKit 3 SPA (adapter-static) + Tailwind v4 PWA
docs/             product, API, prompt and MVP board notes
```

The production API serves the built web app (`apps/web/build`) from the same origin, including SPA fallback for `/p/<id>`. API routes live under `/api/*`, generated and uploaded files under `/files/*`.

## How the loop works

1. `POST /api/projects` creates a story.
2. `POST /api/projects/:id/panels/upload` stores the panel (PNG/JPEG/WebP/GIF ≤ 12 MB), analyzes it with the vision/text model (failure is tolerated and retried on demand), and makes it the current panel.
3. `POST /api/panels/:id/ideas` (optional `instruction`) returns exactly three core ideas: natural, drama, twist. Unrendered core ideas are replaced on regenerate; ideas that already have renders stay, and user-authored **custom** branches are never deleted by regeneration.
4. A custom 4th branch is added with `POST /api/panels/:id/ideas/custom`: a prompt, a reference image, or both. Custom ideas are persisted as `branchType: 'custom'` with an optional `referenceImageUrl` that is passed as a second `image_urls` entry to the image model.
5. Ideas can be edited inline (`PATCH /api/ideas/:id`), then selected for render.
6. `POST /api/panels/:id/render` with `ideaIds` creates pending renders and processes them in the background. The prompt is built from the scene summary + the idea (+ the custom reference when present); clients poll `GET /api/panels/:id` until renders are `done` or `failed`.
7. `POST /api/renders/:id/select` makes a finished render canon: creates a child panel linked by `parent_panel_id` and `parent_render_id`, and points the project's current panel at it. Re-selecting the same render is idempotent.
8. `POST /api/renders/:id/rerender` (optional `prompt` override) tries again or renders from a rewritten prompt. `POST /api/projects/:id/current` jumps back to any earlier panel to branch differently.
9. `GET /api/projects/:id/tree` returns the whole branch tree plus the breadcrumb for the current panel; the workspace's **Decision timeline** and the scroll-through **Reader** (`/p/<id>/read`) render that same path, and every image opens a full-size lightbox (fit, 100–300% zoom, keyboard navigation).

## Limitations (deliberate for this build)

- **Storage is local disk.** Uploads and renders live in `<dataDir>/{uploads,renders}` and are served at `/files/*` with a locked-down CSP. There is no cloud object storage adapter yet (the `LocalStorage` class is the boundary to swap).
- **SQLite is a single local file** via Node's built-in `node:sqlite`. Single-process; no multi-user auth or sync.
- **fal receives the source panel (and a custom branch's reference image, if any) as base64 data URLs** in `image_urls`, and the generated image is downloaded and saved locally. Demo renders are SVG placeholders (1024×1024 storyboard cards, including a reference inset for custom branches), not raster art.
- **Generated demo panels have no raster content for a vision model**, so their scene summary is derived from the parent panel and the chosen idea instead of being re-analyzed.
- **PWA service worker caches the app shell only** (`/`, manifest, icon, `/_app/*`); `/api` and `/files` always hit the network.
- **No image cropping/editing UI.** Rerender uses the prompt you give it; there is no mask/inpaint tool.
