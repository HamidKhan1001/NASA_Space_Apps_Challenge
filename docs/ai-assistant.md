# KP AI assistant

KP AI is an optional Gemini-powered assistant inside the existing KP Open Farm Atlas. It explains the data already published by the Atlas. It does not predict crops, yield, weather or drought, and it is not a separate AI product.

## Scope

- Entry point: **Ask KP AI** in the Atlas header.
- Languages: English, Urdu and Pashto, through the existing `site/strings.json` and `Atlas.i18n` system.
- Context: the district or tehsil currently selected in `Atlas.state`, when one is selected.
- Data: only the committed files in `data/` that the Atlas itself publishes.
- Contract: `api/ai/contract.json`. The browser client sends only that request shape and consumes only that response shape.

The assistant uses administrative-area information. A water-balance gap is not a confirmed crop problem on any farm. Missing values stay unavailable; they are never changed to zero.

## Architecture

```
browser (static Atlas)
  -> POST /api/ai/chat            same-origin, Atlas.config.aiEndpoint
  -> Vercel Node.js function       api/ai/chat.js
  -> committed data/               meta.json, districts.geojson, ucs/*.geojson, series/*.json
  -> Gemini interactions.create    store: false
  -> grounded reply                reply, language, dir, area, grounding
```

The static frontend remains vanilla HTML/CSS/JS. No framework, database, accounts or client-side key were added. GitHub Pages serves `_site` only and cannot run the function.

### Request and response

`POST /api/ai/chat`, JSON, maximum body 16,384 bytes.

Required request fields: `message`, `language` (`en`, `ur` or `ps`).
Optional request fields: `areaId` (an Atlas district/tehsil ID), `history` (at most 8 turns).

Success response fields: `reply`, `language`, `dir`, `area`, `grounding`.
Errors use `{ "error": { "code", "message" } }`.

See `api/ai/contract.json` for the canonical schema and error codes. Do not add a second contract in the frontend or in documentation.

## Vercel configuration

`vercel.json` is at the repository root:

| Setting | Value | Reason |
|---|---|---|
| `framework` | `null` | The project is a static site with one Node function, not a framework app. |
| `buildCommand` | `npm run build` | Runs `scripts/build-site.mjs` and assembles `_site`. |
| `outputDirectory` | `_site` | Only this directory is served statically. |
| `functions["api/ai/chat.js"].includeFiles` | `{api/ai/*.js,data/meta.json,data/districts.geojson,data/ucs/*.geojson,data/series/*.json}` | Bundles the function helpers and every committed data file the grounding code reads. `data/` is copied to `_site` for the browser, but the function reads the committed root `data/` at runtime. |

The Vercel **Root Directory must be the repository root**. This is a Project Settings value and cannot be set in `vercel.json`; it was already the approved architecture and was not changed during Phase 3. If it ever points at `site/`, the `api/` function and root `data/` will not be found.

### Node.js 22

`package.json` pins `"engines": { "node": "22.x" }`. Vercel uses this override for builds and functions instead of the newer project default. Verify it in a deployment by running `node -v` in the build command or logging `process.version` in the function. The local development machine used Node 24 during testing; that is not evidence about the deployed runtime.

## Environment variables

Set these in the Vercel project, not in source files. After changing any variable, redeploy the affected environment; existing deployments keep their old values.

| Name | Type | Scope | Required | Purpose |
|---|---|---|---|---|
| `GEMINI_API_KEY` | Secret | Runtime | Yes for live answers | Server-only Gemini credential. Never use a public prefix and never put it in HTML, CSS, browser JS, API responses, logs or git. |
| `GEMINI_MODEL` | Config | Runtime | No | Model override. Defaults to `gemini-3.8-flash`. |
| `AI_ALLOWED_ORIGINS` | Config | Runtime | No | Comma-separated browser origins allowed to call the endpoint. Add the production origin if it differs from the generated `VERCEL_URL`. |
| `AI_RATE_LIMIT` | Config | Runtime | No | Requests per client per window per function instance. Defaults to `8`. |
| `AI_RATE_WINDOW_MS` | Config | Runtime | No | Fixed-window length in milliseconds. Defaults to `60000`. |

`.env.example` contains placeholders and documentation only. For local work with `vercel dev`, copy it to `.env.local`, which is gitignored, and fill in real values locally. Do not commit `.env.local`.

Without `GEMINI_API_KEY`, the endpoint returns HTTP 503 with code `configuration` by design. That is not a frontend failure. No real key was configured during Phase 3 and no live Gemini request was made.

## Deployment procedure (owner action, not performed here)

1. Keep the Vercel project Root Directory at the repository root.
2. Keep Framework Preset as **Other**; `vercel.json` sets `framework: null`.
3. Confirm Build Command `npm run build` and Output Directory `_site` from the committed `vercel.json`.
4. Add `GEMINI_API_KEY` as a Secret for Production, Preview and Development as needed. Add `GEMINI_MODEL` and the optional variables as Config values.
5. Redeploy. Check that the build log reports the expected static output and Node 22.
6. Check `/api/ai/chat` in the new deployment. Before a key is set, expect the documented 503 configuration response. Do not claim live answers until a real, authorised request succeeds.
7. If a custom production domain is used, include it in `AI_ALLOWED_ORIGINS`, or the browser preflight will be rejected with `forbidden_origin`.

This phase added configuration and documentation only. It did not deploy, change the Vercel dashboard, set a real key, push commits, or alter the data pipeline.

## GitHub Pages and other static hosts

GitHub Pages publishes `_site` and has no Node runtime. `/api/ai/chat` is therefore absent there, and the assistant shows the translated message: “KP AI is unavailable on this host. It needs the Vercel serverless endpoint.” The rest of the Atlas, including the map, charts, language switcher and downloads, continues to work.

Any static host that only serves files has the same limitation. The full assistant requires the Vercel deployment with the function and its runtime variables.

## Security and honesty boundaries

- `GEMINI_API_KEY` is read only by the serverless function through `process.env`.
- Requests are JSON-validated, size-capped and CORS-allowlisted. CORS is not authentication; the endpoint is public by design.
- Rate limiting is a fixed window per client per function instance, not a global or per-user guarantee.
- Model calls use `interactions.create()` with `store: false`. Replies are capped and returned as plain text, rendered with `textContent`.
- Provider errors are mapped to generic public error codes; provider text and credentials are not returned.
- Grounding facts include period, units, sources, generation dates, geographic resolution, limitations and missing-data state.
- Never present an area-level signal as farm-level measurement, and never present missing data as zero.

## Verification

The configuration test is `tests/unit/ai-vercel-config.test.js`. It checks the static output settings, Node 22 pin and that the `includeFiles` glob covers every committed file used by grounding. Browser behaviour is covered by `tests/unit/ai-frontend.test.js` and `tests/e2e/ai-assistant.spec.js` with mocked API responses. Backend behaviour is covered by the other `tests/unit/ai-*.test.js` files.

See `README.md`, `docs/architecture.md` and `SECURITY.md` for the wider project context.
