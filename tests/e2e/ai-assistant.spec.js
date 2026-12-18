import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

// No console errors or CSP violations from the assistant, just like the Atlas tests.
test.beforeEach(async ({ page }) => {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/tile|arcgisonline|fonts\.g|ERR_(INTERNET|NAME|BLOCKED|CONNECTION)|Failed to load resource/i.test(m.text())) page.errors.push(m.text());
    if (/Content Security Policy/i.test(m.text())) page.errors.push('CSP: ' + m.text());
  });
});
test.afterEach(async ({ page }) => { expect(page.errors).toEqual([]); });

const showPanel = async (page) => {
  const li = page.locator('#panel ul.list li').first();
  await expect(li).toBeAttached();
  if (!(await li.isVisible())) await page.click('#mapToggle');
  await expect(li).toBeVisible();
};
const openAssistant = async (page) => {
  await expect(page.locator('#aiToggle')).toBeVisible();
  await page.click('#aiToggle');
  await expect(page.locator('#aiPanel')).toBeVisible();
};
const success = (reply, extra = {}) => ({
  reply,
  language: extra.language || 'en',
  dir: extra.dir || 'ltr',
  area: extra.area || null,
  grounding: extra.grounding || {
    period: { start: '2026-12-01', end: '2026-12-10' },
    units: 'mm per dekad',
    geographicResolution: 'province-wide administrative summary',
    dataStatus: 'available'
  }
});
const fulfillJson = (route, status, body, delay = 0) =>
  new Promise((resolve) => setTimeout(resolve, delay)).then(() => route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  }));

test('mocked endpoint is consumed with the approved contract and replies render as text', async ({ page }) => {
  const bodies = [];
  const hostile = '<img src=x onerror="window.__xss=1">Deficit is an area-level signal.';
  await page.route('**/api/ai/chat', async (route) => {
    bodies.push({ url: route.request().url(), method: route.request().method(), body: JSON.parse(route.request().postData() || '{}') });
    await fulfillJson(route, 200, success(hostile), 350);
  });
  await page.goto('/index.html');
  await openAssistant(page);

  await expect(page.locator('#aiThread .ai-intro-text')).toContainText("Hello! I'm KP AI");
  await expect(page.locator('#aiThread .ai-suggestion')).toHaveCount(5);
  await page.fill('#aiInput', 'What does water deficit mean?');
  await page.click('#aiSend');
  await expect(page.locator('#aiThread .ai-bubble.assistant.pending')).toBeVisible();
  await expect(page.locator('#aiThread .ai-bubble.assistant .ai-bubble-text').last()).toHaveText(hostile);

  assert.equal(bodies.length, 1);
  assert.equal(new URL(bodies[0].url).pathname, '/api/ai/chat');
  assert.equal(bodies[0].method, 'POST');
  assert.deepEqual(Object.keys(bodies[0].body).sort(), ['history', 'language', 'message']);
  assert.equal(bodies[0].body.message, 'What does water deficit mean?');
  assert.equal(bodies[0].body.language, 'en');
  assert.equal(await page.locator('#aiThread img').count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  await expect(page.locator('#aiThread .ai-grounding')).toContainText('2026-12-01–2026-12-10');
});

test('uses actual district and tehsil selection context and bounded history', async ({ page }) => {
  const bodies = [];
  await page.route('**/api/ai/chat', async (route) => {
    bodies.push(JSON.parse(route.request().postData() || '{}'));
    await fulfillJson(route, 200, success('Grounded answer.'));
  });
  await page.goto('/index.html');
  await showPanel(page);
  await page.locator('#panel ul.list li').first().click();
  await expect(page.locator('#panel h1')).toBeVisible();
  const districtId = await page.evaluate(() => location.hash.slice(1));
  const districtName = (await page.locator('#panel h1').innerText()).trim();

  await openAssistant(page);
  await expect(page.locator('#aiContext')).toContainText(districtName);
  await page.fill('#aiInput', 'Explain the current water conditions here.');
  await page.click('#aiSend');
  await expect(page.locator('#aiThread .ai-bubble.assistant .ai-bubble-text').last()).toHaveText('Grounded answer.');
  assert.equal(bodies[0].areaId, districtId);

  await page.click('#aiClose');
  await page.locator('#panel ul.list li').first().click();
  await expect(page.locator('#panel h1')).toBeVisible();
  const tehsilId = await page.evaluate(() => location.hash.slice(1));
  assert.equal(tehsilId.split('.').length, 4);
  await openAssistant(page);
  await page.fill('#aiInput', 'What are the limitations here?');
  await page.click('#aiSend');
  await expect(page.locator('#aiThread .ai-bubble.user')).toHaveCount(2);
  assert.equal(bodies[1].areaId, tehsilId);
  assert.equal(bodies[1].history.length, 2);
  assert.deepEqual(bodies[1].history.map((h) => h.role), ['user', 'assistant']);
});

test('shows loading, error, retry and reset states', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/ai/chat', async (route) => {
    calls++;
    if (calls === 1) {
      await fulfillJson(route, 502, { error: { code: 'upstream_error', message: 'SECRET PROVIDER DETAIL' } }, 200);
    } else {
      await fulfillJson(route, 200, success('Recovered answer.'));
    }
  });
  await page.goto('/index.html');
  await openAssistant(page);
  await page.fill('#aiInput', 'Explain this map in simple language.');
  await page.click('#aiSend');
  await expect(page.locator('#aiThread .ai-bubble.assistant.pending')).toBeVisible();
  await expect(page.locator('#aiThread .ai-bubble.error')).toContainText('KP AI could not answer');
  await expect(page.locator('#aiThread .ai-bubble.error')).not.toContainText('SECRET PROVIDER DETAIL');

  await page.click('#aiThread .ai-retry');
  await expect(page.locator('#aiThread .ai-bubble.assistant .ai-bubble-text').last()).toHaveText('Recovered answer.');
  await expect(page.locator('#aiThread .ai-bubble.user')).toHaveCount(1);
  assert.equal(calls, 2);

  await page.click('#aiReset');
  await expect(page.locator('#aiThread .ai-intro')).toBeVisible();
  await expect(page.locator('#aiThread .ai-bubble')).toHaveCount(0);
  await expect(page.locator('#aiInput')).toHaveValue('');
});

test('static host without the function shows a clear unavailable state', async ({ page }) => {
  await page.route('**/api/ai/chat', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<h1>Not Found</h1>' }));
  await page.goto('/index.html');
  await openAssistant(page);
  await page.fill('#aiInput', 'Hello');
  await page.click('#aiSend');
  await expect(page.locator('#aiThread .ai-bubble.error')).toContainText('unavailable on this host');
  await expect(page.locator('#aiThread .ai-bubble.error')).toContainText('Vercel serverless endpoint');
});

test('English, Urdu and Pashto requests respect the selected language and direction', async ({ page }) => {
  const bodies = [];
  let active = 'en';
  await page.route('**/api/ai/chat', async (route) => {
    bodies.push(JSON.parse(route.request().postData() || '{}'));
    await fulfillJson(route, 200, success(`${active} grounded answer`, { language: active, dir: active === 'en' ? 'ltr' : 'rtl' }));
  });
  await page.goto('/index.html');

  for (const lang of ['en', 'ur', 'ps']) {
    active = lang;
    await page.selectOption('#langSelect', lang);
    await openAssistant(page);
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'en' ? 'ltr' : 'rtl');
    const panelDir = await page.locator('#aiPanel').evaluate((node) => getComputedStyle(node).direction);
    assert.equal(panelDir, lang === 'en' ? 'ltr' : 'rtl');
    await page.fill('#aiInput', 'What are the limitations of this dataset?');
    await page.click('#aiSend');
    await expect(page.locator('#aiThread .ai-bubble.assistant .ai-bubble-text').last()).toHaveText(`${lang} grounded answer`);
    await page.click('#aiClose');
  }
  assert.deepEqual(bodies.map((b) => b.language), ['en', 'ur', 'ps']);
});

test('assistant drawer fits desktop, tablet and phone without horizontal overflow', async ({ page }) => {
  await page.route('**/api/ai/chat', (route) => fulfillJson(route, 200, success('Answer.')));
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/index.html');
    await page.selectOption('#langSelect', 'ur');
    await openAssistant(page);
    const layout = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      rect: document.getElementById('aiPanel').getBoundingClientRect().toJSON()
    }));
    expect(layout.scroll).toBeLessThanOrEqual(layout.client + 1);
    expect(layout.rect.left).toBeGreaterThanOrEqual(-1);
    expect(layout.rect.right).toBeLessThanOrEqual(width + 1);
    await expect(page.locator('#aiClose')).toBeVisible();
    await page.click('#aiClose');
    await expect(page.locator('#aiPanel')).toBeHidden();
  }
});
