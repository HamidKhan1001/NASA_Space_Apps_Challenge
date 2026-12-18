/* KP AI client. The only browser code that talks to the approved Vercel
   function. It sends exactly the fields in api/ai/contract.json and returns a
   small, sanitised result; all UI text rendering stays in the component. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Atlas = root.Atlas || {}; root.Atlas.aiService = api; }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var DEFAULT_ENDPOINT = '/api/ai/chat';
  var MAX_MESSAGE_LENGTH = 1000;
  var MAX_HISTORY_MESSAGES = 8;
  var MAX_HISTORY_CONTENT_LENGTH = 2000;
  var SUPPORTED_LANGUAGES = { en: true, ur: true, ps: true };
  var CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

  function AiServiceError(code, message, status, retryAfter) {
    var error = new Error(message);
    error.name = 'AiServiceError';
    error.code = code;
    error.status = status || 0;
    error.retryAfter = retryAfter || 0;
    return error;
  }

  function clean(value, max) {
    if (typeof value !== 'string') return '';
    return value.replace(CONTROL_RE, '').trim().slice(0, max);
  }

  function endpoint(options) {
    var configured = root && root.Atlas && root.Atlas.config && root.Atlas.config.aiEndpoint;
    return (options && options.endpoint) || configured || DEFAULT_ENDPOINT;
  }

  // Build the contract payload here so no caller can accidentally add a second
  // request shape. Fields not in the contract are never sent.
  function requestBody(input) {
    var source = input || {};
    var language = clean(source.language, 8);
    if (!SUPPORTED_LANGUAGES[language]) language = 'en';
    var body = { message: clean(source.message, MAX_MESSAGE_LENGTH), language: language };
    var areaId = clean(source.areaId, 80).toUpperCase();
    if (areaId) body.areaId = areaId;
    var history = Array.isArray(source.history) ? source.history.slice(-MAX_HISTORY_MESSAGES) : [];
    body.history = history.map(function (turn) {
      return {
        role: turn && turn.role === 'assistant' ? 'assistant' : 'user',
        content: clean(turn && turn.content, MAX_HISTORY_CONTENT_LENGTH)
      };
    }).filter(function (turn) { return turn.content.length > 0; });
    return body;
  }

  function readRetryAfter(response, body) {
    var header = response && response.headers && response.headers.get
      ? response.headers.get('retry-after') : null;
    var value = Number.parseInt(header, 10);
    if (!Number.isFinite(value)) value = Number(body && body.error && body.error.retryAfter);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function errorFor(response, body) {
    var code = body && body.error && typeof body.error.code === 'string'
      ? body.error.code : (response.status === 404 ? 'unavailable' : 'upstream_error');
    return new AiServiceError(code, 'The AI request failed.', response.status, readRetryAfter(response, body));
  }

  function send(input, options) {
    var opts = options || {};
    var fetcher = opts.fetch || (root && root.fetch);
    if (typeof fetcher !== 'function') {
      return Promise.reject(new AiServiceError('network', 'Fetch is unavailable.', 0));
    }
    var body = requestBody(input);
    if (!body.message) {
      return Promise.reject(new AiServiceError('invalid_request', 'A message is required.', 400));
    }
    var request = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      mode: 'same-origin',
      body: JSON.stringify(body)
    };
    return fetcher(endpoint(options), request).then(function (response) {
      var textPromise = response.text ? response.text() : Promise.resolve('');
      return textPromise.then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (!response.ok) throw errorFor(response, data);
        if (!data || typeof data.reply !== 'string' || !data.reply.trim()) {
          throw new AiServiceError('invalid_response', 'The AI response was empty or invalid.', 502);
        }
        return {
          reply: data.reply.trim(),
          language: data.language,
          dir: data.dir === 'rtl' ? 'rtl' : 'ltr',
          area: data.area && typeof data.area === 'object' ? data.area : null,
          grounding: data.grounding && typeof data.grounding === 'object' ? data.grounding : null
        };
      });
    }).catch(function (error) {
      if (error && error.name === 'AiServiceError') throw error;
      throw new AiServiceError('network', 'The AI endpoint could not be reached.', 0);
    });
  }

  return {
    send: send,
    requestBody: requestBody,
    AiServiceError: AiServiceError,
    endpoint: endpoint,
    MAX_HISTORY_MESSAGES: MAX_HISTORY_MESSAGES
  };
});
