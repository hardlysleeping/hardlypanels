# HardlyPanels — MVP board

## Done
- [x] Monorepo: `packages/shared` (types/constants), `apps/api` (Hono + SQLite + providers), `apps/web` (SvelteKit 3 SPA + Tailwind v4 + PWA).
- [x] SQLite schema via built-in `node:sqlite`: projects, panels, branch_ideas, renders, project_state.
- [x] Local storage adapter (`LocalStorage`) with traversal guard, `/files/*` serving with CSP/nosniff.
- [x] Text provider: OpenRouter JSON-mode provider + deterministic mock; env-driven selection with per-provider override.
- [x] Image provider: OpenRouter Image API provider (`POST /api/v1/images`, default `google/gemini-3.1-flash-lite-image`, same key as vision chat) + local OpenAI-compatible image server + deterministic SVG mock renderer.
- [x] Prompt builders + normalization: scene summary, natural/drama/twist ideas, render prompt.
- [x] Services: panel analysis (with generated-panel summary derivation), branch idea generation/edit/regenerate, async render request/rerender/select, tree + breadcrumb.
- [x] API routes: health, projects, upload, panel detail, ideas (incl. custom branch), render, ideas PATCH, select, rerender, settings, files, static SPA serving.
- [x] In-app Settings page (`/settings`): masked keys saved in SQLite, model overrides, env-locked indicators, live provider switch without restart.
- [x] Custom 4th branch: prompt and/or reference image, persisted across regeneration, passed to the image model as a second `input_references` entry.
- [x] Web home: hero, story creation, story cards, provider chip, settings button.
- [x] Web workspace: upload empty state with preview + note, current panel + scene read, direction input, ideas sheet with inline edit/select/regenerate + custom branch card, render results with polling + Choose/Branch/Rerender/Edit prompt/failed state, decision timeline, branch history tree, breadcrumb, full-size lightbox preview, progress strips for busy/rendering states.
- [x] Reader view (`/p/<id>/read`): chosen path read in order, captions and branch tags, lightbox.
- [x] PWA: manifest, 192/512 PNG icons, service worker shell cache, metadata/fonts bundled locally.
- [x] API tests (11): prompts + full loop + validation/error cases + 409 pending select + settings persistence/masking/live switch + custom branch loop.
- [x] `svelte-check` clean (0 errors, 0 warnings) and production build verified.
- [x] Docs: README, product spec, API spec, prompt spec, MVP board.

## Explicitly deferred
- Cloud object storage adapter (R2/S3) — local disk is the current boundary.
- Auth / multi-user / sharing / export.
- Panel crop/rotate or mask-based inpainting UI.
- Image-to-image "branch from this" of an unselected render beyond the current field set.
- Offline queueing of uploads/renders (service worker only caches the shell).
- Live-provider calls against real OpenRouter models (no key in the test environment; the OpenRouter text + image payload/response shapes are covered against a local stub server, and mock providers cover the full loop).
