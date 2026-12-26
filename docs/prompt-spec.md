# HardlyPanels — Prompt spec

Prompts are built in `apps/api/src/ai/prompts.ts`. All model output is requested as strict JSON with no markdown. Malformed output is coerced, never trusted blindly.

## 1. Panel analysis (vision)

System:
> You are a comic editor reading a single comic panel. Describe only what is visible or strongly implied, in reusable structured form so another artist can continue the story. Identify characters with concrete visual descriptors (hair, age, build, outfit, distinguishing traits). Return strict JSON with exactly these keys: `{"characters": string[], "setting": string, "visible_actions": string, "emotional_state": string, "style": string, "camera": string, "continuity_notes": string, "likely_story_context": string}`. No markdown, no commentary.

User:
> Analyze this comic panel for continuity and story context. *(optional)* The user added this direction: `<note>`.

The panel image is sent as an image content part (data URL) to the multimodal chat model. Response is passed through `normalizeSceneSummary`: camelCase aliases accepted (`visibleActions`, `emotionalState`, …), characters from arrays or `,`/`;`-separated strings (max 8), every empty field replaced with a sensible default. Stored on the panel as JSON together with `summary_source` (`mock`, `derived`, or `live:<provider revision>`). When the provider is live, a stored mock/derived/stale summary on a raster panel is ignored and the image is re-analyzed; generated SVG demo panels keep a derived summary (parent summary + chosen idea) and are never sent to vision.

## 2. Branch ideas (text)

System:
> Branch ideas are grounded in the panel itself: the model is shown the actual panel image, told to first read what is really visible (characters, outfits, setting, expressions, props, action), and then script ONE new panel immediately after or immediately before the current one. It returns exactly three clearly different, visual, renderable ideas: natural (the most likely next beat), drama (emotionally heightened continuation), twist (a surprise, reveal or interruption). Each idea is one new panel image (action, framing, emotional beat), never a full page or dialogue scene. Strict JSON: `{"ideas":[{"type":"natural|drama|twist","title":string,"description":string,"tone":string,"shot":string}]}`. Titles max 6 words; descriptions 1–2 sentences, visual and concrete. No markdown, no commentary.

User message: the panel image as an `image_url` data URL (text part first), then the current panel summary fields, the story bible when present (`STORY BIBLE`: locked style prompt + cast descriptions), a short history of how the story got here (up to ~4 ancestor beats, omitted/minimal for before-ideas), optional `User direction for the next panel: <instruction>`, the requested direction (panel immediately AFTER vs immediately BEFORE the current panel), and `Give the three next-panel ideas (natural, drama, twist).`

Validation (`normalizeIdeas`): a live model reply must contain all three core types with non-empty title and description — unknown types are ignored, duplicates are rejected, and an incomplete reply throws a friendly provider error instead of silently substituting placeholder drafts. The mock provider still returns deterministic natural/drama/twist drafts whose wording reflects the requested direction. The response is returned as `[natural, drama, twist]` in order.

## 3. Render prompt (image edit)

`buildRenderPrompt({ summary, idea, extraDirection?, hasReferenceImage?, direction?, bible?, format? })`:

- **direction** `after` (default): the new panel is the panel immediately AFTER the attached reference panel; the story advances by exactly one beat.
- **direction** `before`: the new panel is the panel immediately BEFORE / leading into the attached reference panel.
- **bible** `{ stylePrompt, cast }` (when non-empty): a STORY BIBLE block instructs to keep recurring characters' faces, hair, build, outfits and ages exactly consistent, keep the same linework/palette/lighting, follow the locked style prompt, and never redesign the cast.
- **format** `webtoon`: a tall portrait vertical webtoon panel, tall portrait composition, edge-to-edge colour, designed to stack seamlessly with the reference panel, no gutters or outer border. `panel` keeps the single-comic-panel wording.
- optional custom reference image (custom branches) is passed as a second image and treated as the basis for the subject/composition/mood of this next panel.
- `describeScene` lists Characters, Setting, Visible action, Emotional state, Art style, Camera, Continuity notes, Likely story context.

`describeScene` lists Characters, Setting, Visible action, Emotional state, Art style, Camera, Continuity notes, Likely story context.

The image provider receives `{ sourceDataUrl, prompt, meta }`:
- **openrouter (default `google/gemini-3.1-flash-lite-image`)**: `POST https://openrouter.ai/api/v1/images` with `Authorization: Bearer <OPENROUTER_API_KEY>` (the same key as the vision chat), `model`, `prompt`, `input_references` as `{ type: 'image_url', image_url: { url: '<data URL>' } }` entries (source panel first, custom reference second when present), `aspect_ratio` (`9:16` webtoon, `1:1` panel), `n: 1`, `response_format: 'b64_json'`. 180 s timeout; accepts `data[0].b64_json` (decoded, extension from media type / magic bytes) or downloads `data[0].url`; records `usage.cost` as `costUsd`. Errors are status-specific and sanitized (401 key rejected, 402 OpenRouter's flat $1.00 minimum available balance for image requests, 403, 429 rate limit, 400/5xx capped detail, network/timeout) — never includes the API key or data URLs.
- **local (OpenAI-compatible image server, default `http://127.0.0.1:8080/v1`)**: POSTs multipart form data to `/images/edits` with the source panel (and optional reference image) as `image` uploads, the prompt, `n=1`, and an optional `model`; optional bearer key. Accepts `data[0].b64_json` or downloads `data[0].url`; cost 0.
- **mock**: deterministic SVG storyboard card embedding the source panel image (and a reference inset when provided), a branch-coloured header, the idea title and wrapped description; 1024×1024 for `panel`, 720×1280 tall vertical for `webtoon`, labelled NEXT/PREVIOUS by direction; cost 0.

The text provider receives `{ imageDataUrl, note }` for analysis and `{ summary, instruction?, direction?, imageDataUrl?, history?, bible? }` for branches:
- **openrouter (default `google/gemini-2.5-flash-lite`)**: `/chat/completions` with `response_format: { type: 'json_object' }`; the panel is sent as an `image_url` data URL in both analysis and branch generation (text part first).
- **local (OpenAI-compatible chat server, e.g. LM Studio `http://127.0.0.1:1234/v1`)**: uses `/chat/completions` with the same system/user prompts and the panel as an `image_url` data URL; `response_format` is left off for server compatibility and the reply is parsed with the same loose JSON parser. An empty model id auto-picks the first non-embedding model from `/models`. The model must be vision-capable for panel analysis and branch ideas.
- **mock**: deterministic summary and branch drafts (direction-aware).
- `TextProvider.revision()` returns `mock`, `openrouter:<model>` or `local:<model-or-auto>`; it is stored in `summary_source` so summaries are re-read when the model changes.

## 4. Demo fallbacks (no keys)

- Mock text provider: returns a deterministic summary for any image/note and deterministic natural/drama/twist drafts echoing the instruction when present; mock summaries/ideas are labelled `mock` and are re-read from the actual image as soon as a live text provider is active.
- Generated mock panels (`.svg`) are not sent back to a vision model: `ensureSummaryForPanel` derives their summary from the parent panel's summary plus the chosen idea (`description` as visible action, `tone`, `shotSuggestion`, and a "Just happened: …" story context), marked `derived`, so the loop keeps working for any depth.
- The story bible auto-fills from the first live analysis (`stylePrompt` ← observed `style`, `cast` ← observed `characters`) only when still empty, and is included in later branch and render prompts for character/style consistency.
