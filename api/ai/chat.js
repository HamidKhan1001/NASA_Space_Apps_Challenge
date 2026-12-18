import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGroundingContext, AreaNotFoundError, DataUnavailableError } from './grounding.js';
import { createGeminiGateway, ConfigurationError, QuotaError, UpstreamError, GeminiResponseError } from './gemini.js';
import { createRateLimiter } from './rate-limit.js';
import { RequestValidationError, validateChatRequest } from './validate.js';

const DEFAULT_DATA_ROOT = fileURLToPath(new URL('../../data/', import.meta.url));
const MAX_BODY_BYTES = 16_384;

function intEnv(name, fallback) {
  const value = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function defaultAllowedOrigins() {
  const origins = new Set([
    'http://localhost:4173',
    'http://127.0.0.1:4173',
    'http://localhost:4317',
    'http://127.0.0.1:4317'
  ]);
  for (const origin of (process.env.AI_ALLOWED_ORIGINS || '').split(',')) {
    const clean = origin.trim().replace(/\/$/, '');
    if (clean) origins.add(clean);
  }
  if (process.env.VERCEL_URL) origins.add(`https://${process.env.VERCEL_URL}`);
  return [...origins];
}

function allowedOrigin(origin, allowlist) {
  if (!origin) return null;
  const normalized = String(origin).trim().replace(/\/$/, '');
  return allowlist.some((entry) => entry.replace(/\/$/, '') === normalized) ? normalized : false;
}

function clientIdentifier(req) {
  const headers = req.headers || {};
  const platformIp = headers['x-vercel-forwarded-for'];
  if (typeof platformIp === 'string' && platformIp.trim()) return platformIp.split(',')[0].trim();
  const socketIp = req.socket?.remoteAddress;
  if (typeof socketIp === 'string' && socketIp.trim()) return socketIp;
  for (const value of [headers['x-real-ip'], headers['x-forwarded-for']]) {
    if (typeof value === 'string' && value.trim()) return value.split(',')[0].trim();
  }
  return 'unknown';
}

async function readJsonBody(req, maxBytes) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      const raw = req.body.toString('utf8').trim();
      if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
        throw new RequestValidationError('payload_too_large', 'Request body is too large.');
      }
      return JSON.parse(raw);
    }
    if (typeof req.body === 'object') {
      if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > maxBytes) {
        throw new RequestValidationError('payload_too_large', 'Request body is too large.');
      }
      return req.body;
    }
  }
  const contentType = String(req.headers?.['content-type'] || '');
  if (!/^application\/json\b/i.test(contentType)) {
    throw new RequestValidationError('invalid_request', 'Content-Type must be application/json.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > maxBytes) throw new RequestValidationError('payload_too_large', 'Request body is too large.');
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) throw new RequestValidationError('invalid_request', 'A JSON request body is required.');
  try {
    return JSON.parse(raw);
  } catch {
    throw new RequestValidationError('invalid_request', 'Request body is not valid JSON.');
  }
}

function send(res, status, payload, headers = {}) {
  res.statusCode = status;
  const allHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
    ...headers
  };
  for (const [name, value] of Object.entries(allHeaders)) res.setHeader(name, value);
  res.end(JSON.stringify(payload));
}

function fail(res, status, code, message, headers = {}, extra = {}) {
  return send(res, status, { error: { code, message, ...extra } }, headers);
}

function publicGrounding(grounding) {
  return {
    generatedAt: grounding.generatedAt,
    period: grounding.period,
    dataStatus: grounding.dataStatus,
    geographicResolution: grounding.geographicResolution,
    units: grounding.units,
    values: grounding.values,
    sources: grounding.sources,
    limitations: grounding.limitations,
    missingFields: grounding.missingFields,
    seriesGeneratedAt: grounding.seriesGeneratedAt
  };
}

export function createChatHandler(options = {}) {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
  const model = options.model ?? process.env.GEMINI_MODEL;
  const dataRoot = options.dataRoot || DEFAULT_DATA_ROOT;
  const allowedOrigins = options.allowedOrigins || defaultAllowedOrigins();
  const log = options.log || (() => {});
  const rateLimiter = options.rateLimiter || createRateLimiter({
    limit: intEnv('AI_RATE_LIMIT', 8),
    windowMs: intEnv('AI_RATE_WINDOW_MS', 60_000),
    log
  });
  const gatewayFactory = options.gatewayFactory || ((key) => createGeminiGateway({
    apiKey: key,
    model,
    clientFactory: options.clientFactory
  }));
  const getGrounding = options.getGrounding || buildGroundingContext;
  const readBody = options.readBody || ((req) => readJsonBody(req, MAX_BODY_BYTES));

  return async function handler(req, res) {
    const method = String(req.method || 'POST').toUpperCase();
    const originHeader = req.headers?.origin;
    const origin = allowedOrigin(originHeader, allowedOrigins);
    const corsHeaders = origin ? { 'Access-Control-Allow-Origin': origin } : {};
    if (origin === false) {
      return fail(res, 403, 'forbidden_origin', 'This origin is not allowed to use the AI assistant.');
    }

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      for (const [name, value] of Object.entries({
        ...corsHeaders,
        Vary: 'Origin',
        Allow: 'POST, OPTIONS',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600'
      })) res.setHeader(name, value);
      return res.end();
    }
    if (method !== 'POST') {
      return fail(res, 405, 'method_not_allowed', 'Use POST for this endpoint.', { ...corsHeaders, Allow: 'POST, OPTIONS' });
    }

    const rate = rateLimiter.check(clientIdentifier(req));
    if (!rate.allowed) {
      return fail(res, 429, 'rate_limited', 'Too many requests. Try again shortly.', {
        ...corsHeaders,
        'Retry-After': String(rate.retryAfter)
      }, { retryAfter: rate.retryAfter });
    }

    let body;
    try {
      body = await readBody(req);
    } catch (error) {
      if (error?.code === 'payload_too_large') {
        return fail(res, 413, 'payload_too_large', 'Request body is too large.', corsHeaders);
      }
      return fail(res, 400, 'invalid_request', 'A valid JSON request body is required.', corsHeaders);
    }

    let request;
    try {
      request = validateChatRequest(body);
    } catch (error) {
      const code = error instanceof RequestValidationError ? error.code : 'invalid_request';
      const message = error instanceof RequestValidationError ? error.message : 'The request is invalid.';
      return fail(res, 400, code, message, corsHeaders);
    }

    if (typeof apiKey !== 'string' || !apiKey.trim()) {
      return fail(res, 503, 'configuration', 'AI chat is not configured on this host.', corsHeaders);
    }

    let grounded;
    try {
      grounded = await getGrounding({ dataRoot, areaId: request.areaId || undefined, language: request.language });
    } catch (error) {
      if (error instanceof AreaNotFoundError) {
        return fail(res, 404, 'area_not_found', 'The requested Atlas area is not available.', corsHeaders);
      }
      log({ event: 'ai_data_unavailable' });
      return fail(res, 503, 'data_unavailable', 'Atlas data is temporarily unavailable.', corsHeaders);
    }

    let gateway;
    try {
      gateway = gatewayFactory(apiKey);
    } catch (error) {
      log({ event: 'ai_configuration_error' });
      return fail(res, 503, 'configuration', 'AI chat is not configured on this host.', corsHeaders);
    }

    try {
      const reply = String(await gateway.reply({
        message: request.message,
        language: request.language,
        history: request.history,
        context: grounded
      })).trim();
      if (!reply) throw new GeminiResponseError();
      return send(res, 200, {
        reply,
        language: request.language,
        dir: request.dir,
        area: grounded.area,
        grounding: publicGrounding(grounded.grounding)
      }, corsHeaders);
    } catch (error) {
      if (error instanceof QuotaError) {
        return fail(res, 429, 'quota_exceeded', error.message, corsHeaders);
      }
      if (error instanceof ConfigurationError) {
        return fail(res, 503, 'configuration', 'AI chat is not configured on this host.', corsHeaders);
      }
      log({ event: 'ai_upstream_error', name: error?.name || 'Error' });
      const message = error instanceof UpstreamError || error instanceof GeminiResponseError
        ? error.message
        : 'The AI service could not complete this request.';
      return fail(res, 502, 'upstream_error', message, corsHeaders);
    }
  };
}

const handler = createChatHandler();
export { handler };
export default handler;
