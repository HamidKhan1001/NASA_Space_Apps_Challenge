/* Native KP AI drawer. It owns only presentation and conversation state:
   the request/response shape lives in js/services/ai-service.js and the
   approved api/ai/contract.json. Every reply is written with textContent. */
window.Atlas = window.Atlas || {};

Atlas.aiAssistant = (function () {
  'use strict';

  var MAX_HISTORY = 8;
  var MAX_MESSAGE_LENGTH = 1000;
  var nodes = {};
  var turns = [];
  var lastPending = null;
  var lastFocus = null;
  var busy = false;
  var requestToken = 0;
  var open = false;

  function qs(id) { return document.getElementById(id); }
  function el(tag, attrs, children) { return Atlas.util.el(tag, attrs, children); }
  function t(key, vars) { return Atlas.i18n.t(key, vars); }
  function isRtl() { return Atlas.util.isRtl(Atlas.state.lang); }
  function bubbleDir() { return isRtl() ? 'rtl' : 'ltr'; }

  function init() {
    if (nodes.panel) return true;
    nodes.launch = qs('aiToggle');
    nodes.panel = qs('aiPanel');
    nodes.close = qs('aiClose');
    nodes.context = qs('aiContext');
    nodes.thread = qs('aiThread');
    nodes.form = qs('aiForm');
    nodes.input = qs('aiInput');
    nodes.reset = qs('aiReset');
    nodes.send = qs('aiSend');
    if (!nodes.launch || !nodes.panel || !nodes.close || !nodes.context ||
        !nodes.thread || !nodes.form || !nodes.input || !nodes.reset || !nodes.send) return false;

    nodes.launch.addEventListener('click', function () {
      if (open) close(); else show();
    });
    nodes.close.addEventListener('click', close);
    nodes.form.addEventListener('submit', onSubmit);
    nodes.reset.addEventListener('click', reset);
    nodes.panel.addEventListener('keydown', onKeydown);
    window.addEventListener('hashchange', renderContext);
    renderIntro();
    renderContext();
    return true;
  }

  // Called after strings.json is loaded so dynamic text is not left as keys.
  function refresh() {
    if (!init()) return;
    Atlas.i18n.apply(nodes.panel);
    nodes.close.setAttribute('aria-label', t('ai_close'));
    nodes.close.setAttribute('title', t('ai_close'));
    nodes.input.placeholder = t('ai_placeholder');
    nodes.input.setAttribute('aria-label', t('ai_placeholder'));
    if (!turns.length && !busy) renderIntro();
    renderContext();
  }

  function show() {
    if (!init()) return;
    lastFocus = document.activeElement;
    nodes.panel.hidden = false;
    nodes.launch.setAttribute('aria-expanded', 'true');
    document.body.classList.add('ai-open');
    open = true;
    refresh();
    nodes.input.focus();
  }

  function close() {
    if (!nodes.panel) return;
    nodes.panel.hidden = true;
    nodes.launch.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('ai-open');
    open = false;
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    var focusable = nodes.panel.querySelectorAll('button:not([disabled]), textarea:not([disabled]), a[href]');
    if (!focusable.length) return;
    var first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  // The context is the real drill-down state, never a guessed location.
  function currentArea() {
    var id = Atlas.state.ucId || Atlas.state.districtId || null;
    var label = t('province');
    if (id) {
      var heading = qs('panel') && qs('panel').querySelector('h1');
      label = (heading && heading.textContent.trim()) || id;
    }
    return { id: id, label: label };
  }

  function renderContext() {
    if (!nodes.context) return;
    nodes.context.textContent = t('ai_context', { area: currentArea().label });
  }

  function renderIntro() {
    if (!nodes.thread) return;
    nodes.thread.textContent = '';
    var intro = el('section', { 'class': 'ai-intro' });
    intro.appendChild(el('p', { 'class': 'ai-intro-text', dir: bubbleDir(), text: t('ai_intro') }));
    intro.appendChild(el('p', { 'class': 'ai-eyebrow', text: t('ai_suggestions') }));
    var chips = el('div', { 'class': 'ai-chips' });
    [1, 2, 3, 4, 5].forEach(function (n) {
      chips.appendChild(el('button', {
        type: 'button', 'class': 'chip ai-suggestion', text: t('ai_suggestion_' + n),
        onclick: function () {
          nodes.input.value = t('ai_suggestion_' + n);
          nodes.input.focus();
          sendQuestion(nodes.input.value, false);
        }
      }));
    });
    intro.appendChild(chips);
    nodes.thread.appendChild(intro);
  }

  function appendBubble(role, text) {
    var dir = role === 'user' ? bubbleDir() : bubbleDir();
    var label = role === 'user' ? t('ai_user_label') : t('ai_assistant_label');
    var body = el('div', { 'class': 'ai-bubble-text', dir: dir, text: text });
    var bubble = el('div', { 'class': 'ai-bubble ' + role, dir: dir }, [
      el('div', { 'class': 'ai-role', text: label }), body
    ]);
    nodes.thread.appendChild(bubble);
    scrollToEnd();
    return { node: bubble, body: body };
  }

  function appendInlineError(message) {
    var box = el('div', { 'class': 'ai-inline-error', dir: bubbleDir(), text: message });
    nodes.thread.appendChild(box);
    scrollToEnd();
  }

  function appendGrounding(bubble, grounding, dir) {
    if (!grounding) return;
    var period = grounding.period && typeof grounding.period === 'object' ? grounding.period : {};
    var bits = [];
    if (period.start && period.end) bits.push(period.start + '\u2013' + period.end);
    if (grounding.units) bits.push(String(grounding.units));
    if (grounding.geographicResolution) bits.push(String(grounding.geographicResolution));
    if (!bits.length) return;
    var note = el('div', { 'class': 'ai-grounding', dir: dir,
      text: t('ai_data_note', { data: bits.join(' \u00b7 ') }) });
    if (grounding.dataStatus === 'no-data' || grounding.dataStatus === 'missing') {
      note.appendChild(document.createTextNode(' ' + t('ai_no_data_note')));
    }
    bubble.appendChild(note);
  }

  function scrollToEnd() {
    try { nodes.thread.scrollTop = nodes.thread.scrollHeight; } catch (e) {}
  }

  function setBusy(on) {
    busy = on;
    nodes.send.disabled = on;
    nodes.thread.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  function historyPayload() {
    return turns.slice(-MAX_HISTORY).map(function (turn) {
      return { role: turn.role, content: String(turn.content).slice(0, 2000) };
    });
  }

  function onSubmit(event) {
    event.preventDefault();
    sendQuestion(nodes.input.value, false);
  }

  function sendQuestion(rawText, retry) {
    if (!Atlas.aiService || busy) return;
    var message = String(rawText || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    if (!message) { appendInlineError(t('ai_empty')); nodes.input.focus(); return; }
    if ([...message].length > MAX_MESSAGE_LENGTH) message = [...message].slice(0, MAX_MESSAGE_LENGTH).join('');

    if (lastPending && lastPending.parentNode) lastPending.parentNode.removeChild(lastPending);
    lastPending = null;
    if (!retry) {
      appendBubble('user', message);
      nodes.input.value = '';
    }
    var pending = appendBubble('assistant', t('ai_thinking'));
    pending.node.classList.add('pending');
    lastPending = pending.node;

    var area = currentArea();
    var payload = { message: message, language: Atlas.state.lang, history: historyPayload() };
    if (area.id) payload.areaId = area.id;

    var token = ++requestToken;
    setBusy(true);
    Atlas.aiService.send(payload).then(function (result) {
      if (token !== requestToken) return;
      pending.body.textContent = result.reply;
      pending.body.setAttribute('dir', result.dir);
      pending.node.classList.remove('pending');
      appendGrounding(pending.node, result.grounding, result.dir);
      if (result.area && typeof result.area.preferredName === 'string' && result.area.preferredName.trim()) {
        nodes.context.textContent = t('ai_context', { area: result.area.preferredName.trim() });
      }
      turns.push({ role: 'user', content: message }, { role: 'assistant', content: result.reply });
      lastPending = null;
      setBusy(false);
      scrollToEnd();
      if (open) nodes.input.focus();
    }).catch(function (error) {
      if (token !== requestToken) return;
      pending.node.classList.remove('pending');
      pending.node.classList.add('error');
      pending.body.textContent = errorText(error);
      pending.node.appendChild(el('button', {
        type: 'button', 'class': 'btn ghost ai-retry', text: t('ai_retry'),
        onclick: function () { sendQuestion(message, true); }
      }));
      setBusy(false);
      scrollToEnd();
    });
  }

  function errorText(error) {
    var code = error && error.code;
    if ((error && error.status === 404) || code === 'unavailable' || code === 'forbidden_origin') {
      return t('ai_error_unavailable');
    }
    if (code === 'configuration') return t('ai_error_config');
    if (code === 'data_unavailable' || code === 'area_not_found') return t('ai_error_data');
    if (code === 'rate_limited') return t('ai_error_rate', { n: Math.max(1, error.retryAfter || 1) });
    if (code === 'quota_exceeded') return t('ai_error_quota');
    if (code === 'network') return t('ai_error_network');
    if (code === 'invalid_request' || code === 'unsupported_language' ||
        code === 'invalid_area' || code === 'payload_too_large') return t('ai_error_request');
    return t('ai_error_generic');
  }

  function reset() {
    if (!nodes.thread) return;
    ++requestToken;
    turns = [];
    lastPending = null;
    nodes.input.value = '';
    setBusy(false);
    renderIntro();
    renderContext();
    nodes.input.focus();
  }

  init();

  return { init: init, refresh: refresh, reset: reset, currentArea: currentArea };
})();
