# Architecture

## Layout
```
pipeline/   Python. Fetch -> compute -> write data/ (the only writer of data/)
data/       Public contract (docs/data-contract.md), committed by the weekly Action
site/       Static frontend, no build step, no runtime dependencies
  js/services/   http, schema, data-service, state, i18n, csv, errors, sanitize, ai-service  (no DOM layout)
  js/components/ legend, states, layer-control, temporal, ai-assistant  (DOM, no fetch)
  js/layers/     catalog of layers (single source of truth)
  js/app.js      page controller
  css/ai.css     native assistant drawer styling and RTL rules
api/ai/     Vercel Node function: chat.js, validate.js, rate-limit.js, grounding.js, gemini.js, contract.json
scripts/    build-site.sh, build-site.mjs, static-server.mjs, run-python.mjs, lint.mjs, pr-check*.mjs
tests/      unit (node:test, incl. AI backend/frontend/config), data (contract + i18n), e2e (Playwright)
.github/    CI, security, PR checker, deploy, weekly data update
vercel.json Vercel root build/output settings and AI function file inclusion
docs/ai-assistant.md  AI endpoint, environment variables, deployment and limits
```

## Data flow
```
NASA POWER / WorldCover / WorldCereal --pipeline--> data/*.json,geojson --build-site.sh--> _site/
browser:  app.js -> data-service -> http client (budget, retry, timeout, dedupe)
                                      -> schema check -> domain objects -> components
                         failure -> offline snapshot (js/data-snapshot.js) -> "offline copy" badge
KP AI (Vercel only):
browser:  ai-service.js -> POST /api/ai/chat -> api/ai/chat.js
                                             -> api/ai/grounding.js -> committed data/
                                             -> api/ai/gemini.js -> Gemini interactions.create (store: false)
                                             -> reply rendered with textContent in ai-assistant.js
```
Rules: only `data-service` knows data URLs; only `http.js` calls data `fetch`; components never see payload shapes; missing values stay `null` and render as no-data. `ai-service.js` is the only browser code that calls the AI endpoint, and it sends exactly the fields in `api/ai/contract.json`.

## Security
- CSP on every page (meta) and in `site/_headers` (adds frame-ancestors, nosniff, Referrer/Permissions-Policy). GitHub Pages ignores headers, so the meta tag is the baseline.
- SRI on all third-party scripts (Leaflet, marked, Plotly).
- Rendered Markdown passes `Atlas.sanitize` (allow-list). Error text and CSV cells are inserted with `textContent` or escaped.
- Ids from the URL hash and paths are validated (`isSafeId`, `isSafePath`) before any fetch.
- No secrets in the frontend; Earth Engine key is a repository secret.
- KP AI: `GEMINI_API_KEY` is a Vercel runtime Secret read only by the function. The browser never receives it. Requests are JSON-validated, size-capped and CORS-allowlisted; provider errors are returned as generic codes.
- The AI function bundles only the committed `data/` files it reads (`vercel.json` `includeFiles`) and uses Gemini `interactions.create()` with `store: false`. Replies are plain text rendered with `textContent`.
- GitHub Pages has no function, so the AI drawer shows the explicit static-host unavailable state there.

## Rate limiting and failure handling
- Client: token bucket (20 req/s, burst 10), max 6 concurrent, 15 s timeout, 3 retries with jittered exponential backoff, `Retry-After` honoured and capped, identical in-flight GETs shared. Exhausted 429 raises `RateLimitError`.
- Preview/e2e server: per-IP token bucket returning 429 + `Retry-After` (`RATE_LIMIT=<req/s>`).
- Uncaught errors: `Atlas.errors` keeps a bounded local log and shows one banner. Nothing is sent anywhere.
- AI endpoint: per-instance, per-client fixed window with `Retry-After`; browser history is bounded to 8 turns and there is no database or cross-instance guarantee.

## Testing
`npm test` = lint (syntax, JSON, en/ur/ps key parity, CSP and SRI present) + unit (http, schema, server, PR checker, AI contract/backend/frontend/Vercel config) + data (contract, i18n) + e2e (Chromium desktop and phone: boot, selection, hash handling, RTL, retry on 429/503, missing series, offline snapshot, sanitiser, headers, mocked AI loading/empty/error/retry/reset/language states).

AI tests use mocks only. No live Gemini key or real model call was part of Phase 3. Full commands and results are in the implementation handoff.

## CI/CD
- `ci.yml`: lint+unit, data contract, e2e matrix, build with size budget, one required gate `CI required`.
- `security.yml`: CodeQL (JS, Python), npm audit, pip-audit, history credential scan.
- `pr-checker.yml`: conventional title, secret scan of added lines, `data/` edits blocked without label, size and area labels, sticky comment. Runs on `pull_request_target` but never executes PR code.
- `deploy-pages.yml`: deploys `main`. `update-data.yml`: weekly data refresh. Dependabot weekly.
- Vercel is a separate deployment of the same repository root. `vercel.json` is committed configuration: Framework Other, Build Command `npm run build`, Output Directory `_site`, and the AI function's `includeFiles`. Root Directory is a dashboard setting and must remain the repository root. See `docs/ai-assistant.md`.
- Recommended repo settings: branch protection on `main` requiring `CI required` and the PR checker.
