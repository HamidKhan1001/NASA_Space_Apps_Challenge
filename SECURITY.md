# Security policy

Report vulnerabilities privately through GitHub's "Report a vulnerability" (Security tab), not in a public issue. We aim to reply within 5 working days.

## Model

- The Atlas is a static site. It has no accounts, cookies or database. GitHub Pages serves only `site/` assembled into `_site` and cannot run server code.
- Vercel adds one optional serverless Node.js function, `api/ai/chat.js`, for the Ask KP AI assistant. The function is stateless and reads only committed `data/` files; it does not write to the repository.
- Earth Engine credentials exist only as the repository secret `EE_SERVICE_ACCOUNT_KEY`, used by the weekly data workflow.
- `GEMINI_API_KEY` is a Vercel **runtime Secret**, read only by the serverless function through `process.env`. It is never placed in HTML, CSS, browser JavaScript, API responses, logs or git. `.env.example` contains placeholders only; `.env.local` is gitignored.
- `GEMINI_MODEL` and the optional rate-limit/CORS variables are Config values, not secrets. Change them in the Vercel project and redeploy the affected environment.

## Browser and API defences

- CSP on every page (meta tag and `site/_headers`, which adds frame-ancestors, nosniff, Referrer/Permissions-Policy). GitHub Pages ignores headers, so the meta tag is the baseline.
- SRI on all third-party scripts (Leaflet, marked, Plotly).
- Rendered Markdown passes `Atlas.sanitize` (allow-list). Error text, CSV cells and AI replies are inserted with `textContent` or escaped; AI replies are never written with `innerHTML`.
- Ids from the URL hash and paths are validated (`isSafeId`, `isSafePath`) before any fetch. AI area IDs are pattern-checked before reading data.
- The AI endpoint accepts JSON only, caps the body at 16 KB, validates message/language/area/history, uses an explicit CORS allowlist, and caps browser history at 8 turns. CORS is not authentication; the endpoint is public by design.
- AI grounding comes from the committed Atlas data: period, units, sources, generation dates, geographic resolution, limitations and missing-data state. Missing values are unavailable, never zero.
- Gemini calls use the official SDK's `interactions.create()` with `store: false`. Provider errors are mapped to generic public error codes; provider text and credentials are not returned.

## Availability

- A client-side request budget with retry/backoff and `Retry-After` handling applies to data requests; the preview server rate-limits per IP. GitHub Pages applies its own edge limits.
- The AI endpoint has a fixed-window limit per client per function instance (`AI_RATE_LIMIT` / `AI_RATE_WINDOW_MS`, defaults 8 per 60,000 ms). This is not a global or per-user guarantee and there is no authentication in scope.
- On GitHub Pages and other file-only hosts, `/api/ai/chat` is absent and the assistant shows the explicit static-host unavailable state.

## CI and verification

- CI: CodeQL, `npm audit`, `pip-audit`, a credential scan, and a PR checker that blocks secret-like content.
- Phase 3 verification was configuration and mocked testing only. No real Gemini key was configured, no live Gemini request was made, and live model, quota and provider-network behaviour remain **not tested**. Do not claim live AI functionality until an authorised real request succeeds.
- Vercel deployment and dashboard settings were not changed during Phase 3. Root Directory must stay at the repository root.

See `docs/architecture.md` and `docs/ai-assistant.md`.
