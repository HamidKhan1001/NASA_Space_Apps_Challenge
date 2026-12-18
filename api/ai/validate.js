export const SUPPORTED_LANGUAGES = Object.freeze({ en: 'ltr', ur: 'rtl', ps: 'rtl' });
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_HISTORY_MESSAGES = 8;
export const MAX_HISTORY_CONTENT_LENGTH = 2000;
export const MAX_AREA_ID_LENGTH = 80;
export const AREA_ID_RE = /^PK\.KP\.[A-Z0-9]+(?:\.[A-Z0-9]+)*$/;
const FILE_EXTENSION_RE = /\.(?:json|geojson|js|mjs|cjs|ts|txt|csv|ya?ml|env)$/i;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export class RequestValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RequestValidationError';
    this.code = code;
  }
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(CONTROL_RE, '').trim();
  if (!cleaned || [...cleaned].length > maxLength) return null;
  return cleaned;
}

function validateAreaId(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new RequestValidationError('invalid_area', 'areaId must be a string.');
  }
  const candidate = value.trim();
  if (!candidate || candidate.length > MAX_AREA_ID_LENGTH || FILE_EXTENSION_RE.test(candidate)) {
    throw new RequestValidationError('invalid_area', 'areaId is not a valid Atlas area ID.');
  }
  const normalized = candidate.toUpperCase();
  if (!AREA_ID_RE.test(normalized)) {
    throw new RequestValidationError('invalid_area', 'areaId is not a valid Atlas area ID.');
  }
  return normalized;
}

function validateHistory(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_HISTORY_MESSAGES) {
    throw new RequestValidationError('invalid_request', `History must contain at most ${MAX_HISTORY_MESSAGES} messages.`);
  }
  return value.map((turn) => {
    if (!turn || typeof turn !== 'object' || Array.isArray(turn)) {
      throw new RequestValidationError('invalid_request', 'Each history entry must be an object.');
    }
    if (turn.role !== 'user' && turn.role !== 'assistant') {
      throw new RequestValidationError('invalid_request', 'History roles must be user or assistant.');
    }
    const content = cleanText(turn.content, MAX_HISTORY_CONTENT_LENGTH);
    if (!content) {
      throw new RequestValidationError('invalid_request', 'History content must be a non-empty string.');
    }
    return { role: turn.role, content };
  });
}

export function validateChatRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const message = cleanText(input.message, MAX_MESSAGE_LENGTH);
  if (!message) {
    throw new RequestValidationError('invalid_request', `A message between 1 and ${MAX_MESSAGE_LENGTH} characters is required.`);
  }
  if (typeof input.language !== 'string' || !Object.hasOwn(SUPPORTED_LANGUAGES, input.language)) {
    throw new RequestValidationError('unsupported_language', 'language must be en, ur or ps.');
  }
  return {
    message,
    language: input.language,
    dir: SUPPORTED_LANGUAGES[input.language],
    areaId: validateAreaId(input.areaId),
    history: validateHistory(input.history)
  };
}
