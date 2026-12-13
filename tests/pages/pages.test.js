'use strict';

const assert = require('node:assert/strict');
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { after, before, test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { buildPresentation } = require('../../lib/builder');

const DIST = join(__dirname, '../../dist');
const BASE = '/konspekt-app/';
const DRAFT_KEY = 'konspekt-app:/konspekt-app/:draft';
const TYPES = {
  'index.html': 'text/html',
  'styles.css': 'text/css',
  'app.js': 'text/javascript',
  'version.json': 'application/json',
};
const ROUTES = new Map([
  [BASE, 'index.html'],
  ...Object.keys(TYPES).map(name => [BASE + name, name]),
]);
const NOTE = [
  '# Первый', '```txt', 'до', '---', 'после', '```',
  '---', '# Второй', '```quiz',
  '{"question":"2 + 2?","options":["3","4"],"correctIndex":1,"explanation":"Два плюс два."}',
  '```',
].join('\n');
const SAVED = { version: 1, text: NOTE, theme: 'dark' };
const EDITED = '# Несохранённая правка';
const DARK = 'input[name="theme"][value="dark"]';
const LIGHT = 'input[name="theme"][value="light"]';

let server;
let origin;
let browser;

before(async () => {
  server = createServer(async (req, res) => {
    const name = ROUTES.get(req.url);
    if (req.method !== 'GET' || !name) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(join(DIST, name));
      res.writeHead(200, { 'Content-Type': TYPES[name] + '; charset=utf-8' }).end(body);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  }
});

async function openPage(t, { raw, deny, offline = false } = {}) {
  const storageState = raw === undefined ? undefined : {
    cookies: [],
    origins: [{ origin, localStorage: [{ name: DRAFT_KEY, value: raw }] }],
  };
  const context = await browser.newContext({ offline, serviceWorkers: 'block', storageState });
  const requests = [];
  const errors = [];
  context.on('request', request => requests.push({ method: request.method(), url: request.url() }));
  context.on('requestfailed', request => errors.push(`request: ${request.url()} ${request.failure().errorText}`));
  context.on('response', response => {
    if (response.status() >= 400) errors.push(`response: ${response.status()} ${response.url()}`);
  });
  context.on('page', page => {
    page.on('pageerror', error => errors.push(`page: ${error.message}`));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'Ошибки страницы');
    const unexpected = requests.filter(({ method, url }) => {
      if (!/^https?:/i.test(url)) return false;
      const target = new URL(url);
      return offline || method !== 'GET' || target.origin !== origin || !ROUTES.has(target.pathname + target.search);
    });
    assert.deepEqual(unexpected, [], 'Неожиданные сетевые запросы');
  });
  if (deny) {
    await context.addInitScript(({ base, method }) => {
      if (window !== window.top || !location.pathname.startsWith(base)) return;
      Storage.prototype[method] = function () {
        throw new DOMException('Storage denied', 'SecurityError');
      };
    }, { base: BASE, method: deny });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  if (!offline) await page.goto(origin + BASE);
  return { page, requests };
}

function storedDraft(page) {
  return page.evaluate(key => localStorage.getItem(key), DRAFT_KEY);
}

function message(page, pattern) {
  return page.locator('#messages').filter({ hasText: pattern }).waitFor({ state: 'visible' });
}

async function download(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#link-download').click(),
  ]);
  assert.equal(file.suggestedFilename(), 'presentation.html');
  return file;
}

async function assertExport(page, draft) {
  await page.locator('#output-box').waitFor({ state: 'visible' });
  for (const selector of ['#link-download', '#link-open']) {
    assert.match(await page.locator(selector).getAttribute('href') || '', /^blob:/);
  }
  const file = await download(page);
  const expected = buildPresentation(draft.text, draft.theme).html;
  assert.deepEqual(await readFile(await file.path()), Buffer.from(expected, 'utf8'));
  const opened = await page.locator('#link-open').evaluate(link => fetch(link.href).then(result => result.text()));
  assert.equal(opened, expected);
  return file;
}

test('dist: точный состав, SHA и раздача только под подпутём', async () => {
  const files = await readdir(DIST, { withFileTypes: true });
  assert.deepEqual(files.map(file => file.name).sort(), Object.keys(TYPES).sort());
  for (const file of files) assert.ok(file.isFile(), `${file.name}: нужен обычный файл`);
  const release = await fetch(origin + BASE + 'version.json');
  assert.equal(release.status, 200);
  assert.equal((await release.json()).sha, process.env.RELEASE_SHA || null);
  await Promise.all([
    '/', '/index.html', '/styles.css', '/app.js', '/version.json',
    '/api/draft', '/api/preview', '/api/build', '/output/presentation.html',
    '/konspekt-app', BASE + 'missing.html', BASE + 'api/draft', BASE + 'output/presentation.html',
  ].map(async path => {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, path);
  }));
});

test('импорт, предпросмотр, общий черновик, экспорт сохранённой версии и работа без сети', async t => {
  const { page, requests } = await openPage(t);
  for (const asset of ['styles.css', 'app.js']) {
    assert.ok(requests.some(({ url }) => url === origin + BASE + asset), asset);
  }
  assert.equal(await page.locator('.layout').evaluate(el => getComputedStyle(el).display), 'flex');
  await page.locator('#file-input').setInputFiles({
    name: 'lesson.md', mimeType: 'text/markdown', buffer: Buffer.from(NOTE),
  });
  await page.waitForFunction(text => document.querySelector('#note').value === text, NOTE);
  await page.locator('#dirty-flag.dirty').waitFor();
  await page.locator(DARK).check();
  await page.locator('#btn-preview').click();
  const preview = page.frameLocator('#preview-frame');
  await preview.getByRole('heading', { name: 'Первый', exact: true }).waitFor();
  assert.equal(await preview.locator('#counter').textContent(), '1 / 2');
  assert.equal(await preview.locator('pre code').textContent(), 'до\n---\nпосле');
  assert.equal(await preview.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await storedDraft(page), null);
  await page.locator('#output-box').waitFor({ state: 'hidden' });

  await page.locator('#btn-save').click();
  await page.locator('#dirty-flag.clean').waitFor();
  assert.deepEqual(JSON.parse(await storedDraft(page)), SAVED);
  await page.goto(origin + BASE + 'index.html');
  await page.locator('#dirty-flag.clean').waitFor();
  assert.equal(await page.locator('#note').inputValue(), NOTE);
  assert.equal(await page.locator(DARK).isChecked(), true);

  await page.locator(LIGHT).check();
  await page.locator('#dirty-flag.dirty').waitFor();
  await page.locator('#note').fill(EDITED);
  await page.locator('#btn-preview').click();
  await preview.getByRole('heading', { name: 'Несохранённая правка', exact: true }).waitFor();
  assert.equal(await preview.locator('html').getAttribute('data-theme'), 'light');
  await page.locator('#btn-build').click();
  const file = await assertExport(page, SAVED);
  assert.deepEqual(JSON.parse(await storedDraft(page)), SAVED);
  await page.locator('#dirty-flag.dirty').waitFor();

  await page.reload();
  await page.locator('#dirty-flag.clean').waitFor();
  assert.equal(await page.locator('#note').inputValue(), NOTE);
  assert.equal(await page.locator(DARK).isChecked(), true);
  await page.goto(origin + BASE);
  await page.locator('#dirty-flag.clean').waitFor();
  assert.equal(await page.locator('#note').inputValue(), NOTE);
  assert.equal(await page.locator(DARK).isChecked(), true);

  const directory = await mkdtemp(join(tmpdir(), 'konspekt-pages-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, 'presentation.html');
  await file.saveAs(target);
  const { page: offline } = await openPage(t, { offline: true });
  const fileUrl = pathToFileURL(target).href;
  await offline.goto(fileUrl);
  assert.equal(offline.url(), fileUrl);
  assert.equal(await offline.locator('#counter').textContent(), '1 / 2');
  await offline.locator('#btn-next').click();
  assert.equal(await offline.locator('#counter').textContent(), '2 / 2');
  await offline.getByRole('heading', { name: 'Второй', exact: true }).waitFor();
  await offline.getByRole('radio', { name: '4', exact: true }).check();
  await offline.getByRole('button', { name: 'Проверить', exact: true }).click();
  assert.equal(await offline.locator('.quiz-result').textContent(), 'Верно. Правильный ответ: 4 — Два плюс два.');
  await offline.getByRole('button', { name: 'Сбросить', exact: true }).click();
  await offline.locator('.quiz-result').waitFor({ state: 'hidden' });
  await offline.locator('#btn-prev').click();
  await offline.getByRole('heading', { name: 'Первый', exact: true }).waitFor();
  await offline.keyboard.press('ArrowRight');
  assert.equal(await offline.locator('#counter').textContent(), '2 / 2');
});

test('ошибка квиза сохраняет последний успешный экспорт', async t => {
  const { page } = await openPage(t, { raw: JSON.stringify(SAVED) });
  await page.locator('#btn-build').click();
  await assertExport(page, SAVED);
  const badQuiz = '# Квиз\n```quiz\n{}\n```';
  const error = 'Квиз (строка 2): поле question должно быть непустой строкой.';
  assert.throws(() => buildPresentation(badQuiz, SAVED.theme), { message: error });
  await page.locator('#note').fill(badQuiz);
  await page.locator('#btn-save').click();
  await page.locator('#dirty-flag.clean').waitFor();
  assert.equal(JSON.parse(await storedDraft(page)).text, badQuiz);
  await page.locator('#btn-build').click();
  await message(page, error);
  await assertExport(page, SAVED);

  await page.locator('#note').fill(NOTE);
  await page.locator('#btn-preview').click();
  await page.frameLocator('#preview-frame').getByRole('heading', { name: 'Первый' }).waitFor();
  await page.locator('#messages').filter({ hasText: error }).waitFor({ state: 'hidden' });
  await page.locator('#note').fill(badQuiz);
  await page.locator('#btn-preview').click();
  await message(page, error);
});

test('отсутствующий ключ: предпросмотр доступен, экспорт без сохранения заблокирован', async t => {
  const { page } = await openPage(t);
  assert.equal(await storedDraft(page), null);
  await page.locator('#note').fill(EDITED);
  await page.locator('#btn-preview').click();
  await page.frameLocator('#preview-frame').getByRole('heading', { name: 'Несохранённая правка' }).waitFor();
  await page.locator('#btn-build').click();
  await message(page, /Черновик ещё не сохранён/);
  await page.locator('#output-box').waitFor({ state: 'hidden' });
  assert.equal(await storedDraft(page), null);
});

for (const [label, raw] of [
  ['пустое значение', ''],
  ['битый JSON', '{'],
  ['неправильная структура', JSON.stringify({ ...SAVED, text: 42 })],
  ['неизвестная версия', JSON.stringify({ ...SAVED, version: 2 })],
]) {
  test(`повреждённый черновик: ${label}`, async t => {
    const { page } = await openPage(t, { raw });
    await message(page, /Черновик повреждён/);
    assert.equal(await page.locator('#note').inputValue(), '');
    assert.equal(await page.locator('#dirty-flag.clean').count(), 0);
    assert.equal(await storedDraft(page), raw);
    await page.locator('#note').fill(EDITED);
    await page.locator('#btn-build').click();
    await page.locator('#output-box').waitFor({ state: 'hidden' });
    assert.equal(await storedDraft(page), raw);
    await page.reload();
    await message(page, /Черновик повреждён/);
    assert.equal(await storedDraft(page), raw);
    await page.locator('#note').fill(EDITED);
    await page.locator(DARK).check();
    await page.locator('#btn-save').click();
    await page.locator('#dirty-flag.clean').waitFor();
    assert.deepEqual(JSON.parse(await storedDraft(page)), { ...SAVED, text: EDITED });
  });
}

test('отказ чтения черновика не выдаёт сохранённое состояние', async t => {
  const { page } = await openPage(t, { raw: JSON.stringify(SAVED), deny: 'getItem' });
  await message(page, /Не удалось прочитать черновик/);
  assert.equal(await page.locator('#note').inputValue(), '');
  assert.equal(await page.locator('#dirty-flag.clean').count(), 0);
});

test('отказ записи оставляет правку несохранённой и экспортирует старый черновик', async t => {
  const raw = JSON.stringify(SAVED);
  const { page } = await openPage(t, { raw, deny: 'setItem' });
  await page.locator('#dirty-flag.clean').waitFor();
  await page.locator('#note').fill(EDITED);
  await page.locator('#dirty-flag.dirty').waitFor();
  await page.locator(LIGHT).check();
  await page.locator('#btn-save').click();
  await message(page, /Не удалось сохранить черновик/);
  await page.locator('#dirty-flag.dirty').waitFor();
  assert.equal(await page.locator('#dirty-flag.clean').count(), 0);
  assert.equal(await page.locator('#note').inputValue(), EDITED);
  assert.equal(await page.locator(LIGHT).isChecked(), true);
  assert.equal(await storedDraft(page), raw);
  await page.locator('#btn-build').click();
  await assertExport(page, SAVED);
});
